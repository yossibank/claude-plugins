import { expect, test, type TestBody } from 'claude-code/testing'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = {
  plugin: 'code-file-viewer',
  surface: 'terminal',
  component: 'Pane',
  requestId: 'code-file-viewer',
  props: { title: 'B.json', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  viewport: { columns: 80, rows: 40 },
} as const
const MESSAGE = {
  plugin: 'code-file-viewer',
  surface: 'terminal',
  component: 'AssistantMessage',
  requestId: 'r1',
  props: { text: '見て /r/B.json', isSummary: false },
} as const

const setup = (on: On, body: string) => {
  on('fs.read', () => ({ value: body }))
  on('fs.stat', () => ({ value: { kind: 'file' } as never }))
  on('session.cwd', () => ({ value: '/r' }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  // プラグインの描画が受け付けられない時に、下で描かれるもの
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
}

// 返答のリンクを押してから、pane を描く
const paneAfterPress = async ($: Engine) => {
  const message = await $.ui.mount(MESSAGE as never)
  await message.press({ key: 'paths-r1', link: { href: 'file:///r/B.json' } } as never)
  await message.unmount()
  return $.ui.mount(PANE as never)
}

test('普通のファイルは、全体を Code で出す', async ($, on) => {
  setup(on, 'let a = 1\nlet b = 2')
  const ui = await paneAfterPress($)
  expect(await ui.find({ type: 'Code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^engine$/ })).toBeUndefined()
  await ui.unmount()
})

test('制御文字を含むファイルは、ヘッダを残して出せないと出す', async ($, on) => {
  setup(on, 'x\u0000z')
  const ui = await paneAfterPress($)
  expect(await ui.find({ type: 'Code' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /制御文字を含むファイル/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\/r\/B\.json/ })).toBeDefined()
  await ui.unmount()
})

test('差分に制御文字があっても、ヘッダを残して出せないと出す', async ($, on) => {
  setup(on, 'log')
  // ls-files は追跡済み、git diff は ESC を含む hunk を返す
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('diff') ? '@@ -1 +1 @@\n-a\n+\u001b[31mb\n' : '', stderr: '' },
  }) as never)
  await paneAfterPress($).then(ui => ui.unmount())
  const pane = await $.ui.mount(PANE as never)
  await pane.press({ key: 'diff' })
  await new Promise(resolve => setTimeout(resolve, 10))
  await pane.unmount()
  const ui = await $.ui.mount(PANE as never)
  expect(await ui.find({ type: 'Code' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /制御文字を含むファイル/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\/r\/B\.json/ })).toBeDefined()
  await ui.unmount()
})
