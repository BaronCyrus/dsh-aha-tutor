import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { roundPhase, roundShort } from '../src/ui/exam.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { courseNextStep, reviewText } from '../src/ui/practice.js'

// The review round before an exam on the pages: the plan says which reviews
// are for an exam, the exam's page how far the round is and starts it, the
// course page what is on for today (see core/exam-round.js).

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const tEn = (key, values) => format(en[key] ?? key, values)
const TODAY = '2026-12-21'
const COURSE = 'crs_round0001'
const EXAM = 'exm_round0001'
const round = (extra = {}) => ({ examId: EXAM, courseId: COURSE, title: '期末考试', day: '2026-12-28', start: '2026-12-21', total: 24, done: 9, today: ['cpt_a', 'cpt_b', 'cpt_c'], pending: 15, unready: [], unmatched: [], whole: false, outside: [], partial: false, ...extra })

test('where a round stands, and what does not fit, in both languages', () => {
  assert.equal(roundPhase(null, TODAY), 'none')
  assert.equal(roundPhase(round({ total: 0, done: 0 }), TODAY), 'none')
  assert.equal(roundPhase(round({ start: '2026-12-25', done: 0 }), TODAY), 'before')
  assert.equal(roundPhase(round(), TODAY), 'now')
  assert.equal(roundPhase(round({ done: 24 }), TODAY), 'done')
  assert.equal(roundShort(t, round()), '')
  assert.equal(roundShort(t, round({ fits: 16, neededWeeklyMinutes: 420 })), '按现在的学习时间，考前只排得下 16 个，先排到期的和最弱的。每周学习时间改成 420 分钟就都排得下。')
  assert.equal(roundShort(t, round({ fits: 16, neededWeeklyMinutes: null })), '按现在的学习时间，考前只排得下 16 个，先排到期的和最弱的。')
  assert.equal(roundShort(tEn, round({ fits: 16, neededWeeklyMinutes: 420 })), 'At your present study time 16 of them fit before the exam, the due and the weakest ones first. With 420 minutes a week they all fit.')
})

test('the course\'s next step counts a concept once, for the exam or as due', () => {
  const course = { units: [{ id: 'u1', lectures: [{ id: 'l1', lessons: [{ id: 'les_1', title: 'x', concepts: [{ id: 'cpt_a', name: 'a' }, { id: 'cpt_b', name: 'b' }, { id: 'cpt_c', name: 'c' }] }] }] }] }
  const due = { dueAt: '2026-12-01T00:00:00Z' }
  const later = { dueAt: '2099-01-01T00:00:00Z' }
  const progress = { reviews: { cpt_a: due, cpt_b: later, cpt_c: due } }
  assert.deepEqual(courseNextStep(course, progress, { exam: ['cpt_a', 'cpt_b', 'cpt_gone'] }), { kind: 'review', count: 1, exam: 2 })
  assert.deepEqual(courseNextStep(course, { reviews: { cpt_b: later } }, { exam: ['cpt_b'] }), { kind: 'review', count: 0, exam: 1 })
  assert.deepEqual(courseNextStep(course, progress), { kind: 'review', count: 2 })
  assert.equal(reviewText(t, { count: 0, exam: 2 }), '今天有 2 个知识点要做考前复习')
  assert.equal(reviewText(t, { count: 1, mistakes: 3, exam: 2 }), '今天有 2 个知识点要做考前复习，有 3 道错题可以再练，1 个知识点到了复习的时候')
  assert.equal(reviewText(t, { count: 4 }), '有 4 个知识点到了复习的时候')
  assert.equal(reviewText(t, { mistakes: 4 }), '有 4 道错题可以再练了')
  assert.equal(reviewText(tEn, { count: 1, exam: 2 }), '2 concepts to review for the exam today, 1 concepts are due for review')
})

// ── on the pages ───────────────────────────────────────────────────────────

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-exam-round-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'exam-round.js') },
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
const elements = (renderer, name) => renderer.root.findAll(node => typeof node.type === 'string' && String(node.props?.className ?? '').split(/\s+/u).includes(name))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

async function render(context, element, answers) {
  context.mock.timers.enable({ apis: ['Date'], now: new Date(`${TODAY}T10:00:00`).getTime() })
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  context.after(() => { delete globalThis.window })
  const calls = []
  const went = []
  const api = {
    async call(endpoint, payload) { calls.push([endpoint, payload]); return structuredClone(await answers[endpoint]?.(payload) ?? null) },
    follow: async first => first,
    cancel() {},
  }
  const value = { api, t, language: 'zh', navigate: (screen, params) => went.push([screen, params]), toast() {} }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element)) })
  await settle()
  const press = async label => {
    const found = renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
    assert.ok(found, `no button ${label}`)
    await act(async () => { await found.props.onClick() })
    await settle()
  }
  return { renderer, press, went, sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload) }
}

