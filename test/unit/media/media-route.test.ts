/** Immagini dal bucket R2 locale: solo in sviluppo, e solo le chiavi delle varianti. */
import { createApp, createRouter, toWebHandler } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import mediaRoute from '../../../server/routes/_media/[...key].get.ts'

const KEY = 'img/logo.0123456789abcdef/640.avif'

function serveMedia(appEnv: string) {
  const get = vi.fn((_key: string) =>
    Promise.resolve({ arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) }),
  )
  const app = createApp().use(createRouter().get('/_media/**:key', mediaRoute))
  const handle = toWebHandler(app)
  const env = { APP_ENV: appEnv, MEDIA: { get } }
  const request = (key: string) =>
    handle(new Request(`http://localhost/_media/${key}`), { cloudflare: { env } })
  return { request, get }
}

describe('immagini locali', () => {
  it('in sviluppo servono le varianti, con il loro tipo', async () => {
    const { request, get } = serveMedia('development')
    const response = await request(KEY)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/avif')
    expect(get).toHaveBeenCalledExactlyOnceWith(KEY)
  })

  it.each(['production', 'preview', undefined])('con APP_ENV %s non esistono', async (appEnv) => {
    const { request, get } = serveMedia(appEnv as string)
    expect((await request(KEY)).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })

  it.each([
    `altro/${KEY}`,
    `segreti/${KEY}`,
    'img/logo.0123456789abcdef/640.png',
    'img/logo/640.avif',
  ])('una chiave che non è una variante non si legge dal bucket: %s', async (key) => {
    const { request, get } = serveMedia('development')
    expect((await request(key)).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })
})
