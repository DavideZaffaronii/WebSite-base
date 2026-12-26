import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  describePublishedPlaceholders,
  enforcePublishedPlaceholders,
  findPublishedPlaceholders,
} from '../../../modules/site/placeholders.ts'

describe('segnaposto dei testi legali nel risultato del build', () => {
  let output: string
  const write = (file: string, content: string) => {
    mkdirSync(join(output, file, '..'), { recursive: true })
    writeFileSync(join(output, file), content)
  }
  beforeEach(() => {
    output = join(mkdtempSync(join(tmpdir(), 'segnaposto-')), '.output')
    write(
      'public/it.html',
      '<h1>Azienda</h1><p>Nessun segnaposto: [vedi] e DA COMPLETARE a voce</p>',
    )
    write('server/index.mjs', 'export default {}')
  })
  afterEach(() => rmSync(join(output, '..'), { recursive: true, force: true }))

  it('li trova in una pagina statica, nel pacchetto del Worker e in ogni altro file pubblicato', () => {
    write(
      'public/it/privacy.html',
      '<p>Aggiornata il [DA COMPLETARE: data]</p><p>[DA COMPLETARE: data]</p>',
    )
    write('public/en/privacy.html', '<p>Updated on [DA COMPLETARE: data]</p>')
    // Come lo scrive il compilatore: dentro una stringa, tra altri caratteri
    write(
      'server/chunks/build/privacy.mjs',
      '_push(`<p>${a("[DA VERIFICARE: validità del DPF]")}</p>`)',
    )
    write('public/_nuxt/Bx1.js', 'const t={note:"Dati [DA VERIFICARE] prima di pubblicare"}')
    expect(findPublishedPlaceholders(output)).toEqual([
      {
        text: '[DA COMPLETARE: data]',
        files: ['public/en/privacy.html', 'public/it/privacy.html'],
      },
      { text: '[DA VERIFICARE: validità del DPF]', files: ['server/chunks/build/privacy.mjs'] },
      { text: '[DA VERIFICARE]', files: ['public/_nuxt/Bx1.js'] },
    ])
  })

  it('li trova anche andati a capo o con altri spazi, come li lascia chi impagina un testo', () => {
    // Un file di public/ va online com'è: l'a capo di un editor resta dentro il segnaposto
    write('public/condizioni.html', '<p>Foro competente: [DA\nCOMPLETARE: città]</p>')
    write('public/en/terms.html', '<p>[DA\r\n   COMPLETARE: città] [DA  VERIFICARE: durata]</p>')
    // Lo spazio che non va a capo, di chi incolla da un documento
    write('public/note.txt', 'Sede: [DA\u00a0COMPLETARE: indirizzo]')
    expect(findPublishedPlaceholders(output)).toEqual([
      {
        text: '[DA COMPLETARE: città]',
        files: ['public/condizioni.html', 'public/en/terms.html'],
      },
      { text: '[DA COMPLETARE: indirizzo]', files: ['public/note.txt'] },
      { text: '[DA VERIFICARE: durata]', files: ['public/en/terms.html'] },
    ])
    // Sulla riga del messaggio sta tutto il segnaposto, senza l'a capo
    expect(describePublishedPlaceholders(findPublishedPlaceholders(output))).toContain(
      '    [DA COMPLETARE: città] in public/condizioni.html e in altri 1\n',
    )
    // Attaccato a un'altra parola non è un segnaposto
    write('public/altro.txt', '[DACOMPLETARE] [DA COMPLETAREMO]')
    expect(findPublishedPlaceholders(output)).toHaveLength(3)
  })

  it('non guarda le mappe del codice, che ripetono i commenti dei sorgenti e non si pubblicano', () => {
    write('server/index.mjs.map', '{"sourcesContent":["// [DA COMPLETARE: più tardi]"]}')
    expect(findPublishedPlaceholders(output)).toEqual([])
    expect(describePublishedPlaceholders([])).toBeNull()
  })

  it('dice quali sono, dove sono e come cercarli nei sorgenti', () => {
    write('public/it/cookie.html', '[DA COMPLETARE: fornitore] [DA COMPLETARE: durata]')
    write('public/en/cookies.html', '[DA COMPLETARE: fornitore]')
    const problem = describePublishedPlaceholders(findPublishedPlaceholders(output))
    expect(problem).toContain('[DA COMPLETARE: durata] in public/it/cookie.html\n')
    expect(problem).toContain('[DA COMPLETARE: fornitore] in public/en/cookies.html e in altri 1\n')
    expect(problem).toContain('docs/legal-templates/README.md')
    expect(problem).toContain("git grep -n -F '[DA '")
    // Con molti ne elenca una parte
    const many = Array.from({ length: 14 }, (_, index) => ({
      text: `[DA COMPLETARE: ${index}]`,
      files: ['a'],
    }))
    expect(describePublishedPlaceholders(many)).toContain('… e altri 4\n')
  })

  it('ferma il build e cancella il risultato: nessuno deve poterlo pubblicare', () => {
    write('public/it/privacy.html', '[DA COMPLETARE: data]')
    const warn = vi.fn()
    expect(() => enforcePublishedPlaceholders({ outputDir: output, allow: false, warn })).toThrow(
      /Build bloccato, il sito non è pubblicabile:\n {2}- nel sito ci sono ancora segnaposto[^]*\[DA COMPLETARE: data\] in public\/it\/privacy\.html/,
    )
    expect(existsSync(output)).toBe(false)
    expect(warn).not.toHaveBeenCalled()
  })

  it('con ALLOW_EXAMPLE_DATA avvisa soltanto, come per gli altri dati di esempio', () => {
    write('public/it/privacy.html', '[DA COMPLETARE: data]')
    const warn = vi.fn()
    enforcePublishedPlaceholders({ outputDir: output, allow: true, warn })
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('[DA COMPLETARE: data]'))
    expect(existsSync(join(output, 'public/it/privacy.html'))).toBe(true)
  })

  it('senza segnaposto non fa nulla', () => {
    const warn = vi.fn()
    enforcePublishedPlaceholders({ outputDir: output, allow: false, warn })
    expect(warn).not.toHaveBeenCalled()
    expect(existsSync(join(output, 'server/index.mjs'))).toBe(true)
  })
})
