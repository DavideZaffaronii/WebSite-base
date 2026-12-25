import { describe, expect, it } from 'vitest'
import { companySchema, type CompanyInput } from '../../../shared/site/company-schema.ts'
import {
  isValidPartitaIva,
  isValidPersonalCodiceFiscale,
} from '../../../shared/site/italian-codes.ts'
import { company as example } from '../../fixtures/site-example/company.ts'

const issuesOf = (changes: Partial<CompanyInput>) => {
  const result = companySchema.safeParse({ ...example, ...changes })
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
}

describe('partita IVA', () => {
  it.each(['12345678903', '00743110157'])('accetta %s', (value) => {
    expect(isValidPartitaIva(value)).toBe(true)
  })

  it.each(['12345678901', '1234567890', '1234567890A', '00000000000', ''])(
    'rifiuta "%s"',
    (value) => expect(isValidPartitaIva(value)).toBe(false),
  )
})

describe('codice fiscale di persona fisica', () => {
  it('accetta un codice con carattere di controllo corretto', () => {
    expect(isValidPersonalCodiceFiscale('RSSMRA85T10A562S')).toBe(true)
  })

  it('rifiuta il carattere di controllo sbagliato', () => {
    expect(isValidPersonalCodiceFiscale('RSSMRA85T10A562A')).toBe(false)
  })
})

describe('companySchema', () => {
  it('accetta i dati di esempio', () => {
    expect(issuesOf({})).toEqual([])
  })

  it.each(['SRL', 'SRLS', 'SPA'] as const)(
    '%s: richiede capitale sociale e versamento',
    (forma) => {
      expect(
        issuesOf({
          formaGiuridica: forma,
          capitaleSociale: undefined,
          interamenteVersato: undefined,
        }),
      ).toEqual(['capitaleSociale', 'interamenteVersato'])
    },
  )

  it.each(['SNC', 'SAS'] as const)(
    '%s: il capitale sociale non è richiesto, il REA sì',
    (forma) => {
      expect(
        issuesOf({
          formaGiuridica: forma,
          capitaleSociale: undefined,
          interamenteVersato: undefined,
        }),
      ).toEqual([])
      expect(issuesOf({ formaGiuridica: forma, numeroREA: undefined })).toEqual(['numeroREA'])
    },
  )

  it('libero professionista: niente REA, ma codice fiscale personale', () => {
    const base = {
      formaGiuridica: 'libero professionista',
      numeroREA: undefined,
      ufficioRegistroImprese: undefined,
    } as const
    expect(issuesOf({ ...base, codiceFiscale: 'RSSMRA85T10A562S' })).toEqual([])
    expect(issuesOf(base)).toEqual(['codiceFiscale'])
  })

  it('società: il codice fiscale ha 11 cifre, come una partita IVA o il numero di un ente', () => {
    for (const value of ['00743110157', '97000000000']) {
      expect(issuesOf({ codiceFiscale: value }), value).toEqual([])
    }
    // Quello di una persona, o un numero con la cifra di controllo sbagliata, per una società non vale
    for (const value of ['RSSMRA85T10A562S', '12345678901', '1234567890']) {
      expect(issuesOf({ codiceFiscale: value }), value).toEqual(['codiceFiscale'])
    }
  })

  it('associazione: può non avere partita IVA e PEC', () => {
    expect(
      issuesOf({
        formaGiuridica: 'associazione',
        partitaIva: undefined,
        pec: undefined,
        numeroREA: undefined,
        ufficioRegistroImprese: undefined,
        codiceFiscale: '97000000000',
      }),
    ).toEqual([])
  })

  it.each([
    [{ partitaIva: '12345678901' }, 'partitaIva'],
    [{ email: 'non-valida' }, 'email'],
    [{ pec: undefined }, 'pec'],
    [{ telefono: { e164: '0212345', display: '02 12345' } }, 'telefono.e164'],
    [{ telefono: { e164: '+390212345678', display: '02 9999 9999' } }, 'telefono.display'],
    [{ telefono: { e164: '+390212345678', display: 'Chiamaci' } }, 'telefono.display'],
    [{ telefono: { e164: '+390212345678', display: '5678' } }, 'telefono.display'],
    [{ numeroREA: '1234567' }, 'numeroREA'],
    [{ ragioneSociale: ' ' }, 'ragioneSociale'],
  ] as [Partial<CompanyInput>, string][])('segnala %o', (changes, path) => {
    expect(issuesOf(changes)).toContain(path)
  })

  it.each([
    ['+390212345678', '02 1234 5678'],
    ['+390212345678', '+39 02 1234 5678'],
    ['+390212345678', '0039 02 12345678'],
    ['+393331234567', '333 123 4567'],
    ['+39800123456', '800 123 456'],
    ['+33123456789', '01 23 45 67 89'],
  ])('accetta il telefono %s mostrato come "%s"', (e164, display) => {
    expect(issuesOf({ telefono: { e164, display } })).toEqual([])
  })

  it('rifiuta i campi sconosciuti (refusi)', () => {
    expect(companySchema.safeParse({ ...example, partitaIVA: '12345678903' }).success).toBe(false)
  })
})
