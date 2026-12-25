import { readWranglerConfigs } from '../../../scripts/lib/read-wrangler.ts'
import { defineTemplates } from '../../../shared/site/template-schema.ts'

/**
 * Come se il progetto avesse ancora i numeri del template da cui è nato: si leggono da wrangler.jsonc,
 * perché ogni progetto ha i suoi. build-block.test.ts prova che il build si ferma.
 */
export const EXAMPLE_TEMPLATE = 'template-di-prova'

export const templates = defineTemplates([
  {
    workerName: EXAMPLE_TEMPLATE,
    examples: {
      namespace_id: Object.values(readWranglerConfigs()).flatMap(({ ratelimits }) =>
        ratelimits.map(({ namespace_id }) => namespace_id),
      ),
    },
  },
])
