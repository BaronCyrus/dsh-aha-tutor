import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { parseHTML } from 'linkedom'
import { build } from 'tsdown'

import { assemblePaper, gradeOf, normalizeStructure, paperQuestions, paperScore, writtenSection } from '../src/core/exam.js'
import { en, format, zh } from '../src/ui/i18n.js'

// Selecting something to ask the teacher about, on a page as the browser has
// it: a real document (linkedom), with the selection, the layout and the
// mouse made up. What only a browser can do (which letter is under the mouse,
// what a drag selects) is checked by hand in DSH.

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const COURSE = 'crs_electric001'
const LESSON = 'les_electric001'
const BOOK = 'mat_physics0001'

// ── a browser, as much of one as this needs ─────────────────────────────────

const { document, Event, HTMLElement, Element, Node } = parseHTML('<!doctype html><html><head></head><body></body></html>')
// React listens for typing only where the document knows of it.
document.oninput = null
document.compatMode = 'CSS1Compat'
const heard = []
const store = new Map()
let frames = []
let clock = 0
// Everything is 1000 by 700, at the top left.
const boxOf = ([left, top, right, bottom]) => ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top })
Object.assign(Element.prototype, {
  // The buttons beside a selection are moved by a transform.
  getBoundingClientRect() {
    const [x, y] = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/u.exec(this.classList.contains('aha-askBar') ? this.style.transform : '')?.slice(1).map(Number) ?? [0, 0]
    return boxOf([x, y, x + 1000, y + 700])
  },
  scrollTo() {}, scrollIntoView() {}, setPointerCapture() {},
})
for (const [name, value] of Object.entries({ offsetWidth: 200, offsetHeight: 40, clientWidth: 1000, clientHeight: 600, scrollHeight: 600, offsetLeft: 0 })) Object.defineProperty(HTMLElement.prototype, name, { get: () => value, configurable: true })
// Pages of the board, one under the other.
Object.defineProperty(HTMLElement.prototype, 'offsetTop', { get() { return Number(this.dataset?.frame ?? 0) * 1000 }, configurable: true })
Object.defineProperty(HTMLElement.prototype, 'focus', { value() { active = this }, configurable: true })
Object.defineProperty(HTMLElement.prototype, 'blur', { value() { if (active === this) active = document.body }, configurable: true })
let active = document.body
Object.defineProperty(document, 'activeElement', { get: () => (active?.isConnected ? active : document.body), configurable: true })

class Range {
  constructor(at) { Object.assign(this, at) }
  get commonAncestorContainer() { let node = this.startContainer; while (!node.contains(this.endContainer)) node = node.parentNode; return node }
  cloneRange() { return new Range({ ...this }) }
  setStart(node, offset) { Object.assign(this, { startContainer: node, startOffset: offset }) }
  setEnd(node, offset) { Object.assign(this, { endContainer: node, endOffset: offset }) }
  selectNodeContents(node) { this.setStart(node, 0); this.setEnd(node, node.data?.length ?? node.childNodes.length) }
  intersectsNode(node) { return node.contains(this.startContainer) || node.contains(this.endContainer) }
  getClientRects() { return this.startContainer.isConnected ? [boxOf(this.rect ?? [100, 100, 300, 120])] : [] }
}
let selected = null
let backward = false
const selection = {
  get isCollapsed() { return !selected },
  get rangeCount() { return selected ? 1 : 0 },
  get anchorNode() { return selected && (backward ? selected.endContainer : selected.startContainer) },
  get focusNode() { return selected && (backward ? selected.startContainer : selected.endContainer) },
  get direction() { return backward ? 'backward' : 'forward' },
  getRangeAt: () => selected,
  removeAllRanges() { selected = null },
  addRange(range) { selected = range },
}
document.createRange = () => new Range({})
// What is under the mouse.
let under = null
let caret = null
document.elementFromPoint = () => under
document.caretPositionFromPoint = () => caret
const lit = new Map()

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document, HTMLElement, Element, Node,
  window: {
    document, HTMLIFrameElement: class {}, innerWidth: 1000, innerHeight: 700,
    addEventListener: (type, handler, options) => heard.push({ type, handler, capture: options === true || options?.capture === true }),
    removeEventListener: (type, handler) => { const at = heard.findIndex(entry => entry.type === type && entry.handler === handler); if (at >= 0) heard.splice(at, 1) },
    getSelection: () => selection,
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
  },
  MutationObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({ overflow: 'visible', colorScheme: 'light', getPropertyValue: () => '' }),
  requestAnimationFrame: callback => frames.push(callback),
  cancelAnimationFrame() {},
  CSS: { highlights: lit },
  Highlight: class extends Set {},
  shelf: Object.assign([], { fail: null }),
})
Object.defineProperty(performance, 'now', { value: () => clock, configurable: true })

const need = createRequire(import.meta.url)
let ui
let React
let createRoot
let outDir

