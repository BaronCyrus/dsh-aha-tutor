import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

// Before a lesson that builds on something shaky, the learner chooses: a few
// questions, the lesson that teaches it, or starting all the same.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const COURSE = 'crs_before0001'
const HERE = { id: 'les_here000001', title: '分解质因数', concepts: [{ id: 'cpt_factor0001', name: '分解质因数' }] }
const PRIMES = { id: 'les_primes0001', title: '认识质数', concepts: [{ id: 'cpt_primes0001', name: '质数' }, { id: 'cpt_evens00001', name: '偶数' }] }
const RULES = { id: 'les_rules00001', title: '整除', concepts: [{ id: 'cpt_rules00001', name: '整除' }] }
const course = { id: COURSE, status: 'ready', title: '数论', units: [{ id: 'unt_before0001', title: '整数', lectures: [{ id: 'lec_before0001', title: '整数', lessons: [RULES, PRIMES, HERE] }] }] }
const primes = PRIMES.concepts[0]
const weak = { name: '质数', kind: 'weak' }
const again = { lessonId: PRIMES.id, title: PRIMES.title, unit: 1, status: 'done', ideas: [weak] }
const fresh = { lessonId: RULES.id, title: RULES.title, unit: 2, status: 'new', ideas: [{ name: '整除', kind: 'new' }] }
const BOARD = { steps: [{ id: 's1', say: '', ops: [{ id: 'o1', t: 'title', text: '分解质因数' }] }] }
const detail = extra => ({ courseId: COURSE, language: 'zh-CN', unit: { id: 'unt_before0001', title: '整数' }, lecture: { id: 'lec_before0001', title: '整数' }, lesson: HERE, sources: [], asides: [], board: null, state: { status: 'new', stepIndex: 0 }, prerequisites: null, ...extra })
const PRIME = { id: 'i1', kind: 'choice', prompt: '下列哪个是质数？', options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }], answer: 'b', explanation: '', hints: [], conceptIds: [primes.id] }
const asked = (item, extra) => ({ courseId: COURSE, courseTitle: course.title, lessonId: PRIMES.id, lessonTitle: PRIMES.title, conceptId: primes.id, conceptName: primes.name, item, source: { kind: 'practice', courseId: COURSE, lessonId: PRIMES.id, itemId: item.id }, ...extra })

let bundle
let outDir
// The page's clock and animation frames, moved on by hand.
let clock = 1000
const frames = []

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-before-lesson-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'before-lesson.js') },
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
  const element = () => ({ style: {}, dataset: {}, hasAttribute: () => false, getAttribute: () => null })
  Object.assign(globalThis, {
    window: { addEventListener() {}, removeEventListener() {} },
    document: { documentElement: element(), body: element(), compatMode: 'CSS1Compat', addEventListener() {}, removeEventListener() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ colorScheme: 'light', getPropertyValue: () => '' }),
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame() {},
  })
  Object.defineProperty(performance, 'now', { value: () => clock, configurable: true })
})

after(async () => {
  delete performance.now
  for (const key of ['window', 'document', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) delete globalThis[key]
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

async function render(screen, props, answers = {}) {
  const calls = []
  const went = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      const value = await answers[endpoint]?.(payload)
      if (value instanceof Error) throw value
      return structuredClone(value ?? null)
    },
    async run(endpoint, payload) { return api.call(endpoint, payload) },
    // The teacher is still writing the lesson, unless the test says otherwise.
    follow: async () => structuredClone(await answers.follow?.()) ?? new Promise(() => {}),
    cancel() {},
  }
  const speech = { configure() {}, cancel() {}, pause() {}, resume() {}, dispose() {}, speak: async () => ({ status: 'silent' }) }
  const value = { api, t, speech, settings: {}, dsh: {}, language: 'zh', navigate: (...args) => went.push(args), toast() {} }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle[screen], props))) })
  await settle()
  const button = label => renderer.root.findAll(node => node.type === 'button').find(node => textOf(node).includes(label))
  const press = async label => {
    assert.ok(button(label) && !button(label).props.disabled, `no button ${label} in: ${textOf(renderer.root)}`)
    await act(async () => { await button(label).props.onClick() })
    await settle()
  }
  return {
    went, press, button, settle,
    // The labels of the main buttons, of the dialog when one is open.
    main: () => (renderer.root.findAll(node => node.props?.role === 'dialog' && typeof node.type === 'string')[0] ?? renderer.root).findAll(node => node.type === 'button' && node.props['data-kind'] === 'primary').map(textOf),
    shows: () => textOf(renderer.root),
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    order: () => calls.map(([name]) => name),
    // The lesson plays until these words show.
    async until(words) {
      for (let turn = 0; turn < 300 && !textOf(renderer.root).includes(words); turn += 1) {
        clock += 500
        await act(async () => { frames.splice(0).forEach(callback => callback(clock)) })
      }
      assert.ok(textOf(renderer.root).includes(words), `never came to ${words}`)
    },
    classroom: () => renderer.root.findAll(node => node.props?.className === 'aha-class').length > 0,
    leave: () => act(async () => renderer.unmount()),
  }
}

