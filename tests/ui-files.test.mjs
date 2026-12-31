import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { parseHTML } from 'linkedom'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

// 「导出到 Anki」 and 「导出到日历」 on the pages: what can be chosen, what the
// host is asked for, and the file that is saved. The pages run in a real
// document (linkedom) without a layout, so a figure cannot be drawn here;
// that it can be is checked by hand in DSH.

const root = fileURLToPath(new URL('..', import.meta.url))
const COURSE = 'crs_electric001'
const LESSON = 'les_electric001'
const UNITS = ['unt_electric001', 'unt_electric002', 'unt_electric003']

const { document, Event, HTMLElement, Element, Node } = parseHTML('<!doctype html><html><head></head><body></body></html>')
document.oninput = null
document.compatMode = 'CSS1Compat'
const store = new Map()
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document, HTMLElement, Element, Node,
  window: { document, HTMLIFrameElement: class {}, innerWidth: 1000, innerHeight: 700, addEventListener() {}, removeEventListener() {}, getSelection: () => null, localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } },
  MutationObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({ overflow: 'visible', colorScheme: 'light', getPropertyValue: () => '' }),
  requestAnimationFrame: () => 0,
  cancelAnimationFrame() {},
})
// What the page saves: the name and the bytes of each file.
let saved = []
let made = null
URL.createObjectURL = blob => { made = blob; return 'blob:test' }
URL.revokeObjectURL = () => {}
// (linkedom gives a download's name as an address would have it.)
document.addEventListener('click', event => { if (event.target.download) saved.push({ name: decodeURIComponent(event.target.download), blob: made }) })
// The address of a saved file is given back later than any test waits.
const later = globalThis.setTimeout
globalThis.setTimeout = (callback, ms, ...rest) => { const timer = later(callback, ms, ...rest); if (ms >= 5000) timer.unref(); return timer }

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
  outDir = await mkdtemp(join(cache, 'aha-ui-files-'))
  const fixture = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { files: fixture('files.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': fixture('primitives.js') },
    plugins: [{ name: 'no-pdf', resolveId: id => (id === './book.js' ? fixture('book.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^files\.m?js$/u.test(name))
  ui = await import(pathToFileURL(join(outDir, file)).href)
})
after(async () => { await rm(outDir, { recursive: true, force: true }) })

const h = (...args) => React.createElement(...args)
const act = body => React.act(body)
const settle = (ms = 5) => act(async () => { await new Promise(resolve => later(resolve, ms)) })

function saving(name, body) {
  test(name, async () => {
    saved = []
    made = null
    const open = []
    try {
      await body((...args) => render(open, ...args))
    } finally {
      for (const unmount of open) await unmount()
    }
  })
}

async function render(open, element, { answers = {}, language = 'zh' } = {}) {
  const calls = []
  const toasts = []
  const t = (key, values) => format((language === 'en' ? en : zh)[key] ?? key, values)
  const all = { 'exam/for-course': () => ({ exams: [] }), 'review/session': () => ({ items: [] }), 'course/list': () => [{ id: COURSE, title: '静电场', status: 'ready' }], 'material/list': () => [], 'material/books': () => ({ books: [] }), ...answers }
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await all[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value === undefined ? {} : value)
    },
    follow: () => new Promise(() => {}),
    cancel() {},
  }
  const value = { api, t, settings: {}, dsh: {}, language, navigate() {}, toast: words => toasts.push(words), speech: { configure() {}, cancel() {} } }
  const home = document.createElement('div')
  document.body.appendChild(home)
  const mount = createRoot(home)
  const show = inner => act(async () => { mount.render(h(ui.AppContext.Provider, { value }, inner)) })
  open.push(async () => { await act(async () => mount.unmount()); home.remove() })
  await show(element)
  await settle()
  const buttons = (within = home) => [...within.querySelectorAll('button')]
  const button = (label, within) => buttons(within).find(node => node.textContent.trim() === label)
  const fire = (node, type) => act(async () => { node.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })) })
  const page = {
    home, calls, toasts, button, show,
    dialog: () => home.querySelector('.aha-modal'),
    press: async (label, within = home) => {
      const node = typeof label === 'string' ? button(label, within) : label
      assert.ok(node, `no button ${label} in: ${within.textContent}`)
      assert.ok(!node.hasAttribute('disabled'), `${label} is off`)
      await fire(node, 'click')
      await settle()
    },
    boxes: () => [...home.querySelectorAll('.aha-modal .aha-pick')].map(label => { const box = label.querySelector('input'); return [label.textContent, box.checked === true, box.hasAttribute('disabled')] }),
    tick: async index => {
      const box = home.querySelectorAll('.aha-modal .aha-pick input')[index]
      const props = box[Object.keys(box).find(key => key.startsWith('__reactProps$'))]
      await act(async () => props.onChange({ currentTarget: { checked: !props.checked } }))
      await settle()
    },
    change: async (node, words) => {
      const props = node[Object.keys(node).find(key => key.startsWith('__reactProps$'))]
      await act(async () => props.onChange({ currentTarget: { value: words } }))
      await settle()
    },
    sent: endpoint => calls.filter(([entry]) => entry === endpoint).map(([, payload]) => payload),
  }
  return page
}

