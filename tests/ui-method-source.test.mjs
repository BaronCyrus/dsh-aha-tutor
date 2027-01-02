import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { assemblePaper, gradeOf, normalizeStructure, paperQuestions, paperScore, writtenSection } from '../src/core/exam.js'
import { changeMethod, contentOf, methodMark } from '../src/core/methods.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { placeText, sourcesText, sourceWords } from '../src/ui/method-words.js'
import { skillText } from '../src/ui/skill-file.js'

// A method where it is at work (issue #10): named with where the learner has
// it from, in class, under an explanation and under the comment on an answer;
// opened there; improved with the question at hand; and taken back.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const inEnglish = (key, values) => format(en[key] ?? key, values)

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-method-source-'))
  const fixture = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { source: fixture('method-source.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': fixture('primitives.js') },
    plugins: [{ name: 'no-pdf', resolveId: id => (id === './book.js' ? fixture('book.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^source\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)) })

// The least of a browser these need, and a host that keeps methods the way
// host/methods.js does, as far as the page can tell. tries: what the teacher
// says of a method tried on a question, one after the other.
const frames = []
let clock = 0
const listeners = new Set()
const nodes = () => ({
  clientWidth: 1200, clientHeight: 700, offsetWidth: 1200, offsetHeight: 700, offsetTop: 0, offsetLeft: 0, scrollHeight: 700, style: {}, dataset: {},
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 1200, bottom: 700, width: 1200, height: 700 }),
  querySelector: () => null, querySelectorAll: selector => (selector === '.aha-modal' ? [{}] : []), contains: () => false, addEventListener() {}, removeEventListener() {}, scrollTo() {}, scrollIntoView() {}, focus() {}, blur() {}, setPointerCapture() {}, click() {},
})
function page(name, body) {
  test(name, async () => {
    const element = () => ({ style: {}, dataset: {}, hasAttribute: () => false, getAttribute: () => null })
    const store = new Map()
    const stubs = {
      window: {
        addEventListener: (type, handler, capture) => listeners.add({ type, handler, capture: capture === true }),
        removeEventListener: (type, handler) => { for (const entry of listeners) if (entry.type === type && entry.handler === handler) listeners.delete(entry) },
        localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
        getSelection: () => ({ isCollapsed: true }),
      },
      document: { documentElement: element(), body: element(), compatMode: 'CSS1Compat', activeElement: null, baseURI: 'http://dsh.test/', addEventListener() {}, removeEventListener() {}, querySelector: () => null },
      HTMLElement: class {},
      MutationObserver: class { observe() {} disconnect() {} },
      getComputedStyle: () => ({ colorScheme: 'light', getPropertyValue: () => '' }),
      requestAnimationFrame: callback => frames.push(callback),
      cancelAnimationFrame() {},
      shelf: Object.assign([], { fail: null }),
    }
    Object.assign(globalThis, stubs)
    Object.defineProperty(performance, 'now', { value: () => clock, configurable: true })
    const open = []
    try {
      await body((...args) => render(open, ...args))
    } finally {
      for (const renderer of open) await act(async () => renderer.unmount())
      delete performance.now
      for (const key of Object.keys(stubs)) delete globalThis[key]
      frames.length = 0
      listeners.clear()
    }
  })
}
async function key(name, more = {}) {
  let stopped = false
  let heard = false
  const event = { type: 'keydown', key: name, target: { blur() {} }, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true }, ...more }
  await act(async () => {
    for (const { type, handler, capture } of [...listeners].sort((a, b) => b.capture - a.capture)) {
      if (type !== 'keydown' || stopped) continue
      if (!capture) heard = true
      handler(event)
    }
  })
  return heard
}

const BOOK = { materialId: 'mat_skills01', title: '选择题技巧', places: [{ unit: 'page', place: 12, label: '10' }] }
const TAUGHT = { materialId: 'mat_crsskills', title: '答题课', places: [{ unit: 'section', place: 1, title: '怎么审题', key: 'les_shenti1' }] }
const method = (id, title, more = {}) => ({ id: `mth_${id}`, title, when: '单选题', steps: ['锁时空', '抓主语'], phrases: [], pitfalls: [], subject: 'history', on: true, sources: [BOOK], createdAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z', ...more })
const FOUR = method('foursteps', '四步审题法')
const LAYERS = method('layers1', '三层法', { sources: [TAUGHT, BOOK] })

async function render(open, element, { methods = [FOUR, LAYERS], gone = [], tries = [], answers = {} } = {}) {
  const calls = []
  const toasts = []
  const went = []
  const state = { methods: structuredClone(methods) }
  const find = id => state.methods.find(entry => entry.id === id)
  const put = (id, next) => { state.methods = state.methods.map(entry => (entry.id === id ? next : entry)); return { method: next } }
  let tick = 0
  const at = () => `2027-01-02T00:00:0${tick += 1}.000Z`
  const all = {
    'method/used': () => ({ methods: state.methods.map(({ past, ...entry }) => ({ ...entry, names: (past ?? []).map(({ was }) => was.title) })) }),
    'method/list': () => ({ methods: state.methods, found: null, job: null, gone }),
    'method/get': ({ id }) => (find(id) ? { method: find(id), gone } : Object.assign(new Error('x'), { code: 'not-found' })),
    'method/save': ({ id, method: said, tried }) => (tried && tried.mark !== methodMark(find(id)) ? Object.assign(new Error('x'), { code: 'method-changed' }) : put(id, { ...changeMethod(find(id), said, { how: tried ? 'question' : 'edit', why: tried?.why, question: tried?.question, at: at() }), subject: said.subject })),
    'method/back': ({ id, n }) => put(id, changeMethod(find(id), find(id).past.find(entry => entry.n === n).was, { how: 'back', to: n, at: at() })),
    'method/try': ({ id }) => { const next = tries.shift(); return { job: next.failed ? next : { id, mark: methodMark(find(id)), before: contentOf(find(id)), subject: 'history', method: null, ...next, ...(next.method ? { method: { ...contentOf(find(id)), ...next.method } } : {}) } } },
    'library/filing': () => ({ own: [] }),
    'material/books': () => ({ books: [], start: null }),
    'material/places': ({ id }) => ({ id, title: '选择题技巧', kind: 'pdf', unit: 'page', count: 20, labels: null, original: null }),
    'material/place-text': ({ place }) => ({ text: `第 ${place} 页的字` }),
    ...answers,
  }
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await all[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value === undefined ? {} : value)
    },
    follow: async first => { const result = first?.job ?? first; if (result?.failed) throw Object.assign(new Error('x'), { code: result.failed }); return result },
    cancel() {},
  }
  const speech = { configure() {}, cancel() {}, pause() {}, resume() {}, prefetch() {}, setRate() {}, speak: () => ({ done: Promise.resolve({ silent: true }) }) }
  const value = { api, t, speech, settings: {}, dsh: {}, language: 'zh', navigate: (...to) => went.push(to), toast: message => toasts.push(message) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element), { createNodeMock: nodes }) })
  open.push(renderer)
  await settle()
  const home = renderer.root
  const shows = (scope = home) => textOf(scope)
  const named = name => home.findAll(node => typeof node.type === 'string' && typeof node.props.className === 'string' && node.props.className.split(' ').includes(name))
  const card = () => named('aha-methodLayer')[0]
  const buttons = (label, scope = home) => scope.findAll(node => node.type === 'button' && (textOf(node) === label || node.props['aria-label'] === label))
  const press = async (label, scope = home, node = buttons(label, scope)[0]) => {
    assert.ok(node, `no button ${label} in: ${shows(scope)}`)
    assert.ok(!node.props.disabled, `${label} is off`)
    await act(async () => { await node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {}, currentTarget: {} }) })
    await settle()
  }
  const field = label => card().findAll(node => node.type === 'textarea' || node.type === 'select').find(node => textOf(node.parent).startsWith(label))
  const fill = async (label, words) => {
    await act(async () => { field(label).props.onChange({ currentTarget: { value: words } }) })
    await settle()
  }
  const run = ms => act(async () => { for (let i = 0; i < ms / 100; i += 1) { clock += 100; frames.splice(0).forEach(callback => callback()) } })
  return {
    home, state, api, toasts, went, shows, named, card, buttons, press, field, fill, run,
    tags: (scope = home) => scope.findAll(node => typeof node.type === 'string' && node.props.className === 'aha-methodTag').map(textOf),
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    async until(text) {
      for (let i = 0; i < 300 && !shows().includes(text); i += 1) await run(100)
      assert.ok(shows().includes(text), `${text} did not come: ${shows()}`)
      await settle()
    },
    playing: () => home.findAll(node => node.type === 'button' && [zh.pause, zh.play].includes(node.props['aria-label']))[0]?.props['aria-label'] === zh.pause,
  }
}
const withCard = element => h(bundle.PagesProvider, {}, h(bundle.MethodsProvider, {}, element))

