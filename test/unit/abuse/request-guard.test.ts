import { createApp, createRouter, eventHandler, toWebHandler } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  PAGE_GROUP_PREFIX,
  UNDECLARED_ENDPOINT,
  checkRequestHead,
  findEndpoint,
  findPageBurst,
  findReadBurst,
  isAllowedOrigin,
  readBodyWithin,
} from '../../../server/utils/abuse/request-guard.ts'
import type { AppEnv } from '../../../server/utils/app-env.ts'
import { limitsSchema } from '../../../shared/site/limits-schema.ts'
import { limits as projectLimits } from '../../fixtures/site-example/limits.ts'
import { site as projectSite } from '../../fixtures/site-example/site.ts'

const limits = limitsSchema.parse(projectLimits)
const site = {
  ...projectSite,
  domain: 'www.sito.example',
  additionalDomains: ['sito.example'],
  previewDomain: 'anteprima.sito.example',
}
const OWN_ORIGIN = 'https://www.sito.example'
const json = { 'Content-Type': 'application/json' }

function check(
  headers: Record<string, string>,
  {
    method = 'POST',
    pathname = '/api/contact',
    appEnv = 'production' as AppEnv,
    request = limits.request,
  } = {},
) {
  const result = checkRequestHead(
    { method, pathname, headers: new Headers(headers) },
    { request, site, appEnv },
  )
  return result.ok ? 'ok' : result.reason
}

describe('origine', () => {
  it('ammette solo i domini del sito, con corrispondenza esatta', () => {
    expect(check({ ...json, Origin: OWN_ORIGIN })).toBe('ok')
    expect(check({ ...json, Origin: 'https://sito.example' })).toBe('ok')
    for (const origin of [
      'https://altro.example',
      'http://www.sito.example',
      'https://www.sito.example.evil.example',
      'https://www.sito.example:8443',
      'https://evil-www.sito.example',
      'null',
      '',
    ]) {
      expect(check({ ...json, Origin: origin }), origin).toBe('origin')
    }
  })

  it('senza Origin si affida a Sec-Fetch-Site: same-origin, altrimenti rifiuta', () => {
    expect(check(json)).toBe('origin')
    expect(check({ ...json, 'Sec-Fetch-Site': 'same-origin' })).toBe('ok')
    expect(check({ ...json, 'Sec-Fetch-Site': 'same-site' })).toBe('origin')
    expect(check({ ...json, 'Sec-Fetch-Site': 'cross-site' })).toBe('origin')
    // Un Origin estraneo non è mai compensato dall'altra intestazione
    expect(
      check({ ...json, Origin: 'https://altro.example', 'Sec-Fetch-Site': 'same-origin' }),
    ).toBe('origin')
  })

  it('ammette le origini locali solo in sviluppo e il dominio di anteprima solo in anteprima', () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:8787']) {
      expect(isAllowedOrigin(origin, site, 'development')).toBe(true)
      expect(isAllowedOrigin(origin, site, 'preview')).toBe(false)
      expect(isAllowedOrigin(origin, site, 'production')).toBe(false)
    }
    expect(isAllowedOrigin('http://localhost.evil.example', site, 'development')).toBe(false)
    expect(isAllowedOrigin('https://anteprima.sito.example', site, 'preview')).toBe(true)
    expect(isAllowedOrigin('https://anteprima.sito.example', site, 'production')).toBe(false)
  })

  it('salta il controllo solo per gli endpoint esentati in modo esplicito', () => {
    const request = {
      ...limits.request,
      endpoints: {
        '/api/webhook': {
          contentTypes: ['application/json' as const],
          maxBodyBytes: 64 * 1024,
          origin: { exempt: true as const, reason: 'Webhook autenticato con un segreto' },
          burstBinding: 'BURST_LIMITER',
        },
      },
    }
    expect(check(json, { pathname: '/api/webhook', request })).toBe('ok')
    expect(check(json, { pathname: '/api/webhook/altro', request })).toBe('origin')
  })
})

