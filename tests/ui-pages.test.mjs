import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

// The page of a textbook on show: beside the board in class, where it follows
// the teacher, and in a layer over everything else that names a page.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const BOOK = 'mat_physics0001'
const NOTES = 'mat_notes000001'
const COURSE = 'crs_electric001'
const LESSON = 'les_electric001'
// A PDF of six pages, printed 1 to 5 after its cover.
const PLACES = { id: BOOK, title: '物理必修三', kind: 'pdf', unit: 'page', count: 6, labels: ['', '1', '2', '3', '4', '5'], original: { bytes: 9000 }, pdfjs: '6.4.299' }
const PRINTED = { 1: 2, 2: 3, 3: 4, 4: 5, 5: 6 }

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-ui-pages-'))
  const fixture = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { pages: fixture('pages.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': fixture('primitives.js') },
    plugins: [{ name: 'no-pdf', resolveId: id => (id === './book.js' ? fixture('book.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^pages\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})

after(async () => { await rm(outDir, { recursive: true, force: true }) })

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve)) })

// The least of a browser a class needs. width: how wide everything is.
const frames = []
let clock = 0
let width = 1200
const listeners = new Set()
const nodes = () => ({
  clientWidth: width, clientHeight: 700, offsetWidth: width, offsetHeight: 700, offsetTop: 0, offsetLeft: 0, scrollHeight: 700, style: {}, dataset: {},
  getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: 700, width, height: 700 }),
  querySelector: () => null, querySelectorAll: () => [], contains: () => false, addEventListener() {}, removeEventListener() {}, scrollTo() {}, scrollIntoView() {}, focus() {}, blur() {}, setPointerCapture() {}, click() {},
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
    width = 1200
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

// A key pressed anywhere: capturing listeners first, and none after one that
// stops it. Returns whether the page under a layer heard of it.
async function key(name, more = {}) {
  let stopped = false
  let heard = false
  const event = { type: 'keydown', key: name, target: {}, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true }, ...more }
  await act(async () => {
    for (const { type, handler, capture } of [...listeners].sort((a, b) => b.capture - a.capture)) {
      if (type !== 'keydown' || stopped) continue
      if (!capture) heard = true
      handler(event)
    }
  })
  return heard
}

const BOOKS = { books: [{ id: BOOK, title: '物理必修三', paged: true }], start: { materialId: BOOK, place: 2 } }
async function render(open, element, answers = {}) {
  const calls = []
  const toasts = []
  const went = []
  const all = {
    'material/books': () => BOOKS,
    'material/locate': ({ name }) => (PRINTED[name] ? { materialId: BOOK, place: PRINTED[name] } : null),
    'material/places': ({ id }) => (id === BOOK ? PLACES : { id: NOTES, title: '我的整理', kind: 'markdown', unit: 'section', count: 2, titles: ['静电场', '磁场'], starts: [1, 3], original: null }),
    'material/place-text': ({ id, place }) => ({ text: `${id === BOOK ? '第' : '节'}${place}：电荷周围有电场。` }),
    ...answers,
  }
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await all[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value === undefined ? {} : value)
    },
    follow: async (first, { onPartial } = {}) => { const result = first?.job ?? first; if (result?.steps) onPartial?.(result.steps); return result },
    cancel() {},
  }
  const speech = { configure() {}, cancel() {}, pause() {}, resume() {}, prefetch() {}, setRate() {}, speak: () => ({ done: Promise.resolve({ silent: true }) }) }
  const value = { api, t, speech, settings: {}, dsh: {}, language: 'zh', navigate: (...to) => went.push(to), toast: message => toasts.push(message) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element), { createNodeMock: nodes }) })
  open.push(renderer)
  await settle()
  const shows = () => textOf(renderer.root)
  const find = test => renderer.root.findAll(node => node.type === 'button' && test(node))
  const button = label => find(node => textOf(node) === label || node.props['aria-label'] === label)[0] ?? find(node => textOf(node).includes(label))[0]
  const press = async (label, node = button(label)) => {
    assert.ok(node, `no button ${label} in: ${shows()}`)
    assert.ok(!node.props.disabled, `${label} is off`)
    await act(async () => { await node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {}, currentTarget: {} }) })
    await settle()
  }
  const run = ms => act(async () => { for (let i = 0; i < ms / 100; i += 1) { clock += 100; frames.splice(0).forEach(callback => callback()) } })
  return {
    renderer, shows, find, button, press, toasts, went, run,
    // Teach on until the page shows this.
    async until(text) {
      for (let i = 0; i < 300 && !shows().includes(text); i += 1) await run(100)
      assert.ok(shows().includes(text), `${text} did not come: ${shows()}`)
      await settle()
    },
    links: () => renderer.root.findAll(node => node.type === 'button' && node.props['data-page-link']).map(textOf),
    link: text => renderer.root.findAll(node => node.type === 'button' && node.props['data-page-link'] && textOf(node).includes(text))[0],
    // The number in the page field, as printed.
    at: () => renderer.root.findAll(node => node.type === 'input' && node.props['aria-label'] === zh.pageGo)[0]?.props.value,
    tabs: () => renderer.root.findAll(node => node.props.role === 'tab').map(node => [textOf(node), node.props['aria-selected']]),
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    playing: () => renderer.root.findAll(node => node.type === 'button' && [zh.pause, zh.play].includes(node.props['aria-label']))[0]?.props['aria-label'] === zh.pause,
  }
}
const drawn = () => globalThis.shelf.filter(([what]) => what === 'draw').map(([, number]) => number)

