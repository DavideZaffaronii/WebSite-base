/**
 * Homepage segnaposto della base. Come test/e2e/placeholder-pages.spec.ts è un file del progetto: quando
 * la homepage vera prende il posto di questa, il test si adatta o si elimina.
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { company } from '#site-public'
import Home from '~/pages/index.vue'
import { siteText } from '../helpers/texts'

const shown = vi.hoisted(() => ({ company: undefined as unknown }))
mockNuxtImport('useCompany', () => () => shown.company)

/** Il valore scritto accanto a un'etichetta dell'elenco dei dati aziendali */
async function values(data: object) {
  shown.company = data
  const wrapper = await mountSuspended(Home)
  const terms = wrapper.findAll('dt').map((term) => term.text())
  const details = wrapper.findAll('dd').map((detail) => detail.text().replace(/\s+/g, ' '))
  return Object.fromEntries(terms.map((term, index) => [term, details[index]]))
}

describe('homepage segnaposto', () => {
  beforeEach(() => useNuxtApp().$i18n.setLocale('it'))

  it('mostra forma giuridica e ufficio del Registro delle imprese', async () => {
    const shownValues = await values(company)
    expect(shownValues[siteText('company.legalForm')]).toBe(company.formaGiuridica)
    expect(shownValues[siteText('company.registry')]).toBe(company.ufficioRegistroImprese)
    expect(shownValues[siteText('company.name')]).toBe(company.ragioneSociale)
  })

  it('accanto alla ragione sociale scrive socio unico e liquidazione, solo se ricorrono', async () => {
    const name = siteText('company.name')
    const sole = siteText('company.soleShareholder')
    const liquidation = siteText('company.inLiquidation')
    expect((await values({ ...company, socioUnico: true }))[name]).toBe(
      `${company.ragioneSociale} · ${sole}`,
    )
    expect((await values({ ...company, inLiquidazione: true }))[name]).toBe(
      `${company.ragioneSociale} · ${liquidation}`,
    )
    expect((await values({ ...company, socioUnico: true, inLiquidazione: true }))[name]).toBe(
      `${company.ragioneSociale} · ${sole} · ${liquidation}`,
    )
  })

  it('senza iscrizione al Registro delle imprese non ne mostra la riga', async () => {
    const { ufficioRegistroImprese: _, ...professional } = company
    const shownValues = await values({ ...professional, formaGiuridica: 'libero professionista' })
    expect(shownValues).not.toHaveProperty(siteText('company.registry'))
    expect(shownValues[siteText('company.legalForm')]).toBe('libero professionista')
  })
})