before(async () => {
  React = need('react')
  ;({ createRoot } = need('react-dom/client'))
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-ui-ask-'))
  const fixture = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { ask: fixture('ask.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': fixture('primitives.js') },
    plugins: [{ name: 'no-pdf', resolveId: id => (id === './book.js' ? fixture('book.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^ask\.m?js$/u.test(name))
  ui = await import(pathToFileURL(join(outDir, file)).href)
})
after(async () => { await rm(outDir, { recursive: true, force: true }) })

// Nodes are compared with ===, never handed to assert: when it fails, it
// would print the whole document.
const h = (...args) => React.createElement(...args)
const act = body => React.act(body)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
// Long enough for a selection made with the keyboard to count as over.
const settle = (ms = 5) => act(async () => { await pause(ms) })

// ── a page to select on ─────────────────────────────────────────────────────

const PLACES = { id: BOOK, title: '物理必修三', kind: 'pdf', unit: 'page', count: 3, labels: ['', '1', '2'], original: { bytes: 9000 }, pdfjs: '6.4.299' }

function asking(name, body) {
  test(name, async () => {
    selected = null
    backward = false
    under = null
    caret = null
    active = document.body
    frames = []
    globalThis.shelf.length = 0
    lit.get('aha-asked')?.clear()
    const open = []
    try {
      await body((...args) => render(open, ...args))
    } finally {
      for (const unmount of open) await unmount()
    }
    assert.deepEqual(heard.splice(0), [], 'nothing goes on listening')
  })
}

async function render(open, element, { answers = {}, scope = null, language = 'zh' } = {}) {
  const calls = []
  // Answers still being written: [{ job, partial(steps), done(result), fail(error) }].
  const writing = []
  const all = {
    'material/books': () => ({ books: [] }),
    'material/places': () => PLACES,
    'lesson/ask': () => ({ job: { id: 'job_answer001' } }),
    'quote/explain': () => ({ job: { id: 'job_board0001' } }),
    ...answers,
  }
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await all[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value === undefined ? {} : value)
    },
    follow: (first, { onPartial, signal } = {}) => new Promise((resolve, reject) => {
      writing.push({ job: first?.job, partial: steps => act(async () => onPartial?.(steps)), done: result => act(async () => resolve(result)), fail: error => act(async () => reject(error)) })
      signal?.addEventListener('abort', () => reject(new Error('gone')))
    }),
    cancel() {},
  }
  const speech = { configure() {}, cancel() {}, pause() {}, resume() {}, prefetch() {}, setRate() {}, speak: () => ({ done: Promise.resolve({ silent: true }) }) }
  const words = language === 'en' ? (key, values) => format(en[key] ?? key, values) : t
  const value = { api, t: words, speech, settings: {}, dsh: {}, language, navigate() {}, toast() {} }
  const home = document.createElement('div')
  home.className = 'aha'
  document.body.appendChild(home)
  const mount = createRoot(home)
  const show = (screen, inner = element) => act(async () => { mount.render(h(ui.AppContext.Provider, { value }, h(ui.AskProvider, { scope, screen }, h(ui.PagesProvider, { scope: null, screen }, inner)))) })
  open.push(async () => { await act(async () => mount.unmount()); home.remove() })
  await show(1)
  await settle()

  const $ = selector => home.querySelector(selector)
  const $$ = selector => [...home.querySelectorAll(selector)]
  const button = label => $$('button').find(node => node.textContent.trim() === label || node.getAttribute('aria-label') === label) ?? $$('button').find(node => node.textContent.includes(label))
  const send = (node, type, more) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), more))
  const fire = (node, type, more = {}) => act(async () => { send(node, type, more) })
  // The browser tells of a release and of the click it makes in one go: no
  // timer runs in between, however busy the machine is.
  const release = (node, more) => act(async () => {
    send(node, 'pointerup', { button: 0 })
    send(node, 'click', { detail: 1, ...more })
  })
  const page = {
    home, $, $$, button, show, writing, calls,
    fire,
    shows: () => home.textContent,
    press: async label => {
      const node = typeof label === 'string' ? button(label) : label
      assert.ok(node, `no button ${label} in: ${home.textContent}`)
      assert.ok(!node.hasAttribute('disabled'), `${label} is off`)
      await fire(node, 'pointerdown', { button: 0 })
      await release(node)
      await settle()
    },
    // Dragged over words: from an offset in one text to one in another.
    async select(from, start, to = from, end = to.data.length, { back = false, ms = 5 } = {}) {
      await fire(from.parentNode, 'pointerdown', { button: 0 })
      selected = new Range({ startContainer: from, startOffset: start, endContainer: to, endOffset: end })
      backward = back
      await fire(to.parentNode, 'pointerup', { button: 0 })
      await settle(ms)
    },
    // A click: a press and a release where the mouse has not moved.
    async click(node, more = {}) {
      under = node
      await fire(node, 'pointerdown', { button: 0 })
      if (!more.keeps) selected = null
      await release(node, { clientX: 0, clientY: 0, ...more })
      await settle()
    },
    // The buttons beside a selection, or null.
    bar: () => $('.aha-askBar'),
    offers: () => { const bar = $('.aha-askBar'); return bar && [...bar.querySelectorAll('button')].map(node => node.textContent.replace(/^\P{L}+/u, '')) },
    sent: endpoint => calls.filter(([entry]) => entry === endpoint).map(([, payload]) => payload),
    // A text in a page, by what it says.
    text(words, within = home) {
      const find = node => { for (const child of node.childNodes) { if (child.nodeType === 3 && child.data.includes(words) && !child.parentNode.closest('.katex')) return child; const inner = child.nodeType === 1 ? find(child) : null; if (inner) return inner } return null }
      const found = find(within)
      assert.ok(found, `no text ${words} in: ${within.textContent}`)
      return found
    },
    type: async (field, words) => {
      const props = field[Object.keys(field).find(key => key.startsWith('__reactProps$'))]
      await act(async () => props.onChange({ currentTarget: { value: words } }))
    },
    run: ms => act(async () => { for (let i = 0; i < ms / 100; i += 1) { clock += 100; frames.splice(0).forEach(callback => callback()) } }),
  }
  page.until = async words => {
    for (let i = 0; i < 300 && !page.shows().includes(words); i += 1) await page.run(100)
    assert.ok(page.shows().includes(words), `${words} did not come: ${page.shows()}`)
    await settle()
  }
  return page
}

// A key pressed on a node: what the page hears, then the window, as far as
// nobody stops it. Returns whether the default was prevented.
async function key(name, node = document.body, more = {}) {
  let stopped = false
  const event = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), { key: name, ...more })
  Object.defineProperty(event, 'target', { value: node, configurable: true })
  const stop = event.stopImmediatePropagation.bind(event)
  event.stopImmediatePropagation = () => { stopped = true; stop() }
  event.stopPropagation = () => { stopped = true }
  await act(async () => {
    const listeners = [...heard]
    for (const { type, handler, capture } of listeners) if (type === 'keydown' && capture && !stopped) handler(event)
    if (!stopped) {
      delete event.target
      node.dispatchEvent(event)
    }
    for (const { type, handler, capture } of listeners) if (type === 'keydown' && !capture && !stopped) handler(event)
  })
  await settle()
  return event.defaultPrevented
}

const NOTES = () => h('div', null,
  h('nav', null, '设置和菜单的文字'),
  h(ui.Askable, { from: 'notes', title: '第一章笔记', scope: { materialIds: [BOOK] } }, h('h2', null, '静电场'), h('p', null, '电场强度等于试探电荷所受的力与电荷量的比值。'), h('p', null, '它是矢量。'), h(ui.Askable, { from: 'question', off: true }, h('p', null, '里面还没答的题目'))),
  h(ui.Askable, { from: 'question', off: true }, h('p', null, '还没答的题目在这里')),
)

