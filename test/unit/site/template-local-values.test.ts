/**
 * I valori del template rimasti in un sito li fermano `yarn lint` e `yarn build`, ma solo in produzione e
 * in anteprima. Questo test copre ciò che resta: il blocco locale di wrangler.jsonc
 * (docs/NUOVO-SITO.md, passo 2).
 */
import { expect, it } from 'vitest'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import { findLeftovers, LOCAL_ENV } from '../../../scripts/lib/template-values.ts'
import { site } from '../../../site/site.ts'
import { templates } from '../../../site/template.ts'

const local = readWranglerConfigs()[LOCAL_ENV]!

it('un sito nato dal template non ne tiene i valori nel blocco locale', () => {
  expect(findLeftovers(local, site.workerName, templates)).toEqual([])
})

it('un template dichiara in site/template.ts anche i valori del blocco locale', () => {
  // In un sito non c'è nulla da dichiarare: l'elenco è quello del template da cui nasce
  const own = templates.find(({ workerName }) => workerName === site.workerName)
  const declared = own?.examples ?? {}
  const used = {
    name: [local.name],
    namespace_id: local.ratelimits.map(({ namespace_id }) => namespace_id),
    bucket_name: local.r2_buckets.map(({ bucket_name }) => bucket_name),
  }
  const missing = Object.entries(used).flatMap(([key, values]) =>
    values.filter((value) => !declared[key]?.includes(value!)).map((value) => `${key}: ${value}`),
  )
  expect(own ? missing : []).toEqual([])
})

it('ogni valore rimasto rimanda a un passo che ne parla', () => {
  // "Passi del progetto" di docs/DEPLOY.md, il rimando di chi non dice altro, qui descrive la verifica
  // delle pagine statiche: chi ci arrivasse per un dominio rimasto non troverebbe cosa fare
  for (const { examples } of templates) {
    const left = Object.fromEntries(
      Object.entries(examples).map(([key, values]) => [key, values[0]]),
    )
    const problems = findLeftovers(left, 'un-altro-sito', templates)
    expect(problems).toHaveLength(Object.keys(examples).length)
    for (const problem of problems) expect(problem).not.toContain('"Passi del progetto"')
  }
})
