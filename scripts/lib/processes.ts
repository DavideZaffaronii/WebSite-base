import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { createConnection } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const running = new Set<ChildProcess>()

/**
 * Tiene traccia di un processo avviato con `detached: true`, per fermarlo con tutto il suo gruppo.
 *
 * Quando finisce, ciò che ha lasciato in esecuzione si ferma subito e non alla fine dei test: finché nel
 * gruppo c'è qualcuno il sistema non riassegna quel numero, dopo sì, e mandare un segnale a un numero
 * vecchio di minuti potrebbe fermare un programma che non c'entra.
 */
export function trackProcess(child: ChildProcess): void {
  running.add(child)
  child.once('exit', () => {
    running.delete(child)
    signalGroup(child, 'SIGKILL')
  })
}

/** Avvia un programma in un gruppo di processi proprio, con l'output in un file di log. */
export function startProcess(command: string, args: string[], logFile: string): ChildProcess {
  const child = spawn(command, args, {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WRANGLER_HIDE_BANNER: 'true',
      WRANGLER_SEND_METRICS: 'false',
      CI: 'true',
    },
  })
  const log = createWriteStream(logFile)
  child.stdout?.pipe(log, { end: false })
  child.stderr?.pipe(log, { end: false })
  child.once('error', (error) => log.write(`${error.message}\n`))
  trackProcess(child)
  return child
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    // Pid negativo: anche i processi figli, es. workerd avviato da Wrangler
    if (child.pid) process.kill(-child.pid, signal)
  } catch {
    // Già terminato
  }
}

/** Ferma tutti i processi avviati, compresi i loro figli. */
export async function stopProcesses(): Promise<void> {
  for (const child of running) signalGroup(child, 'SIGTERM')
  const deadline = Date.now() + 5000
  while (running.size > 0 && Date.now() < deadline) await sleep(50)
  for (const child of running) signalGroup(child, 'SIGKILL')
}

export function isPortBusy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

/** Attende che un indirizzo risponda. Si ferma subito se il processo è terminato. */
export async function waitForUrl(url: string, child: ChildProcess, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null || (!child.pid && !running.has(child)))
      break
    try {
      await fetch(url, { signal: AbortSignal.timeout(2000) })
      return
    } catch {
      await sleep(200)
    }
  }
  throw new Error(`Nessuna risposta da ${url}`)
}
