import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const wordsIn = table => (key, values) => format(table[key] ?? key, values)

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-links-'))
  await build({
    config: false,
    entry: { library: join(root, 'tests', 'fixtures', 'ui', 'material-picker.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^library\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
  // The library remembers its view in the browser.
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
})

after(async () => {
  delete globalThis.localStorage
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const buttons = (renderer, label) => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))
// What a press starts may go on for long: only the press is waited for.
const press = (renderer, label) => act(async () => { buttons(renderer, label)[0].props.onClick?.({ stopPropagation() {}, preventDefault() {} }) })
const settle = ms => act(async () => { await new Promise(resolve => { setTimeout(resolve, ms) }) })

const VIDEO = 'https://www.bilibili.com/video/BV1x/'
const PAGE = 'https://example.org/a'

// A host whose jobs end at once. answers: what each address gives, a
// material or an error.
function hostOf({ library = [], answers = {}, folders = [] } = {}) {
  const calls = []
  const api = {
    calls,
    cancelled: [],
    call: async (endpoint, payload) => {
      calls.push([endpoint, payload])
      if (endpoint === 'material/list') return library
      if (endpoint === 'folder/list') return { folders }
      if (endpoint === 'material/url' || endpoint === 'material/transcript') return { job: { id: `job_${calls.length}`, payload, endpoint } }
      return null
    },
    follow: async value => {
      if (!value?.job) return value
      const answer = answers[value.job.payload.url ?? value.job.payload.id]
      const result = typeof answer === 'function' ? await answer(value.job) : answer
      if (result instanceof Error) throw result
      return result
    },
    cancel: async id => { api.cancelled.push(id) },
  }
  return api
}

async function render(element, api, { language = 'zh', toasts = [] } = {}) {
  const app = { api, t: wordsIn(language === 'zh' ? zh : en), language, navigate() {}, toast: text => toasts.push(text), settings: {} }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value: app }, element)) })
  return renderer
}

const box = renderer => renderer.root.find(node => node.type === 'textarea' && String(node.props.className).includes('aha-linksField'))
const type = (renderer, value) => act(async () => { box(renderer).props.onChange({ currentTarget: { value } }) })
const submit = renderer => act(async () => { await renderer.root.findAll(node => node.type === 'form' && node.findAll(inner => inner === box(renderer)).length)[0].props.onSubmit({ preventDefault() {} }) })
const imported = api => api.calls.filter(([endpoint]) => endpoint === 'material/url').map(([, payload]) => payload)

test('one address is imported at once, also out of a sentence', async () => {
  const added = []
  const api = hostOf({ answers: { 'https://b23.tv/abc': { material: { id: 'mat_one000001', title: '一', kind: 'url', video: { seconds: 5 } } } } })
  const renderer = await render(h(bundle.UploadZone, { onAdded: list => added.push(...list), folderId: 'fld_math0001' }), api)
  assert.equal(box(renderer).props.rows, 1)
  await type(renderer, '【历史选择题-哔哩哔哩】 https://b23.tv/abc')
  assert.equal(buttons(renderer, '添加网页').length, 1)
  await submit(renderer)
  assert.deepEqual(imported(api), [{ url: 'https://b23.tv/abc', folderId: 'fld_math0001' }])
  assert.deepEqual(added.map(material => material.id), ['mat_one000001'])
  assert.equal(box(renderer).props.value, '')
  assert.doesNotMatch(textOf(renderer.root), /导入网页/u, 'nothing to confirm')
})

