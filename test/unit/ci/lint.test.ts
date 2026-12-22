import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint()

/** Regole violate da un file con quel contenuto, come le vedrebbe `yarn lint`. */
async function violations(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(`${code}\n`, { filePath })
  return result!.messages.map(({ ruleId, message }) => ruleId ?? message)
}

describe('un solo punto d’uscita per i log', () => {
  it.each([
    ['server/api/prova.post.ts', "console.warn('x')"],
    ['server/utils/prova.ts', "console.error('x')"],
    ['server/utils/prova.ts', "console.log('x')"],
    ['app/composables/useProva.ts', "console.warn('x')"],
    ['app/pages/prova.vue', '<script setup lang="ts">\nconsole.error(\'x\')\n</script>'],
    ['shared/prova.ts', "console.warn('x')"],
  ])('in %s `%s` è un errore di yarn lint', async (filePath, code) => {
    expect(await violations(filePath, code)).toEqual(['no-console'])
  })

  it('un’eccezione si dichiara sulla riga, con il motivo', async () => {
    const code =
      "// eslint-disable-next-line no-console -- motivo dell'eccezione\nconsole.warn('x')"
    expect(await violations('server/utils/prova.ts', code)).toEqual([])
  })

  it.each(['scripts/prova.ts', 'modules/prova/index.ts', 'test/unit/prova.test.ts'])(
    'in %s si scrive sul terminale liberamente',
    async (filePath) => {
      expect(await violations(filePath, "console.log('x')")).toEqual([])
    },
  )
})
