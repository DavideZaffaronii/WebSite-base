import { createHash, createHmac } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

interface StoredObject {
  body: Buffer
  contentType?: string
  cacheControl?: string
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escapeXml = (text: string) => text.replace(/[&<>]/g, (character) => ESCAPES[character] ?? '')

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const sign = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

/**
 * Ricalcola la firma AWS SigV4 come fa il server vero, seguendo la specifica e senza la libreria del
 * client: una firma sbagliata deve fallire qui, non alla prima pubblicazione.
 */
function hasValidSignature(request: IncomingMessage, url: URL, body: Buffer, secret: string) {
  const { headers } = request
  const [, scope = '', signedHeaders = '', signature] =
    /^AWS4-HMAC-SHA256 Credential=[^/]+\/(\S+), ?SignedHeaders=(\S+), ?Signature=([0-9a-f]{64})$/.exec(
      headers.authorization ?? '',
    ) ?? []
  const payloadHash = String(headers['x-amz-content-sha256'])
  if (payloadHash !== 'UNSIGNED-PAYLOAD' && payloadHash !== sha256(body)) return false
  const canonicalRequest = [
    request.method,
    url.pathname,
    [...url.searchParams]
      .map(([name, value]) => `${encode(name)}=${encode(value)}`)
      .sort()
      .join('&'),
    ...signedHeaders.split(';').map((name) => `${name}:${String(headers[name]).trim()}`),
    '',
    signedHeaders,
    payloadHash,
  ].join('\n')
  const textToSign = [
    'AWS4-HMAC-SHA256',
    headers['x-amz-date'],
    scope,
    sha256(canonicalRequest),
  ].join('\n')
  const key = scope.split('/').reduce<string | Buffer>(sign, `AWS4${secret}`)
  return sign(key, textToSign).toString('hex') === signature
}

/** Finto endpoint S3 di R2: elenco a pagine, caricamento ed eliminazione. */
export async function startFakeS3({
  bucket = 'media',
  accessKeyId = 'chiave',
  secretAccessKey = 'valore-finto',
  pageSize = 3,
} = {}) {
  const objects = new Map<string, StoredObject>()
  const requests: { method: string; path: string }[] = []

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    requests.push({ method: request.method ?? '', path: url.pathname })
    const fail = (status: number, code: string) =>
      response.writeHead(status).end(`<Error><Code>${code}</Code></Error>`)

    const signature = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/`
    if (!request.headers.authorization?.startsWith(signature)) return fail(403, 'AccessDenied')
    if (!/\/auto\/s3\/aws4_request/.test(request.headers.authorization)) {
      return fail(400, 'AuthorizationHeaderMalformed')
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks)
    if (!hasValidSignature(request, url, body, secretAccessKey)) {
      return fail(403, 'SignatureDoesNotMatch')
    }
    const [, requestedBucket, ...rest] = url.pathname.split('/')
    if (requestedBucket !== bucket) return fail(403, 'AccessDenied')
    const key = rest.join('/')

    if (request.method === 'GET' && !key) {
      const prefix = url.searchParams.get('prefix') ?? ''
      const start = Number(url.searchParams.get('continuation-token') ?? 0)
      const keys = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort()
      const page = keys.slice(start, start + pageSize)
      const next = start + pageSize
      const truncated = next < keys.length
      return response.end(
        `<ListBucketResult><IsTruncated>${truncated}</IsTruncated>` +
          page.map((name) => `<Contents><Key>${escapeXml(name)}</Key></Contents>`).join('') +
          (truncated ? `<NextContinuationToken>${next}</NextContinuationToken>` : '') +
          '</ListBucketResult>',
      )
    }
    if (request.method === 'PUT') {
      objects.set(key, {
        body,
        contentType: request.headers['content-type'],
        cacheControl: request.headers['cache-control'],
      })
      return response.end()
    }
    if (request.method === 'DELETE') {
      objects.delete(key)
      return response.writeHead(204).end()
    }
    return fail(405, 'MethodNotAllowed')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    endpoint: `http://127.0.0.1:${port}`,
    objects,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
