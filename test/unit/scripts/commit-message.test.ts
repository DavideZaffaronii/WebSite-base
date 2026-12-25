import { describe, expect, it } from 'vitest'
import { isAcceptedMessage } from '../../../scripts/lib/commit-message.ts'

describe('messaggio di commit', () => {
  it.each([
    'feat: add contact form',
    'fix(abuse): count the body as it is read',
    'refactor!: drop the old endpoint',
    'docs: explain the limits\n\nIl resto del messaggio è libero.',
  ])('accetta i Conventional Commits: %s', (message) => {
    expect(isAcceptedMessage(message)).toBe(true)
  })

  it.each([
    "Merge branch 'main' into feature",
    "Merge remote-tracking branch 'base/main'",
    'Revert "feat: add contact form"',
    'Reapply "feat: add contact form"',
    'fixup! feat: add contact form',
    'squash! feat: add contact form',
    'amend! feat: add contact form',
  ])('accetta quelli che git scrive da solo: %s', (message) => {
    expect(isAcceptedMessage(message)).toBe(true)
  })

  it.each([
    '',
    'wip',
    'Feat: add contact form',
    'feat:add contact form',
    'feat: ',
    'feature: add contact form',
    // Cominciano come un messaggio di git, ma li ha scritti una persona
    'Mergeable contact form',
    'Merged the two forms',
    'Merge',
    'Reverted the last change',
    'Revert the last change',
    'fixup!',
    'squash!contact form',
    'una riga libera\nfeat: add contact form',
  ])('rifiuta: %s', (message) => {
    expect(isAcceptedMessage(message)).toBe(false)
  })
})