asking('beside what is selected are two ways to ask about it, and nothing beside the rest', async render => {
  const page = await render(h(NOTES), { scope: { courseId: COURSE } })
  assert.ok(!page.bar())
  const line = page.text('电场强度等于')
  await page.select(line, 6, line, 10)
  assert.deepEqual(page.offers(), [zh.askExplain, zh.askWrite])
  // Under the end of the selection.
  assert.equal(page.bar().style.transform, 'translate(200px, 128px)')
  assert.equal(page.bar().style.visibility, '')
  // A press elsewhere puts them away; letting go while the words are still
  // selected (the page was dragged) brings them back.
  await page.fire(page.home, 'pointerdown')
  assert.ok(!page.bar())
  await page.fire(page.home, 'pointerup')
  await settle()
  assert.deepEqual(page.offers(), [zh.askExplain, zh.askWrite])

  for (const [words, why] of [['设置和菜单', 'the interface'], ['还没答的题目在这里', 'an unanswered question'], ['里面还没答', 'one inside something that can be asked about']]) {
    await page.select(page.text(words), 0)
    assert.ok(!page.bar(), why)
  }
  // Nothing to read in it.
  await page.select(line, line.data.length - 1)
  assert.ok(!page.bar())
  // A selection that ends outside its part is about what it holds of it.
  await page.select(page.text('它是矢量'), 2, page.text('还没答的题目在这里'), 3)
  await page.press(zh.askWrite)
  const [marked] = lit.get('aha-asked')
  assert.ok(line.parentNode.parentNode.contains(marked.endContainer), 'and only that is marked')
  await page.fire(page.bar(), 'submit')
  await settle()
  assert.equal(page.sent('quote/explain')[0].quote.text, '矢量。\n里面还没答的题目')
  await page.press(zh.explainClose)
  // The same for one that begins outside it.
  const menu = page.text('设置和菜单')
  await page.select(menu, 2, line, 4, { back: true })
  await page.press(zh.askWrite)
  assert.ok(line.parentNode.parentNode.contains([...lit.get('aha-asked')][0].startContainer))
  await page.fire(page.bar(), 'submit')
  await settle()
  assert.equal(page.sent('quote/explain')[1].quote.text, '静电场\n电场强度')
})

asking('the buttons follow the selection and go when it cannot be seen', async render => {
  const page = await render(h(NOTES))
  const line = page.text('电场强度等于')
  await page.select(line, 0, line, 4, { back: true })
  assert.equal(page.bar().style.transform, 'translate(8px, 52px)', 'over the start, when selected backwards')
  const scroll = async rect => {
    selected.rect = rect
    // The page keeps its own copy of the selection.
    Range.prototype.getClientRects = function rects() { return [boxOf(rect)] }
    await page.fire(page.home, 'scroll')
    await page.run(100)
  }
  const usual = Range.prototype.getClientRects
  try {
    await scroll([300, 300, 500, 320])
    assert.equal(page.bar().style.transform, 'translate(200px, 252px)')
    await scroll([300, -80, 500, -60])
    assert.equal(page.bar().style.visibility, 'hidden')
    await scroll([300, -10, 500, 10])
    assert.equal(page.bar().style.visibility, '', 'some of it shows')
    // Words that are gone (a caption goes on) are still asked about.
    Range.prototype.getClientRects = () => []
    await page.fire(page.home, 'scroll')
    await page.run(100)
    assert.equal(page.bar().style.visibility, '')
    await page.press(zh.askWrite)
    assert.equal(page.bar().style.transform, 'translate(200px, 18px)', 'where the words were last')
    await key('Escape')
  } finally {
    Range.prototype.getClientRects = usual
  }
  await page.select(line, 0)
  assert.deepEqual(page.offers(), [zh.askExplain, zh.askWrite])
  // Escape lets go, and does nothing else.
  assert.equal(await key('Escape'), true)
  assert.ok(!page.bar() && !selected)
  assert.equal(await key('Escape'), false)
})

asking('a selection made with the keyboard counts once it stops changing', async render => {
  const page = await render(h(NOTES))
  const line = page.text('电场强度等于')
  selected = new Range({ startContainer: line, startOffset: 0, endContainer: line, endOffset: 4 })
  await page.fire(document, 'selectionchange')
  await settle(20)
  assert.ok(!page.bar())
  await settle(300)
  assert.deepEqual(page.offers(), [zh.askExplain, zh.askWrite])
})

asking('outside a class it is explained at a board over the page', async render => {
  const page = await render(h(NOTES), { scope: { courseId: COURSE, unitId: 'unt_electric001' } })
  const line = page.text('电场强度等于')
  await page.select(line, 6, line, 10)
  await page.press(zh.askExplain)
  assert.ok(!page.bar() && !selected)
  const [{ newThreadId, ...sent }] = page.sent('quote/explain')
  assert.match(newThreadId, /^thd_/u)
  assert.deepEqual(sent, {
    quote: { text: '试探电荷', before: '静电场\n电场强度等于', after: '所受的力与电荷量的比值。\n它是矢量。\n里面还没答的题目', from: 'notes', title: '第一章笔记' },
    question: '',
    scope: { courseId: COURSE, unitId: 'unt_electric001', materialIds: [BOOK] },
  })
  const layer = page.$('.aha-explain')
  assert.equal(layer.getAttribute('aria-label'), zh.askLayer)
  assert.ok(layer.textContent.includes('“试探电荷”') && layer.textContent.includes(zh.explainSaved))
  assert.deepEqual(page.sent('material/books'), [{ scope: { kind: 'course', courseId: COURSE } }], 'the course’s textbooks open beside it')
  await page.writing[0].partial([{ id: 's1', say: '它很小。', ops: [{ id: 'o1', t: 'p', text: '电荷量要小' }] }])
  await page.until('电荷量要小')
  // What is on that board is asked about on it.
  await page.select(page.text('电荷量要小', page.$('.aha-board')), 0)
  await page.press(zh.askExplain)
  assert.deepEqual(page.sent('lesson/ask').map(({ quote, scope }) => [quote.text, quote.from, scope.kind, scope.id]), [['电荷量要小', 'board', 'thread', newThreadId]])
  assert.equal(page.sent('quote/explain').length, 1)
  await page.press(zh.explainClose)
  assert.ok(!page.$('.aha-explain'))
  assert.ok(page.text('电场强度等于'), 'the page under it is as it was')
})

