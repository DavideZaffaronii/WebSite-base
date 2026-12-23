import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const directory = '.github/workflows'
const workflows = readdirSync(directory).filter((file) => /\.ya?ml$/.test(file))

describe('workflow di GitHub Actions', () => {
  it('ce n’è almeno uno', () => {
    expect(workflows).toContain('ci.yml')
  })

  it.each(workflows)('%s: niente codice che può cambiare senza un commit', (file) => {
    const lines = readFileSync(`${directory}/${file}`, 'utf8').split('\n')
    const actions = lines.filter((line) => /\buses:/.test(line))
    const images = lines.filter((line) => /^\s*image:/.test(line))

    // SHA completo, con la versione in commento per Dependabot e per chi legge
    expect(actions.filter((line) => !/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line))).toEqual([])
    expect(images.filter((line) => !/@sha256:[0-9a-f]{64} # v[\d.]+$/.test(line))).toEqual([])
  })

  it.each(workflows)('%s: permessi minimi', (file) => {
    const text = readFileSync(`${directory}/${file}`, 'utf8')
    expect(text).toMatch(/^permissions:\n {2}contents: read\n(?! )/m)
    expect(text.replace(/#.*$/gm, '')).not.toContain('pull_request_target')
  })

  it('la CI ha un tempo massimo, con il margine che serve a un progetto con molte route', () => {
    // Senza limite un lavoro bloccato dura 6 ore. Troppo stretto, ferma una derivata lenta ma sana: gli
    // e2e crescono con le sue route `/api/`, provate tutte da test/e2e/api/malformed.spec.ts
    const limits = [
      ...readFileSync(`${directory}/ci.yml`, 'utf8').matchAll(/timeout-minutes: (\d+)/g),
    ]
    expect(limits).toHaveLength(1)
    const minutes = Number(limits[0]![1])
    expect(minutes).toBeGreaterThanOrEqual(45)
    expect(minutes).toBeLessThanOrEqual(60)
  })

  it('la CI non usa segreti: girerebbe anche per le pull request', () => {
    expect(readFileSync(`${directory}/ci.yml`, 'utf8')).not.toMatch(/\bsecrets[.[]/)
  })
})
