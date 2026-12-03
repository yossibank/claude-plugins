import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mode, Target } from '../types'

const PANE = 'code-file-viewer'
const target = atom({ plugin: 'code-file-viewer', key: 'target' } as const, null, {
  shape: 'target-2',
})

const EXT =
  'swift|m|mm|h|c|cc|cpp|ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|kt|kts|java|json|ya?ml|md|plist|xib|storyboard|sh|toml|gradle|xcconfig'
const PATH_BODY = `/?(?:[\\w.~@+-]+/)*[\\w.@+-]+\\.(?:${EXT})(?::(\\d+)(?:-\\d+)?)?`
const WHOLE_PATH = new RegExp(`^${PATH_BODY}$`)
const BARE_PATH = new RegExp(`(?<![\\w/:.\\]\\[(])${PATH_BODY}(?![\\w/(])`, 'g')
// コードブロック・インラインのコード・既にあるリンクは、それぞれ 1 つの塊として扱う
const TOKENS = /(```[\s\S]*?(?:```|$)|`[^`\n]+`|\[[^\]\n]*\]\([^)\n]*\))/

export type Found = { shown: string; path: string; line?: number }

/** 返答の本文からパスの候補を探す。地の文のものと、インラインのコードにパスだけがあるもの */
export const findPaths = (text: string): Found[] => {
  const found: Found[] = []
  // split のキャプチャは奇数番目に来る。先頭の文字でなく番号で塊と地の文を分ける
  text.split(TOKENS).forEach((part, i) => {
    if (i % 2 === 0) {
      for (const m of part.matchAll(BARE_PATH)) found.push(toFound(m[0], m[1]))

      return
    }
    if (part.startsWith('`') && !part.startsWith('```')) {
      const inner = part.slice(1, -1)
      const m = WHOLE_PATH.exec(inner)
      if (m) found.push(toFound(inner, m[1]))
    }
  })

  return found
}

const toFound = (shown: string, line: string | undefined): Found => ({
  shown,
  path: line === undefined ? shown : shown.replace(/:\d+(?:-\d+)?$/, ''),
  line: line === undefined ? undefined : Number(line),
})

const absolute = (cwd: string, path: string) =>
  path.startsWith('/') ? path : `${cwd.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`

export const hrefOf = (abs: string, line?: number) =>
  `file://${encodeURI(abs)}${line === undefined ? '' : `#L${line}`}`

export const parseHref = (href: string): { path: string; line?: number } => {
  const url = new URL(href)
  const m = /^#L(\d+)/.exec(url.hash)

  return {
    path: decodeURI(url.pathname),
    line: m ? Number(m[1]) : undefined,
  }
}

/** 実在するパスを file: のリンクに書き換える */
export const linkify = (
  text: string,
  cwd: string,
  exists: ReadonlySet<string>,
): { text: string; hrefs: string[] } => {
  const hrefs: string[] = []
  const link = (shown: string, line: string | undefined) => {
    const f = toFound(shown, line)
    const abs = absolute(cwd, f.path)
    if (!exists.has(abs)) return undefined
    const href = hrefOf(abs, f.line)
    hrefs.push(href)

    return `[${shown}](${href})`
  }
  const out = text
    .split(TOKENS)
    .map((part, i) => {
      if (i % 2 === 0) return part.replace(BARE_PATH, (whole, line) => link(whole, line) ?? whole)
      if (!part.startsWith('`') || part.startsWith('```')) return part
      const inner = part.slice(1, -1)
      const m = WHOLE_PATH.exec(inner)

      return (m && link(inner, m[1])) ?? part
    })
    .join('')

  return { text: out, hrefs }
}

// 実在を確かめたパス。描き直しのたびに stat しないように覚えておく。
// 無かったものは覚えない。後で作られたらリンクにするため
const known = new Set<string>()

const existing = async ($: EngineInterface, paths: string[]) => {
  const set = new Set<string>()
  for (const abs of paths) {
    if (!known.has(abs)) {
      const ok = await $.fs.stat(abs).then(
        s => s.kind === 'file',
        () => false,
      )
      if (ok) known.add(abs)
    }
    if (known.has(abs)) set.add(abs)
  }

  return set
}

// タブ・改行・CR のほかの制御文字。描く中身にあると、ホストが描画を丸ごと受け付けない
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/
const UNDRAWABLE = '制御文字を含むファイル(バイナリなど)なので出せません。'

const basename =(path: string) => path.slice(path.lastIndexOf('/') + 1)
const dirname = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

const git = ($: EngineInterface, abs: string, args: string[]) =>
  $.process.run(['git', ...args, '--', abs], { cwd: dirname(abs) }).catch(() => undefined)

const diffOf = async ($: EngineInterface, abs: string) => {
  // 追跡外のファイルにも git diff は 0 で空を返すので、先に追跡済みかを確かめる
  const tracked = await git($, abs, ['ls-files', '--error-unmatch'])
  if (tracked === undefined || tracked.exitCode !== 0) return undefined
  const ran = await git($, abs, ['diff', 'HEAD'])
  if (ran === undefined || ran.exitCode !== 0) return undefined
  if (ran.stdout === '') return ''
  const at = ran.stdout.indexOf('@@')

  // @@ が無いのはバイナリの差分。表に出せないので取れない扱いにする
  return at < 0 ? undefined : ran.stdout.slice(at).replace(/\n$/, '')
}

export const register: Register = on => {
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.props.isSummary) return next(e)
    const found = findPaths(e.props.text)
    if (found.length === 0) return next(e)
    const cwd = await $.session.cwd()
    const exists = await existing(
      $,
      found.map(f => absolute(cwd, f.path)),
    )
    const { text, hrefs } = linkify(e.props.text, cwd, exists)
    if (hrefs.length === 0) return next(e)
    const { Markdown } = $.ui.resolve(e)
    const press = async (link: { href: string }) => {
      const { path, line } = parseHref(link.href)
      // クリックのたびに全体で開く。差分は頼まれた時に読む
      await update($, target, (): Target => ({ path, line, mode: 'file' }))
      await $.ui.open({ id: PANE, title: basename(path) })
    }

    return (
      <Markdown
        key={`paths-${e.requestId}`}
        text={text}
        pressableLinks={hrefs}
        onLinkPress={link =>
          press(link).catch(err => $.ui.toast(`code-file-viewer: ${String(err)}`))
        }
      />
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Code } = $.ui.resolve(e)
    const now = await read($, target)
    if (now === null) {
      return <Text dimColor>返答の中のファイルパスをクリックすると、ここに出ます。</Text>
    }
    const room = Math.max(5, (e.viewport?.rows ?? 30) - 5)
    // git は描く時でなく押した時に動かす。描き直すと、描く途中の呼び出しが止められるため
    const setMode = (mode: Mode) => () =>
      (async () => {
        const diff = mode === 'diff' ? ((await diffOf($, now.path)) ?? null) : now.diff
        // 待つ間に別のファイルを開いていたら書かない
        await update($, target, t => (t === null || t.path !== now.path ? t : { ...t, mode, diff }))
      })().catch(err => $.ui.toast(`code-file-viewer: ${String(err)}`))
    const header = (
      <Box flexDirection="row" gap={1}>
        <Button key="diff" label={now.mode === 'diff' ? '[差分]' : '差分'} hotkey="d" onPress={setMode('diff')} />
        <Button key="file" label={now.mode === 'file' ? '[全体]' : '全体'} hotkey="f" onPress={setMode('file')} />
        <Text dimColor>{now.path}{now.line === undefined ? '' : `:${now.line}`}</Text>
      </Box>
    )

    if (now.mode === 'diff') {
      const diff = now.diff
      if (diff === undefined) {
        return (
          <Box flexDirection="column">
            {header}
            <Text dimColor>差分を読んでいます…</Text>
          </Box>
        )
      }
      if (CONTROL.test(diff ?? '')) {
        return (
          <Box flexDirection="column">
            {header}
            <Text dimColor>{UNDRAWABLE}</Text>
          </Box>
        )
      }
      if (diff === null || diff === '') {
        return (
          <Box flexDirection="column">
            {header}
            <Text dimColor>
              {diff === null ?'git の差分を取れません(repo の外か、追跡外かバイナリのファイル)。' : 'HEAD からの差分はありません。'}
              「全体」(f)でファイルを見られます。
            </Text>
          </Box>
        )
      }

      return (
        <Box flexDirection="column">
          {header}
          <Code source={diff} path={now.path} format="diff" />
        </Box>
      )
    }

    const source = await $.fs.read(now.path).catch(() => undefined)
    if (source === undefined) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>ファイルを読めません(消えたか、名前が変わった)。</Text>
        </Box>
      )
    }
    if (CONTROL.test(source)) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{UNDRAWABLE}</Text>
        </Box>
      )
    }
    const lines = source.split('\n')
    const focus = now.line ?? 1
    const start = Math.max(1, Math.min(focus - Math.floor(room / 2), lines.length - room + 1))
    const shown = lines.slice(start - 1, start - 1 + room).join('\n')

    return (
      <Box flexDirection="column">
        {header}
        {now.line !== undefined && <Text color="suggestion">▶ {now.line} 行目</Text>}
        <Code source={shown} path={now.path} startLine={start} />
      </Box>
    )
  })
}
