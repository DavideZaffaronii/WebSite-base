/** Pagina mostrata a chi viene fermato dal limite di un gruppo di pagine. */
import { describe, expect, it } from 'vitest'
import { renderLimitedPage } from '../../../server/utils/abuse/limited-page.ts'
import { LOCALES } from '../../../shared/site/locales.ts'

const ERRORS = ['rate_limited', 'unavailable'] as const
const cases = LOCALES.flatMap((locale) => ERRORS.map((error) => [locale, error] as const))

describe('renderLimitedPage', () => {
  it.each(cases)('%s, %s: una pagina completa nella sua lingua', (locale, error) => {
    const page = renderLimitedPage(error, locale)
    expect(page.startsWith(`<!doctype html>\n<html lang="${locale}">`)).toBe(true)
    expect(page).toContain('<meta charset="utf-8">')
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    // Non è una pagina del sito: i motori di ricerca non la conservano
    expect(page).toContain('<meta name="robots" content="noindex">')
    const [, title] = /<title>([^<]+)<\/title>/.exec(page) ?? []
    expect(title).toBeTruthy()
    expect(page).toContain(`<h1>${title}</h1>`)
    expect(page).toMatch(/<p>[^<]{20,}<\/p>/)
  })

  it.each(cases)('%s, %s: niente che la CSP del sito fermerebbe', (locale, error) => {
    const page = renderLimitedPage(error, locale)
    // Nessuno script, nessuno stile, nessun indirizzo: solo testo
    expect(page).not.toMatch(/<script|<style|<link|<img|<a |\sstyle=|\son\w+=|https?:/i)
  })

  it('ogni lingua e ogni motivo ha il suo testo', () => {
    const pages = cases.map(([locale, error]) => renderLimitedPage(error, locale))
    expect(new Set(pages).size).toBe(cases.length)
  })
})
