import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stopProcesses, trackProcess } from '../../../scripts/lib/processes.ts'

afterEach(() => vi.restoreAllMocks())

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Avvia un processo che ne avvia un altro, sordo a SIGTERM, e ne restituisce il PID */
async function startWithChild({ leaderExits }: { leaderExits: boolean }) {
  const deaf = `process.on('SIGTERM', () => {}); console.log(process.pid); setInterval(() => {}, 1000)`
  const leader = `const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(deaf)}], { stdio: ['ignore', 'pipe', 'inherit'] })
    child.stdout.once('data', (pid) => process.stdout.write(pid, () => { ${leaderExits ? 'process.exit()' : ''} }))`
  const child = spawn(process.execPath, ['-e', leader], {
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  trackProcess(child)
  const exited = once(child, 'exit')
  const [pid] = (await once(child.stdout, 'data')) as [Buffer]
  return { leader: child, exited, childPid: Number(pid) }
}

const waitForEnd = async (pid: number) => {
  while (isAlive(pid)) await sleep(20)
}

describe('processi avviati dai test e2e', () => {
  it('quando un processo finisce ferma subito quelli che ha lasciato', async () => {
    const { exited, childPid } = await startWithChild({ leaderExits: true })
    await exited
    await waitForEnd(childPid)
  })

  it('non manda più segnali a un processo finito: il suo numero può essere di un altro programma', async () => {
    const { leader, exited } = await startWithChild({ leaderExits: true })
    await exited
    const kill = vi.spyOn(process, 'kill')
    await stopProcesses()
    expect(kill.mock.calls.filter(([pid]) => Math.abs(pid) === leader.pid)).toEqual([])
  })

  it('alla fine ferma quelli ancora in corso, con tutto ciò che hanno avviato', async () => {
    const { leader, exited, childPid } = await startWithChild({ leaderExits: false })
    await stopProcesses()
    await exited
    expect(leader.signalCode).toBe('SIGTERM')
    await waitForEnd(childPid)
  })
})