const planned = (refId, title, extra = {}) => ({ kind: 'review', refId: `${COURSE}:${refId}`, courseId: COURSE, title, courseTitle: '数学', courseEmoji: '📐', minutes: 5, checked: false, ...extra })
const plan = (rounds, more = {}) => {
  const today = [planned('cpt_a', '集合', { examId: EXAM }), planned('cpt_z', '函数')]
  return { settings: { weeklyMinutes: 300, studyDays: [0, 1, 2, 3, 4, 5, 6] }, exams: [{ id: EXAM, title: '期末考试', day: '2026-12-28', courseId: COURSE }], plan: { warnings: [] }, today, calendar: [{ day: TODAY, items: today }], rounds, ...more }
}

test('the plan page names the reviews that are for an exam', async context => {
  const warnings = [{ kind: 'exam-reviews-short', examId: EXAM, title: '期末考试', fits: 16, total: 24, neededWeeklyMinutes: 420 }, { kind: 'exam-reviews-short', examId: 'exm_other0001', title: '月考', fits: 2, total: 9, neededWeeklyMinutes: null }]
  const { renderer, went, press, sent } = await render(context, h(bundle.PlanScreen), {
    'plan/get': () => plan([round()], { plan: { warnings } }),
    'review/session': () => ({ items: [{ item: {}, exam: { id: EXAM } }, { item: {} }, { item: {}, exam: { id: EXAM } }] }),
    'course/list': () => [],
  })
  const page = textOf(renderer.root)
  assert.match(page, /有 3 个知识点该复习了，其中 2 个是考前复习/u)
  assert.match(page, /「期末考试」前只排得下 16 \/ 24 个知识点的复习，先排到期的和最弱的。每周学习时间改成 420 分钟就都排得下。/u)
  assert.match(page, /「月考」前只排得下 2 \/ 9 个知识点的复习，先排到期的和最弱的。想多复习几个，可以在备考页直接开始。/u)
  assert.deepEqual(elements(renderer, 'aha-planItem').map(row => textOf(elements({ root: row }, 'aha-tag')[0])), ['考前复习', '复习'])
  assert.deepEqual(elements(renderer, 'aha-calItem').map(item => item.props['data-exam']), ['true', undefined])
  assert.deepEqual(sent('review/session'), [{ today: TODAY }])
  await press('开始复习')
  assert.deepEqual(went, [['practice', { review: true }]])
})

const examPage = (context, value) => render(context, h(bundle.ExamScreen, { examId: EXAM }), {
  'exam/get': () => ({ exam: { id: EXAM, title: '期末考试', day: '2026-12-28' }, course: { id: COURSE, title: '数学', emoji: '📐' }, requirements: { text: '', pictures: [], materials: [], samples: [] }, structure: null, papers: [], mistakes: [], jobs: {} }),
  'plan/get': () => plan(value ? [value] : []),
  'material/list': () => [],
})

test('the plan page says so when all there is to review is for an exam', async context => {
  const { renderer } = await render(context, h(bundle.PlanScreen), {
    'plan/get': () => plan([round()]),
    'review/session': () => ({ items: [{ item: {}, exam: { id: EXAM } }, { item: {}, exam: { id: EXAM } }] }),
    'course/list': () => [],
  })
  assert.match(textOf(renderer.root), /今天有 2 个知识点要做考前复习开始复习/u)
})

test('what there is to review follows an exam added or taken off', async context => {
  let exams = 0
  const { renderer, press } = await render(context, h(bundle.PlanScreen), {
    'plan/get': () => plan([], { exams: [], today: [], calendar: [] }),
    'plan/add-exam': () => { exams = 1; return plan([round()]) },
    'plan/remove-exam': () => { exams = 0; return plan([], { exams: [], today: [], calendar: [] }) },
    'review/session': () => ({ items: exams ? [{ item: {}, exam: { id: EXAM } }] : [] }),
    'course/list': () => [],
  })
  const start = () => renderer.root.findAll(node => node.type === 'button' && textOf(node) === '开始复习')[0]
  assert.equal(start().props.disabled, true)
  const [form] = renderer.root.findAll(node => node.type === 'form')
  const fill = (index, value) => act(async () => { form.findAll(node => node.type === 'input')[index].props.onChange({ currentTarget: { value } }) })
  await fill(0, '期末考试')
  await fill(1, '2026-12-28')
  await act(async () => { await form.props.onSubmit({ preventDefault() {} }) })
  await settle()
  assert.match(textOf(renderer.root), /今天有 1 个知识点要做考前复习/u)
  assert.equal(start().props.disabled, false)
  await press('删除')
  await press('确定')
  assert.match(textOf(renderer.root), /暂时没有要复习的内容/u)
})

