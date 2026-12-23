/**
 * Ogni sito nasce da questo template con gli stessi `namespace_id`: due siti che li tengono, nello stesso
 * account, condividono i contatori delle raffiche. `yarn lint` riconosce solo i numeri della base, in un
 * file che qui non si tocca: quelli del template li riconosce questo test (docs/NUOVO-SITO.md, passo 2).
 */
import { expect, it } from 'vitest'
import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import { site } from '../../../site/site.ts'

const TEMPLATE_WORKER_NAME = 'website-base'
const TEMPLATE_NAMESPACE_IDS = ['349649087', '263415783', '839679719']

it('un sito nato dal template non ne tiene i namespace_id', () => {
  const used = Object.values(readWranglerConfigs()).flatMap(({ ratelimits }) =>
    ratelimits.map(({ namespace_id }) => namespace_id),
  )
  const shared = TEMPLATE_NAMESPACE_IDS.filter((id) => used.includes(id))
  // Nel template ci sono tutti: se cambiano, va aggiornato anche l'elenco qui sopra
  const expected = site.workerName === TEMPLATE_WORKER_NAME ? TEMPLATE_NAMESPACE_IDS : []
  expect(shared, 'wrangler.jsonc: genera numeri nuovi (docs/NUOVO-SITO.md, passo 2)').toEqual(
    expected,
  )
})