const lesson = (prerequisites, extra = {}, props = {}, answers = {}) => render('LessonScreen', { courseId: COURSE, lessonId: HERE.id, ...props }, {
  'lesson/get': () => detail({ prerequisites, ...extra }),
  'lesson/prepare': () => ({ job: { id: 'job_before0001' } }),
  'lesson/start-anyway': () => ({ ok: true }),
  ...answers,
})
const PLACE = { courseId: COURSE, lessonId: HERE.id }

test('a lesson with something shaky under it neither starts nor is written before the learner chooses', async () => {
  const page = await lesson({ lessons: [fresh, again], questions: 2 })
  assert.deepEqual([page.classroom(), page.sent('lesson/prepare')], [false, []])
  for (const words of [zh.beforeLesson, HERE.title, t('beforeShaky', { count: 2 }), '整除', zh.shakyNew, '质数', zh.stageWeak, t('shakyFrom', { n: 1, title: PRIMES.title }), zh.warmUpHintWriting]) assert.ok(page.shows().includes(words), words)
  // A whole lesson is named once, with its unit.
  assert.ok(page.shows().includes(t('unitN', { n: 2 })) && !page.shows().includes(t('shakyFrom', { n: 2, title: RULES.title })))
  assert.deepEqual(page.main(), [t('warmUpStart', { count: 2 })])
  assert.deepEqual([page.button(zh.shakyLearn), page.button(zh.shakyAgain)].map(Boolean), [true, true])
  await page.press(zh.startAnyway)
  assert.deepEqual([page.classroom(), page.sent('lesson/prepare'), page.sent('lesson/start-anyway'), page.went], [true, [{ ...PLACE, force: false }], [PLACE], []])
  await page.leave()
})

test('a learner who knows all that comes before says so once', async () => {
  // Nothing but that was in the way: the lesson starts.
  let known = false
  const answers = left => ({ 'lesson/get': () => detail({ board: BOARD, prerequisites: known ? left : { lessons: [fresh, again], questions: 2 } }), 'lesson/start-anyway': () => { known = true; return { ok: true } } })
  const page = await lesson(null, {}, {}, answers(null))
  await page.press(zh.knowBefore)
  assert.deepEqual([page.sent('lesson/start-anyway'), page.classroom()], [[{ ...PLACE, all: true }], true])
  await page.leave()
  // What was answered wrongly stays on the card, without the button.
  known = false
  const wrong = await lesson(null, {}, {}, answers({ lessons: [again], questions: 2 }))
  await wrong.press(zh.knowBefore)
  assert.deepEqual([wrong.classroom(), wrong.shows().includes('整除'), wrong.shows().includes('质数'), wrong.button(zh.knowBefore)], [false, false, true, undefined])
  await wrong.leave()
  // It says so when that could not be kept.
  const offline = await lesson({ lessons: [fresh], questions: 0 }, {}, {}, { 'lesson/start-anyway': () => new Error('offline') })
  await offline.press(zh.knowBefore)
  assert.deepEqual([offline.classroom(), offline.shows().includes('offline')], [false, true])
  await offline.leave()
})

