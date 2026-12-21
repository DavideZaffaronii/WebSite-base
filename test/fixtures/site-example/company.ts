import { defineCompany } from '../../../shared/site/company-schema.ts'

export const company = defineCompany({
  isExample: true,
  ragioneSociale: 'Azienda Esempio S.r.l.',
  formaGiuridica: 'SRL',
  partitaIva: '12345678903',
  codiceFiscale: '12345678903',
  sedeLegale: {
    via: 'Via di Esempio 1',
    cap: '20100',
    comune: 'Milano',
    provincia: 'MI',
  },
  ufficioRegistroImprese: 'Milano Monza Brianza Lodi',
  numeroREA: 'MI-0000000',
  capitaleSociale: 10000,
  interamenteVersato: true,
  socioUnico: false,
  inLiquidazione: false,
  pec: 'azienda@pec.azienda.example',
  email: 'info@azienda.example',
  telefono: {
    e164: '+390200000000',
    display: '+39 02 0000 0000',
  },
  titolareTrattamento: {
    nome: 'Azienda Esempio S.r.l.',
    email: 'privacy@azienda.example',
  },
})