const say = (n, words, ops = []) => ({ id: `s${n}`, say: words, ops: ops.map((op, index) => ({ id: `s${n}o${index + 1}`, ...op })) })
const STEPS = [
  say(1, '同学你好，今天讲电场。', [{ t: 'title', text: '电场' }]),
  say(2, '翻到课本第2页，看图。', [{ t: 'p', text: '见课本第2页' }]),
  say(3, '再看第4页的电场线。', [{ t: 'p', text: '电场线在第4页' }]),
  say(4, '最后想一想第9页的题。', [{ t: 'p', text: '想一想' }]),
  say(5, '好，下课。', [{ t: 'p', text: '下课' }]),
]
const teach = (render, props = {}, answers) => render(h(bundle.Classroom, {
  scope: { kind: 'lesson', courseId: COURSE, lessonId: LESSON },
  title: '电场强度',
  crumb: h(bundle.LessonSources, { sources: [{ materialId: BOOK, first: 2, last: 3, page: 2, end: 3, label: '1', endLabel: '2', title: '静电场', materialTitle: '物理必修三' }] }),
  steps: STEPS,
  objectives: ['说清电场强度'],
  tour: false,
  ...props,
}), answers)

page('without materials a class is as it was', async render => {
  const lesson = await teach(render, {}, { 'material/books': () => ({ books: [], start: null }) })
  await lesson.until('见课本第2页')
  assert.deepEqual([lesson.tabs(), lesson.sent('material/locate')], [[], []])
  assert.deepEqual(lesson.links(), ['第 1–2 页'], 'only the lesson’s own pages, which name their material')
  assert.ok(lesson.shows().includes(zh.lessonGoals))
  // Neither is there anything to open from an explainer short.
  const short = await teach(render, { scope: { kind: 'short', id: 'sht_electric001' }, crumb: null })
  assert.deepEqual([short.tabs(), short.sent('material/books')], [[], []])
})

page('a page opens beside the board and turns with the teacher', async render => {
  const lesson = await teach(render)
  assert.deepEqual(lesson.sent('material/books'), [{ scope: { kind: 'lesson', courseId: COURSE, lessonId: LESSON } }])
  assert.deepEqual(lesson.tabs(), [[zh.transcript, true], [zh.pagesTitle, false]])
  await lesson.press(zh.pagesTitle)
  assert.equal(lesson.at(), '1', 'where the lesson starts')
  assert.ok(lesson.playing(), 'the lesson goes on')
  assert.deepEqual(globalThis.shelf.find(([what]) => what === 'open'), ['open', BOOK, 9000, '6.4.299'])
  await lesson.until('见课本第2页')
  assert.equal(lesson.at(), '2')
  await lesson.until('电场线在第4页')
  assert.equal(lesson.at(), '4')
  assert.deepEqual([...new Set(drawn())], [2, 3, 5], 'places in the file')
  assert.equal(globalThis.shelf.filter(([what]) => what === 'open').length, 1, 'the book is opened once')
  // A page nobody has: the page on show stays.
  await lesson.until('下课')
  assert.deepEqual([lesson.at(), lesson.toasts], ['4', []])
  // Back a step: the teacher is on the page of that step again.
  for (let i = 0; i < 3; i += 1) await lesson.press(zh.prevStep)
  await lesson.until('见课本第2页')
  assert.equal(lesson.at(), '2')
  await lesson.press(zh.pageClose)
  assert.deepEqual([lesson.at(), lesson.tabs()[0][1]], [undefined, true])
  assert.ok(globalThis.shelf.some(([what]) => what === 'close'), 'its file is closed')
})