// ── in words ────────────────────────────────────────────────────────────────

test('where a method is from is said in a few words, or all of it', () => {
  const words = (sources, say = t) => sourceWords(say, { sources })
  assert.equal(words([BOOK]), '出自「选择题技巧」第 10 页', 'the number printed on the page')
  assert.equal(words([TAUGHT, BOOK]), '出自「答题课」「怎么审题」等 2 处')
  const video = { materialId: 'mat_video001', title: '视频', places: [{ unit: 'section', place: 2, title: '12:30–15:02' }, { unit: 'section', place: 9, title: '1:02:10–1:04:00' }] }
  assert.equal(words([video]), '出自「视频」12:30 等 2 处')
  assert.equal(words([{ materialId: 'mat_old00001', title: '旧讲义' }]), '出自「旧讲义」', 'nobody knows where in it')
  assert.equal(words([]), zh.methodTagOwn)
  assert.equal(sourceWords(t, {}), zh.methodTagOwn)
  assert.deepEqual([words([BOOK], inEnglish), words([TAUGHT, BOOK], inEnglish), words([], inEnglish)], ['from "选择题技巧" p. 10', 'from "答题课" "怎么审题" (2 places)', en.methodTagOwn])
  assert.deepEqual([{ unit: 'slide', place: 3 }, { unit: 'picture', place: 1 }, { unit: 'section', place: 4 }, { unit: 'section', place: 2, title: '第二节' }, { unit: 'page', place: 7 }].map(place => placeText(t, place)), ['第 3 张', '', '第 4 段', '第二节', '第 7 页'])
  assert.equal(sourcesText(t, [video, BOOK, { materialId: 'mat_photo001', title: '照片', places: [{ unit: 'picture', place: 1 }] }]), '「视频」 12:30、1:02:10；「选择题技巧」 第 10 页；「照片」')
  assert.match(skillText(t, 'history', [LAYERS, { ...FOUR, sources: [] }]), /\*\*出处\*\* 「答题课」 「怎么审题」；「选择题技巧」 第 10 页\n\n## 四步审题法(?![\s\S]*出处)/u)
})

// ── in class ────────────────────────────────────────────────────────────────

const say = (n, words, more = {}) => ({ id: `s${n}`, say: words, ops: [{ id: `s${n}o1`, t: 'p', text: `板书${n}` }], ...more })
const STEPS = [say(1, '先看题。'), say(2, '用四步审题法，第一步锁时空。'), say(3, '第二步抓主语。'), say(4, '照三层法写会漏掉一层。', { misfit: '三层法', lacks: '还要写思想条件' }), say(5, '下课。')]
const teach = (render, props = {}, options) => render(withCard(h(bundle.Classroom, { scope: { kind: 'lesson', courseId: 'crs_history1', lessonId: 'les_history1' }, title: '洋务运动', steps: STEPS, tour: false, ...props })), options)

page('in class a tag names the method at work and where it is from', async render => {
  const lesson = await teach(render)
  assert.deepEqual(lesson.sent('method/used'), [{ courseId: 'crs_history1', lessonId: 'les_history1' }])
  const caption = () => lesson.named('aha-captionRow')[0]
  assert.deepEqual(lesson.tags(), [], 'none before one is at work')
  await lesson.until('板书2')
  const tag = '📐四步审题法出自「选择题技巧」第 10 页'
  assert.deepEqual(lesson.tags(caption()), [tag])
  await lesson.until('板书3')
  assert.deepEqual(lesson.tags(caption()), [tag], 'it goes on with its steps')
  const transcript = () => lesson.named('aha-lineRow').map(row => lesson.tags(row).length)
  assert.deepEqual(transcript(), [0, 1, 0], 'said once in the transcript')
  await lesson.until('板书4')
  assert.deepEqual(lesson.tags(caption()), ['📐「三层法」在这题上不够用补进方法'])
  await lesson.until('板书5')
  assert.deepEqual(lesson.tags(caption()), [])

  // Opened, the lesson waits; the keys are the card's.
  await lesson.press('', lesson.home, lesson.named('aha-methodTag')[0])
  assert.match(lesson.shows(lesson.card()), /四步审题法.*历史出自「选择题技巧」 第 10 页.*单选题.*锁时空.*抓主语/su)
  assert.equal(lesson.playing(), false)
  assert.equal(await key('ArrowLeft'), false)
  await key('Escape')
  assert.equal(lesson.card(), undefined)
  assert.equal(await key('ArrowLeft'), true)
})

page('what was missing in a method is still said once the board is done', async render => {
  const lesson = await teach(render, { steps: [STEPS[1], say(6, '选 B。', { misfit: '四步审题法', lacks: '两个时间都要看' })] })
  await lesson.until('板书6')
  await lesson.run(5000)
  assert.match(lesson.shows(lesson.named('aha-caption')[0]), /^$/u, 'all is said')
  assert.deepEqual(lesson.tags(lesson.named('aha-captionRow')[0]), ['📐「四步审题法」在这题上不够用补进方法'])
  assert.equal(lesson.named('aha-methodTag')[0].props.title, `四步审题法 · 出自「选择题技巧」第 10 页\n两个时间都要看\n${zh.methodMisfitHint}`)
})

page('without methods, or without a card to open, a class is as it was', async render => {
  const none = await teach(render, {}, { methods: [] })
  await none.until('板书3')
  assert.deepEqual([none.tags(), none.named('aha-methodTags').length], [[], 0])
  const broken = await teach(render, {}, { answers: { 'method/used': () => Object.assign(new Error('x'), { code: 'failed' }) } })
  await broken.until('板书3')
  assert.deepEqual(broken.tags(), [])
  const bare = await render(h(bundle.ItemCard, { item: { id: 'i1', kind: 'blank', prompt: '?', answer: ['甲'], explanation: '按四步审题法。' }, askConfidence: false, draft: { response: '甲' } }))
  await bare.press(zh.submit)
  assert.deepEqual(bare.tags(), ['📐四步审题法出自「选择题技巧」第 10 页'])
  assert.deepEqual([bare.named('aha-methodTag')[0].type, bare.buttons(`📐 ${zh.methodImprove}`).length], ['span', 0], 'read, not opened')
})

page('a method that leads astray is mended with the question on the board', async render => {
  const change = { verdict: 'change', reason: '漏了思想条件。', method: { title: '四层法', steps: ['锁时空', '抓主语', '再看思想条件'] } }
  const lesson = await teach(render, { scope: { kind: 'thread', id: 'thd_history1', turn: 0 }, about: { question: '概括原因', pictureIds: ['pic_history1'] } }, { tries: [change] })
  assert.deepEqual(lesson.sent('method/used'), [{}], 'nobody knows the subject')
  await lesson.until('板书4')
  await lesson.press('', lesson.home, lesson.named('aha-methodTag').find(node => node.props['data-misfit']))
  assert.match(lesson.shows(lesson.card()), /用一道题改进方法.*改进哪一条.*概括原因/su)
  assert.equal(lesson.field(zh.methodTryWhich).props.value, LAYERS.id, 'the one that was not enough')
  assert.equal(lesson.field(zh.methodTryNote).props.value, '还要写思想条件', 'what the teacher found missing')
  await lesson.fill(zh.methodTryNote, ' 少一层 ')
  await lesson.press(zh.methodTryStart)
  const [{ board, ...sent }] = lesson.sent('method/try')
  assert.deepEqual(sent, { id: LAYERS.id, question: '概括原因', pictureIds: ['pic_history1'], note: '少一层' })
  for (const words of ['先看题。', '板书4', '下课。']) assert.ok(board.includes(words), 'all there is on the board')
  assert.match(lesson.shows(lesson.card()), /这条方法要改一改漏了思想条件。改名三层法 → 四层法新增步骤 再看思想条件/u)
  assert.deepEqual(lesson.state.methods[1].steps.length, 2, 'nothing is kept yet')
  await lesson.press(zh.methodTryKeep)
  const [{ tried }] = lesson.sent('method/save')
  assert.deepEqual(tried, { mark: methodMark(LAYERS), why: '漏了思想条件。', question: '概括原因' })
  assert.match(lesson.shows(lesson.card()), /改好了。以前的样子在改动记录里。撤回这次改动.*再看思想条件.*改动记录 1/su)
  assert.deepEqual(lesson.tags(lesson.named('aha-captionRow')[0]), ['📐「四层法」在这题上不够用补进方法'], 'the tag has its name of now, for what was said by its old one')
  // Taken back at once, and that again.
  await lesson.press(zh.methodTakeBack)
  assert.match(lesson.shows(lesson.card()), /退回好了。/u)
  assert.deepEqual([lesson.state.methods[1].steps.length, lesson.state.methods[1].past.map(entry => entry.how)], [2, ['back', 'question']])
  await lesson.press(zh.methodTakeBack)
  assert.equal(lesson.state.methods[1].steps.length, 3)
})

page('a question asked in class is the one a method is tried on, with its own board', async render => {
  const asides = [{ id: 'asd_history1', kind: 'question', question: '这道怎么做？', quote: { text: '材料一', from: 'page' }, anchorStepId: 's1', steps: [{ id: 's1', say: '按四步审题法来。', ops: [{ id: 'o1', t: 'p', text: '答案在此' }] }] }]
  const lesson = await teach(render, { asides }, { tries: [{ verdict: 'holds', reason: '够用。' }] })
  await lesson.until('答案在此')
  await lesson.press('', lesson.home, lesson.named('aha-methodTag')[0])
  await lesson.press(zh.methodTryThis)
  await lesson.press(zh.methodTryStart)
  const [{ question, board }] = lesson.sent('method/try')
  assert.equal(question, '材料一\n\n这道怎么做？')
  assert.ok(board.includes('答案在此') && !board.includes('先看题'), board)
  // A step of the lesson itself has no question but what is on its board.
  await key('Escape')
  await lesson.press(zh.play)
  await lesson.until('板书2')
  await lesson.press('', lesson.home, lesson.named('aha-methodTag').at(-1))
  await lesson.press(zh.methodTryThis)
  assert.ok(lesson.shows(lesson.card()).includes(zh.methodTriedBoard))
})

// ── questions ───────────────────────────────────────────────────────────────

const ITEM = { id: 'i1', kind: 'choice', prompt: '反映了什么？', options: [{ id: 'a', text: '一直限制' }, { id: 'b', text: '态度在变' }], answer: 'b', explanation: '按四步审题法，两个时间都要看。', hints: ['想想三层法'], conceptIds: [] }
const ask = (render, props = {}, options) => render(withCard(h(bundle.ItemCard, { item: ITEM, from: { courseId: 'crs_history1' }, askConfidence: false, draft: { response: 'a' }, ...props })), options)

page('an answered question names the methods it goes by, and can improve one', async render => {
  const question = await ask(render, {}, { tries: [{ verdict: 'other', reason: '这是材料题。' }, { verdict: 'holds', reason: '够用。' }] })
  assert.deepEqual([question.tags(), question.sent('method/used'), question.buttons(`📐 ${zh.methodImprove}`).length], [[], [], 0], 'not before it is answered')
  await question.press(zh.submit)
  assert.deepEqual(question.sent('method/used'), [{ courseId: 'crs_history1' }])
  assert.deepEqual(question.tags(), ['📐四步审题法出自「选择题技巧」第 10 页', '📐三层法出自「答题课」「怎么审题」等 2 处'])
  await question.press(`📐 ${zh.methodImprove}`)
  assert.equal(question.field(zh.methodTryWhich).props.value, FOUR.id, 'the first it names')
  assert.ok(question.shows(question.card()).includes('反映了什么？\\\nA. 一直限制\\\nB. 态度在变'), 'every option on a line of its own')
  await question.press(zh.methodTryStart)
  assert.deepEqual(question.sent('method/try'), [{ id: FOUR.id, question: '反映了什么？\nA. 一直限制\nB. 态度在变', answer: 'B. 态度在变\n按四步审题法，两个时间都要看。', response: 'A. 一直限制', note: '' }])
  assert.match(question.shows(question.card()), /不用改，这道题不归它管这是材料题。/u)
  assert.equal(question.buttons(zh.methodTryKeep).length, 0)
  // Another method is as good as any.
  await question.press(zh.methodTryAgain)
  await question.fill(zh.methodTryWhich, LAYERS.id)
  await question.press(zh.methodTryStart)
  assert.equal(question.sent('method/try')[1].id, LAYERS.id)
  assert.match(question.shows(question.card()), /不用改，这条方法管用够用。/u)
})

page('the comment on an open answer names them as well', async render => {
  const open = { id: 'i2', kind: 'short', prompt: '概括原因', answer: '根本原因', rubric: [], explanation: '分层写。', conceptIds: [] }
  const question = await ask(render, { item: open, draft: { response: '不知道' } }, { methods: [LAYERS, { ...FOUR, on: false }], answers: { 'lesson/grade': () => ({ score: 0, verdict: 'incorrect', feedback: '少了三层法的第一步。', errorTag: '' }) }, tries: [{ verdict: 'holds', reason: 'r' }] })
  await question.press(zh.submit)
  assert.equal(question.tags().length, 1)
  await question.press(`📐 ${zh.methodImprove}`)
  assert.equal(question.field(zh.methodTryWhich), undefined, 'one in use: nothing to choose')
  await question.press(zh.methodTryStart)
  assert.deepEqual(question.sent('method/try')[0].response, '不知道\n少了三层法的第一步。')
})

page('with no method in use there is nothing to improve', async render => {
  const question = await ask(render, {}, { methods: [{ ...FOUR, on: false }] })
  await question.press(zh.submit)
  assert.deepEqual([question.tags().length, question.buttons(`📐 ${zh.methodImprove}`).length], [1, 0])
  await question.press('', question.home, question.named('aha-methodTag')[0])
  assert.ok(question.shows(question.card()).includes(zh.methodIsOff))
})

page('a mistake improves a method, as the book keeps it', async render => {
  const lesson = { id: 'les_history1', title: '洋务运动', summary: '', objectives: [], concepts: [], estMinutes: 10, kind: 'lesson' }
  const course = { id: 'crs_history1', title: '晚清史', emoji: '🏯', status: 'ready', settings: {}, projects: [], materialIds: [], filing: { subject: 'history' }, units: [{ id: 'unt_history1', title: '单元', summary: '', objectives: [], lectures: [{ id: 'lec_history1', title: '章', lessons: [lesson] }] }] }
  const source = { kind: 'practice', lessonId: lesson.id, itemId: 'i1' }
  const row = { key: 'practice:les_history1:i1', sig: 'abc', source, lessonId: lesson.id, unitId: null, kind: 'choice', prompt: '反映了什么？', figure: false, answer: 'A. 一直限制', wrong: 1, lastWrongAt: '2027-01-01T00:00:00.000Z', dueAt: '2027-01-02T00:00:00.000Z', resolvedAt: null }
  const book = await render(withCard(h(bundle.CourseScreen, { courseId: course.id, tab: 'practice' })), { tries: [{ verdict: 'holds', reason: 'r' }], answers: { 'course/get': () => ({ course, progress: { lessons: {}, concepts: {} }, ready: { boards: [], practice: [], sheets: [], cards: { units: {}, old: 0, review: 0, decks: 0 } }, mistakes: [row], jobs: {} }), 'exam/for-course': () => ({ exams: [] }) } })
  await book.press(`📐 ${zh.methodImprove}`)
  assert.equal(book.field(zh.methodTryWhich).props.value, '', 'the learner says which')
  assert.equal(book.buttons(zh.methodTryStart).length, 0)
  await book.fill(zh.methodTryWhich, FOUR.id)
  await book.press(zh.methodTryStart)
  assert.deepEqual(book.sent('method/try'), [{ id: FOUR.id, question: '反映了什么？', source: { ...source, courseId: course.id }, sig: 'abc', note: '' }])
})

page('a question of a marked mock paper goes along with the passage it is on', async render => {
  const structure = normalizeStructure({ title: '期末', minutes: 60, sections: [{ title: '材料题', kind: 'reading', passages: 1, count: 2, points: 3 }] })
  const written = writtenSection({ items: [{ kind: 'group', stem: '材料一：1861 年设总理衙门。', parts: [{ kind: 'choice', prompt: '反映了什么？', options: ['一直限制', '态度在变'], answer: 1, explanation: '按四步审题法来。' }, { kind: 'choice', prompt: '还有呢？', options: ['甲', '乙'], answer: 0, explanation: '不用方法。' }] }] }, structure.sections[0])
  const paper = { ...assemblePaper(structure, new Map([['s1', written]])), id: 'ppr_history1', n: 1, structure, language: 'zh-CN' }
  const [first, second] = paperQuestions(paper).map(({ item }) => item)
  const grades = { [first.id]: { ...gradeOf(first, 0), feedback: '漏了三层法。' }, [second.id]: gradeOf(second, 0) }
  const attempt = { mode: 'screen', handedInAt: '2027-01-01T01:00:00.000Z', clock: { ms: 60_000 }, answers: { [first.id]: { response: 'a' }, [second.id]: {} }, grades, score: paperScore(paper, grades) }
  const report = await render(withCard(h(bundle.PaperScreen, { examId: 'exm_history1', paperId: paper.id })), { tries: [{ verdict: 'holds', reason: 'r' }], answers: { 'paper/get': () => ({ exam: { id: 'exm_history1', title: '期末考试', day: '2099-01-14' }, course: { id: 'crs_history1', title: '晚清史' }, paper, attempt }) } })
  assert.deepEqual(report.named('aha-reviewQuestion').map(question => report.tags(question).length), [2, 0], 'by its explanation and by the note')
  assert.deepEqual(report.sent('method/used'), [{ courseId: 'crs_history1' }])
  await report.press(`📐 ${zh.methodImprove}`, report.named('aha-reviewQuestion')[0])
  await report.press(zh.methodTryStart)
  const [{ question, response }] = report.sent('method/try')
  assert.ok(question.startsWith('材料一：1861 年设总理衙门。\n\n反映了什么？\nA. '), question)
  assert.ok(response.endsWith('\n漏了三层法。'), response)
})

// ── on its card and in the library ──────────────────────────────────────────

page('in the library a method is improved with a question pasted in, and shows its history', async render => {
  const before = changeMethod(changeMethod(FOUR, { title: '四步法' }, { how: 'edit', at: '2026-12-31T00:00:00.000Z' }), { title: '四步审题法', steps: ['锁时空', '抓主语', '回扣'] }, { how: 'distill', why: '多了一步。', at: '2027-01-01T00:00:00.000Z' })
  const library = await render(withCard(h(bundle.MaterialsScreen, { page: 'methods' })), { methods: [before, method('own00001', '自己的', { sources: [], subject: null })], gone: ['mat_skills01'], tries: [{ verdict: 'change', reason: '要看两个时间。', method: { steps: ['锁时空，几个都圈', '抓主语', '回扣'] } }], answers: { 'material/list': () => [], 'folder/list': () => ({ folders: [] }), 'library/courses': () => ({ courses: [] }) } })
  assert.match(library.shows(), /出自「选择题技巧」 第 10 页（已删）/u)
  assert.equal(library.home.findAll(node => node.props['data-page-link']).length, 0, 'nothing to open there any more')
  await library.press(zh.methodTryOne)
  assert.ok(library.shows(library.card()).includes('用一道题改进「四步审题法」'))
  assert.equal(library.buttons(zh.methodTryStart)[0].props.disabled, true)
  await library.fill(zh.methodTryQuestion, ' 1861 年和 1895 年…… ')
  await library.fill(zh.methodTryAnswer, 'B')
  await library.press(zh.methodTryStart)
  assert.deepEqual(library.sent('method/try'), [{ id: FOUR.id, question: '1861 年和 1895 年……', answer: 'B', pictureIds: [], note: '' }])
  assert.match(library.shows(library.card()), /调整步骤 锁时空，几个都圈/u)
  // Changed by the learner before it is kept.
  await library.press(zh.methodTryEdit)
  const steps = library.home.findAll(node => node.type === 'textarea' && node.props.placeholder === zh.methodStepsPlaceholder)[0]
  await act(async () => { steps.props.onChange({ currentTarget: { value: '锁时空，几个都圈出来\n抓主语\n回扣' } }) })
  await library.press(zh.save)
  assert.deepEqual(library.sent('method/save').map(({ method: said, tried }) => [said.steps[0], tried.why]), [['锁时空，几个都圈出来', '要看两个时间。']])
  await library.press('改动记录 3', library.card())
  const history = library.shows(library.card())
  assert.match(history, /「四步审题法」的改动记录.*用一道题改进的.*撤回这次改动要看两个时间。题目：1861 年和 1895 年……调整步骤 锁时空，几个都圈出来.*提炼时补充的.*退回到这次改动之前多了一步。.*自己改的.*退回到这次改动之前/su)
  // Back to the very first.
  await library.press('', library.card(), library.buttons(zh.methodGoBack).at(-1))
  assert.deepEqual(library.sent('method/back'), [{ id: FOUR.id, n: 1 }])
  assert.deepEqual(library.state.methods[0].steps, ['锁时空', '抓主语'])
  assert.match(library.shows(library.card()), /退回好了。/u)
  await library.press('close', library.card())
  assert.equal(library.card(), undefined)
  // The page under the card shows it as it is now, and opens its history.
  await library.press('改动记录 4')
  assert.match(library.shows(library.card()), /退回到以前.*那次改动之前/su)
  assert.deepEqual([library.named('aha-methodHistory')[0].children.length, library.buttons(zh.methodTakeBack, library.card()).length, library.buttons(zh.methodGoBack, library.card()).length], [4, 1, 2], 'not to what it says now')
})

page('a method changed meanwhile is tried again as it is by now', async render => {
  const question = await ask(render, {}, { tries: [{ verdict: 'change', reason: 'r', method: { steps: ['新的'] } }] })
  await question.press(zh.submit)
  await question.press(`📐 ${zh.methodImprove}`)
  await question.press(zh.methodTryStart)
  question.state.methods[0] = { ...question.state.methods[0], steps: ['别处改的'] }
  await question.press(zh.methodTryKeep)
  assert.ok(question.shows(question.card()).includes(zh['err_method-changed']))
  assert.equal(question.buttons(zh.methodTryStart).length, 1)
  await question.press(zh.methodShow)
  assert.ok(question.shows(question.card()).includes('别处改的'))
})

page('a failed try, a stopped one and a method deleted meanwhile are said', async render => {
  const question = await ask(render, {}, { tries: [{ failed: 'llm-quota' }, { verdict: 'holds', reason: 'r' }] })
  await question.press(zh.submit)
  await question.press(`📐 ${zh.methodImprove}`)
  await question.press(zh.methodTryStart)
  assert.equal(question.card().findAll(node => node.props.role === 'alert').length > 0, true)
  await question.press(zh.methodTryStart)
  assert.match(question.shows(question.card()), /管用/u)
  await key('Escape')
  question.state.methods = []
  await question.press('', question.home, question.named('aha-methodTag')[0])
  assert.equal(question.card().findAll(node => node.props.role === 'alert').length > 0, true)
})

page('a place the method is from opens over its card, which stays', async render => {
  const question = await ask(render)
  await question.press(zh.submit)
  await question.press('', question.home, question.named('aha-methodTag')[0])
  await question.press('第 10 页', question.card())
  assert.deepEqual(question.sent('material/places'), [{ id: BOOK.materialId }])
  assert.ok(question.shows().includes('第 12 页的字'), 'the place in the file')
  await key('Escape')
  assert.ok(question.card(), 'one after the other')
  assert.equal(question.shows().includes('第 12 页的字'), false)
  await key('Escape')
  assert.equal(question.card(), undefined)
})
