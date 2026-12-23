/**
 * Comando di `yarn preview`, con ciò che un progetto aggiunge in scripts/preview-setup.ts senza
 * modificare package.json. Per i test e2e c'è test/e2e/project-setup.ts.
 */
import { localUrl, type ports } from './e2e-ports.ts'

export interface PreviewSetup {
  /**
   * Variabili in più per il Worker locale. `url` è il suo indirizzo, che cambia con WRANGLER_PORT.
   * Un valore fisso sta meglio in `vars` di wrangler.jsonc, e un segreto in `.dev.vars`: qui
   * comparirebbe tra gli argomenti del processo.
   */
  vars?: (urls: { url: string }) => Partial<Record<string, string>>
}

export const definePreviewSetup = (setup: PreviewSetup): PreviewSetup => setup

type PreviewPorts = Pick<typeof ports, 'main' | 'mainInspector' | 'mailpitHttp'>

/** Argomenti di Wrangler. Quelli scritti dopo `yarn preview` vanno in fondo, come prima. */
export function previewArgs(
  setup: PreviewSetup,
  { main, mainInspector, mailpitHttp }: PreviewPorts,
  extraArgs: readonly string[] = [],
): string[] {
  const vars = {
    ...setup.vars?.({ url: `http://localhost:${main}` }),
    // Quelle della base vincono, così un progetto non le può alterare per sbaglio
    MAILPIT_URL: localUrl(mailpitHttp),
  }
  return [
    ...['dev', '--env=', '--port', String(main), '--inspector-port', String(mainInspector)],
    ...Object.entries(vars).flatMap(([name, value]) =>
      value === undefined ? [] : ['--var', `${name}:${value}`],
    ),
    ...extraArgs,
  ]
}