test('starting anyway takes nothing as known when it was all answered wrongly', async () => {
  const page = await lesson({ lessons: [{ ...again, ideas: [{ ...weak, misconception: true }] }], questions: 1 }, { board: BOARD })
  assert.ok(page.shows().includes(zh.shakyMistaken) && page.shows().includes(zh.warmUpHint) && !page.shows().includes(zh.stageWeak))
  assert.equal(page.button(zh.knowBefore), undefined)
  await page.press(zh.startAnyway)
  assert.deepEqual([page.classroom(), page.sent('lesson/start-anyway'), page.sent('lesson/prepare')], [true, [], []], 'its board is there')
  await page.leave()
})

test('the questions come while the teacher prepares the lesson', async () => {
  const writing = await lesson({ lessons: [again], questions: 2 }, {}, { backTo: { lessonId: 'les_later00001', title: '公因数' } })
  await writing.press(t('warmUpStart', { count: 2 }))
  assert.deepEqual([writing.sent('lesson/prepare'), writing.went], [[PLACE], [['practice', { courseId: COURSE, before: HERE.id, backTo: { lessonId: 'les_later00001', title: '公因数' } }]]])
  await writing.leave()
  const written = await lesson({ lessons: [again], questions: 2 }, { board: BOARD })
  await written.press(t('warmUpStart', { count: 2 }))
  assert.deepEqual([written.sent('lesson/prepare'), written.went], [[], [['practice', { courseId: COURSE, before: HERE.id }]]])
  await written.leave()
})

test('with nothing to ask, the lesson that teaches it comes first, and brings the learner back', async () => {
  const page = await lesson({ lessons: [fresh, { ...again, status: 'learning', ideas: [{ ...weak, kind: 'new' }] }], questions: 0 })
  assert.ok(page.shows().includes(t('beforeNew', { count: 2 })) && page.shows().includes(zh.shakyUnfinished))
  assert.ok(!page.shows().includes(zh.warmUpHint) && !page.shows().includes(zh.warmUpHintWriting))
  assert.deepEqual(page.main(), [zh.shakyLearn])
  await page.press(zh.shakyFinish)
  assert.deepEqual(page.went, [['lesson', { courseId: COURSE, lessonId: PRIMES.id, backTo: { lessonId: HERE.id, title: HERE.title } }]])
  assert.deepEqual(page.sent('lesson/prepare'), [], 'nothing is written for a lesson put off')
  await page.leave()
  // On the way to another lesson already, that one is not forgotten.
  const backTo = { lessonId: 'les_later00001', title: '公因数' }
  const deeper = await lesson({ lessons: [fresh], questions: 0 }, {}, { backTo })
  await deeper.press(zh.shakyLearn)
  assert.deepEqual(deeper.went[0][1].backTo, { lessonId: HERE.id, title: HERE.title, backTo })
  await deeper.leave()
})

test('a lesson with nothing in the way, or one the learner was asked about, starts at once', async () => {
  for (const [prerequisites, props] of [[null, {}], [{ lessons: [fresh], questions: 0 }, { ready: true }]]) {
    const page = await lesson(prerequisites, { board: BOARD }, props)
    assert.deepEqual([page.classroom(), page.shows().includes(zh.beforeLesson)], [true, false])
    await page.leave()
  }
})

test('a lesson that was for questions of a paper leads back to them before anything new', async () => {
  const next = { id: 'les_next000001', title: '最大公因数' }
  const questions = [{ paperId: 'epr_printed001', title: '周测', questions: [{ id: 'qst_printed003', number: '3' }, { id: 'qst_printed009', number: '9' }] }]
  const ended = await lesson(null, { board: BOARD }, {}, { 'lesson/complete': () => ({ inserted: null, deeper: false, next, questions }) })
  await ended.until(zh.lessonDone)
  await ended.press(zh.rate5)
  assert.deepEqual(ended.main(), [`📝 ${t('tpBack', { questions: '第 3、9 题' })}`])
  assert.ok(ended.shows().includes(zh.tpLessonBackHint) && ended.button(`${zh.nextLesson}: ${next.title}`))
  await ended.press(t('tpBack', { questions: '第 3、9 题' }))
  assert.deepEqual(ended.went, [['practice', { paperId: 'epr_printed001', run: 'back', questionIds: ['qst_printed003', 'qst_printed009'] }]])
  await ended.leave()
})