const bytesOf = async file => new Uint8Array(await file.blob.arrayBuffer())
// A deck file: a ZIP whose database holds its words as they are.
async function deckOf(file) {
  const bytes = await bytesOf(file)
  assert.deepEqual([...bytes.slice(0, 4)], [80, 75, 3, 4], 'a ZIP')
  const words = new TextDecoder().decode(bytes)
  assert.ok(words.includes('SQLite format 3') && words.includes('collection.anki2') && words.includes('media'))
  return words
}

// ── Anki ───────────────────────────────────────────────────────────────────

const unit = (id, index) => ({ id, title: `第${index + 1}部分`, lectures: [{ id: `lec_electric00${index}`, title: '章', lessons: index ? [] : [{ id: LESSON, title: '定义式', concepts: [], estMinutes: 10 }] }] })
const course = { id: COURSE, title: '静电场: 基础', emoji: '⚡', language: 'zh-CN', status: 'ready', units: UNITS.map(unit), projects: [] }
const row = (n, more = {}) => ({ key: `k${n}`, sig: `s${n}`, prompt: `错题${n}`, answer: '乙', wrong: 1, source: { kind: 'practice', lessonId: LESSON }, lessonId: LESSON, dueAt: '2099-01-01T00:00:00.000Z', resolvedAt: null, ...more })
const deck = (n = 0, cards = ['电场强度是什么？']) => ({ id: UNITS[n], unit: { n: n + 1, title: `第${n + 1}部分` }, createdAt: 1_798_000_000_000, cards: cards.map((front, index) => ({ id: `c${index + 1}`, front, back: '力与电荷量之比 $F/q$', tag: '', srs: null })) })
const missed = (n, more = {}) => ({ id: `k${n}|x`, item: { kind: 'choice', prompt: `错题${n}：选哪个？`, options: [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }], answer: 'a', explanation: '看定义。', ...more }, place: { kind: 'practice', name: '定义式' }, answered: 'B. 乙', wrong: 1, wrongAt: 1_798_000_000_000, resolved: false, createdAt: 1_798_000_000_000, changedAt: 1_798_000_000_000 })
const coursePage = (detail = {}, answers = {}) => ({
  answers: {
    'course/get': () => ({ course, progress: { lessons: {}, reviews: {}, concepts: {} }, ready: { boards: [], practice: [], sheets: [], cards: { units: { [UNITS[0]]: { total: 12, due: 0, fresh: 12 }, [UNITS[1]]: { total: 8, due: 1, fresh: 0 } }, old: 3, review: 1, decks: 3 } }, mistakes: [row(1), row(2), row(3, { resolvedAt: '2026-12-01T00:00:00.000Z' })], ...detail }),
    'export/anki': () => ({ title: course.title, units: 3, decks: [deck()], mistakes: [missed(1)] }),
    ...answers,
  },
})
const practice = () => h(ui.CourseScreen, { courseId: COURSE, tab: 'practice' })