page('once turned by hand a page stays, until the learner goes back to the teacher’s', async render => {
  const lesson = await teach(render)
  await lesson.until('见课本第2页')
  await lesson.press(zh.pagesTitle)
  assert.deepEqual([lesson.at(), lesson.button(zh.pageFollow)], ['2', undefined])
  await lesson.press(zh.pageNext)
  assert.equal(lesson.at(), '3')
  assert.ok(lesson.button(zh.pageFollow))
  await lesson.until('电场线在第4页')
  assert.equal(lesson.at(), '3', 'the teacher went on, the page did not')
  await lesson.press(zh.pageFollow)
  assert.deepEqual([lesson.at(), lesson.button(zh.pageFollow)], ['4', undefined])
  // Turned to where the teacher is: following again.
  await lesson.press(zh.pagePrev)
  await lesson.press(zh.pageNext)
  assert.deepEqual([lesson.at(), lesson.button(zh.pageFollow)], ['4', undefined])
  // A page number typed in, printed or not there.
  const type = async value => {
    const field = () => lesson.renderer.root.find(node => node.type === 'input' && node.props['aria-label'] === zh.pageGo)
    await act(async () => { field().props.onChange({ currentTarget: { value } }) })
    await act(async () => { lesson.renderer.root.find(node => node.type === 'form' && node.props.className === 'aha-pagesWhere').props.onSubmit({ preventDefault() {} }) })
    await settle()
  }
  await type('5')
  assert.deepEqual([lesson.at(), lesson.button(zh.pageNext).props.disabled], ['5', true])
  await type('88')
  assert.equal(lesson.at(), '5')
  // The cover has no printed number: 1 is its place in the file, while the
  // page printed 1 is another one.
  const field = () => textOf(lesson.renderer.root.find(node => node.type === 'form' && node.props.className === 'aha-pagesWhere'))
  assert.equal(field(), `${zh.pageBefore}${zh.pageAfter}`)
  await type('1')
  await lesson.press(zh.pagePrev)
  assert.deepEqual([lesson.at(), field()], ['1', `${zh.pageBeforeFile}${zh.pageAfter}`])
  await type('1')
  assert.equal(lesson.button(zh.pagePrev).props.disabled, true, 'still on the cover')
  await type('2')
  assert.deepEqual([lesson.at(), field()], ['2', `${zh.pageBefore}${zh.pageAfter}`])
})

page('page numbers of the lesson, the board, the captions and the transcript open their page', async render => {
  const lesson = await teach(render)
  await lesson.press('第 1–2 页', lesson.link('第 1–2 页'))
  assert.deepEqual([lesson.at(), lesson.tabs()[1][1]], ['1', true])
  await lesson.press(zh.transcript)
  await lesson.until('电场线在第4页')
  // On the board, in the caption, and under the line of the transcript.
  assert.ok(lesson.links().filter(text => text.includes('第4页')).length >= 3, lesson.links().join(' '))
  const inLine = lesson.renderer.root.findAll(node => node.type === 'button' && node.props.className === 'aha-line').flatMap(node => node.findAll(child => child !== node && child.type === 'button'))
  assert.deepEqual(inLine, [], 'no button inside another')
  await lesson.press('第2页', lesson.link('第2页'))
  assert.deepEqual([lesson.at(), Boolean(lesson.button(zh.pageFollow))], ['2', true], 'another page than the teacher’s was asked for')
  await lesson.press('第4页', lesson.renderer.root.findAll(node => node.type === 'button' && node.props['data-page-link'] && textOf(node) === '第4页').at(-1))
  assert.deepEqual([lesson.at(), lesson.button(zh.pageFollow)], ['4', undefined])
  await lesson.until('第9页')
  await lesson.press('第9页', lesson.link('第9页'))
  assert.deepEqual([lesson.at(), lesson.toasts], ['4', [t('pageNotFound', { page: '9' })]])
})

