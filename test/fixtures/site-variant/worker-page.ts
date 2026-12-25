import { defineEventHandler, sendRedirect, setResponseHeader } from 'h3'
import { FIXTURE_CACHE } from './names.ts'

/**
 * Una pagina HTML e un redirect scritti da un gestore, senza un `Cache-Control`. Le altre pagine di prova
 * passano da Nuxt e in un progetto tutto statico diventano file: queste restano sempre del Worker.
 */
export default defineEventHandler((event) => {
  if (event.path === FIXTURE_CACHE.workerMoved) return sendRedirect(event, '/it', 301)
  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8')
  return '<!doctype html><title>Pagina di prova del Worker</title>'
})
