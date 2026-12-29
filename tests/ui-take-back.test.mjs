import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { createPlayer } from '../src/ui/board/player.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { canTakeBack, lastSlip, quizReport, takenBackResults } from '../src/ui/item-check.js'
import { sessionStats } from '../src/ui/practice.js'

// An answer given by mistake: taken back on its card, or from the next
// question until that one is answered. What the learner answers after that
// counts for nothing.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const COURSE = 'crs_takeback01'
const CONCEPTS = [{ id: 'cpt_primes0001', name: '质数' }, { id: 'cpt_evens00001', name: '偶数' }]
const LESSON = { id: 'les_takeback01', title: '数的分类', concepts: CONCEPTS }
const course = { id: COURSE, status: 'ready', title: '数论', units: [{ id: 'unt_takeback01', title: '整数', lectures: [{ id: 'lec_takeback01', title: '整数', lessons: [LESSON] }] }] }
const PRIME = { id: 'i1', kind: 'choice', prompt: '下列哪个是质数？', options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }], answer: 'b', explanation: '23 只有两个因数。', hints: [], conceptIds: [CONCEPTS[0].id] }
const EVEN = { id: 'i2', kind: 'blank', prompt: '最小的正偶数是 ____。', answer: ['2'], options: [], explanation: '', hints: [], conceptIds: [CONCEPTS[1].id] }
const LAST = { ...PRIME, id: 'i3', prompt: '哪个也是质数？', options: [{ id: 'a', text: '27' }, { id: 'b', text: '29' }] }

test('only an answer that counted against the learner can be taken back, until the next one is given', () => {
  const wrong = { index: 0, score: 0, correct: false }
  const right = { index: 1, score: 1, correct: true }
  const partly = { index: 1, score: 0.5, correct: false, partial: true }
  assert.deepEqual([wrong, partly, right, { ...wrong, unscored: true }, { ...wrong, takenBack: true }, null, undefined].map(canTakeBack), [true, true, false, false, false, false, false])
  assert.equal(lastSlip([wrong], 0), null, 'its own card has it')
  assert.equal(lastSlip([wrong], 1), wrong)
  assert.equal(lastSlip([wrong], 2), wrong, 'also past a question skipped')
  assert.deepEqual([lastSlip([wrong, partly], 2), lastSlip([wrong, right], 2), lastSlip([], 0)], [partly, null, null])
  assert.deepEqual(takenBackResults([wrong, right], 0), [{ index: 0, takenBack: true }, right])
  // The numbers of a round leave it out, whatever is answered to it then.
  for (const again of [{}, { score: 1, correct: true }, { score: 0, correct: false }]) {
    const stats = sessionStats([{ index: 0, score: 1, correct: true }, { index: 1, takenBack: true, ...again }, { index: 2, score: 1, correct: true }])
    assert.deepEqual([stats.answered, stats.correct, stats.accuracy, stats.bestStreak, stats.stars, stats.unscored], [2, 2, 1, 2, 3, 1])
  }
  // The teacher in the chat is told.
  assert.equal(quizReport(t, { items: [PRIME, EVEN, LAST], results: [{ index: 0, takenBack: true }, { index: 1, takenBack: true, given: '2', score: 1, correct: true }, { index: 2, given: 'b', score: 1, correct: true }] }), [
    '本组练习完成：答对 1/3',
    '1. 下列哪个是质数？',
    '   （点错，撤回了）',
    '2. 最小的正偶数是 ____。',
    '   ✔ 我的答案：2',
    '   没计分：点错撤回后重答的',
    '3. 哪个也是质数？',
    '   ✔ 我的答案：B. 29',
  ].join('\n'))
  for (const key of ['takeBack', 'takeBackTip', 'takeBackTipPlain', 'takenBack', 'takenBackHint', 'takenBackHintPlain', 'notCounted', 'takeBackAsk', 'takeBackDo', 'takeBackCheck', 'takenBackCheck', 'cardTakeBack', 'quizReportTakenBack', 'quizReportRetaken']) assert.ok(zh[key] && en[key], `${key} in both languages`)
})

