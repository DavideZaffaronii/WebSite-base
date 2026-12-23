import { createError, defineEventHandler, getHeader } from 'h3'
import { FIXTURE_FAULT } from './names.ts'

/** Un errore imprevisto, ma solo per chi lo chiede: ogni altra richiesta riceve un 404. */
export default defineEventHandler((event) => {
  if (!getHeader(event, FIXTURE_FAULT.header)) throw createError({ statusCode: 404 })
  const error = new Error(FIXTURE_FAULT.message)
  error.name = FIXTURE_FAULT.type
  throw error
})
