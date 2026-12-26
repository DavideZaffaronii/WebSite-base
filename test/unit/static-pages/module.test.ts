/**
 * Il modulo collegato a Nuxt e a Nitro, senza un vero build: i test chiamano i suoi agganci nell'ordine
 * in cui li chiama `nuxt build`. Le funzioni che usa sono provate una per una in checks.test.ts.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import staticPages from '../../../modules/static-pages/index.ts'
import { site } from '../../fixtures/site-example/site.ts'

// wrangler.jsonc è del progetto, che può scegliere `"none"`: qui la scelta la fa ogni test
const wrangler = vi.hoisted(() => ({ notFoundHandling: '404-page' }))
vi.mock('../../../scripts/lib/read-wrangler.ts', () => ({
  readWranglerConfigs: () =>
    Object.fromEntries(
      ['', 'production', 'preview'].map((env) => [
        env,
        { assets: { not_found_handling: wrangler.notFoundHandling } },
      ]),
    ),
}))

type Listener = (...args: never[]) => unknown

function createHooks() {
  const listeners = new Map<string, Listener[]>()
  return {
    hook: (name: string, listener: Listener) => {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
    },
    call: async (name: string, ...args: unknown[]) => {
      for (const listener of listeners.get(name) ?? []) await listener(...(args as never[]))
    },
    names: () => [...listeners.keys()],
  }
}

interface PrerenderedRoute {
  route: string
  fileName?: string
  error?: { statusCode: number }
}

const PAGES = [
  { path: '/' },
  { path: '/it' },
  { path: '/en' },
  { path: '/it/contatti' },
  { path: '/en/contact' },
  { path: '/it/notizie/:slug()' },
  { path: '/en/news/:slug()' },
]
const FILES = ['/it', '/en', '/it/contatti', '/en/contact', '/it/notizie/a', '/en/news/a']

const temporary: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  wrangler.notFoundHandling = '404-page'
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true })
})

interface Options {
  pages?: { path: string }[]
  routeRules?: Record<string, object>
  preset?: string
  /** Nuxt lo accende: un indirizzo che non si riesce a creare ferma il build */
  failOnError?: boolean
}

/** Come `nuxt build`: moduli, pagine, poi Nitro con il preset di Cloudflare. */
async function build({
  pages = PAGES,
  routeRules = {},
  preset = 'cloudflare-module',
  failOnError = true,
}: Options = {}) {
  // Come `.output` quando Nitro chiama gli agganci: le pagine ci sono già, alla fine anche il Worker
  const outputDir = mkdtempSync(join(tmpdir(), 'static-pages-'))
  temporary.push(outputDir)
  const publicDir = join(outputDir, 'public')
  mkdirSync(join(outputDir, 'server'))
  mkdirSync(publicDir)
  writeFileSync(join(outputDir, 'server', 'index.mjs'), 'export default {}\n')
  writeFileSync(join(publicDir, 'index.html'), '<!doctype html>\n')
  const nuxtHooks = createHooks()
  const nuxt = {
    options: {
      rootDir: process.cwd(),
      nitro: { prerender: { crawlLinks: false, routes: ['/x'] } },
    },
    hook: nuxtHooks.hook,
  }
  await staticPages({}, nuxt as never)
  await nuxtHooks.call('modules:done')
  await nuxtHooks.call('pages:resolved', pages)

  const nitroHooks = createHooks()
  const ignore: ((path: string) => boolean)[] = []
  const nitro = {
    options: {
      preset,
      routeRules,
      prerender: { ignore, failOnError },
      output: { dir: outputDir, publicDir },
    },
    hooks: { hook: nitroHooks.hook },
  }
  await nuxtHooks.call('nitro:init', nitro)

  return {
    nuxt,
    outputDir,
    publicDir,
    /** Vero se il crawler salta questo indirizzo, come decide Nitro */
    isIgnored: (path: string) => ignore.some((rule) => rule(path)),
    hooks: nitroHooks.names(),
    async routes() {
      const routes = new Set<string>()
      await nitroHooks.call('prerender:routes', routes)
      return [...routes]
    },
    async generate(route: PrerenderedRoute) {
      await nitroHooks.call('prerender:generate', route)
      return route
    },
    done: (files: string[], failedRoutes: PrerenderedRoute[] = []) =>
      nitroHooks.call('prerender:done', {
        prerenderedRoutes: [
          ...files.map((route) => ({ route, fileName: `${route}.html` })),
          { route: '/it/404.html', fileName: '/it/404.html' },
          { route: '/it/_payload.json', fileName: '/it/_payload.json' },
        ],
        failedRoutes,
      }),
    compiled: () => nitroHooks.call('compiled'),
  }
}

