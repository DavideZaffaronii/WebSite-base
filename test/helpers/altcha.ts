import { solveChallenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/web/pbkdf2'
import type { Challenge } from 'altcha-lib/types'

/** Risolve la challenge come fa il widget e restituisce il contenuto del campo `altcha`. */
export async function solveAltcha(challenge: Challenge): Promise<string> {
  const solution = await solveChallenge({ challenge, deriveKey })
  if (!solution) throw new Error('Challenge non risolta')
  return btoa(JSON.stringify({ challenge, solution }))
}