page('the open page goes with a raised hand, unless it is left out', async render => {
  const answer = { steps: [{ id: 's1', say: '图上画的是试探电荷。', ops: [] }] }
  const lesson = await teach(render, {}, { 'lesson/ask': () => ({ job: answer }) })
  const ask = async question => {
    await act(async () => { lesson.renderer.root.findAllByType('textarea').at(-1).props.onChange({ currentTarget: { value: question } }) })
    await act(async () => { await lesson.renderer.root.find(node => node.type === 'form' && node.props.className === 'aha-askBox').props.onSubmit({ preventDefault() {} }) })
    await settle()
    const { scope, stepIndex, anchorStepId, ...sent } = lesson.sent('lesson/ask').at(-1)
    return sent
  }
  await lesson.until('见课本第2页')
  assert.deepEqual(await ask('为什么？'), { question: '为什么？' })
  await lesson.press(zh.pagesTitle)
  assert.ok(lesson.shows().includes(t('askPage', { page: '第 2 页' })))
  assert.deepEqual(await ask('这个图什么意思？'), { question: '这个图什么意思？', page: { materialId: BOOK, place: 3, image: '/9j/page3' } })
  assert.equal(lesson.at(), '2', 'the page stays open while the answer is written on the board')
  await lesson.press(zh.askPageDrop)
  assert.ok(!lesson.shows().includes('📖 会带上'))
  assert.deepEqual(await ask('那公式呢？'), { question: '那公式呢？' })
  // Another page is offered again.
  await lesson.press(zh.pageNext)
  assert.ok(lesson.shows().includes(t('askPage', { page: '第 3 页' })))
  // The transcript says which page a question was asked at.
  await lesson.press(zh.transcript)
  const line = lesson.renderer.root.findAll(node => node.props.className === 'aha-lineRow').find(node => textOf(node).includes('这个图什么意思？'))
  assert.match(textOf(line), /📖 第 2 页/u)
  // Folded away, no page is open.
  await lesson.press(zh.pagesTitle)
  await lesson.press(zh.hidePanel)
  assert.deepEqual([lesson.at(), lesson.renderer.root.findAll(node => node.props.role === 'separator').length], [undefined, 0])
  await lesson.press(zh.showPanel)
  assert.deepEqual(lesson.tabs()[0], [zh.transcript, true], 'the button says transcript')
})

page('a question kept with the lesson shows the page it was asked at', async render => {
  const lesson = await teach(render, { asides: [{ id: 'asd_electric001', kind: 'question', question: '这句怎么理解？', anchorStepId: 's1', page: { materialId: BOOK, unit: 'page', place: 5, label: '4' }, steps: [{ id: 's1', say: '意思是……', ops: [] }] }], startIndex: 1 })
  await lesson.until('这句怎么理解？')
  await lesson.press('第 4 页', lesson.link('第 4 页'))
  assert.equal(lesson.at(), '4')
})

page('in a narrow window a page covers the board: the lesson waits, and a question brings the board back', async render => {
  width = 600
  const lesson = await teach(render, {}, { 'lesson/ask': () => ({ job: { steps: [{ id: 's1', say: '看这里。', ops: [] }] } }) })
  await lesson.until('见课本第2页')
  assert.ok(lesson.playing())
  await lesson.press('第2页', lesson.link('第2页'))
  assert.deepEqual([lesson.at(), lesson.playing()], ['2', false])
  assert.equal(lesson.renderer.root.findAll(node => node.props.role === 'separator').length, 0, 'nothing to divide')
  const ask = async () => {
    await act(async () => { lesson.renderer.root.findAllByType('textarea').at(-1).props.onChange({ currentTarget: { value: '这是什么？' } }) })
    await act(async () => { await lesson.renderer.root.find(node => node.type === 'form' && node.props.className === 'aha-askBox').props.onSubmit({ preventDefault() {} }) })
    await settle()
  }
  await ask()
  assert.deepEqual(lesson.sent('lesson/ask')[0].page, { materialId: BOOK, place: 3, image: '/9j/page3' })
  assert.equal(lesson.at(), undefined, 'the answer is on the board')
  // So it is when the page is left out of the question.
  await lesson.press('第2页', lesson.link('第2页'))
  await lesson.press(zh.askPageDrop)
  await ask()
  assert.equal(lesson.sent('lesson/ask')[1].page, undefined)
  assert.equal(lesson.at(), undefined)
})