test('several addresses are shown first, then read; what did not make it comes back into the box', async () => {
  const added = []
  const api = hostOf({
    library: [{ id: 'mat_have00001', title: '已有的视频', kind: 'url', url: VIDEO }],
    answers: {
      'https://b23.tv/abc': { material: { id: 'mat_new000001', title: '新视频', kind: 'url', video: { seconds: null } } },
      [PAGE]: Object.assign(new Error('404'), { code: 'http' }),
      'https://b23.tv/same': { known: true, material: { id: 'mat_have00001', title: '已有的视频', kind: 'url', url: VIDEO } },
    },
  })
  const renderer = await render(h(bundle.UploadZone, { onAdded: list => added.push(...list), folderId: 'fld_math0001', folderName: '历史' }), api)
  await type(renderer, `${VIDEO}?spm_id_from=333\nhttps://b23.tv/abc\n${PAGE}\nhttps://b23.tv/same`)
  assert.equal(box(renderer).props.rows, 4)
  assert.equal(buttons(renderer, '添加 4 个网页').length, 1)
  await submit(renderer)
  const plan = textOf(renderer.root)
  assert.match(plan, /3 个网页会存进资料库，放进文件夹「历史」。/u)
  assert.match(plan, /其中 2 个是视频网页，只读得到标题和简介，读不到视频里讲的内容。/u)
  assert.match(plan, /1 个已经在资料库里，会跳过：已有的视频/u)
  assert.match(plan, /大约要用 1 次模型：每个普通网页写一份简介，视频网页不用。/u)
  assert.deepEqual(imported(api), [], 'nothing is read before the learner says so')
  await press(renderer, '导入 3 个网页')
  await settle(900)
  assert.deepEqual(imported(api).map(payload => [payload.url, payload.skipKnown, payload.folderId]), [['https://b23.tv/abc', true, 'fld_math0001'], [PAGE, true, 'fld_math0001'], ['https://b23.tv/same', true, 'fld_math0001']])
  const report = textOf(renderer.root)
  assert.match(report, /已导入 1 个网页。/u)
  assert.match(report, /其中 1 个是视频网页，只有简介。在资料库里点「补上文字稿」/u)
  assert.match(report, /跳过 2 个已经在资料库里的网页。/u)
  assert.match(report, /1 个没能导入，还留在输入框里：https:\/\/example\.org\/a（网页返回了错误，没能导入。）/u)
  assert.equal(box(renderer).props.value, PAGE)
  assert.deepEqual(added.map(material => material.id), ['mat_new000001', 'mat_have00001', 'mat_have00001'])
})

test('cancelling a list stops the page being read and those after it, and keeps their addresses', async () => {
  let refuse
  const api = hostOf({ answers: {
    'https://example.org/1': { material: { id: 'mat_new000001', title: '一', kind: 'url' } },
    'https://example.org/2': () => new Promise((resolve, reject) => { refuse = reject }),
  } })
  const renderer = await render(h(bundle.UploadZone, {}), api)
  await type(renderer, 'https://example.org/1 https://example.org/2 https://example.org/3')
  await submit(renderer)
  assert.doesNotMatch(textOf(renderer.root), /视频网页，只读得到/u, 'no word of videos without one')
  await press(renderer, '导入 3 个网页')
  await settle(600)
  assert.match(textOf(renderer.root), /第 2 \/ 3 个 · 正在读取… https:\/\/example\.org\/2/u)
  assert.equal(box(renderer).props.readOnly, true, 'what is typed meanwhile would be lost when the rest comes back')
  await press(renderer, '取消')
  assert.equal(api.cancelled.length, 1)
  await act(async () => { refuse(Object.assign(new Error('Cancelled'), { code: 'cancelled' })) })
  await settle(20)
  assert.match(textOf(renderer.root), /已导入 1 个网页。.*已取消，没导入的网址还在输入框里。/su)
  assert.equal(box(renderer).props.value, 'https://example.org/2\nhttps://example.org/3')
  assert.equal(imported(api).length, 2)
})