test('the exam page says how far the round is, and starts it', async context => {
  const { renderer, press, went } = await examPage(context, round({
    unready: [{ conceptId: 'cpt_n', name: '导数', lessonId: 'les_n', kind: 'lesson' }, { conceptId: 'cpt_q', name: '概率', lessonId: 'les_q', kind: 'questions' }],
    unmatched: ['复数', '立体几何'],
    fits: 16,
    neededWeeklyMinutes: 420,
  }))
  const [card] = elements(renderer, 'aha-examRound')
  const text = textOf(card)
  assert.match(text, /^考前复习已复习 9 \/ 24 个还剩 15 个知识点，每个再做一道题，最弱的先做。今天安排了 3 个，也可以多做。/u)
  assert.match(text, /考前只排得下 16 个/u)
  assert.match(text, /还有 1 个没学过，点开去学：导数有 1 个还没有题，点开出一组：概率/u)
  assert.match(text, /这些考点没对上课程里的内容，不在考前复习里：复数、立体几何$/u)
  assert.doesNotMatch(text, /整门课/u)
  await press('开始复习')
  await press('导数')
  await press('概率')
  assert.deepEqual(went, [['practice', { courseId: COURSE, examId: EXAM, review: true }], ['lesson', { courseId: COURSE, lessonId: 'les_n' }], ['practice', { courseId: COURSE, conceptId: 'cpt_q' }]])
})

test('before the round, once it is done, and with nothing learned yet', async context => {
  const cardOf = async value => {
    const { renderer } = await examPage(context, value)
    context.mock.timers.reset()
    const [card] = elements(renderer, 'aha-examRound')
    return card ? [textOf(card), card.findAll(node => node.type === 'button').map(textOf)] : null
  }
  assert.deepEqual(await cardOf(round({ start: '2026-12-24', done: 0, today: [], pending: 24 })), ['考前复习从 12 月 24 日开始，考试范围里学过的 24 个知识点每个再做一道题，最弱的先做。已经排进学习计划。现在就开始', ['现在就开始']])
  assert.deepEqual(await cardOf(round({ start: '2026-12-24', done: 0, today: [], pending: 0 })), ['考前复习从 12 月 24 日开始，考试范围里学过的 24 个知识点每个再做一道题，最弱的先做。已经排进学习计划。', []])
  assert.deepEqual(await cardOf(round({ done: 21, today: [], pending: 0 })), ['考前复习已复习 21 / 24 个还剩 3 个知识点，今天已经练过，答错的明天再来。', []], 'no way in that leads nowhere')
  assert.deepEqual(await cardOf(round({ done: 24, today: [], pending: 0 })), ['考前复习已复习 24 / 24 个考试范围里学过的 24 个知识点都复习过了。', []])
  const unready = Array.from({ length: 10 }, (_, index) => ({ conceptId: `cpt_${index}`, name: `知识点${index}`, lessonId: `les_${index}`, kind: 'lesson' }))
  const [text, buttons] = await cardOf(round({ total: 0, done: 0, today: [], pending: 0, unready }))
  assert.match(text, /^考前复习考试范围里的知识点还没学过，学了以后会排进考前复习。/u)
  assert.deepEqual([buttons.length, buttons.at(-1)], [9, '显示全部 10 个'])
  assert.match((await cardOf(round({ whole: true })))[0], /范围是整门课。整理出考点以后，只复习考点里的知识点。$/u)
  assert.match((await cardOf(round({ outside: ['对数', '向量'] })))[0], /这门课学过的另外 2 个知识点不在考点里：对数、向量。要考的话，把它的名字加进考点就会排上。$/u)
  assert.match((await cardOf(round({ outside: ['对数'], partial: true })))[0], /加进考点就会排上。考点也可能是旧版本整理的，没对应全：点「重新整理试卷结构」，会按课程目录重新对应。$/u)
  assert.doesNotMatch((await cardOf(round({ partial: true })))[0], /旧版本/u, 'nothing is left out')
  assert.match((await cardOf(round({ outside: Array.from({ length: 14 }, (_, index) => `点${index}`) })))[0], /另外 14 个知识点不在考点里：点0、.*点11…。要考的话/u)
  assert.equal(await cardOf(null), null, 'an exam without a course has no round')
})