describe('metodo, tipo di contenuto e dimensione', () => {
  const own = { Origin: OWN_ORIGIN }

  it('controlla ogni metodo che modifica dati e rifiuta quelli sconosciuti', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(check(json, { method })).toBe('origin')
    }
    for (const method of ['GET', 'HEAD']) expect(check({}, { method })).toBe('ok')
    for (const method of ['OPTIONS', 'TRACE', 'PROPFIND']) {
      expect(check(own, { method })).toBe('method')
    }
  })

  it('ammette solo i tipi dichiarati dall’endpoint', () => {
    expect(check({ ...own, 'Content-Type': 'application/json; charset=utf-8' })).toBe('ok')
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
      expect(check({ ...own, 'Content-Type': type }), type).toBe('content_type')
    }
    expect(check(own)).toBe('content_type')
    expect(check(own, { method: 'DELETE' })).toBe('ok')
  })

  describe('altri formati', () => {
    const withTypes = (contentTypes: unknown[]) =>
      limitsSchema.safeParse({
        ...projectLimits,
        request: {
          ...projectLimits.request,
          endpoints: { '/api/prova-file': { contentTypes, maxBodyBytes: 1024 } },
        },
      })
    const reason = 'Foto scattate con iPhone'

    it('PDF e formati dichiarati con il motivo sono ammessi, gli altri no', () => {
      const parsed = withTypes(['application/pdf', { type: 'image/heic', reason }])
      const { request } = parsed.data!
      const send = (type: string) =>
        checkRequestHead(
          {
            method: 'POST',
            pathname: '/api/prova-file',
            headers: new Headers({ ...own, 'Content-Type': type }),
          },
          { request, site, appEnv: 'production' },
        ).ok
      expect(['application/pdf', 'image/heic', 'IMAGE/HEIC'].map(send)).toEqual([true, true, true])
      expect(['image/png', 'application/json', 'image/*'].map(send)).toEqual([false, false, false])
    })

    it.each([
      ['senza motivo', 'image/heic'],
      ['con un motivo vuoto', { type: 'image/heic', reason: '' }],
      ['con un jolly', { type: 'image/*', reason }],
      ['con ogni tipo', { type: '*/*', reason }],
      ['con le maiuscole', { type: 'Image/HEIC', reason }],
      ['con un parametro', { type: 'text/plain; charset=utf-8', reason }],
    ])('un formato fuori elenco non si dichiara %s', (_, type) => {
      expect(withTypes([type]).success).toBe(false)
    })
  })

  it('rifiuta subito una dimensione dichiarata oltre il massimo dell’endpoint', () => {
    const max = limits.request.endpoints['/api/contact']?.maxBodyBytes ?? 0
    expect(check({ ...own, ...json, 'Content-Length': String(max) })).toBe('ok')
    expect(check({ ...own, ...json, 'Content-Length': String(max + 1) })).toBe('body_size')
  })
})

