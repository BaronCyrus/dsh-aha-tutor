import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { itemSig } from '../src/core/mistakes.js'
import { reportView } from '../src/ui/exam.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { checkDone, quizReport, regradeResults, shownGrade, verdictOf } from '../src/ui/item-check.js'

// An open answer the teacher cannot grade without asking back: the card
// stays open with the question, and nothing is counted until it is settled.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const ITEM = { id: 'i1', kind: 'short', prompt: '热传导和热对流有什么区别？', answer: '热传导时物质不流动；热对流靠流体流动。', rubric: [], options: [], explanation: '看有没有物质流动。', hints: [], conceptIds: ['cpt_heatflow1'] }
const VAGUE = '一个要靠东西流动，另一个不用'
const ASKS = '你说的“一个”是哪一个？'
const TELLS = '热对流才需要流动。'
const unsure = { score: 0.6, verdict: 'partial', feedback: TELLS, errorTag: '', misconception: false, unsure: ASKS }
const settled = { score: 1, verdict: 'correct', feedback: '说清楚了。', errorTag: '', misconception: false }

test('an unsettled answer is told apart in reports, checks and the numbers of an exam', () => {
  const open = { index: 0, score: 0, correct: false, partial: false, unscored: true, doubt: ASKS, feedback: TELLS, given: VAGUE }
  assert.equal(quizReport(t, { items: [ITEM], results: [open] }), [
    '本组练习完成：答对 0/1',
    '1. 热传导和热对流有什么区别？',
    `   ？ 我的答案：${VAGUE}`,
    `   参考答案：${ITEM.answer}`,
    `   没计分，批改时拿不准：${ASKS}`,
  ].join('\n'))
  assert.deepEqual([shownGrade(open).unscored, shownGrade(open).doubt], [true, ASKS])
  assert.equal('unscored' in shownGrade({ score: 1, correct: true }), false)
  // Its first grade is no new one; a later one is.
  const grade = { score: 1, correct: true, partial: false, feedback: '对。' }
  const checked = checkDone({ status: 'checking' }, { verdict: 'right', result: grade }, open)
  assert.deepEqual([checked.verdict, checked.result.correct, 'unscored' in checked.result, 'doubt' in checked.result, checked.result.regraded], ['graded', true, false, false, undefined])
  const [now] = regradeResults([open], 0, grade)
  assert.deepEqual([now.index, now.correct, now.unscored, now.regraded], [0, true, undefined, undefined])
  assert.equal(regradeResults([now], 0, grade)[0].regraded, true)
  assert.deepEqual([verdictOf({ verdict: 'wrong', result: grade }, open), verdictOf({ verdict: 'right' }, now), verdictOf(null, null)], ['wrong', 'right', 'right'])

  const paper = { structure: { minutes: 60, topics: [] }, total: 10, sections: [{ id: 's1', entries: [{ id: 'q1', kind: 'short', points: 5, prompt: '', scoring: [] }, { id: 'q2', kind: 'short', points: 5, prompt: '', scoring: [] }] }] }
  const report = reportView(paper, { grades: { q1: { points: 3, max: 5, correct: false, partial: true, unsure: ASKS }, q2: { points: 0, max: 5, correct: false } } })
  assert.deepEqual([report.unsure, report.missed, report.pending], [['q1'], ['q2'], []])
  for (const key of ['gradingAgain', 'unsureTitle', 'unsureHint', 'unsureResubmit', 'unsureReveal', 'unsureResult', 'unsureCheck', 'practiceUnscored', 'reportUnsureHint', 'itemCheck_graded']) assert.ok(zh[key] && en[key], `${key} in both languages`)
})

// ── the card and the round ──────────────────────────────────────────────────

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-unsure-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'unsure.js') },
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
})

after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