test('the course page puts today\'s part of the round first', async context => {
  const course = { id: COURSE, status: 'ready', title: '数学', emoji: '📐', language: 'zh-CN', materialIds: [], units: [{ id: 'unt_1', title: '必修', lectures: [{ id: 'lec_1', title: '全部', lessons: [{ id: 'les_1', title: '集合', summary: '', objectives: [], estMinutes: 20, concepts: [{ id: 'cpt_a', name: '集合' }, { id: 'cpt_b', name: '函数' }] }] }] }] }
  const exam = (id, title, value) => ({ id, title, day: '2026-12-28', courseId: COURSE, ready: true, papers: 2, round: value })
  const { renderer, press, went, sent } = await render(context, h(bundle.CourseScreen, { courseId: COURSE }), {
    'course/get': () => ({ course, progress: { lessons: {}, reviews: {}, concepts: {} }, ready: { sheets: [], practice: [] }, mistakes: [] }),
    'exam/for-course': () => ({ exams: [exam(EXAM, '期末考试', round({ today: ['cpt_a', 'cpt_b'] })), exam('exm_other0001', '补考', round({ start: '2026-12-24', done: 0, today: [] })), exam('exm_other0002', '竞赛', null)] }),
  })
  assert.deepEqual(sent('exam/for-course'), [{ courseId: COURSE, today: TODAY }], 'asked once, for the cards and the next step')
  const cards = elements(renderer, 'aha-examCard').map(textOf)
  assert.match(cards[0], /期末考试 · 还有 7 天考前复习 9 \/ 24 · 已出 2 套模拟卷/u)
  assert.match(cards[1], /12 月 24 日开始考前复习 · 已出 2 套模拟卷/u)
  assert.match(cards[2], /还有 7 天已出 2 套模拟卷/u)
  assert.match(textOf(renderer.root), /今天有 2 个知识点要做考前复习/u)
  await press('开始复习')
  assert.deepEqual(went, [['practice', { courseId: COURSE, review: true }]])
})

test('a round is answered from the exam\'s page, one set after another', async context => {
  const question = (id, name) => ({ courseId: COURSE, courseTitle: '数学', lessonId: 'les_1', conceptId: id, conceptName: name, exam: { id: EXAM, title: '期末考试' }, source: { kind: 'practice', courseId: COURSE, lessonId: 'les_1', itemId: 'i1' }, item: { id: 'i1', kind: 'choice', prompt: `${name}？`, options: [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }], answer: 'b', explanation: '', hints: [], conceptIds: [id] } })
  let sets = 0
  const { renderer, press, went, sent } = await render(context, h(bundle.PracticeScreen, { courseId: COURSE, examId: EXAM, review: true }), {
    'review/session': () => { sets += 1; return sets === 1 ? { items: [question('cpt_a', '集合')], more: 1 } : sets === 2 ? { items: [question('cpt_b', '函数')], more: 0 } : { items: [], more: 0 } },
    'course/get': () => ({ course: { id: COURSE, units: [] }, progress: { concepts: {} } }),
    'lesson/record': () => ({ mastery: { cpt_a: 95 }, evidenceId: 'evd_1' }),
  })
  assert.deepEqual(sent('review/session'), [{ courseId: COURSE, examId: EXAM, today: TODAY }])
  assert.match(textOf(renderer.root), /^考前复习1\/1期末考试 · 数学 · 集合/u)
  const answer = async () => { await press('乙'); await press('很确定'); await press('提交'); await press('确定') }
  await answer()
  assert.equal(sent('lesson/record')[0].courseId, COURSE, 'the answer counts in the course')
  const labels = () => elements(renderer, 'aha-summary')[0].findAll(node => node.type === 'button').map(textOf)
  assert.deepEqual(labels().slice(-2), ['再复习一组（还剩 1 个）', '返回备考'])
  await press('再复习一组')
  assert.match(textOf(renderer.root), /函数？/u)
  await answer()
  assert.deepEqual(labels().slice(-1), ['返回备考'])
  await press('返回备考')
  assert.deepEqual(went, [['exam', { examId: EXAM }]])
})