asking('a question is written beside the selection, which stays marked', async render => {
  const page = await render(h(NOTES))
  const line = page.text('电场强度等于')
  await page.select(line, 6, line, 10)
  await page.press(zh.askWrite)
  const field = () => page.$('.aha-askBar textarea')
  assert.ok(document.activeElement === field())
  assert.ok(page.bar().textContent.includes('“试探电荷”'))
  assert.equal(lit.get('aha-asked').size, 1)
  selected = null
  // Without a question it can only be explained.
  assert.ok(page.button(zh.askExplain))
  await page.type(field(), '为什么要小？')
  assert.equal(page.$$('.aha-askBar button').at(-1).textContent, zh.ask)
  // A press beside a question begun does not lose it.
  await page.click(page.text('它是矢量').parentNode)
  assert.ok(field())
  // Nor does the page hear what is typed.
  let under = 0
  const count = () => { under += 1 }
  window.addEventListener('keydown', count)
  await key('Enter', field(), { shiftKey: true })
  assert.deepEqual([under, page.sent('quote/explain').length], [0, 0])
  await key('Enter', field())
  window.removeEventListener('keydown', count)
  assert.equal(under, 0)
  assert.deepEqual(page.sent('quote/explain').map(({ question, quote }) => [question, quote.text]), [['为什么要小？', '试探电荷']])
  assert.equal(lit.get('aha-asked').size, 0)
  assert.ok(page.$('.aha-explain').textContent.includes('“试探电荷” 为什么要小？'))
  await page.press(zh.explainClose)

  // An empty one goes with a press elsewhere, or with Escape or Cancel.
  for (const leave of [() => page.click(page.text('它是矢量').parentNode), () => key('Escape', field()), () => page.press(zh.cancel)]) {
    await page.select(line, 6, line, 10)
    await page.press(zh.askWrite)
    selected = null
    await leave()
    assert.ok(!page.bar())
    assert.equal(lit.get('aha-asked').size, 0)
  }
  // Going to another screen puts everything away.
  await page.select(line, 6, line, 10)
  await page.show(2)
  assert.ok(!page.bar())
})

// ── in class ────────────────────────────────────────────────────────────────

const say = (n, words, ops = [], more = {}) => ({ id: `s${n}`, say: words, ops: ops.map((op, index) => ({ id: `s${n}o${index + 1}`, ...op })), ...more })
const STEPS = [
  say(1, '同学你好，今天讲电场强度。', [{ t: 'title', text: '电场强度' }, { t: 'p', text: '力与电荷量之比' }, { t: 'math', tex: 'E=\\frac{F}{q}' }]),
  say(2, '它有三个特点。', [{ t: 'list', items: ['是矢量', '单位是 $N/C$'], ordered: false }, { t: 'table', head: ['量', '单位'], rows: [['力', 'N'], ['电荷量', 'C']] }, { t: 'code', lang: 'python', code: 'def field(f, q):\n    return f / q' }, { t: 'svg', svg: '<svg viewBox="0 0 10 10"><text>q</text></svg>', caption: '试探电荷' }, { t: 'plot', fns: [{ expr: 'x' }], params: [], points: [], lines: [], shades: [], tangents: [] }]),
  say(3, '下一页讲电场线。', [{ t: 'page', title: '电场线' }, { t: 'p', text: '从正电荷出发' }]),
]
const teach = (render, props = {}, more) => render(h(ui.Classroom, { scope: { kind: 'lesson', courseId: COURSE, lessonId: LESSON }, title: '电场强度', steps: STEPS, objectives: ['说清电场强度'], tour: false, ...props }), more)
const op = (page, id) => page.$(`[data-op="${id}"]`)
const ANSWER = [{ id: 's1', say: '好，单看这里。', ops: [{ id: 'o1', t: 'p', text: '这里是答案' }] }]
const camera = page => /-?[\d.]+px, (-?[\d.]+)px/u.exec(page.$('.aha-canvasWorld').style.transform)[1]

asking('in class what is selected is explained on its board, where the lesson is', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  const words = page.text('力与电荷量之比')
  await page.select(words, 2, words, 5)
  assert.ok(page.button(zh.pause), 'selecting does not stop the lesson')
  await page.press(zh.askExplain)
  assert.ok(page.button(zh.play), 'asking does')
  const [sent] = page.sent('lesson/ask')
  assert.deepEqual([sent.question, sent.scope, sent.stepIndex, sent.anchorStepId], ['', { kind: 'lesson', courseId: COURSE, lessonId: LESSON }, 2, 's3'])
  assert.deepEqual([sent.quote.text, sent.quote.from], ['电荷量', 'board'])
  assert.ok(sent.quote.before.endsWith('力与') && sent.quote.after.startsWith('之比\n$E=\\frac{F}{q}$'))
  assert.deepEqual(Object.keys(sent.quote).sort(), ['after', 'before', 'from', 'text'], 'nothing of the page itself is sent')
  // While it is written, the transcript says what is being answered.
  const asked = () => page.$$('.aha-line').find(node => node.dataset.kind === 'question')
  assert.equal(asked().querySelector('.aha-lineQuote').textContent, '“电荷量”')
  assert.ok(asked().textContent.endsWith(zh.askExplain))
  assert.equal(asked().getAttribute('aria-disabled'), 'true')
  await page.writing[0].partial(ANSWER)
  await page.writing[0].done({ steps: ANSWER, aside: { id: 'asd_answer0001' } })
  await page.until('这里是答案')
})

asking('a question about it goes through the question box', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  await page.click(op(page, 's1o3'))
  assert.equal(op(page, 's1o3').getAttribute('data-asked'), 'true')
  await page.press(zh.askWrite)
  const field = page.$('.aha-askBox textarea')
  assert.ok(document.activeElement === field)
  assert.ok(!page.bar())
  const chip = () => page.$('.aha-askQuoted')
  assert.equal(chip().getAttribute('title'), '$E=\\frac{F}{q}$')
  assert.equal(op(page, 's1o3').getAttribute('data-asked'), 'true', 'it stays marked on the board')
  assert.equal(field.getAttribute('placeholder'), zh.askQuotePlaceholder)
  const submit = () => page.$('.aha-askBox button[type=submit]')
  assert.equal(submit().textContent, zh.askExplain)
  await page.type(field, '为什么是比值？')
  assert.equal(submit().textContent, zh.ask)
  await page.fire(page.$('.aha-askBox'), 'submit')
  await settle()
  assert.deepEqual(page.sent('lesson/ask').map(({ question, quote }) => [question, quote.text]), [['为什么是比值？', '$E=\\frac{F}{q}$']])
  assert.ok(!chip() && !op(page, 's1o3').hasAttribute('data-asked'))

  // It could not be answered: both come back for another try.
  await page.writing[0].fail(Object.assign(new Error('x'), { code: 'model-failed' }))
  await settle()
  assert.equal(chip().getAttribute('title'), '$E=\\frac{F}{q}$')
  assert.equal(page.$('.aha-askBox textarea')[Object.keys(field).find(name => name.startsWith('__reactProps$'))].value, '为什么是比值？')
  await page.press(zh.askQuoteDrop)
  assert.ok(!chip())
  assert.equal(submit().textContent, zh.ask)
})

