import { expect, test } from 'claude-code/testing'

import { findPaths, hrefOf, linkify, parseHref } from '../hooks/register'

test('地の文とバッククォートのパスを見つけ、コードブロックとリンクの中は見ない', async () => {
  const text = [
    '- Sources/Login/LoginView.swift:42 を直しました',
    '- `LoginViewModel.swift` も',
    '```swift',
    'let x = Other.swift',
    '```',
    '[a](https://example.com/x.swift)',
  ].join('\n')
  const found = findPaths(text).map(f => `${f.path}|${f.line ?? ''}`)
  expect(found).toEqual(['Sources/Login/LoginView.swift|42', 'LoginViewModel.swift|'])
})

test('実在するパスだけをリンクにする', async () => {
  const cwd = '/repo'
  const exists = new Set(['/repo/Sources/A.swift'])
  const out = linkify('Sources/A.swift:3 と Missing.swift', cwd, exists)
  expect(out.text).toBe('[Sources/A.swift:3](file:///repo/Sources/A.swift#L3) と Missing.swift')
  expect(out.hrefs).toEqual(['file:///repo/Sources/A.swift#L3'])
})

test('リンクからパスと行に戻せる。日本語のフォルダでも', async () => {
  const href = hrefOf('/repo/画面/A.swift', 7)
  expect(parseHref(href)).toEqual({ path: '/repo/画面/A.swift', line: 7 })
})

test('絶対パスもリンクにする', async () => {
  const out = linkify('見て: /tmp/demo/A.swift:2', '/repo', new Set(['/tmp/demo/A.swift']))
  expect(out.hrefs).toEqual(['file:///tmp/demo/A.swift#L2'])
})

test('[ で始まる地の文のパスも見つけ、リンクにする', async () => {
  const text = '[WIP] Sources/A.swift を直した'
  expect(findPaths(text).map(f => f.path)).toEqual(['Sources/A.swift'])
  const out = linkify(text, '/repo', new Set(['/repo/Sources/A.swift']))
  expect(out.text).toBe('[WIP] [Sources/A.swift](file:///repo/Sources/A.swift) を直した')
})
