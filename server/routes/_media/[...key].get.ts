/**
 * Serve le immagini dal bucket R2 locale. Esiste solo per lo sviluppo e i test: in produzione le
 * immagini arrivano dal dominio del bucket, senza passare dal Worker.
 */
import { createError, defineEventHandler, getRouterParam, setResponseHeaders } from 'h3'
import { mediaBase } from '#site-server'
import { LOCAL_MEDIA_BASE, MEDIA_KEY } from '../../../shared/site/media-schema'
import { resolveAppEnv } from '../../utils/app-env'
import { useWorkerEnv } from '../../utils/worker-env'

export default defineEventHandler(async (event) => {
  const env = useWorkerEnv(event)
  const enabled = mediaBase === LOCAL_MEDIA_BASE && resolveAppEnv(env.APP_ENV) === 'development'
  const key = getRouterParam(event, 'key') ?? ''
  const [, format] = MEDIA_KEY.exec(key) ?? []
  const object = enabled && format ? await env.MEDIA.get(key) : null
  if (!object) throw createError({ statusCode: 404 })

  setResponseHeaders(event, {
    'Content-Type': `image/${format}`,
    'Cache-Control': 'public, max-age=31536000, immutable',
  })
  return new Uint8Array(await object.arrayBuffer())
})