asking('while an answer is being written the next one waits in the box', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  await page.click(op(page, 's1o2'))
  await page.press(zh.askExplain)
  await page.click(op(page, 's1o3'))
  await page.press(zh.askExplain)
  assert.equal(page.sent('lesson/ask').length, 1)
  assert.equal(page.$('.aha-askQuoted').getAttribute('title'), '$E=\\frac{F}{q}$')
  assert.ok(page.$('.aha-askBox button[type=submit]').hasAttribute('disabled'))
  // Enter waits as well.
  await key('Enter', page.$('.aha-askBox textarea'))
  assert.equal(page.sent('lesson/ask').length, 1)
  await page.writing[0].partial(ANSWER)
  await page.writing[0].done({ steps: ANSWER })
  await key('Enter', page.$('.aha-askBox textarea'))
  assert.deepEqual(page.sent('lesson/ask').map(({ quote }) => quote.text), ['力与电荷量之比', '$E=\\frac{F}{q}$'])
})

asking('a click on the board takes a line, a formula or a picture', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  // What a click on this has the teacher asked about.
  const picks = async (node, more) => {
    await page.click(node, more)
    if (!page.bar()) return null
    await page.press(zh.askWrite)
    const found = page.$('.aha-askQuoted').getAttribute('title')
    await page.press(zh.askQuoteDrop)
    return found
  }
  assert.equal(await picks(op(page, 's1o2')), '力与电荷量之比')
  assert.equal(await picks(op(page, 's1o3').querySelector('.katex')), '$E=\\frac{F}{q}$')
  assert.equal(await picks(page.$('.aha-boardTitle')), '电场强度')
  const [first, second] = op(page, 's2o1').querySelectorAll('li')
  assert.deepEqual([await picks(first), await picks(second)], ['是矢量', '单位是 $N/C$'])
  assert.equal(await picks(op(page, 's2o2').querySelectorAll('td')[2]), '电荷量 | C')
  assert.equal(await picks(op(page, 's2o2').querySelector('th')), '量 | 单位\n力 | N\n电荷量 | C', 'the table by its head')
  // A picture: its caption, and how it is drawn.
  await page.click(op(page, 's2o4'))
  await page.press(zh.askExplain)
  const { quote } = page.sent('lesson/ask')[0]
  assert.deepEqual([quote.text, quote.figure], ['试探电荷', '<svg viewBox="0 0 10 10"><text>q</text></svg>'])
  await page.writing[0].done({ steps: ANSWER })
  await page.until('这里是答案')
  assert.equal(await picks(op(page, 's2o5')), zh.askFigure, 'one without a caption')

  // A line of code is selected as if by hand.
  const pre = op(page, 's2o3').querySelector('pre')
  caret = { offsetNode: pre.firstChild, offset: 25 }
  await page.click(pre)
  assert.equal(pre.firstChild.data.slice(selected.startOffset, selected.endOffset), 'return f / q')
  assert.deepEqual(page.offers(), [zh.askExplain, zh.askWrite])

  // Clicked again it is let go of, and so it is by a click on the blank.
  await page.click(op(page, 's1o2'))
  await page.click(op(page, 's1o2'))
  assert.ok(!page.bar())
  await page.click(op(page, 's1o2'))
  assert.ok(page.bar())
  await page.click(page.$('.aha-canvas'))
  assert.ok(!page.bar() && !op(page, 's1o2').hasAttribute('data-asked'))
  // Selected words, too: the browser keeps them when the blank is pressed.
  const words = page.text('力与电荷量之比')
  await page.select(words, 0)
  assert.ok(page.bar())
  await page.click(page.$('.aha-canvas'), { keeps: true })
  assert.ok(!page.bar() && !selected)
  // Not a second click of two, and not the board's own buttons.
  await page.click(op(page, 's1o2'), { detail: 2 })
  assert.ok(!page.bar())
  await page.click(page.$('.aha-canvasBar button'))
  assert.ok(!page.bar())
})

asking('the board holds still while something on it is asked about, then goes to the answer', async render => {
  const page = await teach(render)
  await page.until('是矢量')
  await page.click(op(page, 's1o2'))
  const held = camera(page)
  await page.until('从正电荷出发')
  assert.ok(page.button(zh.pause), 'the lesson goes on')
  assert.equal(camera(page), held)
  await key('Escape')
  assert.notEqual(camera(page), held, 'let go of, it catches up')
  const there = camera(page)

  // Moved away by hand to what was not clear: the answer brings it back.
  await page.fire(page.$('.aha-canvas'), 'wheel', { deltaX: 0, deltaY: -900, deltaMode: 0 })
  assert.notEqual(camera(page), there)
  await page.click(op(page, 's1o2'))
  await page.press(zh.askExplain)
  const away = camera(page)
  await settle()
  assert.equal(camera(page), away, 'not before it begins')
  await page.writing[0].partial([{ id: 's1', say: '答。', ops: [{ id: 'o1', t: 'page', title: '单讲' }, { id: 'o2', t: 'p', text: '答在这里' }] }])
  await page.until('答在这里')
  assert.notEqual(camera(page), away)
  assert.ok(!page.button(zh.canvasFollow))
})

asking('the board follows the teacher again when the lesson goes on without the question', async render => {
  const page = await teach(render)
  await page.until('是矢量')
  await page.click(op(page, 's1o2'))
  await page.press(zh.askWrite)
  const held = camera(page)
  await page.press(zh.play)
  await page.until('从正电荷出发')
  assert.notEqual(camera(page), held)
  assert.ok(page.$('.aha-askQuoted'), 'what it was about is still in the box')
})