test('a lesson learned for a later one leads back to it, at any time and at its end', async () => {
  const backTo = { lessonId: 'les_later00001', title: '公因数', backTo: { lessonId: 'les_last000001', title: '约分' } }
  const back = ['lesson', { courseId: COURSE, lessonId: 'les_later00001', backTo: backTo.backTo }]
  const page = await lesson(null, { board: BOARD }, { backTo })
  await page.press(t('resumeLesson', { title: '公因数' }))
  assert.deepEqual(page.went, [back])
  await page.leave()

  // At its end the lesson they came from is next, prepared by then.
  const end = async result => {
    const ended = await lesson(null, { board: BOARD }, { backTo }, { 'lesson/complete': () => result })
    await ended.until(zh.lessonDone)
    await ended.press(zh.rate5)
    assert.deepEqual(ended.sent('lesson/complete'), [{ ...PLACE, selfRating: 5, backTo: 'les_later00001' }])
    return ended
  }
  const next = { id: 'les_next000001', title: '最大公因数' }
  const went = await end({ inserted: null, deeper: false, next })
  assert.deepEqual(went.main(), [t('resumeLesson', { title: '公因数' })])
  await went.press(`${zh.nextLesson}: ${next.title}`)
  assert.deepEqual(went.went, [['lesson', { courseId: COURSE, lessonId: next.id }, { replace: true }]], 'or on from here')
  await went.leave()
  // The lesson to go back to may be the next one: it is offered once.
  const same = await end({ inserted: null, deeper: false, next: { id: backTo.lessonId, title: backTo.title } })
  assert.deepEqual([same.main(), same.button(zh.nextLesson)], [[t('resumeLesson', { title: '公因数' })], undefined])
  await same.press(t('resumeLesson', { title: '公因数' }))
  assert.deepEqual(same.went, [back])
  await same.leave()
  // One that did not go well is gone over again first, still on the way back.
  const remedial = { id: 'les_again00001', title: '巩固：质数' }
  const again = await end({ inserted: remedial, deeper: false, next: remedial })
  assert.deepEqual(again.main(), [`${zh.nextLesson}: ${remedial.title}`])
  await again.press(remedial.title)
  assert.deepEqual(again.went, [['lesson', { courseId: COURSE, lessonId: remedial.id, backTo }, { replace: true }]])
  await again.leave()
  // A lesson opened on its own ends as ever.
  const plain = await lesson(null, { board: BOARD }, {}, { 'lesson/complete': () => ({ inserted: null, deeper: false, next }) })
  assert.equal(plain.button('回到「'), undefined)
  await plain.until(zh.lessonDone)
  await plain.press(zh.rate3)
  assert.deepEqual([plain.sent('lesson/complete'), plain.main()], [[{ ...PLACE, selfRating: 3 }], [`${zh.nextLesson}: ${next.title}`]])
  await plain.leave()
})

test('a lesson that could not be written again in the changed style is shown as it was, and why', async () => {
  const failed = { code: 'llm-quota', message: 'quota' }
  const done = [{ board: BOARD, failed }, { board: BOARD }]
  const page = await lesson(null, {}, {}, { follow: () => done.shift() })
  const note = t('styleKept', { reason: zh['err_llm-quota'] })
  assert.deepEqual([page.classroom(), page.shows().includes(note), page.sent('lesson/prepare')], [true, true, [{ ...PLACE, force: false }]])
  await page.press(zh.regenerateLesson)
  assert.deepEqual([page.shows().includes(note), page.sent('lesson/prepare')[1]], [false, { ...PLACE, force: true }])
  await page.leave()
})

// ── the questions before a lesson ───────────────────────────────────────────

