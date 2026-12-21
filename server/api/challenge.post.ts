/** Challenge ALTCHA e token del form, chiesti dal browser quando si inizia a compilare. */
import { z } from 'zod'
import { limits } from '#site-server'
import { defineProtectedHandler } from '../utils/abuse/protected-handler'

const requestSchema = z.strictObject({ purpose: z.enum(limits.altcha.purposes) })

export default defineProtectedHandler({
  purpose: 'challenge',
  async handler({ guard, readJson }) {
    const { purpose } = await readJson(requestSchema)
    return guard.issueChallenge(purpose)
  },
})