asking('words are selected on the board, blank space drags it', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  const canvas = page.$('.aha-canvas')
  const mouse = (type, node, x, y, more = {}) => page.fire(node, type, { pointerType: 'mouse', pointerId: 1, button: 0, clientX: x, clientY: y, ...more })
  const words = page.text('力与电荷量之比')
  const drag = async (node, more) => {
    const from = camera(page)
    await mouse('pointerdown', node, 200, 110, more)
    const down = Object.assign(new Event('mousedown', { bubbles: true, cancelable: true }), { button: 0 })
    await act(async () => { node.dispatchEvent(down) })
    await mouse('pointermove', node, 200, 210, more)
    await mouse('pointerup', node, 200, 210, more)
    under = node
    await page.fire(node, 'click', { detail: 1 })
    await settle()
    return { moved: camera(page) !== from, kept: down.defaultPrevented }
  }
  // On the letters (the words are at 100 to 300 across, 100 to 120 down).
  caret = { offsetNode: words, offset: 2 }
  assert.deepEqual(await drag(words.parentNode), { moved: false, kept: false })
  // In the same line, beside them; the click that ends a drag picks nothing.
  selected = null
  caret = { offsetNode: null }
  await key('Escape')
  const field = page.$('.aha-askBox textarea')
  field.focus()
  assert.deepEqual(await drag(op(page, 's1o2')), { moved: true, kept: true })
  assert.ok(!page.bar())
  assert.ok(document.activeElement === document.body, 'the keyboard is the lesson’s again')
  // A finger drags the board wherever it is put.
  caret = { offsetNode: words, offset: 2 }
  assert.equal((await drag(words.parentNode, { pointerType: 'touch' })).moved, true)
  // Two clicks fit a page to the board, or select a word.
  const zoom = () => page.$('.aha-canvasZoom').textContent
  selected = new Range({ startContainer: words, startOffset: 0, endContainer: words, endOffset: 1 })
  under = words.parentNode
  await page.fire(canvas, 'dblclick')
  assert.equal(zoom(), '100%')
  selected = null
  // The canvas takes the mouse, so it is what the browser says was clicked.
  under = canvas.querySelector('.aha-frame')
  await page.fire(canvas, 'dblclick')
  assert.notEqual(zoom(), '100%')
})

asking('a textbook page beside the board goes with what is selected on it', async render => {
  const page = await teach(render, {}, { answers: { 'material/books': () => ({ books: [{ id: BOOK, title: '物理必修三', paged: true }], start: { materialId: BOOK, place: 2 } }), 'material/places': () => ({ ...PLACES, original: null }), 'material/place-text': ({ place }) => ({ text: `这是第${place}页，讲电场线。` }) } })
  await page.until('从正电荷出发')
  await page.press(zh.pagesTitle)
  const line = page.text('这是第2页')
  await page.select(line, 7, line, 10)
  await page.press(zh.askWrite)
  // Turned to another page meanwhile, it is still about that one.
  await page.press(zh.pageNext)
  await page.press(page.$('.aha-askBox button[type=submit]'))
  await page.fire(page.$('.aha-askBox'), 'submit')
  await settle()
  const [sent] = page.sent('lesson/ask')
  assert.deepEqual([sent.quote.text, sent.quote.from, sent.quote.title, sent.page], ['电场线', 'page', '物理必修三', { materialId: BOOK, place: 2 }])
  assert.equal('picture' in sent.quote || 'page' in sent.quote || 'spot' in sent.quote, false)
})

asking('a page drawn from its file goes along as it looks', async render => {
  const page = await teach(render, {}, { answers: { 'material/books': () => ({ books: [{ id: BOOK, title: '物理必修三', paged: true }], start: { materialId: BOOK, place: 2 } }) } })
  await page.until('从正电荷出发')
  await page.press(zh.pagesTitle)
  // The words pdf.js lays over the page.
  const words = document.createTextNode('画出来的一页')
  page.$('.aha-pageFrame').firstChild.appendChild(words)
  await page.select(words, 0, words, 3)
  await page.press(zh.askExplain)
  const [sent] = page.sent('lesson/ask')
  assert.deepEqual([sent.quote.text, sent.page], ['画出来', { materialId: BOOK, place: 2, image: '/9j/page2' }])
})

asking('held while something is selected, V asks about it', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  await page.click(op(page, 's1o2'))
  await key('v')
  assert.ok(!page.bar())
  assert.equal(page.$('.aha-askQuoted').getAttribute('title'), '力与电荷量之比')
})

asking('a lesson not begun has nothing to answer on', async render => {
  const page = await teach(render, { steps: [], stream: { id: 'job_writing01' } })
  await page.select(page.text('说清电场强度'), 0)
  assert.ok(!page.bar())
})

asking('a line of the transcript goes back there, unless its words are being selected', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  const line = page.$$('.aha-line')[0]
  const step = () => page.$('.aha-controls .aha-tag').textContent
  const last = step()
  const words = page.text('今天讲电场强度', line)
  await page.select(words, 0)
  await page.fire(line, 'click', { detail: 1 })
  assert.equal(step(), last)
  assert.ok(page.bar())
  selected = null
  await page.fire(line, 'click', { detail: 1 })
  assert.notEqual(step(), last)
  // The keyboard, too.
  await page.fire(page.$$('.aha-line')[2], 'keydown', { key: 'Enter' })
  assert.equal(step(), last)
})

asking('a check in class can be asked about once it is answered', async render => {
  const check = { id: 'ck1', kind: 'choice', prompt: '电场强度的单位是什么？', options: [{ id: 'a', text: '牛每库' }, { id: 'b', text: '库每牛' }], answer: 'a', explanation: '力除以电荷量。', conceptIds: [] }
  const page = await teach(render, { steps: [STEPS[0], say(2, '考一考你。', [], { check })] }, { answers: { 'lesson/record': () => ({ evidenceId: 'evd_abcdefgh1' }) } })
  await page.until('电场强度的单位是什么')
  await page.select(page.text('电场强度的单位'), 0)
  assert.ok(!page.bar())
  selected = null
  await page.press(page.$$('.aha-option')[1])
  await page.press(zh.confSure)
  await page.press(zh.submit)
  const why = page.text('力除以电荷量')
  await page.select(why, 0, why, 1)
  await page.press(zh.askExplain)
  const { quote } = page.sent('lesson/ask')[0]
  assert.deepEqual([quote.text, quote.from], ['力', 'question'])
  assert.ok(quote.before.includes('电场强度的单位是什么？') && quote.before.includes('A. 牛每库\nB. 库每牛'), `the whole question goes along: ${quote.before}`)
})

