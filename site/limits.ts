/**
 * Tutti i limiti del progetto, in un unico punto. Significato e consigli: docs/ANTI-ABUSO.md.
 * Accanto a ogni valore c'è il motivo del default. Le modifiche valgono dal deploy successivo.
 */
import { defineLimits } from '../shared/site/limits-schema.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const KIB = 1024

export const limits = defineLimits({
  /** Livello 0: controlli sulla richiesta, prima di leggerne il contenuto */
  request: {
    // Chi non è elencato sotto accetta solo JSON piccolo e solo dalle nostre pagine
    defaults: { contentTypes: ['application/json'], maxBodyBytes: 16 * KIB },
    endpoints: {
      // 5000 caratteri di messaggio (fino a 4 byte l'uno in UTF-8) + soluzione ALTCHA
      '/api/contact': { contentTypes: ['application/json'], maxBodyBytes: 24 * KIB },
      // Contiene solo il nome dello scopo
      '/api/challenge': { contentTypes: ['application/json'], maxBodyBytes: 1 * KIB },
      // Categorie scelte, versione e date: meno di 1 KB, con margine per nuove categorie
      '/api/consent': { contentTypes: ['application/json'], maxBodyBytes: 4 * KIB },
    },
  },

  /**
   * Livello 2: raffiche per IP. Una persona non arriva a 20 richieste al minuto sullo stesso endpoint.
   * Deve coincidere con `ratelimits` in wrangler.jsonc (lo controlla yarn lint).
   */
  burst: { limit: 20, periodSeconds: 60 },

  /** Livello 3: archivio delle quote (Durable Object) */
  quotaStore: {
    // Oltre 1 secondo l'endpoint risponde 503 invece di far aspettare
    timeoutMs: 1000,
    // Contatori (IP ed email solo cifrati) conservati nella UE. In locale non è supportata e si salta
    jurisdiction: 'eu',
    // Alternativa se la giurisdizione non fosse disponibile: jurisdiction: null, locationHint: 'weur'
    locationHint: null,
  },

  quotas: {
    // Chi sbaglia può riprovare subito; chi insiste aspetta 10 minuti
    contactPerIp: {
      windows: [
        { limit: 3, seconds: 10 * MINUTE },
        { limit: 10, seconds: DAY },
      ],
    },
    // Evita che lo stesso indirizzo venga usato da molti IP diversi
    contactPerSender: { windows: [{ limit: 3, seconds: DAY }] },
    // Il rischio maggiore: email a terzi dal nostro dominio. Mai più di una al giorno
    autoReplyPerRecipient: { windows: [{ limit: 1, seconds: DAY }] },
    // Una challenge a ogni apertura del form, con margine per uffici che condividono l'IP
    challengePerIp: { windows: [{ limit: 30, seconds: 10 * MINUTE }] },
    // --- Quote del progetto: aggiungile da qui in poi ---
  },

  /** Blocchi temporanei dopo troppi fallimenti: la base non ne usa, sono pronti per i progetti */
  lockouts: {},

  email: {
    // Il piano gratuito di Brevo ne permette 300 al giorno: 50 restano di margine
    dailyCap: 250,
    ceilings: {
      // Email di sicurezza e autenticazione: mai bloccate dalle altre classi
      security: 250,
      // Notifica del form. Se il progetto invia email di sicurezza, abbassala per riservare spazio
      notification: 250,
      // La meno importante si ferma per prima
      autoReply: 150,
    },
    // Oltre questo tempo il visitatore vede l'errore con i contatti diretti
    timeoutMs: 8000,
  },

  /** Livello 4: proof-of-work. Il lavoro sul server è costante, cresce solo quello del dispositivo */
  altcha: {
    // Un progetto aggiunge qui i suoi, es. 'register', 'login'
    purposes: ['contact'],
    // Tempo per scrivere un messaggio; se scade, il form ne chiede un'altra da solo. Più è breve, meno
    // vale raccogliere soluzioni in anticipo
    ttlSeconds: 10 * MINUTE,
    // Rende lento ogni tentativo del dispositivo. Il Worker ne calcola uno solo per richiesta: tenerlo
    // basso conta, perché il piano gratuito concede 10 ms di CPU
    cost: 5000,
    levels: [
      // Normale: meno di 1 secondo su un computer recente
      { min: 300, max: 600 },
      // Traffico sospetto
      { min: 900, max: 1500 },
      // Tetto massimo: oltre, i telefoni lenti resterebbero esclusi
      { min: 2000, max: 3000 },
    ],
    // Oltre ogni soglia di challenge chieste si passa al livello successivo
    escalation: {
      // Una persona ne chiede una o due; un ufficio che condivide l'IP resta di solito sotto 5
      perIp: [5, 15],
      // Più di 6 aperture del form al minuto, da tutto il mondo, sono anomale per un sito piccolo
      perPurpose: { windowSeconds: 10 * MINUTE, thresholds: [60, 300] },
    },
  },

  /** Livello 5: tempi del form */
  form: {
    // Nessuno compila nome, email e messaggio in meno di 3 secondi
    minSeconds: 3,
    // Chi lascia la pagina aperta può ancora inviare entro 2 ore
    tokenTtlSeconds: 2 * HOUR,
  },

  /** Livello 6: contenuto */
  content: {
    // Basta per nome e ragione sociale, non per un testo pubblicitario
    nameMaxLength: 100,
    // Massimo previsto dagli standard per un indirizzo
    emailMaxLength: 254,
    // Circa due pagine: oltre, conviene un'email con allegati
    messageMaxLength: 5000,
    // Chi scrive può citare il proprio sito e un paio di esempi. Oltre, un errore invita a toglierli
    maxLinks: 3,
    // Nessuna persona ne mette 10: è spam, scartato senza avvisare
    spamLinks: 10,
  },
  emailDomain: {
    checkMx: true,
    // Un solo resolver fisso: riceve soltanto il dominio, mai l'indirizzo completo
    resolverUrl: 'https://cloudflare-dns.com/dns-query',
    // Il DNS risponde di solito molto prima. Oltre, l'indirizzo si accetta senza controllo
    timeoutMs: 1500,
    // true = rifiuta gli indirizzi usa e getta (elenco open source disposable-email-domains-js)
    blockDisposable: false,
    // Domini da rifiutare sempre, es. ['spam.example']
    blockedDomains: [],
  },
})
