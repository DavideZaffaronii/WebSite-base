import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  invalidProjectVars,
  loadedVars,
  requiredProjectVars,
} from '../../../scripts/lib/project-env.ts'

const schemas = {
  PROVA_SECRET: z.string().min(32),
  PROVA_FACOLTATIVA: z.string().min(5).optional(),
  PROVA_CON_DEFAULT: z.string().default('x'),
}
const valid = { PROVA_SECRET: 'valore-finto-'.repeat(3) }

describe('variabili di site/env.ts', () => {
  it('sono obbligatorie quelle che lo schema non ammette assenti', () => {
    expect(requiredProjectVars(schemas)).toEqual(['PROVA_SECRET'])
    expect(requiredProjectVars({})).toEqual([])
  })

  it('indica i nomi mancanti o non validi', () => {
    expect(invalidProjectVars(schemas, valid)).toEqual([])
    expect(invalidProjectVars(schemas, { PROVA_SECRET: '' })).toEqual(['PROVA_SECRET'])
    expect(invalidProjectVars(schemas, { ...valid, PROVA_FACOLTATIVA: 'abc' })).toEqual([
      'PROVA_FACOLTATIVA',
    ])
  })
})

describe('variabili che il Worker locale riceve', () => {
  const config = { vars: { APP_ENV: 'development' }, secrets: { required: ['PROVA_SECRET'] } }

  it('da .dev.vars solo quelle dichiarate in wrangler.jsonc, come fa Wrangler', () => {
    const devVars = { ...valid, APP_ENV: 'altro', NON_DICHIARATA: 'x' }
    expect(loadedVars(config, devVars, {})).toEqual({ ...valid, APP_ENV: 'altro' })
  })

  it('quelle da riga di comando sempre, e vincono', () => {
    expect(loadedVars(config, valid, { PROVA_SECRET: 'y', TEST_URL: 'z' })).toEqual({
      APP_ENV: 'development',
      PROVA_SECRET: 'y',
      TEST_URL: 'z',
    })
  })
})