test('a check taken back in class is asked again when the lesson comes to its step again', () => {
  const steps = [{ id: 's1', say: '', ops: [], check: { id: 'c1' } }, { id: 's2', say: '', ops: [] }]
  const frames = []
  let clock = 0
  const player = createPlayer({ now: () => clock, frame: callback => frames.push(callback), cancelFrame() {} })
  const until = status => { for (let i = 0; i < 400 && player.state.status !== status; i += 1) { clock += 100; frames.splice(0).forEach(callback => callback()) } return player.state.status }
  player.setSteps(steps, { done: true })
  player.play()
  assert.equal(until('check'), 'check')
  player.answer('c1')
  assert.equal(until('ended'), 'ended')
  player.seek(0)
  assert.equal(until('ended'), 'ended', 'answered: not asked again')
  player.reopen('c1')
  player.seek(0)
  assert.equal(until('check'), 'check')
  player.dispose?.()
})

// ── on the page ─────────────────────────────────────────────────────────────

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-take-back-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'take-back.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^pages\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
})

after(async () => {
  delete globalThis.window
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

async function render(element, answers = {}) {
  const calls = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await answers[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value ?? null)
    },
    async run(endpoint, payload) { return api.call(endpoint, payload) },
    follow: async first => first,
    cancel() {},
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value: { api, t, language: 'zh', navigate() {}, toast: message => toasts.push(message) } }, element)) })
  await settle()
  const button = label => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
  const press = async label => {
    const found = button(label)
    assert.ok(found, `no button ${label} in: ${textOf(renderer.root)}`)
    assert.ok(!found.props.disabled, `${label} is off`)
    await act(async () => { await found.props.onClick() })
    await settle()
  }
  return {
    renderer, button, press, toasts,
    shows: () => textOf(renderer.root),
    picked: () => renderer.root.findAll(node => node.type === 'button' && node.props['data-active'] === true && /^[AB]\./u.test(textOf(node))).map(textOf),
    typed: () => renderer.root.findAllByType('input').find(node => node.props.type !== 'file')?.props.value,
    type: value => act(async () => { renderer.root.findAllByType('input').find(node => node.props.type !== 'file').props.onChange({ currentTarget: { value } }) }),
    // Pick or type an answer and submit it.
    async answer(option, sure = zh.confSure) {
      await press(option)
      if (sure) await press(sure)
      await press(zh.submit)
    },
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    leave: () => act(async () => renderer.unmount()),
  }
}

test('a question is open again as it was answered, and its new answer counts for nothing', async () => {
  const results = []
  const taken = []
  const card = props => h(bundle.ItemCard, { item: PRIME, onResult: result => results.push(result), onContinue() {}, onTakeBack: async () => { taken.push(1) }, ...props })
  const page = await render(card({}))
  await page.answer('21')
  assert.match(page.shows(), new RegExp(zh.incorrect, 'u'))
  await page.press(zh.takeBack)
  assert.equal(taken.length, 1)
  // Whoever keeps the round says it is taken back.
  await act(async () => page.renderer.update(h(bundle.AppContext.Provider, { value: { api: {}, t, language: 'zh' } }, card({ takenBack: true, comesBack: true }))))
  assert.ok(page.shows().includes(zh.takenBack) && page.shows().includes(zh.takenBackHint))
  assert.deepEqual(page.picked(), ['A.21'], 'the answer is still there, to put right')
  assert.equal(page.button(zh.confSure), undefined, 'how sure does not matter now')
  assert.ok(page.button(zh.continue) && !page.button(zh.skip))
  await page.press('23')
  await page.press(zh.submit)
  assert.ok(page.shows().includes(`${zh.correct}${zh.notCounted}`))
  assert.deepEqual(results.map(result => [result.given, result.correct, result.takenBack]), [['a', false, undefined], ['b', true, true]])
  // Wrong once more: nothing is left to take back.
  await act(async () => page.renderer.update(h(bundle.AppContext.Provider, { value: { api: {}, t, language: 'zh' } }, h(bundle.ItemCard, { key: 'again', item: PRIME, takenBack: true, onTakeBack() {} }))))
  await page.press('21')
  await page.press(zh.submit)
  assert.ok(page.shows().includes(`${zh.incorrect}${zh.notCounted}`))
  assert.equal(page.button(zh.takeBack), undefined)
  await page.leave()
})