saving('a course is exported with the cards and the mistakes chosen', async render => {
  const page = await render(practice(), coursePage())
  await page.press(zh.ankiExport)
  assert.deepEqual(page.boxes(), [['闪卡：共 23 张', true, false], ['错题：2 道待解决', true, false], ['也带上已经解决的 1 道', false, false]], 'the old whole-course deck counts too')
  assert.ok(page.dialog().textContent.includes('还有 1 个单元的闪卡没写'))
  assert.deepEqual(page.sent('export/anki'), [], 'nothing is made before it is asked for')
  await page.press(zh.ankiMake, page.dialog())
  await settle(20)
  assert.deepEqual(page.sent('export/anki'), [{ courseId: COURSE, cards: true, missed: 'open' }])
  assert.deepEqual(saved.map(file => file.name), ['静电场 基础.apkg'])
  const words = await deckOf(saved[0])
  for (const part of ['电场强度是什么？', '力与电荷量之比 \\(F/q\\)', '错题1：选哪个？', '开窍::静电场: 基础::1 第1部分', '开窍::静电场: 基础::错题本']) assert.ok(words.includes(part), part)
  assert.ok(page.dialog().textContent.includes('已导出 2 张卡。'), page.dialog().textContent)
  assert.ok(page.button(zh.close, page.dialog()))

  // The resolved ones bring the open ones along; without those, neither.
  await page.tick(2)
  assert.ok(!page.dialog().textContent.includes('已导出'), 'said of the last choice only')
  await page.tick(1)
  assert.deepEqual(page.boxes().map(([, on]) => on), [true, false, false])
  await page.tick(2)
  assert.deepEqual(page.boxes().map(([, on]) => on), [true, true, true])
  await page.tick(0)
  await page.press(zh.ankiMake, page.dialog())
  await settle(20)
  assert.deepEqual(page.sent('export/anki')[1], { courseId: COURSE, cards: false, missed: 'all' })
  await page.tick(1)
  assert.ok(page.button(zh.ankiMake, page.dialog()).hasAttribute('disabled'), 'nothing chosen')
  await page.press(zh.cancel, page.dialog())
  assert.ok(!page.dialog())
})

saving('what a course does not have cannot be chosen', async render => {
  const none = { units: {}, old: 0, review: 0, decks: 0 }
  const resolved = await render(practice(), coursePage({ ready: { boards: [], practice: [], sheets: [], cards: none }, mistakes: [row(3, { resolvedAt: '2026-12-01T00:00:00.000Z' })] }))
  // From the menu of the course as well.
  await resolved.press('⋯')
  await resolved.press([...resolved.home.querySelectorAll('.aha-spread .aha-card button')].find(node => node.textContent === zh.ankiExport))
  assert.deepEqual(resolved.boxes(), [[zh.ankiNoCards, false, true], [zh.ankiNoMissed, false, true], ['也带上已经解决的 1 道', false, false]])
  assert.ok(resolved.button(zh.ankiMake, resolved.dialog()).hasAttribute('disabled'))
  await resolved.tick(2)
  assert.deepEqual(resolved.boxes().map(([, on]) => on), [false, false, true])
  await resolved.press(zh.ankiMake, resolved.dialog())
  assert.deepEqual(resolved.sent('export/anki'), [{ courseId: COURSE, cards: false, missed: 'all' }])

  const empty = await render(practice(), coursePage({ ready: { boards: [], practice: [], sheets: [], cards: none }, mistakes: [] }))
  await empty.press(zh.ankiExport)
  assert.ok(empty.dialog().textContent.includes(zh.ankiNothing))
  assert.deepEqual([empty.boxes(), empty.button(zh.ankiMake, empty.dialog()).hasAttribute('disabled')], [[], true])
})

