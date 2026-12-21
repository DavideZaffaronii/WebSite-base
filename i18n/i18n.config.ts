/** Formati di data e numero, usati con `d()` e `n()`. In italiano le date sono GG/MM/AAAA. */
export default defineI18nConfig(() => ({
  datetimeFormats: {
    it: { short: { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' } },
    // Mese per esteso: 03/04 in inglese sarebbe ambiguo
    en: { short: { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' } },
  },
  numberFormats: {
    it: { currency: { style: 'currency', currency: 'EUR' } },
    en: { currency: { style: 'currency', currency: 'EUR' } },
  },
}))