test('a right answer, or a card nobody takes back for, has no such button; one that fails keeps the answer', async () => {
  const right = await render(h(bundle.ItemCard, { item: PRIME, onTakeBack() {} }))
  await right.answer('23')
  assert.equal(right.button(zh.takeBack), undefined)
  const alone = await render(h(bundle.ItemCard, { item: PRIME }))
  await alone.answer('21')
  assert.equal(alone.button(zh.takeBack), undefined)
  const failing = await render(h(bundle.ItemCard, { item: PRIME, onTakeBack: async () => { throw Object.assign(new Error('nope'), { code: 'not-found' }) } }))
  await failing.answer('21')
  await failing.press(zh.takeBack)
  assert.ok(failing.shows().includes(zh.incorrect) && failing.shows().includes(zh['err_not-found']))
  assert.ok(!failing.button(zh.takeBack).props.disabled, 'it can be tried again')
  for (const page of [right, alone, failing]) await page.leave()
})

// A round of three questions. Each answer is recorded as evd_1, evd_2, …
async function round(answers = {}, props = {}) {
  let recorded = 0
  return render(h(bundle.PracticeScreen, { courseId: COURSE, lessonId: LESSON.id, ...props }), {
    'course/get': () => ({ course, progress: { lessons: {}, concepts: {}, reviews: {} }, ready: {}, mistakes: [] }),
    'lesson/practice': () => ({ practice: { items: [PRIME, EVEN, LAST] } }),
    'lesson/get': () => ({ lesson: LESSON, language: 'zh-CN' }),
    'lesson/record': ({ conceptIds: [id], evidence }) => ({ mastery: { [id]: evidence.correct ? 80 : 20 }, needs: { [id]: null }, recommendation: { action: evidence.correct ? 'advance' : 'remediate', conceptIds: [id] }, evidenceId: `evd_${recorded += 1}` }),
    'item/take-back': () => ({ mastery: { [CONCEPTS[0].id]: null }, needs: { [CONCEPTS[0].id]: null }, recommendation: null }),
    ...answers,
  })
}

test('a slip is taken back from the next question, and both keep what was put in', async () => {
  const page = await round()
  await page.answer('21')
  await page.press(zh.continue)
  assert.ok(page.shows().includes(t('takeBackAsk', { n: 1 })))
  await page.type('4')
  await page.press(zh.takeBackDo)
  assert.deepEqual(page.sent('item/take-back'), [{ courseId: COURSE, evidenceId: 'evd_1' }])
  assert.ok(page.shows().includes(PRIME.prompt) && page.shows().includes('1/3') && page.shows().includes(zh.takenBackHint))
  assert.deepEqual(page.picked(), ['A.21'])
  await page.press('23')
  await page.press(zh.submit)
  assert.equal(page.sent('lesson/record').length, 1, 'the new answer is kept nowhere')

  await page.press(zh.continue)
  assert.deepEqual([page.typed(), page.shows().includes(zh.takeBackDo)], ['4', false])
  await page.type('2')
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.continue)
  assert.equal(page.button(zh.takeBackDo), undefined, 'the last answer was right')
  await page.answer('27')
  await page.press(zh.confirm)
  assert.match(page.shows(), /第 3 题没答对。点错了？.*本组练习完成：答对 1\/3，1 题没计分50%/u)
  await page.press(zh.takeBackDo)
  assert.deepEqual(page.sent('item/take-back')[1], { courseId: COURSE, evidenceId: 'evd_3' })
  assert.ok(page.shows().includes(LAST.prompt))
  await page.press(zh.confirm)
  const summary = page.shows()
  assert.match(summary, /本组练习完成：答对 1\/3，2 题没计分100%/u)
  assert.ok(summary.includes(CONCEPTS[1].name) && !summary.includes(CONCEPTS[0].name), 'a concept with no answer left is left out')
  assert.ok(!summary.includes(zh.nextRelearn), 'the slip suggests nothing')
  await page.leave()
})