describe('pagine da creare', () => {
  it('accende il crawler dei link, senza toccare le altre opzioni di nuxt.config.ts', async () => {
    const { nuxt } = await build()
    expect(nuxt.options.nitro.prerender).toEqual({ crawlLinks: true, routes: ['/x'] })
  })

  it('ogni pagina con un indirizzo solo e i 404, ma non "/" né le pagine con un parametro', async () => {
    expect((await (await build()).routes()).sort()).toEqual(
      [
        '/it',
        '/en',
        '/it/contatti',
        '/en/contact',
        '/404.html',
        ...site.locales.map((locale) => `/${locale}/404.html`),
      ].sort(),
    )
  })

  it('non gli indirizzi che un redirect manda altrove', async () => {
    // Nuxt dà alla pagina vuota il percorso scritto nella regola, barra finale compresa
    const pages = [
      ...PAGES,
      { path: '/chi-siamo.html' },
      { path: '/it/vecchia' },
      { path: '/it/storia/' },
    ]
    const routeRules = {
      '/chi-siamo.html': { redirect: { to: '/it', statusCode: 301 } },
      '/it/vecchia': { redirect: { to: '/it', statusCode: 301 } },
      '/it/storia/': { redirect: { to: '/it', statusCode: 301 } },
    }
    const routes = await (await build({ pages, routeRules })).routes()
    expect(routes).not.toContain('/chi-siamo.html')
    expect(routes).not.toContain('/it/vecchia')
    expect(routes).not.toContain('/it/storia')
    expect(routes).toContain('/it/contatti')
  })

  it('nessun file per un redirect: né per la pagina vuota di Nuxt né per un link che lo usa', async () => {
    const routeRules = {
      '/chi-siamo.html': { redirect: { to: '/it', statusCode: 301 } },
      '/vecchio/**': { redirect: { to: '/it/notizie/**', statusCode: 301 } },
      '/storia': { redirect: { to: '/it', statusCode: 301 } },
      '/azienda/': { redirect: { to: '/it', statusCode: 301 } },
      '/it/contatti': { prerender: true },
    }
    const { routes, isIgnored } = await build({ routeRules })
    await routes()
    for (const path of [
      '/chi-siamo.html',
      '/vecchio',
      '/vecchio/',
      '/vecchio/a/b',
      '/vecchio/a?b=1',
      '/storia',
      '/storia/',
      '/storia/?da=email',
      '/azienda',
      '/azienda/',
    ]) {
      expect(isIgnored(path), path).toBe(true)
    }
    // `/chi-siamo.html/` non ha una riga in `_redirects`: un link che lo usa è un link rotto
    for (const path of [
      '/it',
      '/it/contatti',
      '/vecchio-negozio',
      '/chi-siamo',
      '/chi-siamo.html/',
      '/storia/a',
    ]) {
      expect(isIgnored(path), path).toBe(false)
    }
  })

  it('fuori dal build per Cloudflare (sviluppo, prerender) non fa nulla', async () => {
    expect((await build({ preset: 'nitro-prerender' })).hooks).toEqual([])
    expect((await build()).hooks).toEqual(
      expect.arrayContaining(['prerender:routes', 'prerender:generate', 'prerender:done']),
    )
  })
})

describe('link verso pagine legali non ancora create', () => {
  const missing = Object.values(site.legalPages)[0]!.it

  it('con ALLOW_EXAMPLE_DATA il crawler li salta, e salta solo quelli', async () => {
    vi.stubEnv('ALLOW_EXAMPLE_DATA', 'true')
    const { routes, isIgnored } = await build()
    await routes()
    expect(isIgnored(missing)).toBe(true)
    expect(isIgnored('/it/pagina-inesistente')).toBe(false)
    expect(isIgnored('/it/contatti')).toBe(false)
  })

  it('una pagina legale che esiste non viene saltata', async () => {
    vi.stubEnv('ALLOW_EXAMPLE_DATA', 'true')
    const { routes, isIgnored } = await build({ pages: [...PAGES, { path: missing }] })
    await routes()
    expect(isIgnored(missing)).toBe(false)
  })

  it.each([undefined, 'false', '1'])(
    'con ALLOW_EXAMPLE_DATA=%s fermano il build',
    async (value) => {
      vi.stubEnv('ALLOW_EXAMPLE_DATA', value)
      const { routes, isIgnored } = await build()
      await routes()
      expect(isIgnored(missing)).toBe(false)
    },
  )
})

