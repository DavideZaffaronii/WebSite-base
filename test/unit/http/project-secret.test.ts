/**
 * Un progetto con un segreto obbligatorio in site/env.ts e il suo valore finto in
 * test/fixtures/project-env.ts. Si ripetono i test della base che costruiscono un ambiente: se uno
 * non usa i valori del progetto fallisce qui, non nella prima repo derivata che dichiara un segreto.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const NAME = 'EXAMPLE_PROJECT_SECRET'

vi.mock('../../../site/env.ts', async (importOriginal) => {
  const { z } = await import('zod')
  const original = await importOriginal<typeof import('../../../site/env.ts')>()
  return {
    ...original,
    projectEnv: { ...original.projectEnv, EXAMPLE_PROJECT_SECRET: z.string().min(32) },
  }
})
vi.mock('../../fixtures/project-env.ts', async (importOriginal) => {
  const { projectTestEnv } = await importOriginal<typeof import('../../fixtures/project-env.ts')>()
  return {
    projectTestEnv: { ...projectTestEnv, EXAMPLE_PROJECT_SECRET: 'valore-finto-'.repeat(3) },
  }
})

describe('con un segreto di progetto obbligatorio', () => {
  it('il segreto è davvero richiesto e il valore finto arriva al Worker', async () => {
    const { parseRuntimeEnv } = await import('../../../server/utils/env.ts')
    const { createTestEnv } = await import('../../helpers/worker.ts')
    expect(parseRuntimeEnv(createTestEnv())).toHaveProperty(NAME, 'valore-finto-'.repeat(3))
    expect(() => parseRuntimeEnv(createTestEnv({ [NAME]: undefined }))).toThrow(NAME)
  })

  // Ogni import registra qui i test di quel file. L'ultimo sostituisce anche `#site-server`
  describe('variabili d’ambiente', () => import('./env.test.ts').then(() => undefined))
  describe('ingresso del Worker', () =>
    import('../worker/worker-entry.test.ts').then(() => undefined))
  describe('endpoint protetti', () =>
    import('../abuse/protected-handler.test.ts').then(() => undefined))
  describe('form di contatto', () =>
    import('../contact/contact-endpoint.test.ts').then(() => undefined))
  describe('registro dei consensi', () =>
    import('../consent/consent-endpoint.test.ts').then(() => undefined))
})

describe('se il valore finto manca o non è valido', () => {
  afterEach(() => vi.resetModules())

  it.each([
    ['manca', {}],
    ['è troppo corto', { [NAME]: 'corto-e-non-valido' }],
  ])(
    '%s: i test si fermano subito, dicendo quale e dove dichiararlo',
    async (_, projectTestEnv) => {
      vi.resetModules()
      vi.doMock('../../fixtures/project-env.ts', () => ({ projectTestEnv }))
      const error = await import('../../helpers/worker.ts').then(
        () => null,
        (cause: unknown) => String(cause),
      )
      expect(error).toContain(NAME)
      expect(error).toContain('test/fixtures/project-env.ts')
      expect(error).not.toContain('corto-e-non-valido')
    },
  )
})
