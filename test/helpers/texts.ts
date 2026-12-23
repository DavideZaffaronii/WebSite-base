/** Testi del sito come li vede chi visita: un progetto può riscrivere in `project.json` quelli della base. */
import { readFileSync } from 'node:fs'
import type { LocaleCode } from '../../shared/site/locales.ts'

type Messages = { [key: string]: string | Messages }

function find(file: 'project' | 'base', locale: LocaleCode, key: string): string | undefined {
  const messages = JSON.parse(
    readFileSync(`i18n/locales/${locale}/${file}.json`, 'utf8'),
  ) as Messages
  const found = key
    .split('.')
    .reduce<string | Messages | undefined>(
      (value, part) => (typeof value === 'object' ? value[part] : undefined),
      messages,
    )
  return typeof found === 'string' ? found : undefined
}

/** Il testo di una chiave senza variabili né plurali, con la stessa precedenza del sito. */
export function siteText(key: string, locale: LocaleCode = 'it'): string {
  const text = find('project', locale, key) ?? find('base', locale, key)
  if (text === undefined) throw new Error(`Testo inesistente: ${locale}, ${key}`)
  return text
}
