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

test('制御文字を含むファイルは、ヘッダを残してバイナリと出す', async ($, on) => {
  setup(on, 'x\u0000z')
  const ui = await paneAfterPress($)
  expect(await ui.find({ type: 'Code' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /バイナリのファイルなので出せません/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\/r\/B\.json/ })).toBeDefined()
  await ui.unmount()
})
