/**
 * Ciò che un progetto può aggiungere ai test e2e senza modificare scripts/e2e.ts: variabili dei
 * Worker, finti servizi esterni, preparazione dei dati. Si compila test/e2e/project-setup.ts.
 */
export interface E2eInstance {
  /**
   * `main`: build normale. `variant`: configurazione alternativa. `production`: configurazione di
   * produzione, dove le variabili `TEST_*` non sono ammesse.
   */
  name: 'main' | 'variant' | 'production'
  /** Ambiente di wrangler.jsonc, vuoto per quello locale */
  env: string
}

export interface FakeRequest {
  method: string
  url: URL
  headers: Record<string, string | string[] | undefined>
  body: string
}

export interface FakeReply {
  status: number
  /** Un oggetto viene inviato come JSON, un testo così com'è */
  body: unknown
  headers?: Record<string, string>
}

export interface ApiProbe {
  /** Es. il cookie di una sessione valida, senza cui una route protetta risponde sempre 401 */
  headers?: Record<string, string>
  /**
   * Corpo valido. La prova non lo invia mai così com'è: ne guasta un campo alla volta. Senza, controlla
   * solo il JSON in sé e non i tipi dei campi
   */
  body?: Record<string, unknown>
}

/** Un errore del server che un test del progetto provoca apposta */
export interface ProvokedServerError {
  worker: E2eInstance['name']
  /** Come nella riga `server_error` del log: `:x` al posto delle parti variabili */
  path: string
  /** Nome dell'errore, es. `TypeError` */
  type: string
  /** Quante righe ne escono in un'esecuzione completa */
  count: number
}

export interface E2eSetup {
  /** Variabili in più per ogni Worker. `fakeServices` è l'indirizzo dei finti servizi */
  vars?: (instance: E2eInstance, urls: { fakeServices: string }) => Partial<Record<string, string>>
  /** Risponde al posto di un servizio esterno; null = richiesta non prevista (404) */
  fakeService?: (request: FakeRequest) => FakeReply | null | Promise<FakeReply | null>
  /**
   * Come chiamare una route `/api/` del progetto nella prova delle richieste malformate
   * (test/e2e/api/malformed.spec.ts). Si chiama una volta per route e per Worker; `url` è l'indirizzo
   * del Worker, dove si può aprire una sessione. `null` = nessuna aggiunta. In `production` i Durable
   * Object non funzionano in locale: un accesso che li usa lì non riesce.
   *
   * Per una route che riceve dati, se qui dichiari intestazioni o un corpo la prova pretende che almeno
   * una richiesta arrivi al gestore: una route che risponde solo 401, 403, 404, 405, 413, 415 o 429 la
   * fa fallire, perché vorrebbe dire che la sessione o il segreto dichiarati non valgono. Non in
   * `production`.
   */
  apiProbe?: (
    route: { path: string; method: string },
    instance: Pick<E2eInstance, 'name'> & { url: string },
  ) => ApiProbe | null | Promise<ApiProbe | null>
  /**
   * Gli errori del server non fanno mai parte del funzionamento normale: test/e2e/logs.spec.ts fallisce
   * se nei log ce n'è uno. Fanno eccezione quelli elencati qui, nel numero esatto.
   */
  provokedServerErrors?: readonly ProvokedServerError[]
  /**
   * Eseguita per ogni Worker dopo la creazione dei dati di prova e prima dell'avvio, es. per applicare
   * le migrazioni D1: `wrangler d1 migrations apply … --local --persist-to <persistTo>`
   */
  prepare?: (instance: E2eInstance & { persistTo: string }) => void | Promise<void>
}

export const defineE2eSetup = (setup: E2eSetup): E2eSetup => setup

/** Variabili del Worker: quelle della base vincono, così un progetto non le può alterare per sbaglio. */
export function instanceVars(
  setup: E2eSetup,
  { name, env, vars }: E2eInstance & { vars: Record<string, string> },
  fakeServices: string,
): [name: string, value: string][] {
  const all = { ...setup.vars?.({ name, env }, { fakeServices }), ...vars }
  return Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined)
}