saving('a failure is said, and it can be tried again', async render => {
  let fails = true
  const page = await render(practice(), coursePage({}, { 'export/anki': () => (fails ? Object.assign(new Error('Not found'), { code: 'not-found' }) : { title: 'x', units: 3, decks: [], mistakes: [] }) }))
  await page.press(zh.ankiExport)
  await page.press(zh.ankiMake, page.dialog())
  assert.ok(page.dialog().querySelector('.aha-error'), page.dialog().textContent)
  fails = false
  await page.press(zh.ankiMake, page.dialog())
  await settle(20)
  assert.ok(!page.dialog().querySelector('.aha-error'))
  // Everything has gone meanwhile: no file without a card in it.
  assert.ok(page.dialog().textContent.includes(zh.ankiNothing))
  assert.deepEqual(saved, [])
})

saving('a figure that cannot be drawn does not keep the deck from being made', async render => {
  const page = await render(practice(), coursePage({}, { 'export/anki': () => ({ title: '静电场', units: 3, decks: [], mistakes: [missed(1, { svg: '<svg viewBox="0 0 10 10"><path d="M0 0L9 9"/></svg>' })] }) }))
  await page.press(zh.ankiExport)
  await page.press(zh.ankiMake, page.dialog())
  await settle(80)
  assert.equal(saved.length, 1, page.dialog().textContent)
  assert.ok((await deckOf(saved[0])).includes(`（${zh.figureMissing}）`))
  assert.equal(document.querySelectorAll('.aha-ankiFigure').length, 0, 'nothing of it stays on the page')
})

saving('a deck, a unit and an exam have a button of their own', async render => {
  const item = { id: 'dck_electric01', title: '讲义 第1/2章', kind: 'cards', materialIds: [], cards: [{ id: 'c1', front: '问', back: '答', tag: '' }], srs: {} }
  const library = await render(h(ui.CardsScreen, { deckId: item.id }), { answers: { 'items/get': () => ({ item }), 'export/anki': () => ({ title: item.title, units: 0, decks: [{ id: item.id, createdAt: 1, cards: [{ ...item.cards[0], srs: null }] }], mistakes: [] }) } })
  await library.press(zh.ankiExport)
  await settle(20)
  assert.deepEqual(library.sent('export/anki'), [{ deckId: item.id }])
  assert.deepEqual([saved[0].name, library.toasts], ['讲义 第1 2章.apkg', [format(zh.ankiDone, { count: 1 })]])
  assert.ok(!library.button(zh.ankiExport).hasAttribute('disabled'), 'it can be done again')

  const ofUnit = await render(h(ui.CardsScreen, { courseId: COURSE, unitId: UNITS[0] }), { answers: { 'unit/cards': () => ({ deck: { cards: item.cards, srs: {} }, unit: { n: 1, title: '电场' } }), 'export/anki': () => ({ title: '静电场', units: 3, decks: [deck()], mistakes: [] }) } })
  await ofUnit.press(zh.ankiExport)
  await settle(20)
  assert.deepEqual([ofUnit.sent('export/anki'), saved[1].name], [[{ courseId: COURSE, unitId: UNITS[0] }], '第 1 单元 电场.apkg'])
  // A round of due cards across the course is no deck.
  const round = await render(h(ui.CardsScreen, { courseId: COURSE }), { answers: { 'course/card-session': () => ({ cards: [{ ...item.cards[0], unitId: UNITS[0], unit: null }] }) } })
  assert.ok(!round.button(zh.ankiExport))

  const exam = { id: 'exm_electric001', title: '月考', day: '2099-01-14' }
  const view = more => ({ exam, course: null, requirements: { text: '', pictures: [], materials: [], samples: [] }, structure: null, papers: [], mistakes: [row(1)], jobs: [], ...more })
  const failing = { 'export/anki': () => Object.assign(new Error('x'), { code: 'not-found' }) }
  const alone = await render(h(ui.ExamScreen, { examId: exam.id }), { answers: { 'exam/get': () => view(), ...failing } })
  await alone.press(zh.ankiExport)
  assert.deepEqual(alone.sent('export/anki'), [{ examId: exam.id, missed: 'open' }])
  assert.equal(alone.toasts.length, 1)
  assert.ok(!alone.toasts[0].includes('已导出'))
  // The mistakes of an exam with a course are in the course's notebook.
  const linked = await render(h(ui.ExamScreen, { examId: exam.id }), { answers: { 'exam/get': () => view({ course: { id: COURSE, title: '静电场', emoji: '' } }) } })
  assert.ok(!linked.button(zh.ankiExport))
})

