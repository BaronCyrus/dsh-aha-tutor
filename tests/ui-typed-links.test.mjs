import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

// Web addresses typed into the home page or a question: asked about first,
// read into the library, named by their titles in the text that starts.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
let ui
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-typed-links-'))
  const fixture = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { typed: fixture('typed-links.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': fixture('primitives.js') },
    plugins: [{ name: 'no-pdf-no-class', resolveId: id => (id === './book.js' ? fixture('book.js') : id === '../Classroom.jsx' ? fixture('classroom.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^typed\.m?js$/u.test(name))
  ui = await import(pathToFileURL(join(outDir, file)).href)
  const kept = new Map()
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) }
  globalThis.localStorage = storage
  globalThis.sessionStorage = storage
  globalThis.window = { localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {} }
})
after(async () => {
  for (const name of ['localStorage', 'sessionStorage', 'window']) delete globalThis[name]
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const VIDEO = 'https://www.bilibili.com/video/BV1x/'
const HAVE = { id: 'mat_have00001', title: '已有的视频', kind: 'url', url: VIDEO }
const settle = ms => act(async () => { await new Promise(resolve => { setTimeout(resolve, ms) }) })

// answers: what each address gives, a material or an error.
async function open(screen, props, { library = [], answers = {}, language = 'zh' } = {}) {
  const calls = []
  const went = []
  const api = {
    call: async (endpoint, payload) => {
      calls.push([endpoint, payload])
      if (endpoint === 'material/list') return library
      if (endpoint === 'material/url') return { job: { id: `job_${calls.length}`, url: payload.url } }
      if (endpoint === 'course/start' || endpoint === 'assist/ask') return { job: { id: 'job_started01' } }
      return { 'course/list': [], 'plan/get': { today: [] }, 'samples/list': [], 'items/list': [], 'folder/list': { folders: [] } }[endpoint] ?? null
    },
    follow: async value => {
      if (!value?.job) return value
      if (!value.job.url) return new Promise(() => {})
      const answer = await (typeof answers[value.job.url] === 'function' ? answers[value.job.url]() : answers[value.job.url])
      if (answer instanceof Error) throw answer
      return answer
    },
    run: async () => null,
    cancel: async () => undefined,
  }
  const table = language === 'zh' ? zh : en
  const value = { api, t: (key, values) => format(table[key] ?? key, values), language, navigate: (...to) => went.push(to), toast() {}, settings: {}, dsh: {}, speech: { configure() {}, cancel() {} } }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(ui.AppContext.Provider, { value }, h(ui[screen], props))) })
  const buttons = label => renderer.root.findAll(node => node.type === 'button' && textOf(node) === label)
  const box = () => renderer.root.findAll(node => node.type === 'textarea')[0]
  return {
    renderer, calls, went, box, buttons,
    text: () => textOf(renderer.root),
    asked: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    type: words => act(async () => { box().props.onChange({ currentTarget: { value: words } }) }),
    // which: of several with the same words, the last with -1.
    press: async (label, which = 0) => {
      const button = buttons(label).at(which)
      assert.ok(button, `no button 「${label}」 in: ${textOf(renderer.root).slice(0, 600)}`)
      assert.ok(!button.props.disabled, `「${label}」 is off`)
      await act(async () => { button.props.onClick({ stopPropagation() {}, preventDefault() {} }) })
      await settle(5)
    },
  }
}
const made = (id, title, more = {}) => ({ material: { id, title, kind: 'url', ...more } })

test('a course: the addresses are asked about, read, and named by their titles in its goal', async () => {
  const page = await open('HomeScreen', {}, { library: [HAVE], answers: { 'https://b23.tv/two': made('mat_two000001', '第2讲', { video: { seconds: 300 } }), 'https://notes.example/1': made('mat_note00001', '分封制笔记') } })
  await page.type(`用这几个学历史选择题：\n${VIDEO}?spm=1\nhttps://b23.tv/two\nhttps://notes.example/1\n重点讲排除法`)
  await page.press('开始')
  assert.deepEqual(page.asked('course/start'), [], 'nothing starts before the learner has answered')
  assert.match(page.text(), /里面有 3 个网址/u)
  assert.match(page.text(), /先存进资料库，再带着它们开始吗？/u)
  assert.match(page.text(), /其中 2 个是视频网页，只读得到标题和简介/u, 'the one the library has is no better known')
  assert.match(page.text(), /1 个已经在资料库里，会直接带上：已有的视频/u)
  assert.match(page.text(), /大约要用 1 次模型/u)
  await page.press('导入后开始')
  await settle(450)
  assert.deepEqual(page.asked('material/url').map(payload => payload.url), ['https://b23.tv/two', 'https://notes.example/1'])
  assert.deepEqual(page.asked('course/start'), [{ goal: '用这几个学历史选择题：\n《已有的视频》\n《第2讲》\n《分封制笔记》\n重点讲排除法', materialIds: ['mat_have00001', 'mat_two000001', 'mat_note00001'], quick: false, web: true }], 'web research goes on as it was shown')
  assert.equal(page.went[0][0], 'craft')
})

