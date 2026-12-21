import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { site } from '../../../site/site.ts'

type Messages = { [key: string]: string | Messages }

const directory = 'i18n/locales'
const files = readdirSync(`${directory}/${site.defaultLocale}`)

/** Tutti i testi, con il percorso della chiave: `contact.errors.generic` → testo. */
function flatten(messages: Messages, prefix = ''): [string, string][] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`),
  )
}

function read(locale: string, file: string) {
  const text = readFileSync(`${directory}/${locale}/${file}`, 'utf8')
  return new Map(flatten(JSON.parse(text) as Messages))
}

const variablesOf = (text = '') => (text.match(/\{\w+\}/g) ?? []).sort()

describe.each(site.locales)('traduzioni: %s', (locale) => {
  it('ha gli stessi file della lingua di default', () => {
    expect(readdirSync(`${directory}/${locale}`)).toEqual(files)
  })

  it.each(files)('%s: stesse chiavi e variabili, nessun testo vuoto', (file) => {
    const reference = read(site.defaultLocale, file)
    const messages = read(locale, file)

    expect([...messages.keys()].sort()).toEqual([...reference.keys()].sort())
    for (const [key, text] of messages) {
      expect(text.trim(), key).not.toBe('')
      expect(variablesOf(text), key).toEqual(variablesOf(reference.get(key)))
    }
  })
})
