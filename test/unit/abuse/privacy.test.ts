import { describe, expect, it, vi } from 'vitest'
import { hmac, verifyHmac } from '../../../server/utils/abuse/hmac.ts'
import { hashForLog } from '../../../server/utils/abuse/log.ts'
import { subjectName } from '../../../server/utils/abuse/quota-store.ts'
import { emailLimitKey, normalizeEmail } from '../../../shared/email-address.ts'

const SECRET = 'segreto-di-prova'
const IP = '203.0.113.7'
const EVENING = Date.UTC(2026, 11, 21, 23, 59, 59)
const NEXT_DAY = EVENING + 2000

describe('impronte per i log', () => {
  it('sono stabili nel giorno, cambiano ogni giorno e non contengono l’IP', async () => {
    const hash = await hashForLog(SECRET, IP, EVENING)
    expect(hash).toMatch(/^[0-9a-f]{16}$/)
    expect(await hashForLog(SECRET, IP, EVENING - 3_600_000)).toBe(hash)
    expect(await hashForLog(SECRET, IP, NEXT_DAY)).not.toBe(hash)
    expect(await hashForLog('altro-segreto', IP, EVENING)).not.toBe(hash)
  })
})

describe('nomi dei contatori', () => {
  it('non dipendono dalla data: le quote non si azzerano a mezzanotte', async () => {
    vi.useFakeTimers({ now: EVENING, toFake: ['Date'] })
    try {
      const before = await subjectName(SECRET, { ip: IP })
      vi.setSystemTime(NEXT_DAY)
      expect(await subjectName(SECRET, { ip: IP })).toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('la stessa casella ha un solo contatore', async () => {
    const expected = await subjectName(SECRET, { email: 'a@x.it' })
    expect(await subjectName(SECRET, { email: 'A+1@x.it' })).toBe(expected)
  })

  it('separano i tipi di soggetto e nascondono i valori', async () => {
    const names = await Promise.all([
      subjectName(SECRET, { ip: 'x' }),
      subjectName(SECRET, { email: 'x' }),
      subjectName(SECRET, { key: 'x' }),
    ])
    expect(new Set(names).size).toBe(3)
    expect(names.every((name) => /^[0-9a-f]{64}$/.test(name))).toBe(true)
  })
})

describe('indirizzi email', () => {
  it('maiuscole, forme Unicode e alias +tag contano come un solo indirizzo', () => {
    for (const email of ['A@x.it', 'a@x.it', 'a+1@x.it', ' a+b+c@X.it ', 'ａ@x.it']) {
      expect(emailLimitKey(email)).toBe('a@x.it')
    }
    expect(emailLimitKey('b@x.it')).not.toBe('a@x.it')
    expect(emailLimitKey('+a@x.it')).toBe('+a@x.it')
  })

  it('in Gmail i punti non contano: stessa casella, stesso limite', () => {
    for (const email of [
      ...['annarossi@gmail.com', 'anna.rossi@gmail.com', 'a.n.n.a.rossi@gmail.com'],
      ...['Anna.Rossi+news@Gmail.com', 'annarossi@googlemail.com', 'anna.rossi.+x@googlemail.com'],
    ]) {
      expect(emailLimitKey(email), email).toBe('annarossi@gmail.com')
    }
    expect(emailLimitKey('annarosso@gmail.com')).not.toBe('annarossi@gmail.com')
  })

  it('altrove i punti distinguono persone diverse e restano', () => {
    // Anche i domini gestiti da Google ma di un'azienda, e quelli che somigliano a gmail.com
    for (const domain of ['x.it', 'outlook.com', 'mail.gmail.com', 'gmail.com.it', 'gmail.it']) {
      expect(emailLimitKey(`anna.rossi@${domain}`)).toBe(`anna.rossi@${domain}`)
    }
  })

  it('la chiave del limite non cambia l’indirizzo a cui si scrive', () => {
    expect(normalizeEmail('Anna.Rossi+news@Gmail.com')).toBe('anna.rossi+news@gmail.com')
  })
})

describe('HMAC', () => {
  it('verifica solo firma, testo e scopo esatti', async () => {
    const signature = await hmac(SECRET, 'scopo', 'testo')
    expect(await verifyHmac(SECRET, 'scopo', 'testo', signature)).toBe(true)
    expect(await verifyHmac(SECRET, 'altro', 'testo', signature)).toBe(false)
    expect(await verifyHmac(SECRET, 'scopo', 'testo2', signature)).toBe(false)
    expect(await verifyHmac(SECRET, 'scopo', 'testo', '')).toBe(false)
    await expect(hmac('', 'scopo', 'testo')).rejects.toThrow()
  })
})