page('the column a page was opened in is folded again when the page is closed', async render => {
  const lesson = await teach(render)
  await lesson.until('见课本第2页')
  await lesson.press(zh.hidePanel)
  await lesson.press('第2页', lesson.link('第2页'))
  assert.equal(lesson.at(), '2')
  await lesson.press(zh.pageClose)
  assert.deepEqual([lesson.tabs(), Boolean(lesson.button(zh.showPanel))], [[], true])
  // Turned to the transcript instead, it stays open.
  await lesson.press('第2页', lesson.link('第2页'))
  await lesson.press(zh.transcript)
  assert.equal(lesson.tabs().length, 2)
  await lesson.press('第2页', lesson.link('第2页'))
  await lesson.press(zh.pageClose)
  assert.equal(lesson.tabs().length, 2)
})

page('the divider gives the page more or less room, by mouse and by keyboard', async render => {
  const lesson = await teach(render)
  await lesson.press(zh.pagesTitle)
  const divider = () => lesson.renderer.root.find(node => node.props.role === 'separator')
  const panel = () => lesson.renderer.root.find(node => node.type === 'aside').props.style.width
  assert.equal(panel(), '50%')
  const drag = async (...xs) => { await act(async () => { divider().props.onPointerDown({ currentTarget: {}, pointerId: 1 }) }); for (const clientX of xs) await act(async () => { divider().props.onPointerMove({ clientX }) }); await act(async () => { divider().props.onPointerUp() }) }
  await drag(500, 480)
  assert.equal(panel(), '60%')
  await act(async () => { divider().props.onPointerMove({ clientX: 100 }) })
  assert.equal(panel(), '60%', 'let go')
  await drag(-50)
  assert.equal(panel(), '68%')
  await drag(1190)
  assert.equal(panel(), '28%')
  let kept = 0
  await act(async () => { divider().props.onKeyDown({ key: 'ArrowLeft', preventDefault() { kept += 1 }, stopPropagation() { kept += 1 } }) })
  assert.deepEqual([panel(), kept], ['31%', 2], 'the arrow does not step the lesson')
  await act(async () => { divider().props.onDoubleClick() })
  assert.equal(panel(), '50%')
})

page('a book whose file was not kept shows what was read from the page, and takes its file back', async render => {
  let whole = false
  const sent = []
  globalThis.fetch = async (address, init) => { sent.push([String(address), init.method, init.body.name]); return new Response(JSON.stringify({ ok: true, value: { material: { id: BOOK } } }), { status: 200 }) }
  try {
    const lesson = await teach(render, {}, { 'material/places': () => ({ ...PLACES, original: whole ? PLACES.original : null }) })
    await lesson.press(zh.pagesTitle)
    assert.ok(lesson.shows().includes(zh.originalMissing) && lesson.shows().includes('第2：电荷周围有电场。'))
    assert.deepEqual(globalThis.shelf.length, 0)
    whole = true
    await act(async () => { await lesson.renderer.root.findAll(node => node.type === 'input' && node.props.type === 'file')[0].props.onChange({ currentTarget: { files: [{ name: 'book.pdf' }], value: 'x' } }) })
    await settle()
    assert.deepEqual(sent, [[`http://dsh.test/api/aha-tutor/upload?for=original&material=${BOOK}`, 'POST', 'book.pdf']])
    assert.ok(lesson.toasts.includes(zh.originalAdded) && !lesson.shows().includes(zh.originalMissing))
    assert.deepEqual(drawn(), [2])
  } finally {
    delete globalThis.fetch
  }
})

page('a page that cannot be drawn shows its text, and can be tried again', async render => {
  globalThis.shelf.fail = 'original-unread'
  const lesson = await teach(render)
  await lesson.press(zh.pagesTitle)
  assert.ok(lesson.shows().includes(zh.pageDrawFailed) && lesson.shows().includes('第2：电荷周围有电场。'))
  await act(async () => { lesson.renderer.root.findAllByType('textarea').at(-1).props.onChange({ currentTarget: { value: '？' } }) })
  globalThis.shelf.fail = null
  await lesson.press(zh.retry)
  assert.ok(!lesson.shows().includes(zh.pageDrawFailed))
  assert.deepEqual(drawn(), [2])
})

