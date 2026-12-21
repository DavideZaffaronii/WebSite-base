import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

interface StoredObject {
  body: Buffer
  contentType?: string
  cacheControl?: string
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escapeXml = (text: string) => text.replace(/[&<>]/g, (character) => ESCAPES[character] ?? '')

/** Finto endpoint S3 di R2: elenco a pagine, caricamento ed eliminazione. */
export async function startFakeS3({ bucket = 'media', accessKeyId = 'chiave', pageSize = 3 } = {}) {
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
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      objects.set(key, {
        body: Buffer.concat(chunks),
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