saving('leaving the page while a deck is made saves nothing', async render => {
  let give = null
  const item = { id: 'dck_electric01', title: '讲义', kind: 'cards', materialIds: [], cards: [{ id: 'c1', front: '问', back: '答', tag: '' }], srs: {} }
  const page = await render(h(ui.CardsScreen, { deckId: item.id }), { answers: { 'items/get': () => ({ item }), 'export/anki': () => new Promise(resolve => { give = () => resolve({ title: 'x', units: 0, decks: [{ id: item.id, createdAt: 1, cards: [{ ...item.cards[0], srs: null }] }], mistakes: [] }) }) } })
  await page.press(zh.ankiExport)
  assert.ok(page.button(zh.ankiExport).hasAttribute('disabled'), 'not twice at once')
  await page.show(null)
  await act(async () => give())
  await settle(20)
  assert.deepEqual([saved, page.toasts], [[], []])
  // While its figures are being drawn as well.
  const exam = { id: 'exm_electric001', title: '月考', day: '2099-01-14' }
  const drawing = await render(h(ui.ExamScreen, { examId: exam.id }), { answers: {
    'exam/get': () => ({ exam, course: null, requirements: { text: '', pictures: [], materials: [], samples: [] }, structure: null, papers: [], mistakes: [row(1)], jobs: [] }),
    'export/anki': () => ({ title: '月考', units: 0, decks: [], mistakes: [missed(1, { svg: '<svg viewBox="0 0 10 10"><path d="M0 0L9 9"/></svg>' })] }),
  } })
  await drawing.press(zh.ankiExport)
  assert.equal(document.querySelectorAll('.aha-ankiFigure').length, 1)
  await drawing.show(null)
  await settle(90)
  assert.deepEqual([saved, drawing.toasts], [[], []])
})

saving('a mistake from a mock paper says so in the notebook', async render => {
  const page = await render(practice(), coursePage({ mistakes: [row(1, { source: { kind: 'paper', examId: 'exm_electric001' }, lessonId: null })] }))
  assert.equal(page.home.querySelector('.aha-mistakeMeta span').textContent, zh.mistakeFrom_paper)
})

// ── the calendar ───────────────────────────────────────────────────────────