// grades: what lesson/grade answers, call by call (an Error fails the call).
async function render(element, { grades = [], ...answers } = {}) {
  const calls = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, structuredClone(payload)])
      if (endpoint === 'lesson/grade') {
        const next = grades.shift()
        if (next instanceof Error) throw next
        return structuredClone(next)
      }
      return structuredClone(await answers[endpoint]?.(payload) ?? null)
    },
    async run(endpoint, payload) { return api.call(endpoint, payload) },
    follow: async first => first,
    cancel() {},
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value: { api, t, language: 'zh', navigate() {}, toast() {} } }, element)) })
  await settle()
  const button = label => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
  return {
    renderer,
    button,
    shows: () => textOf(renderer.root),
    write: value => act(async () => { renderer.root.findAllByType('textarea')[0].props.onChange({ currentTarget: { value } }) }),
    async press(label) {
      const found = button(label)
      assert.ok(found, `no button ${label}`)
      assert.ok(!found.props.disabled, `${label} is off`)
      await act(async () => { await found.props.onClick() })
      await settle()
    },
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
  }
}

const card = results => h(bundle.ItemCard, { item: ITEM, language: 'zh-CN', onResult: result => results.push(result), onContinue() {}, onChallenge() {} })

test('the teacher asks back without telling; the learner adds to the answer and it is graded', async () => {
  const results = []
  const page = await render(card(results), { grades: [unsure, unsure, settled] })
  await page.write(VAGUE)
  await page.press(zh.confSure)
  await page.press(zh.submit)
  assert.deepEqual(page.sent('lesson/grade').map(payload => payload.doubt), [undefined, ASKS], 'a second look before asking')
  assert.equal(page.sent('lesson/grade').some(payload => 'scope' in payload), false, 'nothing is known of where this one is from')
  assert.match(page.shows(), new RegExp(`${zh.unsureTitle}${ASKS}`, 'u'))
  assert.doesNotMatch(page.shows(), new RegExp(TELLS, 'u'), 'the grader\'s feedback would give the answer away')
  assert.equal(results.length, 0)
  assert.equal(page.button(zh.skip), undefined)
  assert.equal(page.button(zh.unsureResubmit).props.disabled, true, 'the same answer again changes nothing')

  await page.write(`${VAGUE}，要流动的是热对流`)
  await page.press(zh.unsureResubmit)
  assert.equal(page.sent('lesson/grade')[2].doubt, undefined, 'the new answer is graded from the start')
  assert.deepEqual([results.length, results[0].correct, 'unscored' in results[0]], [1, true, false])
  assert.doesNotMatch(page.shows(), new RegExp(zh.unsureTitle, 'u'))
})

test('the learner may see the answer instead, with nothing counted', async () => {
  const results = []
  const page = await render(card(results), { grades: [unsure, unsure] })
  await page.write(VAGUE)
  await page.press(zh.confUnsure)
  await page.press(zh.submit)
  await page.press(zh.unsureReveal)
  assert.deepEqual([results[0].unscored, results[0].doubt, results[0].correct, results[0].confidence, results[0].given], [true, ASKS, false, 'unsure', VAGUE])
  const shown = page.shows()
  for (const text of [zh.unsureResult, TELLS, ITEM.answer, ITEM.explanation, zh.unsureCheck]) assert.ok(shown.includes(text), text)
  assert.doesNotMatch(shown, new RegExp(`${zh.incorrect}|${zh.itemChallenge}`, 'u'))
})

test('a second look that settles it, or a first one that is sure, asks nothing; one that fails leaves the question', async () => {
  for (const [grades, looks, asked] of [[[unsure, settled], 2, false], [[settled], 1, false], [[unsure, new Error('model down')], 2, true]]) {
    const results = []
    const page = await render(card(results), { grades: [...grades] })
    await page.write(VAGUE)
    await page.press(zh.confSure)
    await page.press(zh.submit)
    assert.equal(page.sent('lesson/grade').length, looks)
    assert.deepEqual([page.shows().includes(ASKS), results.length], [asked, asked ? 0 : 1])
    assert.equal(page.shows().includes('model down'), false)
  }
})