page('several books can be switched between; notes without pages show their sections', async render => {
  const lesson = await teach(render, {}, { 'material/books': () => ({ books: [...BOOKS.books, { id: NOTES, title: '我的整理', paged: false }], start: BOOKS.start }) })
  await lesson.press(zh.pagesTitle)
  const picker = lesson.renderer.root.find(node => node.type === 'select' && node.props['aria-label'] === zh.pagesBook)
  await act(async () => { picker.props.onChange({ currentTarget: { value: NOTES } }) })
  await settle()
  assert.ok(lesson.shows().includes('静电场 1/2') && lesson.shows().includes('节1：电荷周围有电场。'))
  await lesson.press(zh.pageNext)
  assert.ok(lesson.shows().includes('磁场 2/2'))
  assert.ok(lesson.shows().includes(t('askPage', { page: '磁场' })))
  // Nothing but notes: there is no page to speak of.
  const plain = await teach(render, { scope: { kind: 'lesson', courseId: COURSE, lessonId: 'les_electric002' }, crumb: null }, { 'material/books': () => ({ books: [{ id: NOTES, title: '我的整理', paged: false }], start: { materialId: NOTES, chunk: 3 } }) })
  assert.deepEqual(plain.tabs(), [[zh.transcript, true], [zh.sourceTitle, false]])
  await plain.until('见课本第2页')
  assert.deepEqual([plain.links(), plain.sent('material/locate')], [[], []])
  await plain.press(zh.sourceTitle)
  assert.ok(plain.shows().includes('磁场 2/2'), 'the section its chunk is in')
})

// ── elsewhere ───────────────────────────────────────────────────────────────

const provided = (scope, ...children) => h(bundle.PagesProvider, { scope, screen: 'one' }, ...children)

page('a page number opens its page in a layer, which has the keyboard to itself', async render => {
  const source = { materialId: BOOK, first: 2, last: 3, title: '静电场' }
  const view = await render(provided({ kind: 'course', courseId: COURSE },
    h(bundle.LessonSources, { sources: [{ ...source, page: 2, end: 3, label: '1', endLabel: '2' }, { ...source, first: 5, last: 5, page: 6, end: 6, label: '5', endLabel: '5' }, { materialId: NOTES, first: 3, last: 3, title: '磁场' }] }),
    h(bundle.OutlineList, { material: { id: BOOK, outline: { source: 'bookmarks', entries: [{ title: '第一章', level: 1, page: 4, end: 4, label: '3' }] } } })))
  assert.deepEqual(view.links(), ['第 1–2 页', '第 5 页', '磁场'])
  let under = 0
  globalThis.window.addEventListener('keydown', () => { under += 1 })
  await key('1')
  assert.equal(under, 1)
  await view.press('第 5 页', view.link('第 5 页'))
  assert.deepEqual([view.at(), drawn()], ['5', [6]])
  for (const name of ['1', 'Enter', 'h']) await key(name)
  assert.equal(under, 1, 'the page under the layer hears nothing')
  await key('k', { metaKey: true })
  assert.equal(under, 2, 'DSH’s own shortcuts do get through')
  await view.press(zh.pagePrev)
  assert.equal(view.at(), '4')
  await key('Escape')
  await settle()
  assert.deepEqual([view.at(), under], [undefined, 2])
  await view.press('磁场', view.link('磁场'))
  assert.ok(view.shows().includes('磁场 2/2'))
  // Another screen closes it.
  await act(async () => { view.renderer.root.findByType(bundle.PagesProvider).props.children })
  await view.press(zh.close)
  assert.ok(!view.shows().includes('2/2'))
  // The contents of a material, once unfolded.
  await act(async () => { view.renderer.root.findByType('details').props.onToggle({ currentTarget: { open: true } }) })
  await view.press('第 3 页', view.link('第 3 页'))
  assert.equal(view.at(), '3')
})

