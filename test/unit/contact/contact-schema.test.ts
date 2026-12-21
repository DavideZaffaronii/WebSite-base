import { describe, expect, it } from 'vitest'
import { createContactSchema } from '../../../shared/schemas/contact.ts'
import { countLinks, hasOnlyLinks } from '../../../shared/text.ts'
import { limits } from '../../fixtures/site-example/limits.ts'

const schema = createContactSchema(limits.content)
const valid = {
  name: 'Anna Però',
  email: 'anna@posta.test',
  message: 'Buongiorno, vorrei un preventivo.',
}

/** Errore del campo indicato, oppure null se è valido. */
function errorOf(field: string, value: unknown): string | null {
  const result = schema.safeParse({ ...valid, [field]: value })
  if (result.success) return null
  expect(result.error.issues.map(({ path }) => path[0])).toEqual([field])
  return result.error.issues[0]!.message
}
const code = (hex: number) => String.fromCodePoint(hex)

describe('schema del form di contatto', () => {
  it('normalizza i dati validi', () => {
    const decomposed = `  Anna Pero${code(0x300)} `
    expect(
      schema.parse({
        name: decomposed,
        email: ' Anna@Posta.TEST ',
        phone: '02 1234-567',
        message: ' Prima riga\r\nseconda riga ',
      }),
    ).toEqual({
      name: 'Anna Però',
      email: 'anna@posta.test',
      phone: '+39021234567',
      message: 'Prima riga\nseconda riga',
      marketing: false,
    })
  })

  it('richiede nome, email e messaggio', () => {
    for (const field of ['name', 'email', 'message']) {
      expect(errorOf(field, '')).toBe('required')
      expect(errorOf(field, '   ')).toBe('required')
      expect(errorOf(field, undefined)).toBe('required')
      expect(errorOf(field, 42)).toBe('required')
    }
  })

  it('rispetta le lunghezze massime', () => {
    expect(errorOf('name', 'a'.repeat(100))).toBeNull()
    expect(errorOf('name', 'a'.repeat(101))).toBe('too_long')
    expect(errorOf('email', `${'a'.repeat(250)}@x.it`)).toBe('too_long')
    // "ﬃ" è un solo carattere, ma normalizzato ne occupa tre
    expect(errorOf('email', `${'ﬃ'.repeat(100)}@posta.test`)).toBe('too_long')
    expect(errorOf('message', 'a'.repeat(5000))).toBeNull()
    expect(errorOf('message', 'a'.repeat(5001))).toBe('too_long')
  })

  it('rifiuta l’header injection in nome, email e telefono', () => {
    expect(errorOf('name', 'Anna\r\nBcc: vittima@altro.test')).toBe('invalid_characters')
    expect(errorOf('name', 'Anna\n')).toBe('invalid_characters')
    expect(errorOf('email', 'anna@posta.test\r\nBcc: vittima@altro.test')).toBe(
      'invalid_characters',
    )
    expect(errorOf('email', 'anna@posta.test\r\n')).toBe('invalid_characters')
    expect(errorOf('phone', '021234567\r\n')).toBe('invalid_characters')
  })

  it('rifiuta caratteri di controllo e di inversione del testo', () => {
    for (const hex of [0x00, 0x07, 0x1b, 0x7f, 0x85, 0x202e, 0x2066, 0x2028]) {
      expect(errorOf('name', `An${code(hex)}na`), hex.toString(16)).toBe('invalid_characters')
      expect(errorOf('message', `Ciao${code(hex)}a tutti`)).toBe('invalid_characters')
    }
    expect(errorOf('message', 'Elenco:\n\tprimo\n\tsecondo 👩‍👧')).toBeNull()
  })

  it('controlla email e telefono', () => {
    for (const email of [
      'anna',
      'anna@',
      '@posta.test',
      'anna@posta',
      'a b@posta.test',
      'a@b@c.test',
    ]) {
      expect(errorOf('email', email), email).toBe('invalid_email')
    }
    for (const phone of [
      '',
      '+39 02 1234567',
      '0039 333 1234567',
      '333.123.4567',
      '(02) 1234567',
    ]) {
      expect(errorOf('phone', phone), phone).toBeNull()
    }
    for (const phone of ['123', 'chiamami', '+0212345678', '+39 333 123 4567 890 123']) {
      expect(errorOf('phone', phone), phone).toBe('invalid_phone')
    }
  })

  it('limita i link nel messaggio', () => {
    const links = (count: number) =>
      `Ecco i riferimenti: ${Array.from({ length: count }, (_, i) => `https://sito${i}.test`).join(' ')}`
    expect(errorOf('message', links(3))).toBeNull()
    expect(errorOf('message', links(4))).toBe('too_many_links')
    expect(errorOf('message', 'https://sito.test www.altro.test')).toBe('only_links')
  })

  it('il consenso marketing è facoltativo e mai sottinteso', () => {
    expect(schema.parse(valid).marketing).toBe(false)
    expect(schema.parse({ ...valid, marketing: true }).marketing).toBe(true)
    expect(schema.safeParse({ ...valid, marketing: 'on' }).success).toBe(false)
  })

  it('rifiuta campi non previsti', () => {
    expect(schema.safeParse({ ...valid, to: 'altro@x.test' }).success).toBe(false)
  })
})

describe('conteggio dei link', () => {
  it('riconosce anche le forme usate per nasconderli', () => {
    expect(countLinks('HTTP://a.test www.b.test [url=http://c.test]x[/url]')).toBe(4)
    expect(countLinks('ｈｔｔｐｓ：／／ａ．ｔｅｓｔ')).toBe(1)
    expect(countLinks('Costa 3.50 euro, vero? Risposta: sì.')).toBe(0)
    expect(hasOnlyLinks('>>> https://a.test !!!')).toBe(true)
    expect(hasOnlyLinks('Vedi https://a.test')).toBe(false)
    expect(hasOnlyLinks('Ciao')).toBe(false)
  })
})
