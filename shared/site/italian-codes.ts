/** Controllo formale di partita IVA e codice fiscale (cifra e carattere di controllo). */

export function isValidPartitaIva(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^0{11}$/.test(value)) return false
  const digits = [...value].map(Number)
  const sum = digits.slice(0, 10).reduce((total, digit, index) => {
    if (index % 2 === 0) return total + digit
    const doubled = digit * 2
    return total + (doubled > 9 ? doubled - 9 : doubled)
  }, 0)
  return (10 - (sum % 10)) % 10 === digits[10]
}

const ODD_VALUES: Record<string, number> = Object.fromEntries(
  [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((char, index) => {
    const byPosition = [
      1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23,
    ]
    // Le cifre 0-9 valgono come le lettere A-J
    return [char, byPosition[index < 10 ? index : index - 10]!]
  }),
)

/** Codice fiscale di 16 caratteri di una persona fisica (compresi i casi di omocodia). */
export function isValidPersonalCodiceFiscale(value: string): boolean {
  if (!/^[A-Z]{6}[\dLMNP-V]{2}[ABCDEHLMPRST][\dLMNP-V]{2}[A-Z][\dLMNP-V]{3}[A-Z]$/.test(value)) {
    return false
  }
  const sum = [...value.slice(0, 15)].reduce((total, char, index) => {
    if (index % 2 === 0) return total + ODD_VALUES[char]!
    return total + (/\d/.test(char) ? Number(char) : char.charCodeAt(0) - 65)
  }, 0)
  return String.fromCharCode(65 + (sum % 26)) === value[15]
}