describe('stato 404 durante il prerender', () => {
  it('è ammesso solo per i file dei 404', async () => {
    const { generate } = await build()
    for (const route of ['/404.html', '/it/404.html', '/en/404.html']) {
      expect(await generate({ route, error: { statusCode: 404 } })).toEqual({ route })
    }
    const broken = { route: '/it/pagina-inesistente', error: { statusCode: 404 } }
    expect(await generate(structuredClone(broken))).toEqual(broken)
    const failed = { route: '/it/404.html', error: { statusCode: 500 } }
    expect(await generate(structuredClone(failed))).toEqual(failed)
  })
})

describe('pagine rimaste senza file', () => {
  it('se ogni pagina ha il suo file il build prosegue', async () => {
    await expect((await build()).done(FILES)).resolves.toBeUndefined()
  })

  it('una pagina con un parametro senza nessun indirizzo ferma il build', async () => {
    const files = FILES.filter((route) => !route.startsWith('/en/news/'))
    await expect((await build()).done(files)).rejects.toThrow(
      /non prerenderizzate[\s\S]*\/en\/news\/:slug\(\) \(production\)/,
    )
  })

  it('anche una pagina esclusa dal prerender, se wrangler.jsonc usa il 404 statico', async () => {
    const files = FILES.filter((route) => route !== '/it/contatti')
    await expect((await build()).done(files)).rejects.toThrow('/it/contatti (production)')
  })

  it('con `"not_found_handling": "none"` una pagina senza file è ammessa: la crea il Worker', async () => {
    wrangler.notFoundHandling = 'none'
    const files = FILES.filter((route) => route !== '/it/contatti')
    await expect((await build()).done(files)).resolves.toBeUndefined()
  })

  it('un redirect, anche con `/**`, non è una pagina senza file', async () => {
    const pages = [...PAGES, { path: '/chi-siamo.html' }, { path: '/vecchio/:pathMatch(.*)' }]
    const routeRules = {
      '/chi-siamo.html': { redirect: { to: '/it', statusCode: 301 } },
      '/vecchio/**': { redirect: { to: '/it/notizie/**', statusCode: 301 } },
    }
    await expect((await build({ pages, routeRules })).done(FILES)).resolves.toBeUndefined()
  })

  // `/it/404.html` e `/it/_payload.json`, che il build crea sempre, hanno la forma di `/it/:slug()`
  it('i 404 e i file che non sono pagine non valgono come file di una pagina con un parametro', async () => {
    const pages = [...PAGES, { path: '/it/:slug()' }]
    await expect((await build({ pages })).done(FILES)).rejects.toThrow('/it/:slug() (production)')
    await expect((await build({ pages })).done([...FILES, '/it/storia'])).resolves.toBeUndefined()
  })

  it('se il prerender è già fallito non aggiunge un secondo errore', async () => {
    const failed = [{ route: '/it/contatti', error: { statusCode: 500 } }]
    await expect((await build()).done(['/it'], failed)).resolves.toBeUndefined()
  })
})

describe('_redirects', () => {
  const routeRules = { '/vecchio/**': { redirect: { to: '/it/notizie/**', statusCode: 301 } } }

  it('aggiunge i redirect di routeRules a quelli di public/_redirects', async () => {
    const { publicDir, compiled } = await build({ routeRules })
    writeFileSync(join(publicDir, '_redirects'), '/prodotti.html /it/servizi 301\n')
    await compiled()
    expect(readFileSync(join(publicDir, '_redirects'), 'utf8')).toBe(
      '/prodotti.html /it/servizi 301\n/vecchio /it/notizie 301\n/vecchio/ /it/notizie 301\n/vecchio/* /it/notizie/:splat 301\n',
    )
  })

  it('senza redirect non crea il file', async () => {
    const { publicDir, compiled } = await build()
    await compiled()
    expect(() => readFileSync(join(publicDir, '_redirects'))).toThrow('ENOENT')
  })

  // `/vai/altro.example` porterebbe a `https://altro.example`, con il dominio del cliente nel link
  it('ferma il build se una riga di public/_redirects lascia scegliere il sito di arrivo', async () => {
    const { publicDir, compiled } = await build({ routeRules })
    writeFileSync(join(publicDir, '_redirects'), '/vai/* https://:splat 302\n')
    await expect(compiled()).rejects.toThrow('dominio')
  })
})