test('a course can also start without reading them, exactly as typed', async () => {
  const page = await open('HomeScreen', {}, {})
  await page.type('教我看懂 https://api.example/v1 这样的接口文档')
  await page.press('跳过提问，直接出课')
  await page.press('不读网址，直接开始')
  assert.deepEqual(page.asked('material/url'), [])
  assert.deepEqual(page.asked('course/start'), [{ goal: '教我看懂 https://api.example/v1 这样的接口文档', materialIds: [], quick: true, web: true }], 'and what was pressed is kept')
})

test('without an address nothing is asked, and closing the question starts nothing', async () => {
  const page = await open('HomeScreen', {}, {})
  await page.type('学分封制')
  await page.press('开始')
  assert.equal(page.asked('course/start').length, 1)
  assert.equal(page.asked('material/list').length, 0)
  const other = await open('HomeScreen', {}, {})
  await other.type('学 https://notes.example/1')
  await other.press('开始')
  await other.press('✕')
  assert.equal(other.asked('course/start').length, 0)
  assert.doesNotMatch(other.text(), /里面有 1 个网址/u)
})

test('a page that cannot be read stops it: the others are attached, and the learner decides', async () => {
  const page = await open('HomeScreen', {}, { answers: { 'https://notes.example/1': made('mat_note00001', '分封制笔记'), 'https://gone.example/x': Object.assign(new Error('404'), { code: 'http' }) } })
  await page.type('学 https://notes.example/1 和 https://gone.example/x')
  await page.press('开始')
  await page.press('导入后开始')
  await settle(450)
  assert.deepEqual(page.asked('course/start'), [])
  assert.equal(page.box().props.value, '学 《分封制笔记》 和 https://gone.example/x', 'what was read is named, what was not is still an address')
  assert.match(page.text(), /1 个网址没能导入：https:\/\/gone\.example\/x（网页返回了错误，没能导入。）/u)
  assert.match(page.text(), /导入成的 1 个已经附上。/u)
  assert.equal(page.buttons(format(zh.attached, { count: 1 })).length, 1, 'the page that was read is attached')

  await page.press('开始')
  assert.match(page.text(), /里面有 1 个网址/u, 'pressing Start again goes on with the one that is left')
  // The page that was read is named in the box, with a ✕ of its own.
  await page.press('✕', -1)
  assert.doesNotMatch(page.text(), /没能导入/u)
  await page.press('开始')
  await page.press('导入后开始')
  await settle(20)
  await page.press('不用它们，直接开始')
  assert.deepEqual(page.asked('course/start').map(payload => [payload.goal, payload.materialIds, payload.web]), [['学 《分封制笔记》 和 https://gone.example/x', ['mat_note00001'], false]], 'web research as it shows by now: off beside a material')
})

test('at most thirty materials come along; a long list of titles is kept short', async () => {
  const answers = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`https://notes.example/${index}`, made(`mat_note${String(index).padStart(5, '0')}`, `第${index}篇：一个相当长的标题，写了很多字来说明这一篇讲的是什么内容`)]))
  const later = globalThis.setTimeout
  const page = await open('HomeScreen', {}, { library: [HAVE], answers })
  await page.type(`${VIDEO} ${Object.keys(answers).join(' ')}`)
  await page.press('开始')
  assert.match(page.text(), /一次最多用 30 份资料，另外 4 个网址这次用不上。/u)
  globalThis.setTimeout = (callback, ms, ...rest) => later(callback, Math.min(ms, 1), ...rest)
  try {
    await page.press('导入后开始')
    await settle(1)
    for (let tries = 0; tries < 100 && !page.asked('course/start').length; tries += 1) await act(async () => { await new Promise(resolve => { later(resolve, 5) }) })
  } finally {
    globalThis.setTimeout = later
  }
  const [{ goal, materialIds }] = page.asked('course/start')
  assert.equal(materialIds.length, 30)
  assert.ok(goal.startsWith('《已有的视频》 《第0篇：一个相当长的标题，写了很多字来说…》'), goal.slice(0, 80))
  assert.ok(goal.endsWith('https://notes.example/29 https://notes.example/30 https://notes.example/31 https://notes.example/32'), 'those not used stay as they were')
  assert.ok(goal.length < 1200)
})