describe('regole per endpoint', () => {
  const policy = (maxBodyBytes: number) => ({
    contentTypes: ['application/json' as const],
    maxBodyBytes,
    origin: 'same-site' as const,
    burstBinding: 'BURST_LIMITER',
  })
  const request = {
    defaults: policy(1),
    endpoints: { '/api/a': policy(2), '/api/a/**': policy(3), '/api/a/b/**': policy(4) },
  }

  it.each([
    ['/api/a', 2, '/api/a'],
    ['/api/a/', 2, '/api/a'],
    ['//api//a', 2, '/api/a'],
    ['/api/%61', 2, '/api/a'],
    ['/%61pi/%61', 2, '/api/a'],
    ['/api/a/x', 3, '/api/a/**'],
    ['/api/a/y', 3, '/api/a/**'],
    ['/api/a/b/c', 4, '/api/a/b/**'],
    // Senza una regola il percorso lo sceglie chi chiama: un contatore solo per tutti, altrimenti
    // basterebbe cambiare percorso a ogni richiesta per non raggiungere mai il limite
    ['/api/abc', 1, UNDECLARED_ENDPOINT],
    ['/api/abd', 1, UNDECLARED_ENDPOINT],
    // h3 decodifica una volta sola; con una codifica non valida non decodifica nulla
    ['/api/%2561', 1, UNDECLARED_ENDPOINT],
    ['/api/%61%', 1, UNDECLARED_ENDPOINT],
    ['/', 1, UNDECLARED_ENDPOINT],
  ])('%s → regola da %i byte, raffiche contate su %s', (pathname, maxBodyBytes, endpoint) => {
    expect(findEndpoint(pathname, request)).toMatchObject({ endpoint, policy: { maxBodyBytes } })
  })

  it('sulle letture vale la regola più specifica che dichiara un limite', () => {
    const readBurst = (limit: number) => ({ binding: 'PROVA', limit, periodSeconds: 60 as const })
    const endpoints = {
      '/api/a': policy(2),
      '/api/a/**': { ...policy(3), readBurst: readBurst(100) },
      '/api/a/b/**': { ...policy(4), readBurst: readBurst(300) },
      // Una regola per i soli contenuti non toglie il limite di quella più larga
      '/api/a/file': policy(5),
    }
    const found = (pathname: string) => {
      const rule = findReadBurst(pathname, { ...request, endpoints })
      return rule && [rule.endpoint, rule.readBurst.limit]
    }
    expect(found('/api/a/x')).toEqual(['/api/a/**', 100])
    expect(found('//api/%61/x/')).toEqual(['/api/a/**', 100])
    expect(found('/api/a/file')).toEqual(['/api/a/**', 100])
    expect(found('/api/a/b/c')).toEqual(['/api/a/b/**', 300])
    for (const pathname of ['/api/a', '/api/abc', '/it', '/']) expect(found(pathname)).toBe(null)
  })

  describe('la regola è quella del gestore che risponde', () => {
    // Il router di Nitro, con un gestore per regola: dice quale risponde a ogni forma dell'indirizzo
    const ROUTES = { '/api/a': '/api/a', '/api/a/:id': '/api/a/**', '/api/a/b/**': '/api/a/b/**' }
    const router = createRouter({ preemptive: true })
    for (const [route, rule] of Object.entries(ROUTES)) {
      router.use(
        route,
        eventHandler(() => rule),
      )
    }
    const answer = toWebHandler(createApp().use(router))
    const readBurst = { binding: 'PROVA', limit: 100, periodSeconds: 60 as const }
    const reads = {
      ...request,
      endpoints: Object.fromEntries(
        Object.entries(request.endpoints).map(([path, rule]) => [path, { ...rule, readBurst }]),
      ),
    }

    it.each([
      ['/api/a', '/api/a'],
      // h3 cerca la query dopo aver decodificato il percorso
      ['/api/a%3F', '/api/a'],
      ['/api/a%3Fb=1', '/api/a'],
      ['/api/a/%3F', '/api/a'],
      ['/api/a/1%3Fb', '/api/a/**'],
      // Per il router `%2F` non è una barra, e una barra finale in più lascia un parametro vuoto
      ['/api/a/%2F', '/api/a/**'],
      ['/api/a/%2f%2F', '/api/a/**'],
      ['/api/a/%252F', '/api/a/**'],
      ['/api/a//', '/api/a/**'],
      ['/api/a/1%2F', '/api/a/**'],
      // Anche minuscolo: `b%2fc` è un solo nome, non il percorso /api/a/b/c
      ['/api/a/b%2Fc', '/api/a/**'],
      ['/api/a/b%2fc', '/api/a/**'],
      ['/api/a/%20', '/api/a/**'],
      ['/api/a/b/%2F', '/api/a/b/**'],
      ['/api/a/b//', '/api/a/b/**'],
      ['/api/a/b/c%3Fd', '/api/a/b/**'],
    ])('%s arriva al gestore di %s, con la sua regola', async (form, rule) => {
      const url = new URL(`http://localhost${form}`)
      const response = await answer(new Request(url))
      expect([response.status, await response.text()]).toEqual([200, rule])
      expect(findEndpoint(url.pathname, request).endpoint).toBe(rule)
      expect(findReadBurst(url.pathname, reads)?.endpoint).toBe(rule)
    })
  })

  it('un limite sulle letture non si dichiara per tutto il sito', () => {
    const readBurst = { binding: 'PROVA', limit: 100, periodSeconds: 60 }
    const parse = (own: object, common: object) =>
      limitsSchema.safeParse({
        ...projectLimits,
        request: {
          defaults: { ...policy(1), ...common },
          endpoints: { '/api/a/**': { ...policy(1), ...own } },
        },
      }).success
    expect(parse({ readBurst }, {})).toBe(true)
    expect(parse({}, { readBurst })).toBe(false)
    // Gli unici periodi che Cloudflare accetta
    expect(parse({ readBurst: { ...readBurst, periodSeconds: 30 } }, {})).toBe(false)
  })

  it('il contatore comune non coincide con nessun endpoint dichiarabile', () => {
    expect(UNDECLARED_ENDPOINT.startsWith('/')).toBe(false)
  })
})

