/** Quali messaggi di commit si accettano, deciso senza leggere file: così si prova. */

const CONVENTIONAL =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([\w./-]+\))?!?: \S.*$/

/**
 * Messaggi che git scrive da solo: `Merge branch…`, `Revert "…"`, `Reapply "…"` e quelli di `--fixup` e
 * `--squash`. Con lo spazio e ciò che segue: altrimenti passerebbe anche "Merged the two forms".
 */
const WRITTEN_BY_GIT = /^(?:Merge \S|(?:Revert|Reapply) "|(?:fixup|squash|amend)! \S)/

/** Vale la prima riga: il resto del messaggio è libero. */
export function isAcceptedMessage(message: string): boolean {
  const subject = message.split('\n')[0] ?? ''
  return CONVENTIONAL.test(subject) || WRITTEN_BY_GIT.test(subject)
}
