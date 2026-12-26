/**
 * Domini su cui chiunque può pubblicare un file. Dove la CSP lascia eseguire codice valgono come un
 * jolly: chi riesce a mettere un `<script src>` in una pagina ci carica prima il proprio, e il browser lo
 * esegue. L'elenco è corto di proposito: copre gli indirizzi che le guide dei servizi propongono più
 * spesso, non tutti quelli possibili. Un dominio vale con tutti i suoi sottodomini.
 *
 * Non c'è un'eccezione da dichiarare: la soluzione è servire il file dal proprio sito
 * (docs/COOKIE.md, "Un dominio su cui pubblica chiunque").
 */
const SHARED_DOMAINS = [
  // --- CDN di pacchetti npm e di repository: basta pubblicare un pacchetto ---
  // Ogni pacchetto npm e ogni repository di GitHub. `esm.run` è un suo secondo nome
  'jsdelivr.net',
  'esm.run',
  // Ogni pacchetto npm
  'unpkg.com',
  'esm.sh',
  'jspm.dev',
  'jspm.io',
  'skypack.dev',
  // Ogni repository di GitHub, GitLab e Bitbucket
  'statically.io',
  'githack.com',
  // Librerie scelte da loro, ma in ogni versione: quelle vecchie di Angular eseguono codice scritto
  // negli attributi HTML, ed è il modo più noto per aggirare una CSP che ammette questi due domini
  'cdnjs.cloudflare.com',
  'ajax.googleapis.com',

  // --- Contenuti grezzi dei repository ---
  // raw., gist. e gli allegati di GitHub
  'githubusercontent.com',
  // `/-/raw/` di ogni progetto
  'gitlab.com',

  // --- Hosting gratuito di pagine e piccole app: basta un account ---
  'github.io',
  'gitlab.io',
  // Cloudflare. Il proprio sito, anche in anteprima su workers.dev, è già in 'self'
  'pages.dev',
  'workers.dev',
  'vercel.app',
  'netlify.app',
  // Firebase Hosting, con i suoi due nomi
  'web.app',
  'firebaseapp.com',
  'surge.sh',
  'herokuapp.com',
  'onrender.com',

  // --- Archivi di file: un bucket è di chi lo crea ---
  // R2, con l'indirizzo pubblico di prova. Quello del proprio dominio non è qui
  'r2.dev',
  'storage.googleapis.com',
  // Il nome precedente di storage.googleapis.com: gli stessi bucket
  'commondatastorage.googleapis.com',
  'firebasestorage.googleapis.com',
  // Azure: i file, e gli stessi file come sito statico
  'blob.core.windows.net',
  'web.core.windows.net',
  'digitaloceanspaces.com',
  'backblazeb2.com',
]

/** Amazon S3 mette la regione in mezzo al nome: `s3.amazonaws.com`, `nome.s3.eu-south-1.amazonaws.com`. In Cina finisce in `.cn` */
const S3_HOST = /(?:^|\.)s3[.-](?:[a-z0-9-]+\.)*amazonaws\.com(?:\.cn)?$/

/** `origin` è già un'origine https:// con il dominio per intero, in minuscolo */
export function isSharedDomain(origin: string): boolean {
  const host = origin.replace(/^https:\/\//, '')
  return (
    S3_HOST.test(host) ||
    SHARED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
  )
}
