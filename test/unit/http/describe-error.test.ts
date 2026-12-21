import { describe, expect, it } from 'vitest'
import { describePath } from '../../../server/utils/http/describe-error.ts'

describe('percorso nei log degli errori', () => {
  it.each([
    ['/', '/'],
    ['/it/note-legali?email=anna@posta.test', '/it/note-legali'],
    ['/api/contact', '/api/contact'],
    ['/it/ordini/A12', '/it/ordini/:x'],
    ['/it/profilo/anna@posta.test/modifica', '/it/profilo/:x/modifica'],
    ['/it/profilo/anna%40posta.test', '/it/profilo/:x'],
    [`/en/reset/${'abcdefgh'.repeat(4)}`, '/en/reset/:x'],
  ])('%s → %s', (url, expected) => {
    expect(describePath(url)).toBe(expected)
  })
})