test('a round records an unsettled answer only once the teacher has checked it', async context => {
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  context.after(() => { delete globalThis.window })
  const COURSE = 'crs_unsure0001'
  const LESSON = { id: 'les_unsure0001', title: '三种传热', concepts: [{ id: 'cpt_heatflow1', name: '传热方式' }] }
  const course = { id: COURSE, status: 'ready', title: '热学', units: [{ id: 'unt_unsure0001', title: '传热', lectures: [{ id: 'lec_unsure0001', title: '传热', lessons: [LESSON] }] }] }
  const page = await render(h(bundle.PracticeScreen, { courseId: COURSE, lessonId: LESSON.id }), {
    grades: [unsure, unsure],
    'course/get': () => ({ course, progress: { lessons: {}, concepts: {}, reviews: {} }, ready: {}, mistakes: [] }),
    'lesson/practice': () => ({ practice: { items: [ITEM, { ...ITEM, id: 'i2', prompt: '再说一个例子。' }] } }),
    'lesson/get': () => ({ lesson: LESSON, language: 'zh-CN' }),
    'item/challenge': () => ({ verdict: 'right', summary: '题目没有错。', explanation: '', item: null, result: { score: 1, correct: true, partial: false, feedback: '指热对流，对。' }, earlier: 0 }),
    'lesson/record': () => ({ mastery: { cpt_heatflow1: 61 }, needs: { cpt_heatflow1: null }, recommendation: { action: 'advance', conceptIds: [] }, evidenceId: 'evd_aaaaaa01' }),
  })
  await page.write(VAGUE)
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.unsureReveal)
  assert.deepEqual(page.sent('lesson/grade').map(payload => payload.scope), Array(2).fill({ courseId: COURSE, lessonId: LESSON.id }), 'both looks are told the lesson, for its methods and style')
  assert.equal(page.sent('lesson/record').length, 0)

  await page.press(zh.unsureCheck)
  await act(async () => { page.renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await settle()
  const [check] = page.sent('item/challenge')
  assert.deepEqual([check.shown.unscored, check.shown.doubt, 'evidenceId' in check, check.response], [true, ASKS, false, VAGUE])
  const [kept] = page.sent('lesson/record')
  assert.deepEqual([kept.evidence.score, kept.evidence.correct, kept.evidence.confidence, kept.sig, kept.response], [1, true, 'sure', itemSig(ITEM), VAGUE])
  assert.ok(page.shows().includes(zh.itemCheck_graded))
  assert.ok(!page.shows().includes(zh.regraded), 'its first grade is no new one')

  // The second question is left unsettled.
  await page.press(zh.continue)
  await page.press(zh.skip)
  assert.match(page.shows(), /本组练习完成：答对 1\/2/u)
  await act(async () => page.renderer.unmount())
})

test('an answer is marked knowing the course, lesson, unit or materials its question belongs to', async context => {
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  context.after(() => { delete globalThis.window })
  const [COURSE, OTHER, LESSON, UNIT, MATERIAL] = ['crs_marked0001', 'crs_marked0002', 'les_marked0001', 'unt_marked0001', 'mat_marked0001']
  const round = { 'concept/drill': () => ({ drill: { items: [ITEM], conceptName: '传热方式', lessonId: LESSON } }), 'unit/quiz': () => ({ quiz: { items: [ITEM] } }), 'items/get': () => ({ item: { title: '热学', items: [ITEM], materialIds: [MATERIAL] } }), 'review/session': () => ({ items: [{ item: ITEM, courseId: OTHER, lessonId: LESSON }] }) }
  for (const [screen, scope] of [
    [{ courseId: COURSE, unitId: UNIT }, { courseId: COURSE, unitId: UNIT }],
    [{ courseId: COURSE, conceptId: 'cpt_heatflow1' }, { courseId: COURSE, lessonId: LESSON }],
    [{ review: true }, { courseId: OTHER, lessonId: LESSON }],
    [{ deckId: 'dck_marked0001' }, { materialIds: [MATERIAL] }],
  ]) {
    const page = await render(h(bundle.PracticeScreen, screen), { grades: [settled], ...round })
    await page.write(VAGUE)
    await page.press(zh.confSure)
    await page.press(zh.submit)
    assert.deepEqual(page.sent('lesson/grade').map(payload => payload.scope), [scope], JSON.stringify(screen))
    await act(async () => page.renderer.unmount())
  }
})

test('a round says how many answers did not count', async context => {
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  context.after(() => { delete globalThis.window })
  const page = await render(h(bundle.PracticeScreen, { deckId: 'dck_unsure0001' }), { grades: [unsure, unsure], 'items/get': () => ({ item: { title: '热学', language: 'zh-CN', items: [ITEM] } }) })
  await page.write(VAGUE)
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.unsureReveal)
  await page.press(zh.confirm)
  assert.match(page.shows(), /本组练习完成：答对 0\/1，1 题没计分/u)
  await act(async () => page.renderer.unmount())
})