test('a list of pages the library has all of says so and starts nothing', async () => {
  const api = hostOf({ library: [{ id: 'mat_have00001', title: '甲', kind: 'url', url: VIDEO }, { id: 'mat_have00002', title: '乙', kind: 'url', url: PAGE }] })
  const renderer = await render(h(bundle.UploadZone, {}), api)
  await type(renderer, `${VIDEO} ${PAGE}/`)
  await submit(renderer)
  assert.match(textOf(renderer.root), /这些网页都已经在资料库里了。/u)
  assert.equal(buttons(renderer, '导入').length, 0)
  await press(renderer, '关闭')
  assert.doesNotMatch(textOf(renderer.root), /这些网页都已经在资料库里了/u)
})

test('Enter sends the addresses, Shift+Enter starts a line', async () => {
  const api = hostOf({ answers: { [PAGE]: { material: { id: 'mat_new000001', title: '一', kind: 'url' } } } })
  const renderer = await render(h(bundle.UploadZone, {}), api)
  await type(renderer, PAGE)
  const key = props => act(async () => { await box(renderer).props.onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: {}, ...props }) })
  await key({ shiftKey: true })
  await key({ nativeEvent: { isComposing: true } })
  assert.equal(imported(api).length, 0)
  await key({})
  assert.equal(imported(api).length, 1)
})

test('in the picker, pages the library had are picked with the new ones, but not those the course has', async () => {
  const library = [{ id: 'mat_have00001', title: '甲', kind: 'url', url: VIDEO }, { id: 'mat_have00002', title: '乙', kind: 'url', url: PAGE }]
  const api = hostOf({ library, answers: { 'https://example.org/new': { material: { id: 'mat_new000001', title: '新', kind: 'url' } } } })
  let picked = []
  const renderer = await render(h(bundle.MaterialPicker, { selected: picked, exclude: ['mat_have00002'], onChange: value => { picked = value }, onClose() {} }), api)
  assert.match(textOf(renderer.root), /甲网页 · 只有简介/u, 'a video nobody heard is marked, and can be picked')
  assert.equal(renderer.root.findAll(node => node.type === 'input' && node.props.type === 'checkbox')[0].props.disabled, false)
  await type(renderer, `${VIDEO} ${PAGE} https://example.org/new`)
  await submit(renderer)
  await press(renderer, '导入 1 个网页')
  await settle(20)
  assert.deepEqual(picked, ['mat_new000001', 'mat_have00001'])
})

const INTRO = { id: 'mat_intro00001', title: '错误类型8', kind: 'url', url: VIDEO, video: { seconds: 479 }, chars: 12, brief: null, createdAt: '2026-12-30T00:00:00.000Z' }
const OLD = { id: 'mat_older00001', title: '旧视频_哔哩哔哩_bilibili', kind: 'url', url: 'https://www.bilibili.com/video/BV1old/', chars: 800, brief: { summary: '本视频讲解八种错误', topics: ['错误类型'] }, createdAt: '2026-12-01T00:00:00.000Z' }
const HEARD = { ...INTRO, id: 'mat_heard00001', title: '错误类型9', transcript: { after: 1, chars: 900, seconds: 2100 }, brief: { summary: '讲排除法', topics: [] } }

const card = (renderer, id) => renderer.root.find(node => node.props['data-material'] === id)

test('the library says of a video that nobody heard it, whichever version saved it', async () => {
  const renderer = await render(h(bundle.MaterialsScreen), hostOf({ library: [INTRO, OLD, HEARD] }))
  const now = textOf(card(renderer, INTRO.id))
  assert.match(now, /网页 · 视频 7:59 · 只有简介/u)
  assert.match(now, /这是视频网页，只读到标题和简介，没有读到视频里讲的内容。/u)
  assert.match(now, /补上文字稿看原文/u)
  assert.doesNotMatch(now, /速查表|闪卡|用它建课/u, 'nothing to make cards from')
  const old = textOf(card(renderer, OLD.id))
  assert.match(old, /网页 · 只有简介/u)
  assert.match(old, /补上文字稿/u)
  assert.doesNotMatch(old, /本视频讲解八种错误|错误类型/u, 'what the model once guessed is not shown')
  const heard = textOf(card(renderer, HEARD.id))
  assert.match(heard, /网页 · 视频 7:59 · 文字稿到 35:00/u)
  assert.match(heard, /文字稿到 35:00，视频只有 7:59，可能不是同一个视频的。/u)
  assert.match(heard, /讲排除法/u)
  assert.match(heard, /用它建课/u)
})