// ── the other screens ───────────────────────────────────────────────────────

asking('a flashcard is asked about once it is turned over, and selecting does not turn it', async render => {
  const deck = { id: 'dck_electric01', title: '闪卡', kind: 'cards', materialIds: [BOOK], cards: [{ id: 'c1', front: '什么是电场强度？', back: '力与电荷量之比' }], srs: {} }
  const page = await render(h(ui.CardsScreen, { deckId: deck.id }), { answers: { 'items/get': () => ({ item: deck }) } })
  const card = page.$('.aha-flash')
  const turned = () => card.getAttribute('data-flipped')
  await page.select(page.text('什么是电场强度'), 0)
  await page.fire(card, 'click')
  assert.deepEqual([turned(), Boolean(page.bar())], ['false', false])
  await page.select(page.text('力与电荷量之比'), 0)
  assert.ok(!page.bar(), 'its back is not to be read yet')
  selected = null
  await page.fire(card, 'click')
  assert.equal(turned(), 'true')
  await page.select(page.text('力与电荷量之比'), 0)
  await page.fire(card, 'click')
  assert.equal(turned(), 'true')
  await page.press(zh.askExplain)
  const [{ quote, scope }] = page.sent('quote/explain')
  assert.deepEqual([quote, scope], [{ text: '力与电荷量之比', from: 'card', title: '什么是电场强度？' }, { materialIds: [BOOK] }])
})

asking('a practice question is asked about once it is answered, and keeps its keys to itself meanwhile', async render => {
  const item = n => ({ id: `q${n}`, kind: 'choice', prompt: `第${n}题：单位是什么？`, options: [{ id: 'a', text: '牛每库' }, { id: 'b', text: '库每牛' }], answer: 'a', explanation: `解释${n}：力除以电荷量。`, conceptIds: [] })
  const deck = { id: 'dck_electric01', title: '小测', kind: 'quiz', language: 'zh-CN', materialIds: [BOOK], items: [item(1), item(2)] }
  const page = await render(h(ui.PracticeScreen, { deckId: deck.id }), { answers: { 'items/get': () => ({ item: deck }) } })
  await page.select(page.text('第1题'), 0)
  assert.ok(!page.bar())
  selected = null
  await page.press(page.$$('.aha-option')[1])
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.select(page.text('解释1'), 0)
  await page.press(zh.askExplain)
  const [{ quote, scope }] = page.sent('quote/explain')
  assert.deepEqual([quote.from, quote.title, scope], ['question', '小测', { materialIds: [BOOK] }])
  // Enter would go on to the next question.
  await key('Enter', page.$('.aha-explain'))
  assert.ok(page.shows().includes('第1题'))
  await key('Escape', page.$('.aha-explain'))
  assert.ok(!page.$('.aha-explain'))
  await key('Enter')
  assert.ok(page.shows().includes('第2题'))
  await page.select(page.text('第2题'), 0)
  assert.ok(!page.bar(), 'the next one is not answered yet')
})

asking('a mock paper is asked about once it is marked, not while it is sat', async render => {
  const structure = normalizeStructure({ minutes: 40, sections: [{ title: '选择题', kind: 'choice', count: 2, points: 3 }] })
  const written = writtenSection({ items: ['电场强度的单位是什么？', '库仑力与距离的几次方成反比？'].map(prompt => ({ kind: 'choice', prompt, options: ['一', '二', '三', '四'], answer: 1, explanation: `想一想定义式。${prompt}` })) }, structure.sections[0])
  const paper = { ...assemblePaper(structure, new Map([['s1', written]])), id: 'ppr_electric001', n: 1, structure, language: 'zh-CN' }
  const [first, second] = paperQuestions(paper).map(({ item }) => item)
  const exam = { id: 'exm_electric001', title: '期末考试', day: '2099-01-14' }
  const shown = attempt => ({ answers: { 'paper/get': () => ({ exam, course: { id: COURSE, title: '静电场' }, paper, attempt }) } })
  const screen = () => h(ui.PaperScreen, { examId: exam.id, paperId: paper.id })

  const sat = await render(screen(), shown({ mode: 'screen', fresh: true, clock: { ms: 0 }, answers: {} }))
  for (const words of ['电场强度的单位', '库仑力与距离', '期末考试']) {
    await sat.select(sat.text(words), 0)
    assert.ok(!sat.bar(), words)
  }
  selected = null

  const grades = { [first.id]: gradeOf(first, 3), [second.id]: { ...gradeOf(second, 0), feedback: '再看看库仑定律。' } }
  const marked = await render(screen(), shown({ mode: 'screen', handedInAt: '2026-12-29T01:00:00.000Z', clock: { ms: 60_000 }, answers: { [first.id]: { response: first.answer }, [second.id]: { response: 'a' } }, grades, score: paperScore(paper, grades) }))
  await marked.select(marked.text('期末考试'), 0)
  assert.ok(!marked.bar(), 'the score above the questions is not something to explain')
  const line = marked.text('再看看库仑定律')
  await marked.select(line, 3, line, 7)
  await marked.press(zh.askExplain)
  const [{ quote, scope }] = marked.sent('quote/explain')
  assert.deepEqual([quote.text, quote.from, quote.title, scope], ['库仑定律', 'paper', '期末考试', { courseId: COURSE }])
  assert.ok(quote.before.includes('库仑力与距离的几次方成反比？'), `the question goes along: ${quote.before}`)
  assert.ok(!quote.before.includes('电场强度的单位'), 'and no other one')
})

