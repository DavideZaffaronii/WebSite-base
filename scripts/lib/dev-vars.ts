import { randomBytes } from 'node:crypto'

const VARIABLE = /^([A-Z][A-Z0-9_]*)=(.*)$/

/** Nomi delle variabili di un file `.dev.vars`: mai i valori. */
export function variableNames(content: string): string[] {
  return content.split('\n').flatMap((line) => VARIABLE.exec(line)?.[1] ?? [])
}

/** Riempie con valori casuali le variabili precedute da `# @generate`. */
export function fillGeneratedValues(
  example: string,
  generate: () => string = () => randomBytes(32).toString('base64'),
): string {
  let shouldGenerate = false
  return example
    .split('\n')
    .map((line) => {
      if (line.trim() === '# @generate') {
        shouldGenerate = true
        return line
      }
      const [, name, value] = VARIABLE.exec(line) ?? []
      if (!name) return line
      const result = shouldGenerate && !value ? `${name}=${generate()}` : line
      shouldGenerate = false
      return result
    })
    .join('\n')
}