const pad = value => String(value).padStart(2, '0')
const dayFrom = ahead => { const date = new Date(); date.setDate(date.getDate() + ahead); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
const lesson = id => ({ kind: 'lesson', refId: id, courseId: COURSE, title: `讲${id}`, courseTitle: '静电场', courseEmoji: '', minutes: 25 })
const planWith = (more = {}) => {
  const days = [{ day: dayFrom(1), items: [lesson('a')] }, { day: dayFrom(10), items: [lesson('b')] }, { day: dayFrom(40), items: [lesson('c'), { kind: 'exam', refId: 'exm_electric001', courseId: COURSE, title: '期末', minutes: 0 }] }]
  return { settings: { weeklyMinutes: 300, studyDays: [1, 2, 3] }, exams: [], plan: { start: dayFrom(0), days, warnings: [] }, today: [], calendar: days, rounds: [], calendarFile: null, ...more }
}

saving('the plan goes into a calendar file, and the page says how it stands', async render => {
  const noted = { at: new Date().toISOString(), time: '07:15', weeks: 1, changed: 0, over: false }
  const page = await render(h(ui.PlanScreen), { answers: { 'plan/get': () => planWith(), 'plan/calendar-export': () => ({ id: 'cal_x1', plan: planWith({ calendarFile: noted }) }) } })
  const line = () => page.home.querySelector('.aha-calExport .aha-hint')
  assert.equal(line().textContent, '', 'never exported')
  await page.press(zh.calExport)
  const dialog = page.dialog()
  const time = dialog.querySelector('input')
  assert.deepEqual([time.getAttribute('type'), time.getAttribute('value')], ['time', '19:30'])
  const says = () => page.dialog().querySelector('p').textContent
  assert.equal(says(), '会放进2 天的学习、1 场考试。', 'four weeks at first, and the exam however late')
  await page.press(zh.calWeeks_0, dialog)
  assert.equal(says(), '会放进3 天的学习、1 场考试。')
  await page.press(zh.calWeeks_1, dialog)
  assert.equal(says(), '会放进1 天的学习、1 场考试。')
  assert.deepEqual([...dialog.querySelectorAll('.aha-chip')].map(chip => chip.getAttribute('aria-pressed')), ['true', 'false', 'false', 'false'])
  await page.change(time, '')
  assert.ok(page.button(zh.calMake, dialog).hasAttribute('disabled'), 'not without a time')
  await page.change(time, '07:15')
  await page.press(zh.calMake, dialog)
  assert.deepEqual(page.sent('plan/calendar-export'), [{ today: dayFrom(0), time: '07:15', weeks: 1 }])
  assert.deepEqual([saved.length, saved[0].name, saved[0].blob.type], [1, '开窍学习计划.ics', 'text/calendar;charset=utf-8'])
  const text = new TextDecoder().decode(await bytesOf(saved[0]))
  assert.ok(text.includes('SUMMARY:学《讲a》（25 分钟）') && text.includes('.cal_x1@') && !text.includes('讲b'))
  assert.ok(text.includes('SUMMARY:考试：期末') && text.includes('DESCRIPTION:静电场'))
  assert.ok(page.dialog().textContent.includes(zh.calDone))
  await page.press(zh.close, page.dialog())
  assert.equal(line().textContent, '今天导出过，之后安排没有变。')
  assert.ok(!line().hasAttribute('data-stale'))
  // The time and the reach are there again next time.
  await page.press(zh.calExport)
  assert.equal(page.dialog().querySelector('input').getAttribute('value'), '07:15')
  assert.equal(page.dialog().querySelector('.aha-chip[data-active=true]').textContent, zh.calWeeks_1)
})

saving('a plan that has moved, one that fails to be noted, and an empty one', async render => {
  const moved = await render(h(ui.PlanScreen), { language: 'en', answers: { 'plan/get': () => planWith({ calendarFile: { at: new Date().toISOString(), time: '19:30', weeks: 4, changed: 5, over: false } }), 'plan/calendar-export': () => Object.assign(new Error('Choose a start time'), { code: 'invalid' }) } })
  const line = moved.home.querySelector('.aha-calExport .aha-hint')
  assert.equal(line.textContent, 'Last exported: today. The plan has changed on 5 day(s) since; export again to update your calendar.')
  assert.equal(line.getAttribute('data-stale'), 'true')
  await moved.press(en.calExport)
  await moved.press(en.calMake, moved.dialog())
  assert.ok(moved.dialog().querySelector('.aha-error'))
  assert.deepEqual(saved, [], 'no file the page would not know of')
  const empty = await render(h(ui.PlanScreen), { answers: { 'plan/get': () => planWith({ plan: { start: dayFrom(0), days: [], warnings: [] }, calendar: [] }) } })
  await empty.press(zh.calExport)
  assert.ok(empty.dialog().textContent.includes(zh.calEmpty))
  assert.ok(empty.button(zh.calMake, empty.dialog()).hasAttribute('disabled'))
})