test('a transcript is pasted or picked, and the library shows it is there', async () => {
  const toasts = []
  const library = [{ ...INTRO }]
  const api = hostOf({ library, answers: { [INTRO.id]: job => {
    library[0] = { ...INTRO, transcript: { after: 1, chars: job.payload.text?.length ?? 50, seconds: job.payload.text ? null : 470 }, brief: { summary: '讲了限定词', topics: [] } }
    return { material: library[0] }
  } } })
  const renderer = await render(h(bundle.MaterialsScreen), api, { toasts })
  await act(async () => { buttons(renderer, '补上文字稿')[0].props.onClick() })
  const dialog = () => renderer.root.find(node => node.props.role === 'dialog')
  assert.match(textOf(dialog()), /错误类型8/u)
  const save = () => dialog().findAll(node => node.type === 'button' && textOf(node) === '补上文字稿')[0]
  assert.equal(save().props.disabled, true, 'nothing to add yet')
  await act(async () => { dialog().findByType('textarea').props.onChange({ currentTarget: { value: '做选择题先看限定词' } }) })
  await act(async () => { await save().props.onClick() })
  await settle(10)
  assert.deepEqual(api.calls.find(([endpoint]) => endpoint === 'material/transcript')[1], { id: INTRO.id, text: '做选择题先看限定词' })
  assert.deepEqual(toasts, ['文字稿补上了。用到它的课程里，还没备好的课会用上。'])
  assert.equal(renderer.root.findAll(node => node.props.role === 'dialog').length, 0)
  assert.match(textOf(card(renderer, INTRO.id)), /网页 · 视频 7:59 · 文字稿 9 字.*讲了限定词/su)
})

test('a transcript the host refuses is said in the dialog, which stays open', async () => {
  const api = hostOf({ library: [INTRO], answers: { [INTRO.id]: Object.assign(new Error('x'), { code: 'transcript-empty' }) } })
  const renderer = await render(h(bundle.MaterialsScreen), api)
  await act(async () => { buttons(renderer, '补上文字稿')[0].props.onClick() })
  const input = renderer.root.find(node => node.type === 'input' && String(node.props.accept).startsWith('.srt'))
  const pick = file => act(async () => { await input.props.onChange({ currentTarget: { files: [file], value: 'x' } }) })
  await pick({ name: '视频.mp4', size: 900 * 1024 * 1024 })
  assert.match(textOf(renderer.root), /文字稿只支持 \.srt/u, 'a video picked by mistake is not even sent')
  assert.equal(api.calls.filter(([endpoint]) => endpoint === 'material/transcript').length, 0)
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:;base64,eA=='; this.onload?.() } }
  try {
    await pick({ name: '字幕.srt', size: 3 })
    await settle(10)
  } finally {
    delete globalThis.FileReader
  }
  assert.match(textOf(renderer.root), /这份文字稿里没有读到文字。/u)
  assert.equal(renderer.root.findAll(node => node.props.role === 'dialog').length, 1)
})

test('it reads as well in English', async () => {
  const api = hostOf({ library: [INTRO] })
  const renderer = await render(h(bundle.MaterialsScreen), api, { language: 'en' })
  assert.match(textOf(card(renderer, INTRO.id)), /WEB PAGE · video 7:59 · intro only/u)
  await type(renderer, 'https://b23.tv/a https://example.org/b')
  await submit(renderer)
  assert.match(textOf(renderer.root), /Web pages to save in the library: 2\.Video pages among them: 1\. Only their title and intro can be read/u)
})
