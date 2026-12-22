/** Cosa fa `yarn deploy`, deciso senza eseguire nulla: così si prova senza pubblicare. */

const DEFAULT_ENV = 'production'

/** Fa saltare i controlli del build: non deve esistere quando si pubblica, qualunque valore abbia */
const BYPASS = 'ALLOW_EXAMPLE_DATA'

export type DeployPlan =
  { ok: false; message: string } | { ok: true; steps: [command: string, ...args: string[]][] }

const refuse = (message: string): DeployPlan => ({ ok: false, message })

/**
 * Passi da eseguire, oppure il motivo del rifiuto. Il controllo sulla variabile viene per primo e
 * vale per ogni ambiente: anche l'anteprima è su Internet, invia email vere e raccoglie i dati di chi
 * scrive, quindi le servono dati aziendali e pagine legali veri.
 */
export function planDeploy(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  environments: readonly string[],
): DeployPlan {
  if (env[BYPASS]) {
    return refuse(
      `${BYPASS} è impostata in questa shell: non pubblico nulla.\n` +
        'Quella variabile fa saltare i controlli del build (dati di esempio, pagine legali, ' +
        'dominio delle immagini) e serve solo a provare il template in locale.\n' +
        `Toglila e riprova:  unset ${BYPASS}`,
    )
  }
  const usage = `Uso: yarn deploy [--env <${environments.join('|')}>]`
  const [first, ...rest] = args
  let target = DEFAULT_ENV
  if (first === '--env' && rest.length === 1) target = rest[0]!
  else if (first?.startsWith('--env=') && rest.length === 0) target = first.slice('--env='.length)
  else if (args.length > 0) return refuse(`Argomenti non riconosciuti: ${args.join(' ')}\n${usage}`)

  if (!environments.includes(target)) {
    return refuse(
      `L'ambiente "${target}" non è in wrangler.jsonc. Ambienti: ${environments.join(', ')}\n${usage}`,
    )
  }
  return {
    ok: true,
    steps: [
      ['yarn', 'build'],
      // Sempre con --env: senza, Wrangler pubblicherebbe la configurazione locale di primo livello
      ['wrangler', 'deploy', '--env', target],
    ],
  }
}
