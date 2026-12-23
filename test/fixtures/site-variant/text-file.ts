import { defineEventHandler, setResponseHeader } from 'h3'

/** Risposta del Worker che non è una pagina e non dichiara un `Cache-Control` */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  return 'testo di prova'
})