const warmUp = (items, left, props = {}, answers = {}) => render('PracticeScreen', { courseId: COURSE, before: HERE.id, ...props }, {
  'course/get': () => ({ course, progress: { lessons: {}, concepts: {}, reviews: {} }, ready: {}, mistakes: [] }),
  'review/session': () => ({ items, lesson: { id: HERE.id, title: HERE.title } }),
  'lesson/record': ({ evidence }) => ({ mastery: { [primes.id]: evidence.correct ? 62 : 18 }, needs: { [primes.id]: null }, recommendation: { action: evidence.correct ? 'advance' : 'remediate', conceptIds: [primes.id] }, evidenceId: 'evd_before0001' }),
  'lesson/get': () => detail({ prerequisites: left }),
  'lesson/start-anyway': () => ({ ok: true }),
  ...answers,
})

test('after the questions the lesson starts, once the answers are kept', async () => {
  let keep
  const page = await warmUp([asked(PRIME)], null, {}, { 'lesson/record': () => new Promise(resolve => { keep = resolve }) })
  assert.deepEqual(page.sent('review/session'), [{ courseId: COURSE, before: HERE.id }])
  assert.ok(page.shows().includes(zh.warmUpTitle) && page.shows().includes(HERE.title) && page.shows().includes(PRIME.prompt))
  await page.press('23')
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.confirm)
  assert.deepEqual([page.sent('lesson/get'), page.button(zh.startLesson)], [[], undefined], 'the last answer is on its way')
  await act(async () => { keep({ mastery: { [primes.id]: 62 }, needs: {}, recommendation: { action: 'advance', conceptIds: [] }, evidenceId: 'evd_before0001' }) })
  await page.settle()
  assert.deepEqual(page.sent('lesson/get'), [PLACE])
  assert.ok(page.shows().includes(zh.warmUpDone))
  assert.ok(!page.shows().includes(zh.nextRelearn) && !page.shows().includes(zh.nextLessonStep), 'the mastery model does not send them elsewhere')
  assert.deepEqual(page.main(), [zh.startLesson])
  await page.press(zh.startLesson)
  assert.deepEqual([page.went, page.sent('lesson/start-anyway')], [[['lesson', { ...PLACE, ready: true }, { replace: true }]], []])
  await page.leave()
})

test('what is still shaky after the questions is named, with the lesson to go over', async () => {
  const backTo = { lessonId: 'les_later00001', title: '公因数' }
  const page = await warmUp([asked(PRIME)], { lessons: [fresh, again], questions: 1 }, { backTo })
  await page.press('21')
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.confirm)
  assert.ok(page.shows().includes(t('warmUpLeft', { count: 2 })) && page.shows().includes(PRIMES.title))
  await page.press(zh.shakyAgain)
  assert.deepEqual(page.went, [['lesson', { courseId: COURSE, lessonId: PRIMES.id, backTo: { lessonId: HERE.id, title: HERE.title, backTo } }]])
  await page.press(zh.startLesson)
  assert.deepEqual([page.went[1], page.sent('lesson/start-anyway')], [['lesson', { ...PLACE, backTo, ready: true }, { replace: true }], [PLACE]])
  await page.leave()
})

test('the lesson can start even when there is nothing to ask, or how things stand cannot be read', async () => {
  const nothing = await warmUp([], null)
  assert.ok(nothing.shows().includes(zh.warmUpDone))
  await nothing.press(zh.startLesson)
  assert.equal(nothing.went.length, 1)
  await nothing.leave()
  const offline = await warmUp([], null, {}, { 'lesson/get': () => new Error('offline') })
  assert.ok(!offline.shows().includes(zh.warmUpDone), 'nor does it say what it does not know')
  await offline.press(zh.startLesson)
  assert.deepEqual(offline.went, [['lesson', { ...PLACE, ready: true }, { replace: true }]])
  await offline.leave()
})

test('every text of the card is there in both languages', () => {
  for (const key of ['beforeLesson', 'beforeShaky', 'beforeNew', 'shakyNew', 'shakyUnfinished', 'shakyMistaken', 'shakyFrom', 'shakyLearn', 'shakyFinish', 'shakyAgain', 'warmUpStart', 'startAnyway', 'knowBefore', 'knowBeforeTip', 'warmUpHint', 'warmUpHintWriting', 'warmUpTitle', 'warmUpDone', 'warmUpLeft', 'startLesson', 'resumeLesson']) assert.ok(zh[key] && en[key], key)
})