describe('gruppi di pagine con un limite sulle letture (request.pages)', () => {
  const readBurst = (limit: number) => ({ binding: 'PROVA', limit, periodSeconds: 60 as const })
  const pages = {
    area: { paths: ['/area', '/area/**'], readBurst: readBurst(60) },
    ordini: { paths: ['/area/ordini/**', '/it/solo-italiano'], readBurst: readBurst(10) },
  }
  const found = (pathname: string, groups: typeof limits.request.pages = pages) => {
    const rule = findPageBurst(new URL(`http://localhost${pathname}`).pathname, groups, [
      'it',
      'en',
    ])
    return rule && [rule.endpoint, rule.readBurst.limit]
  }

  it.each([
    // Scritto senza la lingua vale per tutte, e anche per chi non ne mette una
    ...['/it/area', '/en/area', '/area', '/it/area/sicurezza', '/en/area/security', '/area/x/y'],
    // Lo stesso indirizzo scritto in altri modi: nessuno deve restare senza limite
    ...['/it/area/', '/it//area', '//it/area', '/it/%61rea', '/%69t/area', '/it%2Farea'],
    ...['/it/area%3Fa=1', '/it/area?a=1', '/it/./area', '/it/x/../area', '/it/area/%2F'],
  ])('%s è del gruppo, con un nome che non cambia da una lingua all’altra', (pathname) => {
    expect(found(pathname)).toEqual(['pages:area', 60])
  })

  it('tra più gruppi vale il percorso esatto, poi quello più specifico', () => {
    expect(found('/it/area/ordini/1')).toEqual(['pages:ordini', 10])
    expect(found('/en/area/ordini')).toEqual(['pages:area', 60])
    const exact = { ...pages, uno: { paths: ['/area/ordini/1'], readBurst: readBurst(1) } }
    expect(found('/it/area/ordini/1', exact)).toEqual(['pages:uno', 1])
  })

  describe('con un gruppo per tutte le pagine di una lingua', () => {
    const site = { paths: ['/it', '/it/**', '/en', '/en/**'], readBurst: readBurst(600) }
    const withSite = (paths: string[]) => ({ sito: site, suo: { paths, readBurst: readBurst(5) } })

    // Scritto senza la lingua, un gruppo vale per `/it/<percorso>`: è più preciso di `/it/**`
    // anche quando il suo modello è più corto, o lungo uguale
    it.each([
      ['/it/u/1', ['/u', '/u/**']],
      ['/en/u/1', ['/u/**']],
      ['/it/io/1', ['/io/**']],
      ['/it/io/dati/1', ['/io/dati/**']],
      ['/it/u', ['/u']],
      ['/it//u/1', ['/u/**']],
      ['/it/u/%2F', ['/u/**']],
    ])('%s resta del gruppo più preciso, anche se il suo percorso è corto', (pathname, paths) => {
      expect(found(pathname, withSite(paths))).toEqual(['pages:suo', 5])
      // L'ordine in cui i gruppi sono scritti non conta
      const { sito, suo } = withSite(paths)
      expect(found(pathname, { suo, sito })).toEqual(['pages:suo', 5])
    })

    it('le altre pagine restano del gruppo della lingua', () => {
      const groups = withSite(['/u', '/u/**'])
      for (const pathname of ['/it', '/en', '/it/altro', '/it/ux/1', '/en/pagina-inesistente']) {
        expect(found(pathname, groups), pathname).toEqual(['pages:sito', 600])
      }
      expect(found('/u/1', groups)).toEqual(['pages:suo', 5])
      expect(found('/fr/u/1', groups)).toBe(null)
    })

    it('tra due percorsi che arrivano allo stesso punto vale quello scritto con la lingua', () => {
      const groups = {
        tutte: { paths: ['/u/**'], readBurst: readBurst(60) },
        italiano: { paths: ['/it/u/**'], readBurst: readBurst(10) },
      }
      expect(found('/it/u/1', groups)).toEqual(['pages:italiano', 10])
      expect(found('/en/u/1', groups)).toEqual(['pages:tutte', 60])
      const { tutte, italiano } = groups
      expect(found('/it/u/1', { italiano, tutte })).toEqual(['pages:italiano', 10])
    })

    it('con una lingua dal codice lungo vale lo stesso', () => {
      const groups = {
        sito: { paths: ['/pt-BR', '/pt-BR/**'], readBurst: readBurst(600) },
        conta: { paths: ['/conta', '/conta/**'], readBurst: readBurst(5) },
      }
      const rule = findPageBurst('/pt-BR/conta/perfil', groups, ['pt-BR', 'en'])
      expect(rule?.endpoint).toBe('pages:conta')
      expect(findPageBurst('/pt-BR/outra', groups, ['pt-BR', 'en'])?.endpoint).toBe('pages:sito')
    })
  })

  it('`/zona/**` non comprende `/zona`, come per gli endpoint', () => {
    const only = { zona: { paths: ['/zona/**'], readBurst: readBurst(5) } }
    expect(found('/it/zona', only)).toBe(null)
    expect(found('/it/zona/', only)).toBe(null)
    // Per il router una barra in più, o codificata, è una pagina sotto `/zona/` con il nome vuoto
    for (const pathname of ['/it/zona/1', '/it/zona//', '/it/zona/%2F', '/zona/%2f']) {
      expect(found(pathname, only), pathname).toEqual(['pages:zona', 5])
    }
  })

  it('un percorso scritto con la lingua vale solo per quella', () => {
    expect(found('/it/solo-italiano')).toEqual(['pages:ordini', 10])
    expect(found('/en/solo-italiano')).toBe(null)
  })

  it.each([
    ...['/', '/it', '/en', '/it/aree', '/it/areale/1', '/it/altro/area', '/it/Area', '/IT/area'],
    // `fr` non è una lingua del sito, e la lingua si toglie una volta sola
    ...['/fr/area', '/it/it/area', '/italia/area', '/api/area/1'],
  ])('%s non è di nessun gruppo', (pathname) => {
    expect(found(pathname)).toBe(null)
  })

  it('di serie non c’è nessun gruppo, e nessuna lettura si conta', () => {
    expect(limits.request.pages).toEqual({})
    expect(found('/it/area', limits.request.pages)).toBe(null)
  })

  it('il nome del contatore non coincide con nessun endpoint dichiarabile', () => {
    expect(PAGE_GROUP_PREFIX.startsWith('/')).toBe(false)
  })

  it('lo schema accetta solo gruppi scritti bene', () => {
    const parse = (groups: unknown) =>
      limitsSchema.safeParse({
        ...projectLimits,
        request: { ...projectLimits.request, pages: groups },
      }).success
    const group = { paths: ['/area', '/area/**'], readBurst: readBurst(60) }
    expect(parse({ area: group, 'area-2': group })).toBe(true)
    for (const wrong of [
      { Area: group },
      { 'pages:area': group },
      { area: { ...group, paths: [] } },
      { area: { ...group, paths: ['area'] } },
      { area: { ...group, paths: ['/caffè'] } },
      { area: { ...group, paths: ['/area/*'] } },
      { area: { ...group, paths: ['/**'] } },
      { area: { paths: group.paths } },
      { area: { ...group, readBurst: { ...group.readBurst, periodSeconds: 30 } } },
      { area: { ...group, contentTypes: ['application/json'] } },
    ]) {
      expect(parse(wrong), JSON.stringify(wrong)).toBe(false)
    }
  })
})

describe('lettura del body', () => {
  /** Body a pezzi, senza dimensione dichiarata: come una richiesta `chunked`. */
  function chunked(chunks: number, size: number) {
    let sent = 0
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent === chunks) return controller.close()
          sent++
          controller.enqueue(new Uint8Array(size).fill(sent))
        },
      },
      { highWaterMark: 0 },
    )
    return { stream, sent: () => sent }
  }

  it('restituisce tutti i byte fino al massimo compreso', async () => {
    const bytes = await readBodyWithin(chunked(4, 25).stream, 100)
    expect(bytes).toHaveLength(100)
    expect([bytes?.[0], bytes?.[99]]).toEqual([1, 4])
    expect(await readBodyWithin(null, 100)).toHaveLength(0)
  })

  it('oltre il massimo si interrompe senza leggere il resto', async () => {
    const body = chunked(1000, 30)
    expect(await readBodyWithin(body.stream, 100)).toBeNull()
    expect(body.sent()).toBe(4)
  })
})
