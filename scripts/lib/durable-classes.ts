import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const DURABLE_DIR = 'server/durable'

/** Classi Durable Object del progetto: ogni file di server/durable/ con le classi che esporta. */
export function findDurableClasses(rootDir: string): { file: string; className: string }[] {
  const dir = join(rootDir, DURABLE_DIR)
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .sort()
    .flatMap((file) =>
      [...readFileSync(join(dir, file), 'utf8').matchAll(/^export class (\w+)/gm)].map(
        ([, className = '']) => ({ file: join(dir, file), className }),
      ),
    )
}
