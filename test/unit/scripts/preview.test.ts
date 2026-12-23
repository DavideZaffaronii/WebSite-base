import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { definePreviewSetup, previewArgs } from '../../../scripts/lib/preview.ts'

const ports = { main: 8787, mainInspector: 9229, mailpitHttp: 8025 }

describe('yarn preview', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('una porta vuota vale come non indicata, come in `${WRANGLER_PORT:-8787}`', async () => {
    vi.stubEnv('WRANGLER_PORT', '')
    vi.resetModules()
    const { ports: read } = await import('../../../scripts/lib/e2e-ports.ts')
    expect(read.main).toBe(8787)
  })

  it('senza aggiunte avvia la configurazione locale, con Mailpit', () => {
    expect(previewArgs({}, ports).join(' ')).toBe(
      'dev --env= --port 8787 --inspector-port 9229 --var MAILPIT_URL:http://127.0.0.1:8025',
    )
  })

  it('aggiunge le variabili del progetto, che non possono sostituire quelle della base', () => {
    const setup = definePreviewSetup({
      vars: ({ url }) => ({
        PROVA_INDIRIZZO: url,
        PROVA_ASSENTE: undefined,
        MAILPIT_URL: 'https://altro.example',
      }),
    })
    const args = previewArgs(setup, { ...ports, main: 9000 }, ['--ip', '0.0.0.0'])
    expect(args.filter((_, index) => args[index - 1] === '--var').toSorted()).toEqual([
      'MAILPIT_URL:http://127.0.0.1:8025',
      'PROVA_INDIRIZZO:http://localhost:9000',
    ])
    expect(args.slice(-2)).toEqual(['--ip', '0.0.0.0'])
  })

  it('è il comando di package.json: un progetto non deve modificarlo', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(scripts.preview).toBe('node scripts/preview.ts')
  })
})
