import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readAnswerer, readDeclaredCache } from '../../helpers/answerer.ts'

describe('chi risponde a un indirizzo, secondo il build', () => {
  const output = mkdtempSync(join(tmpdir(), 'answerer-'))
  const page = (file: string) => writeFileSync(join(output, 'public', file), '<!doctype html>')
  beforeAll(() => {
    mkdirSync(join(output, 'public/en'), { recursive: true })
    for (const file of ['it.html', 'index.html', 'en/index.html', 'vecchia.html']) page(file)
  })
  afterAll(() => rmSync(output, { recursive: true, force: true }))

  it('senza _redirects: un file se c’è, altrimenti il Worker', () => {
    expect(readAnswerer(output, '/')).toBe('file')
    expect(readAnswerer(output, '/it')).toBe('file')
    expect(readAnswerer(output, '/en')).toBe('file')
    for (const path of ['/it/contatti', '/IT/x', '/vecchia/x', '/i']) {
      expect(readAnswerer(output, path), path).toBe('worker')
    }
  })

  it('una riga di _redirects vince sul file, e vale solo per il suo indirizzo', () => {
    writeFileSync(
      join(output, 'public/_redirects'),
      '# /commento /it\n/vecchia /it 301\n/blog/* /it/notizie/:splat 301\n/p/:id/x /it 302\n\n/a.b /it\n',
    )
    for (const path of ['/vecchia', '/blog/', '/blog/2024/a', '/p/7/x', '/a.b']) {
      expect(readAnswerer(output, path), path).toBe('redirects')
    }
    for (const path of ['/vecchia-2', '/blog', '/p/7/8/x', '/a-b', '/commento']) {
      expect(readAnswerer(output, path), path).toBe('worker')
    }
    expect(readAnswerer(output, '/it')).toBe('file')
  })

  // La sitemap scrive `/it/caff%C3%A8`, il build crea `it/caffè.html`: per Cloudflare sono la stessa pagina
  it('un indirizzo con caratteri codificati è lo stesso file', () => {
    mkdirSync(join(output, 'public/it'), { recursive: true })
    page('it/caffè.html')
    writeFileSync(join(output, 'public/_redirects'), '/it/vecchio-caffè /it/caffè 301\n')
    for (const path of ['/it/caffè', '/it/caff%C3%A8']) {
      expect(readAnswerer(output, path), path).toBe('file')
    }
    for (const path of ['/it/vecchio-caffè', '/it/vecchio-caff%C3%A8']) {
      expect(readAnswerer(output, path), path).toBe('redirects')
    }
    // Una codifica non valida non è il nome di nessun file
    expect(readAnswerer(output, '/it/caff%C3')).toBe('worker')
  })

  it('il Cache-Control dichiarato per un file viene da una regola sua, mai da quella generale', () => {
    writeFileSync(
      join(output, 'public/_headers'),
      [
        '/*\n  X-Prova: 1\n  Cache-Control: immutable',
        '/it/*\n  cache-control: public, max-age=60',
        '/it/prezzi\n  ! cache-control\n  Cache-Control: public, max-age=300',
        '/en\n  X-Robots-Tag: noindex',
      ].join('\n\n'),
    )
    expect(readDeclaredCache(output, '/it/prezzi')).toBe('public, max-age=300')
    expect(readDeclaredCache(output, '/it/altro')).toBe('public, max-age=60')
    for (const path of ['/it', '/en']) expect(readDeclaredCache(output, path)).toBeUndefined()
    expect(readDeclaredCache(output, '/it/caff%C3%A8')).toBe('public, max-age=60')
  })
})
