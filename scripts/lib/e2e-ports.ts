/**
 * Porte dei test e2e, tutte modificabili con variabili d'ambiente (elenco in README.md). Due copie
 * del progetto possono eseguire i test insieme se partono da WRANGLER_PORT, WRANGLER_INSPECTOR_PORT,
 * MAILPIT_* e FAKE_SERVICES_PORT diversi.
 */
function port(name: string, fallback: number): number {
  // Vuota vale come non indicata, come in `${WRANGLER_PORT:-8787}`
  const value = Number(process.env[name] || fallback)
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error(`${name}: serve un numero di porta tra 1024 e 65535`)
  }
  return value
}

const wrangler = port('WRANGLER_PORT', 8787)
const inspector = port('WRANGLER_INSPECTOR_PORT', 9229)

export const ports = {
  /** Build normale, con le email in Mailpit */
  main: wrangler,
  /** Build con test/fixtures/site-variant e finto Brevo */
  variant: port('E2E_VARIANT_PORT', wrangler + 1),
  /** Build normale con la configurazione di produzione */
  production: port('E2E_PRODUCTION_PORT', wrangler + 2),
  mainInspector: inspector,
  variantInspector: port('E2E_VARIANT_INSPECTOR_PORT', inspector + 1),
  productionInspector: port('E2E_PRODUCTION_INSPECTOR_PORT', inspector + 2),
  mailpitHttp: port('MAILPIT_HTTP_PORT', 8025),
  mailpitSmtp: port('MAILPIT_SMTP_PORT', 1025),
  fakeServices: port('FAKE_SERVICES_PORT', 8795),
}

export const localUrl = (value: number) => `http://127.0.0.1:${value}`