page('text names pages as links only where there are pages to open', async render => {
  const text = h(bundle.Inline, { text: '见**第2页**和 $x$，再看第9页' })
  const near = await render(provided({ kind: 'course', courseId: COURSE, lessonId: LESSON }, text))
  assert.deepEqual(near.links(), ['第2页', '第9页'])
  await near.press('第2页', near.link('第2页'))
  assert.deepEqual([near.sent('material/locate'), near.at()], [[{ scope: { kind: 'course', courseId: COURSE, lessonId: LESSON }, name: '2' }], '2'])
  await near.press(zh.close)
  await near.press('第9页', near.link('第9页'))
  assert.deepEqual([near.at(), near.toasts], [undefined, [t('pageNotFound', { page: '9' })]])
  // A question from elsewhere in between, with its own books or none.
  const mixed = await render(provided({ kind: 'course', courseId: COURSE, lessonId: LESSON }, text,
    h(bundle.PageScope, { scope: { kind: 'materials', ids: [] } }, text),
    h(bundle.PageScope, { scope: { kind: 'course', courseId: 'crs_magnetic001' } }, text),
    h(bundle.PageScope, {}, text)), { 'material/books': ({ scope }) => (scope.ids ? { books: [], start: null } : BOOKS) })
  assert.equal(mixed.links().length, 6)
  await act(async () => { await mixed.renderer.root.findAll(node => node.type === 'button' && node.props['data-page-link'])[2].props.onClick({ stopPropagation() {}, preventDefault() {} }) })
  await settle()
  assert.deepEqual(mixed.sent('material/locate'), [{ scope: { kind: 'course', courseId: 'crs_magnetic001' }, name: '2' }])
  // Outside any course, outside the plugin's page, and while a line is written.
  assert.deepEqual((await render(provided(null, text))).links(), [])
  assert.deepEqual((await render(text)).links(), [])
  assert.deepEqual((await render(provided({ kind: 'course', courseId: COURSE, lessonId: LESSON }, h(bundle.Inline, { text: 'see page 12', reveal: 0.95 })))).links(), [], '“page 1” is not a page yet')
  // On paper a page number is only text.
  assert.deepEqual((await render(provided({ kind: 'course', courseId: COURSE, lessonId: LESSON }, h(bundle.BoardSheets, { steps: STEPS })))).links(), [])
})

page('a cheat sheet opens its source with the quote marked', async render => {
  const cite = { page: '2', pdf: 3, source: '物理必修三', materialId: BOOK, quote: '电场强度用来描述电场的强弱', verified: true }
  const item = (title, value) => ({ kind: 'definition', title, text: '', tex: '', cite: value })
  const sheet = { title: '电场速查', layout: { columns: 2, fontSize: 12, highlight: true, order: ['s1'], hidden: [] }, sections: [{ id: 's1', title: '电场', related: [], items: [item('电场强度', cite), item('磁场', { section: '磁场', source: '我的整理', materialId: NOTES, quote: '电荷周围有电场', verified: true }), item('旧的', { ...cite, materialId: undefined }), item('没核对', { ...cite, verified: false })] }] }
  const view = await render(provided(null, h(bundle.SheetScreen, { sheetId: 'chs_electric001' })), { 'items/get': () => ({ item: { sheet } }) })
  assert.deepEqual(view.links(), ['第 2 页', '§ 磁场'], 'one that names no material is text')
  await view.press('第 2 页', view.link('第 2 页'))
  assert.deepEqual(globalThis.shelf.filter(([what]) => what === 'draw'), [['draw', 3, { width: 1198, zoom: 1, quote: cite.quote }]])
  await view.press(zh.canvasZoomIn)
  assert.equal(globalThis.shelf.at(-1)[2].zoom, 1.25)
  // Turned on from there, the quote is not looked for on other pages.
  await view.press(zh.pageNext)
  assert.deepEqual(globalThis.shelf.at(-1), ['draw', 4, { width: 1198, zoom: 1.25 }])
  await view.press(zh.close)
  await view.press('§ 磁场', view.link('§ 磁场'))
  assert.equal(textOf(view.renderer.root.findByType('mark')), '电荷周围有电场')
})