/**
 * Un controllo che ferma il build quando Nitro ha già scritto il risultato lo cancella: altrimenti
 * resterebbe su disco, pubblicabile a mano con `npx wrangler deploy`, ciò che il controllo ha rifiutato.
 */
describe('risultato di un build fermato', () => {
  const published = (outputDir: string) =>
    ['server/index.mjs', 'public/index.html'].filter((file) => existsSync(join(outputDir, file)))

  // ALLOW_EXAMPLE_DATA lascia costruire il template, ma non allenta nessuno di questi controlli
  describe.each([undefined, 'true'])('con ALLOW_EXAMPLE_DATA=%s', (allow) => {
    it.each([
      ['una riga di public/_redirects rifiutata', '/vai/* https://:splat 302\n', {}],
      [
        'un redirect di routeRules rifiutato',
        '',
        { '/vecchio/**': { redirect: { to: '/**', statusCode: 301 } } },
      ],
      [
        'un redirect di routeRules rifiutato, accanto a righe valide',
        '/prodotti.html /it/servizi 301\n',
        { '/vecchio/**': { redirect: { to: '/**', statusCode: 301 } } },
      ],
    ])('%s: il risultato viene cancellato', async (_name, lines, routeRules) => {
      vi.stubEnv('ALLOW_EXAMPLE_DATA', allow)
      const { outputDir, publicDir, compiled } = await build({ routeRules })
      if (lines) writeFileSync(join(publicDir, '_redirects'), lines)
      await expect(compiled()).rejects.toThrow('Il risultato del build è stato cancellato')
      expect(existsSync(outputDir)).toBe(false)
    })

    it('una pagina rimasta senza file: il risultato viene cancellato', async () => {
      vi.stubEnv('ALLOW_EXAMPLE_DATA', allow)
      const { outputDir, done } = await build()
      const files = FILES.filter((route) => route !== '/it/contatti')
      await expect(done(files)).rejects.toThrow(
        /\/it\/contatti \(production\)[\s\S]*Il risultato del build è stato cancellato/,
      )
      expect(existsSync(outputDir)).toBe(false)
    })

    // Un link rotto o una pagina in errore: il build lo ferma Nuxt, subito dopo questo aggancio
    it('un indirizzo che non si riesce a creare: il risultato viene cancellato', async () => {
      vi.stubEnv('ALLOW_EXAMPLE_DATA', allow)
      const { outputDir, done } = await build()
      const failed = [{ route: '/it/pagina-che-non-esiste', error: { statusCode: 404 } }]
      await expect(done(FILES, failed)).resolves.toBeUndefined()
      expect(existsSync(outputDir)).toBe(false)
    })

    it('un build riuscito resta intatto, con i redirect uniti', async () => {
      vi.stubEnv('ALLOW_EXAMPLE_DATA', allow)
      const routeRules = { '/vecchio/**': { redirect: { to: '/it/notizie/**', statusCode: 301 } } }
      const { outputDir, publicDir, done, compiled } = await build({ routeRules })
      writeFileSync(join(publicDir, '_redirects'), '/prodotti.html /it/servizi 301\n')
      await done(FILES)
      await compiled()
      expect(published(outputDir)).toEqual(['server/index.mjs', 'public/index.html'])
      expect(readFileSync(join(publicDir, '_redirects'), 'utf8')).toContain(
        '/vecchio/* /it/notizie/:splat 301',
      )
    })
  })

  it('se un indirizzo fallito non ferma il build, il risultato resta', async () => {
    const { outputDir, done } = await build({ failOnError: false })
    const failed = [{ route: '/it/pagina-che-non-esiste', error: { statusCode: 404 } }]
    await expect(done(FILES, failed)).resolves.toBeUndefined()
    expect(published(outputDir)).toEqual(['server/index.mjs', 'public/index.html'])
  })

  it('con `"not_found_handling": "none"` una pagina senza file non cancella nulla', async () => {
    wrangler.notFoundHandling = 'none'
    const { outputDir, done } = await build()
    await done(FILES.filter((route) => route !== '/it/contatti'))
    expect(published(outputDir)).toEqual(['server/index.mjs', 'public/index.html'])
  })
})