test('the next answer settles the one before it', async () => {
  const page = await round()
  await page.answer('21')
  await page.press(zh.continue)
  await page.type('3')
  await page.press(zh.confUnsure)
  await page.press(zh.submit)
  assert.equal(page.button(zh.takeBackDo), page.button(zh.takeBack), 'only the button of this answer')
  await page.press(zh.continue)
  assert.ok(page.shows().includes(t('takeBackAsk', { n: 2 })) && !page.shows().includes(t('takeBackAsk', { n: 1 })))
  await page.leave()
})

test('a question a check fixed stays fixed when its answer is taken back, and the check says no more about it', async () => {
  const fixed = { ...PRIME, prompt: '下列哪个数是质数？（只选一个）' }
  const page = await round({ 'item/challenge': () => ({ verdict: 'unclear', summary: '补充了说明。', explanation: '', item: fixed, result: null, earlier: 0 }) })
  await page.answer('21')
  await page.press(zh.itemChallenge)
  await act(async () => { page.renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await settle()
  assert.ok(page.shows().includes('补充了说明。'))
  await page.press(zh.takeBack)
  await page.press('23')
  await page.press(zh.submit)
  assert.ok(page.shows().includes(fixed.prompt) && page.shows().includes(`${zh.correct}${zh.notCounted}`))
  assert.ok(!page.shows().includes('补充了说明。') && !page.shows().includes(zh.itemCheckTitle))
  // A check of the new answer names no evidence, since none is kept.
  await page.press(zh.itemChallenge)
  await act(async () => { page.renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await settle()
  assert.equal('evidenceId' in page.sent('item/challenge')[1], false)
  await page.leave()
})

test('nothing is asked of the host for an answer it never kept', async () => {
  const lost = await round({ 'lesson/record': () => new Error('offline') })
  await lost.answer('21')
  await lost.press(zh.takeBack)
  assert.deepEqual([lost.sent('item/take-back'), lost.shows().includes(zh.takenBack)], [[], true])
  await lost.leave()
  // A quiz from the library counts on the page only, and never comes back.
  const library = await render(h(bundle.PracticeScreen, { deckId: 'dck_takeback01' }), { 'items/get': () => ({ item: { title: '数论', language: 'zh-CN', items: [PRIME] } }) })
  await library.answer('21')
  await library.press(zh.takeBack)
  assert.ok(library.shows().includes(zh.takenBackHintPlain) && !library.shows().includes(zh.takenBackHint))
  assert.equal(library.sent('item/take-back').length, 0)
  await library.leave()
  // An exam's own mistakes are taken back in its own book.
  const exam = await render(h(bundle.PracticeScreen, { examId: 'exm_takeback01', mistakes: true }), {
    'exam/mistake-round': () => ({ title: '期末', more: 0, items: [{ item: PRIME, source: { kind: 'paper', examId: 'exm_takeback01', paperId: 'ppr_takeback01', itemId: 'q1' }, sig: 'x1', mistake: { wrong: 1 } }] }),
    'exam/mistake-answer': () => ({ evidenceId: 'evd_exam' }),
    'item/take-back': () => ({ mastery: {}, needs: {}, recommendation: null }),
  })
  await exam.answer('21')
  await exam.press(zh.takeBack)
  assert.deepEqual(exam.sent('item/take-back'), [{ examId: 'exm_takeback01', evidenceId: 'evd_exam' }])
  await exam.leave()
})

test('an answer the teacher is not sure about, given after a slip, is never kept', async () => {
  const short = { ...PRIME, id: 'i4', kind: 'short', options: [], answer: '两个因数', prompt: '质数有几个因数？', rubric: [] }
  const grades = [{ score: 0, verdict: 'incorrect', feedback: '不对。' }, ...Array(2).fill({ score: 0.6, verdict: 'partial', feedback: '看不出。', unsure: '你说的“它”是什么？' })]
  const page = await round({
    'lesson/practice': () => ({ practice: { items: [short] } }),
    'lesson/grade': () => grades.shift(),
    'item/challenge': () => ({ verdict: 'right', summary: '没错。', explanation: '', item: null, result: { score: 1, correct: true, partial: false, feedback: '对。' }, earlier: 0 }),
  })
  const write = value => act(async () => { page.renderer.root.findAllByType('textarea')[0].props.onChange({ currentTarget: { value } }) })
  await write('一')
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.takeBack)
  await write('一个是它')
  await page.press(zh.submit)
  await page.press(zh.unsureReveal)
  await page.press(zh.unsureCheck)
  await act(async () => { page.renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await settle()
  assert.ok(page.shows().includes(zh.itemCheck_graded))
  assert.equal(page.sent('lesson/record').length, 1, 'only the slip itself was')
  await page.leave()
})

test('the quiz in the chat takes a slip back and tells the teacher', async () => {
  let draft = ''
  const page = await render(h(bundle.QuizCard, { items: [PRIME, LAST], topic: '质数', inputActions: { setDraft: value => { draft = value } } }))
  await page.answer('21')
  await page.press(zh.continue)
  await page.press(zh.takeBackDo)
  assert.ok(page.shows().includes(PRIME.prompt) && page.shows().includes(zh.takenBackHintPlain))
  await page.press(zh.continue)
  await page.answer('29')
  await page.press(zh.continue)
  assert.match(page.shows(), /答对 1\/2，1 题没计分/u)
  await page.press(zh.submit)
  assert.match(draft, /1\. 下列哪个是质数？\n {3}（点错，撤回了）\n2\. /u)
  await page.leave()
})

test('the flashcard rated last comes back with its answer in sight, to be rated again', async () => {
  const cards = ['c1', 'c2'].map(id => ({ id, front: `正面${id}`, back: `背面${id}` }))
  const page = await render(h(bundle.CardsScreen, { courseId: COURSE, unitId: 'unt_takeback01' }), {
    'unit/cards': () => ({ deck: { cards, srs: {} }, unit: { n: 1, title: '整数' } }),
    'course/card-review': () => ({ srs: {} }),
    'course/card-take-back': () => ({ srs: null }),
  })
  const flip = () => act(async () => { page.renderer.root.find(node => node.props.className === 'aha-flash').props.onClick({}) })
  const front = () => page.renderer.root.find(node => node.props.className === 'aha-flash')
  assert.equal(page.button(zh.cardTakeBack), undefined)
  await flip()
  await page.press(zh.again)
  assert.ok(page.shows().includes('正面c2') && page.shows().includes(t('cardsDue', { count: 2 })))
  await page.press(zh.cardTakeBack)
  const place = { courseId: COURSE, unitId: 'unt_takeback01', cardId: 'c1' }
  assert.deepEqual(page.sent('course/card-take-back'), [place])
  assert.deepEqual([page.shows().includes('正面c1'), front().props['data-flipped'], page.shows().includes(t('cardsDue', { count: 2 })), page.button(zh.cardTakeBack)], [true, true, true, undefined])
  await page.press(zh.easy)
  await flip()
  await page.press(zh.good)
  // The last card too, from the end of the round.
  assert.ok(page.shows().includes(zh.cardsDone))
  await page.press(zh.cardTakeBack)
  assert.ok(page.shows().includes('正面c2') && page.shows().includes(t('cardsDue', { count: 1 })))
  assert.deepEqual(page.sent('course/card-review').map(({ cardId, grade }) => [cardId, grade]), [['c1', 'again'], ['c1', 'easy'], ['c2', 'good']])
  await page.leave()

  // A rating that was not saved has nothing to take back; one that cannot be taken back says so.
  const offline = await render(h(bundle.CardsScreen, { deckId: 'dck_takeback01' }), { 'items/get': () => ({ item: { cards } }), 'items/card-review': () => new Error('offline') })
  await act(async () => { offline.renderer.root.find(node => node.props.className === 'aha-flash').props.onClick({}) })
  await offline.press(zh.easy)
  await offline.press(zh.cardTakeBack)
  assert.deepEqual([offline.sent('items/card-take-back'), offline.shows().includes('正面c1')], [[], true])
  await offline.leave()
  const failing = await render(h(bundle.CardsScreen, { deckId: 'dck_takeback01' }), { 'items/get': () => ({ item: { cards } }), 'items/card-take-back': () => Object.assign(new Error('gone'), { code: 'not-found' }) })
  await act(async () => { failing.renderer.root.find(node => node.props.className === 'aha-flash').props.onClick({}) })
  await failing.press(zh.easy)
  await failing.press(zh.cardTakeBack)
  assert.deepEqual([failing.toasts, failing.shows().includes('正面c2'), failing.button(zh.cardTakeBack).props.disabled], [[zh['err_not-found']], true, false])
  await failing.leave()
})

// ── in class ────────────────────────────────────────────────────────────────

// A class needs the least of a page. Its frames run and its clock moves only
// when the test teaches on.
const frames = []
let clock = 0
function classTest(name, body) {
  test(name, async () => {
    const element = () => ({ style: {}, dataset: {}, hasAttribute: () => false, getAttribute: () => null })
    const page = {
      document: { documentElement: element(), body: element(), compatMode: 'CSS1Compat', addEventListener() {}, removeEventListener() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      getComputedStyle: () => ({ colorScheme: 'light', getPropertyValue: () => '' }),
      requestAnimationFrame: callback => frames.push(callback),
      cancelAnimationFrame() {},
    }
    Object.assign(globalThis, page)
    Object.defineProperty(performance, 'now', { value: () => clock, configurable: true })
    const open = []
    try {
      await body((...args) => lesson(open, ...args))
    } finally {
      for (const renderer of open) await act(async () => renderer.unmount())
      delete performance.now
      for (const key of Object.keys(page)) delete globalThis[key]
      frames.length = 0
    }
  })
}

// checks: the questions the teacher asks, a step each.
async function lesson(open, checks, props = {}) {
  const steps = [...checks.map((check, index) => ({ id: `s${index + 1}`, say: '', ops: [], check: { ...check, id: `c${index + 1}` } })), { id: 's9', say: '', ops: [] }]
  const calls = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      return endpoint === 'lesson/record' ? { mastery: {}, needs: {}, evidenceId: `evd_${calls.filter(([name]) => name === 'lesson/record').length}` } : {}
    },
  }
  const speech = { configure() {}, cancel() {}, pause() {}, resume() {}, speak: async () => ({ status: 'silent' }) }
  let renderer
  const value = { api, t, speech, settings: {}, dsh: {}, language: 'zh', navigate() {}, toast: message => toasts.push(message) }
  await act(async () => {
    renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle.Classroom, { scope: { kind: 'lesson', courseId: COURSE, lessonId: LESSON.id }, title: LESSON.title, steps, tour: false, ...props })))
  })
  open.push(renderer)
  const shows = () => textOf(renderer.root)
  const button = label => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
  const press = async label => {
    assert.ok(button(label) && !button(label).props.disabled, `no button ${label} in: ${shows()}`)
    await act(async () => { await button(label).props.onClick() })
    await settle()
  }
  // Teach on until the page shows this.
  const until = async text => {
    for (let i = 0; i < 300 && !shows().includes(text); i += 1) await act(async () => { clock += 100; frames.splice(0).forEach(callback => callback()) })
    assert.ok(shows().includes(text), `${text} did not come: ${shows()}`)
  }
  return {
    shows, button, press, until, toasts,
    async answer(option) { await press(option); await press(zh.confSure); await press(zh.submit) },
    back: () => act(async () => { renderer.root.find(node => node.type === 'button' && node.props['aria-label'] === zh.prevStep).props.onClick() }),
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
  }
}

classTest('a check in class is taken back on its card, and its new answer is not recorded', async teach => {
  const page = await teach([PRIME, LAST])
  await page.until(PRIME.prompt)
  await page.answer('21')
  assert.equal(page.button(zh.takeBackCheck), undefined, 'the card has its own')
  await page.press(zh.takeBack)
  assert.deepEqual(page.sent('item/take-back'), [{ courseId: COURSE, evidenceId: 'evd_1' }])
  assert.ok(page.shows().includes(zh.takenBackHint))
  await page.press('23')
  await page.press(zh.submit)
  assert.ok(page.shows().includes(`${zh.correct}${zh.notCounted}`))
  assert.equal(page.sent('lesson/record').length, 1)
  await page.press(zh.continue)
  await page.until(LAST.prompt)
  assert.equal(page.button(zh.takeBackCheck), undefined)
})

classTest('once the lesson has gone on, the last check can still be taken back until the next one is answered', async teach => {
  const page = await teach([PRIME, LAST])
  await page.until(PRIME.prompt)
  await page.answer('21')
  await page.press(zh.continue)
  await page.until(LAST.prompt)
  await page.press(zh.takeBackCheck)
  assert.deepEqual([page.sent('item/take-back'), page.toasts], [[{ courseId: COURSE, evidenceId: 'evd_1' }], [zh.takenBackCheck]])
  assert.equal(page.button(zh.takeBackCheck), undefined)
  // Going back to it asks it again, for practice only.
  await page.back()
  await page.back()
  await page.until(PRIME.prompt)
  assert.ok(page.shows().includes(zh.takenBackHint))
  await page.press('21')
  await page.press(zh.submit)
  assert.deepEqual([page.sent('lesson/record').length, page.button(zh.takeBack)], [1, undefined])
  await page.press(zh.continue)
  // Another slip takes its place, and stays until the lesson is left.
  await page.until(LAST.prompt)
  await page.answer('27')
  await page.press(zh.continue)
  await page.press(zh.takeBackCheck)
  assert.equal(page.sent('item/take-back')[1].evidenceId, 'evd_2')
})

classTest('the closing question of an explanation can be taken back, a board that counts nothing offers nothing', async teach => {
  const thread = { scope: { kind: 'thread', id: 'thd_takeback01', turn: 0 } }
  const explained = await teach([PRIME], { ...thread, checkRecord: { courseId: COURSE, lessonId: LESSON.id, conceptIds: [CONCEPTS[0].id] } })
  await explained.until(PRIME.prompt)
  await explained.answer('21')
  await explained.press(zh.takeBack)
  assert.equal(explained.sent('item/take-back').length, 1)
  assert.ok(explained.shows().includes(zh.takenBackHintPlain) && !explained.shows().includes(zh.takenBackHint), 'it never goes to the mistake book')
  const free = await teach([PRIME], { ...thread, recordChecks: false })
  await free.until(PRIME.prompt)
  await free.answer('21')
  assert.deepEqual([free.button(zh.takeBack), free.sent('lesson/record').length], [undefined, 0])
})
