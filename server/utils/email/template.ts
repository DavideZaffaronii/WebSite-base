/**
 * Template email IT/EN. Un template descrive solo il contenuto, a blocchi: HTML e versione testuale
 * nascono dagli stessi blocchi e l'escape dell'HTML avviene qui, quindi ciò che scrive una persona
 * resta sempre testo. Esempi in server/emails/, guida in docs/EMAIL.md.
 */
import type { LocaleCode, Localized } from '../../../shared/site/locales'

export type EmailBlock =
  | { type: 'paragraph'; text: string }
  /** Coppie "etichetta: valore" */
  | { type: 'details'; rows: [label: string, value: string][] }
  /** Testo su più righe scritto da una persona: gli a capo si conservano */
  | { type: 'quote'; text: string }
  /** Collegamento a una pagina del sito; l'indirizzo si legge anche per esteso */
  | { type: 'link'; label: string; url: string }

export interface EmailContent {
  /** Fisso: mai composto con testo scritto da chi usa il sito */
  subject: string
  blocks: EmailBlock[]
}

export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character)

function assertLink(url: string): string {
  if (!/^https?:\/\//.test(url)) throw new Error('Nelle email sono ammessi solo link http(s)')
  return url
}

function blockToHtml(block: EmailBlock): string {
  switch (block.type) {
    case 'paragraph':
      return `<p>${escapeHtml(block.text)}</p>`
    case 'details':
      return block.rows
        .map(
          ([label, value]) => `<p><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`,
        )
        .join('\n')
    case 'quote':
      return `<blockquote>${escapeHtml(block.text).replaceAll('\n', '<br>')}</blockquote>`
    case 'link': {
      const url = escapeHtml(assertLink(block.url))
      return `<p><a href="${url}">${escapeHtml(block.label)}</a><br>${url}</p>`
    }
  }
}

function blockToText(block: EmailBlock): string {
  switch (block.type) {
    case 'paragraph':
      return block.text
    case 'details':
      return block.rows.map(([label, value]) => `${label}: ${value}`).join('\n')
    case 'quote':
      return block.text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    case 'link':
      return `${block.label}: ${assertLink(block.url)}`
  }
}

/** Crea la funzione che produce l'email nella lingua indicata. Le due lingue sono obbligatorie. */
export function defineEmailTemplate<Data>(versions: Localized<(data: Data) => EmailContent>) {
  return (locale: LocaleCode, data: Data): RenderedEmail => {
    const { subject, blocks } = versions[locale](data)
    return {
      subject,
      html: [
        '<!doctype html>',
        `<html lang="${locale}">`,
        `<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>`,
        '<body>',
        ...blocks.map(blockToHtml),
        '</body>',
        '</html>',
      ].join('\n'),
      text: `${blocks.map(blockToText).join('\n\n')}\n`,
    }
  }
}
