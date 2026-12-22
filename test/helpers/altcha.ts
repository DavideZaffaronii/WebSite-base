import { solveChallenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/web/pbkdf2'
import type { Challenge } from 'altcha-lib/types'

/** Risolve la challenge come fa il widget e restituisce il contenuto del campo `altcha`. */
export async function solveAltcha(challenge: Challenge): Promise<string> {
  // Senza il limite di 90 secondi della libreria: a fermare un calcolo bloccato pensa già il test
  const solution = await solveChallenge({ challenge, deriveKey, timeout: 0 })
  if (!solution) throw new Error('Challenge non risolta')
  return btoa(JSON.stringify({ challenge, solution }))
}