page('the library opens a material, says how big its file is and deletes the file alone', async render => {
  const material = (id, more) => ({ id, title: id, kind: 'pdf', pages: 6, createdAt: '2026-12-01', brief: null, ...more })
  let list = [material('mat_whole000001', { title: '新教材', original: { bytes: 16_176_086 } }), material('mat_older000001', { title: '旧教材' }), material('mat_photo000001', { title: '板书', kind: 'image', pages: null, chars: 0 }), material(NOTES, { title: '我的整理', kind: 'markdown', pages: null })]
  const hit = { materialId: BOOK, title: '新教材', page: 3, label: '2', slide: null, chunk: 3, snippet: '…电荷周围有电场…' }
  const view = await render(provided(null, h(bundle.MaterialsScreen)), {
    'material/list': () => list,
    'folder/list': () => ({ folders: [] }),
    'material/search': () => ({ results: [hit, { ...hit, materialId: NOTES, page: null, label: null, chunk: 3 }] }),
    'material/drop-original': ({ id }) => { list = list.map(entry => (entry.id === id ? { ...entry, original: null } : entry)); return { material: list[0] } },
  })
  const card = id => view.renderer.root.find(node => node.props['data-material'] === id)
  assert.match(textOf(card('mat_whole000001')), /PDF · 6 页 · 原件 16 MB/u)
  const buttons = id => card(id).findAll(node => node.type === 'button').map(textOf)
  assert.ok(buttons('mat_whole000001').includes(zh.pageOpen) && !buttons('mat_whole000001').includes(zh.originalAttach))
  assert.ok(buttons('mat_older000001').includes(zh.readText) && buttons('mat_older000001').includes(zh.originalAttach))
  assert.ok(buttons('mat_photo000001').includes(zh.photoOpen) && !buttons('mat_photo000001').includes(zh.originalAttach))
  assert.ok(buttons(NOTES).includes(zh.readText) && !buttons(NOTES).includes(zh.originalAttach))
  // The file goes, after asking; the material stays.
  await view.press(zh.moreActions, card('mat_whole000001').findAll(node => node.type === 'button' && node.props['aria-label'] === zh.moreActions)[0])
  await view.press(zh.originalDrop)
  assert.ok(view.shows().includes(t('originalDropConfirm', { title: '新教材', size: '16 MB' })) && view.shows().includes(zh.originalDropDetail))
  await view.press(zh.confirm, view.find(node => node.props['data-kind'] === 'danger' && textOf(node) === zh.confirm).at(-1))
  assert.deepEqual(view.sent('material/drop-original'), [{ id: 'mat_whole000001' }])
  assert.ok(view.toasts.includes(t('originalDropped', { size: '16 MB' })) && buttons('mat_whole000001').includes(zh.originalAttach))
  // What a text search found opens where it is, marked.
  await act(async () => { view.renderer.root.find(node => node.type === 'input' && node.props.type === 'search').props.onChange({ currentTarget: { value: '电场' } }) })
  await act(async () => { await view.renderer.root.find(node => node.type === 'form' && node.props.role === 'search').props.onSubmit({ preventDefault() {} }) })
  await settle()
  const rows = view.renderer.root.findAll(node => node.props.className === 'aha-libraryHitRow')
  assert.deepEqual(rows.map(row => row.findAll(node => node.type === 'button').map(textOf).at(-1)), [zh.pageOpen, zh.readText])
  await view.press(zh.pageOpen, rows[0].findAll(node => node.type === 'button').at(-1))
  assert.deepEqual(globalThis.shelf.at(-1).slice(1), [3, { width: 1198, zoom: 1, quote: hit.snippet }])
  await view.press(zh.close, view.find(node => node.props['aria-label'] === zh.close).at(-1))
  await view.press(zh.readText, rows[1].findAll(node => node.type === 'button').at(-1))
  assert.ok(view.shows().includes('磁场 2/2'))
})

test('the wording for pages is there in both languages', () => {
  for (const key of Object.keys(zh).filter(name => /^(?:page|place|original|askPage)/u.test(name))) assert.equal(typeof en[key], 'string', key)
  assert.equal(format(en.askPage, { page: format(en.pageN, { page: 12 }) }), 'With p. 12')
})

page('a page whose picture never comes does not hold a question up', async render => {
  const lesson = await teach(render, {}, { 'lesson/ask': () => ({ job: { steps: [{ id: 's1', say: '好问题。', ops: [] }] } }) })
  await lesson.until('见课本第2页')
  globalThis.shelf.stuck = true
  await lesson.press(zh.pagesTitle)
  await act(async () => { lesson.renderer.root.findAllByType('textarea').at(-1).props.onChange({ currentTarget: { value: '为什么？' } }) })
  // The clock jumps ahead, as if the learner had waited.
  const { setTimeout: timer } = globalThis
  globalThis.setTimeout = (callback, ms, ...rest) => timer(callback, ms >= 5000 ? 1 : ms, ...rest)
  try {
    await act(async () => { await lesson.renderer.root.find(node => node.type === 'form' && node.props.className === 'aha-askBox').props.onSubmit({ preventDefault() {} }) })
  } finally {
    globalThis.setTimeout = timer
  }
  await settle()
  assert.deepEqual(lesson.sent('lesson/ask')[0].page, { materialId: BOOK, place: 3 }, 'its text goes along all the same')
})