test('a page typed to be digested opens once it is read', async () => {
  const page = await open('HomeScreen', {}, { answers: { 'https://notes.example/1': made('mat_note00001', '分封制笔记') } })
  await act(async () => { page.renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(zh.modeDigest))[0].props.onClick() })
  await page.type('https://notes.example/1')
  await page.press('开始')
  await page.press('导入后开始')
  await settle(20)
  assert.deepEqual(page.went, [['item', { kind: 'digest', materialId: 'mat_note00001' }]])
})

test('a question typed on the home page is asked about there, and not again on its own page', async () => {
  const page = await open('HomeScreen', {}, { library: [HAVE] })
  await act(async () => { page.renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(zh.modeExplain))[0].props.onClick() })
  await page.type(`讲讲 ${VIDEO}`)
  await page.press('开始')
  await page.press('带上它们开始')
  const [[screen, draft]] = page.went
  assert.deepEqual([screen, draft.draftRequest, draft.draftMaterials], ['assist', '讲讲 《已有的视频》', ['mat_have00001']])

  const asIs = await open('AssistScreen', { draftMode: 'explain', draftRequest: '为什么 https://api.example/v1 返回 404', draftMaterials: [], token: 'typed-1' })
  await settle(5)
  assert.deepEqual(asIs.asked('assist/ask').map(payload => payload.request), ['为什么 https://api.example/v1 返回 404'])
  assert.doesNotMatch(asIs.text(), /里面有 1 个网址/u)
})

test('a question on its own page: read first, or asked as it is', async () => {
  const page = await open('AssistScreen', {}, { answers: { 'https://notes.example/1': made('mat_note00001', '分封制笔记') } })
  await page.type('https://notes.example/1 里说的贵族政治是什么？')
  await page.press('提问')
  assert.match(page.text(), /先存进资料库，再带着它们提问吗？/u)
  await page.press('导入后提问')
  await settle(20)
  const [{ request, materialIds }] = page.asked('assist/ask')
  assert.deepEqual([request, materialIds], ['《分封制笔记》 里说的贵族政治是什么？', ['mat_note00001']])

  const other = await open('AssistScreen', {}, {})
  await other.type('https://api.example/v1 是什么意思')
  await other.press('提问')
  await other.press('不读网址，直接提问')
  assert.deepEqual(other.asked('assist/ask').map(payload => [payload.request, payload.materialIds]), [['https://api.example/v1 是什么意思', []]])
})

test('cancelling keeps what is not read yet, and what was attached meanwhile', async () => {
  let refuse
  const page = await open('AssistScreen', {}, { answers: { 'https://notes.example/1': made('mat_note00001', '分封制笔记'), 'https://slow.example/2': () => new Promise((resolve, reject) => { refuse = reject }) } })
  await page.type('比较 https://notes.example/1 和 https://slow.example/2')
  await page.press('提问')
  await page.press('导入后提问')
  await settle(450)
  assert.match(page.text(), /第 2 \/ 2 个 · 正在读取… https:\/\/slow\.example\/2/u)
  assert.equal(page.box().props.readOnly, true)
  assert.equal(page.buttons('提问')[0].props.disabled, true)
  await act(async () => { refuse(Object.assign(new Error('x'), { code: 'cancelled' })) })
  await settle(20)
  assert.match(page.text(), /已取消，还没导入的网址留在输入框里。导入成的 1 个已经附上。改好网址再点“提问”，会接着导入。/u)
  assert.equal(page.box().props.value, '比较 《分封制笔记》 和 https://slow.example/2')
  assert.equal(page.asked('assist/ask').length, 0)
  // The learner writes something else, and starts without them.
  await page.type('贵族政治是什么')
  await page.press('不用它们，直接提问')
  assert.deepEqual(page.asked('assist/ask').map(payload => [payload.request, payload.materialIds]), [['贵族政治是什么', ['mat_note00001']]])
})

test('it reads as well in English', async () => {
  const page = await open('AssistScreen', {}, { language: 'en' })
  await page.type('explain https://notes.example/1')
  await page.press('Ask')
  assert.match(page.text(), /Web addresses in it: 1.*Save these pages in the library first, and ask with them\?/su)
  assert.equal(page.buttons('Import, then ask').length, 1)
  assert.equal(page.buttons('Ask without reading them').length, 1)
})
