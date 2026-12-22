/** Impostazioni del progetto. Ogni valore è controllato durante il build. */
import { defineSite } from '../shared/site/site-schema.ts'

export const site = defineSite({
  projectName: 'Azienda Esempio',

  /** Nome del Worker su Cloudflare. Se lo cambi, aggiorna anche wrangler.jsonc (yarn lint lo verifica) */
  workerName: 'website-base',

  /** Dominio principale, senza https:// */
  domain: 'www.azienda.example',
  /** Altri domini da cui il sito può inviare richieste ai propri endpoint */
  additionalDomains: [],
  /** Dominio dell'ambiente di anteprima, se lo usi */
  previewDomain: null,
  /**
   * Dominio personalizzato del bucket R2 delle immagini, es. media.azienda.it (docs/IMMAGINI.md).
   * null = immagini servite dal Worker in locale: `yarn build` si blocca finché non è compilato.
   */
  mediaDomain: null,
  /**
   * true = ridimensiona le immagini con Cloudflare Image Transformations invece di usare le varianti
   * già pronte. Quota gratuita mensile limitata: leggi docs/IMMAGINI.md prima di attivarlo.
   */
  imageTransformations: false,

  locales: ['it', 'en'],
  defaultLocale: 'it',

  /**
   * Chi risponde su "/":
   * - 'worker': il Worker rileva la lingua e reindirizza (adatto a siti con pagine SSR)
   * - 'static': un file statico rileva la lingua nel browser; funziona anche se il Worker non risponde
   *   (adatto ai siti tutti prerenderizzati). Differenze in docs/BASE-COMUNE.md
   */
  rootPage: 'static',

  themeColor: '#ffffff',

  /** Aumentala quando cambiano privacy o cookie policy: il consenso viene chiesto di nuovo */
  policyVersion: 1,

  /**
   * Percorsi delle pagine legali. La base non le crea: si costruiscono in ogni progetto partendo da
   * docs/legal-templates/. Finché ne manca una, il build si blocca.
   */
  legalPages: {
    privacy: { it: '/it/privacy', en: '/en/privacy' },
    cookie: { it: '/it/cookie', en: '/en/cookies' },
    legalNotice: { it: '/it/note-legali', en: '/en/legal-notice' },
    accessibility: { it: '/it/accessibilita', en: '/en/accessibility' },
  },

  /** Servizi esterni (analytics, mappe, video…): estendono la CSP. Vedi docs/COOKIE.md */
  thirdPartyServices: [],

  email: {
    /** Mittente fisso, su un sottodominio dedicato e verificato in Brevo */
    sender: { name: 'Azienda Esempio', address: 'noreply@mail.azienda.example' },
    /** Chi riceve i messaggi del form; null = email di site/company.ts */
    contactRecipient: null,
    /** Risposta automatica a chi scrive: leggi docs/ANTI-ABUSO.md prima di attivarla */
    autoReply: false,
  },
})