asking('a mistake is asked about where it is kept, with a course or with an exam', async render => {
  const row = (n, more) => ({ key: `k${n}`, sig: `s${n}`, prompt: `错题${n}：电场的方向怎么定？`, answer: '看电荷量', wrong: 2, dueAt: '2099-01-01T00:00:00.000Z', ...more })
  const course = { id: COURSE, title: '静电场', emoji: '⚡', language: 'zh-CN', status: 'ready', units: [{ id: 'unt_electric001', title: '电场', lectures: [{ id: 'lec_electric001', title: '电场强度', lessons: [{ id: LESSON, title: '定义式', concepts: [] }] }] }] }
  const inCourse = await render(h(ui.CourseScreen, { courseId: COURSE, tab: 'practice' }), { scope: { courseId: COURSE }, answers: { 'course/get': () => ({ course, progress: { lessons: {}, reviews: {}, concepts: {} }, ready: { sheets: [], practice: [] }, mistakes: [row(1, { lessonId: LESSON, source: { kind: 'practice', lessonId: LESSON, itemId: 'q1' } })] }) } })
  const line = inCourse.text('错题1')
  await inCourse.select(line, 4, line, 9)
  await inCourse.press(zh.askExplain)
  const [first] = inCourse.sent('quote/explain')
  assert.deepEqual([first.quote.text, first.quote.before, first.quote.from, first.scope], ['电场的方向', '错题1：', 'mistake', { courseId: COURSE, lessonId: LESSON }])
  assert.ok(first.quote.title.includes('定义式'), first.quote.title)

  const exam = { id: 'exm_electric001', title: '期末考试', day: '2099-01-14' }
  const inExam = await render(h(ui.ExamScreen, { examId: exam.id }), { answers: { 'material/list': () => [], 'exam/get': () => ({ exam, course: null, requirements: { text: '', pictures: [], materials: [], samples: [] }, structure: null, papers: [], mistakes: [row(2, {})], jobs: [] }) } })
  await inExam.select(inExam.text('错题2'), 0)
  await inExam.press(zh.askExplain)
  const [second] = inExam.sent('quote/explain')
  assert.deepEqual([second.quote, second.scope], [{ text: '错题2：电场的方向怎么定？', from: 'mistake', title: '期末考试' }, {}])
})

asking('a cheat sheet from the library says what it was made from', async render => {
  const sheet = { title: '静电场速查', layout: { columns: 2, fontSize: 12, highlight: true, order: ['a'], hidden: [] }, sections: [{ id: 'a', title: '公式', items: [{ kind: 'formula', title: '电场强度', text: '力与电荷量之比', tex: 'E=F/q' }] }] }
  const page = await render(h(ui.SheetScreen, { sheetId: 'chs_electric001' }), { answers: { 'items/get': () => ({ item: { sheet, materialIds: [BOOK] } }) } })
  await page.select(page.text('力与电荷量之比'), 0)
  await page.press(zh.askExplain)
  const [{ quote, scope }] = page.sent('quote/explain')
  assert.deepEqual([quote, scope], [{ text: '力与电荷量之比', before: '公式\n电场强度：', after: '$E=F/q$', from: 'sheet', title: '静电场速查' }, { materialIds: [BOOK] }])
})

asking('over an open textbook page the explanation is on top, and has the keyboard', async render => {
  const books = { books: [{ id: BOOK, title: '物理必修三', paged: true }], start: null }
  const Opener = () => { const pages = React.useContext(ui.PagesContext); return h('button', { type: 'button', onClick: () => pages.open({ materialId: BOOK, place: 3 }) }, '打开') }
  const page = await render(h(Opener), { answers: { 'material/books': () => books, 'material/places': () => ({ ...PLACES, original: null }), 'material/place-text': () => ({ text: '这一页讲电场线。' }) } })
  await page.press('打开')
  const line = page.text('这一页讲电场线')
  await page.select(line, 4, line, 7)
  await key('Escape')
  assert.ok(!page.bar() && page.$('.aha-pagesLayer'), 'Escape lets go of the words first')
  await page.select(line, 4, line, 7)
  await page.press(zh.askExplain)
  const [sent] = page.sent('quote/explain')
  assert.deepEqual([sent.quote.text, sent.page, sent.scope], ['电场线', { materialId: BOOK, place: 3 }, { materialIds: [BOOK] }])
  assert.ok(page.$('.aha-explainBack[data-front] .aha-explain'))
  await page.writing[0].partial(ANSWER)
  await page.until('这里是答案')
  // The page it is about is where the textbook beside it opens.
  await page.press([...page.$('.aha-explain').querySelectorAll('[role=tab]')].at(-1))
  assert.equal(page.$('.aha-explain .aha-pagesNumber').getAttribute('value'), '2')
  // Typing in the layer reaches it, although the page under it keeps keys.
  const field = page.$('.aha-explain .aha-askBox textarea')
  await page.type(field, '还有呢？')
  await key('Enter', field)
  assert.deepEqual(page.sent('lesson/ask').map(({ question }) => question), ['还有呢？'])
  // Escape closes them one by one.
  await key('Escape')
  assert.deepEqual([Boolean(page.$('.aha-explain')), Boolean(page.$('.aha-pagesLayer'))], [false, true])
  await key('Escape')
  assert.ok(!page.$('.aha-pagesLayer'))
})

asking('what was asked is found again under 即时答疑, its formulas typeset', async render => {
  const item = { id: 'thd_electric01', title: '讲 $E$ 的式子', language: 'zh-CN', updatedAt: '2026-12-29T00:00:00.000Z', turns: [{ mode: 'quote', request: '“$E=\\frac{F}{q}$” 为什么是比值？', board: { steps: ANSWER } }] }
  const page = await render(h(ui.AssistScreen), { answers: { 'items/list': () => [item], 'items/get': () => ({ item }) } })
  const row = page.$('.aha-historyRow .aha-option')
  assert.equal(row.querySelectorAll('.katex').length, 1)
  await page.press(row)
  const title = page.$('.aha-class .aha-cardTitle')
  assert.equal(title.querySelector('annotation').textContent, 'E=\\frac{F}{q}')
  assert.ok(title.textContent.endsWith('” 为什么是比值？'))
})

asking('what is copied has its formulas as they were written', async render => {
  const page = await teach(render)
  await page.until('从正电荷出发')
  const copy = async () => {
    const data = {}
    const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: { setData: (type, value) => { data[type] = value } } })
    await act(async () => { document.dispatchEvent(event) })
    return [event.defaultPrevented, data['text/plain']]
  }
  const words = page.text('力与电荷量之比')
  await page.select(words, 5, op(page, 's1o3').querySelector('.katex-html .mord') ?? op(page, 's1o3').querySelector('.katex-html').firstChild, 0)
  assert.deepEqual(await copy(), [true, '之比\n$E=\\frac{F}{q}$'])
  await page.select(words, 5)
  assert.deepEqual(await copy(), [false, undefined], 'plain words are the browser’s to copy')
})

asking('in English as well', async render => {
  const page = await render(h(NOTES), { language: 'en' })
  await page.select(page.text('电场强度等于'), 0)
  assert.deepEqual(page.offers(), ['Explain this part', 'Ask…'])
})
