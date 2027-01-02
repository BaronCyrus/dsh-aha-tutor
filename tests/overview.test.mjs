import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { applyEvidence, createConceptState } from '../src/core/mastery.js'
import { itemSig } from '../src/core/mistakes.js'
import { dueIn, mapRow } from '../src/core/overview.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// 总导图: what the map is told of every course, and the round of questions on
// what was picked on it.

const DAY = 86_400_000
const NOW = Date.parse('2027-01-02T09:00:00.000Z')
const iso = at => new Date(at).toISOString()
const lesson = (id, title, ideas) => ({ id: `les_${id}`, title, summary: `讲${title}。`, objectives: [], concepts: ideas.map(name => ({ id: `cpt_${id}`, name })), estMinutes: 15, kind: 'lesson' })
const unit = (id, title, ...lessons) => ({ id: `unt_${id}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${id}`, title: `${title}这一章`, lessons }] })
const MATH = {
  id: 'crs_calculus1', title: '函数与导数', emoji: '📐', status: 'ready', language: 'zh-CN', filing: { subject: 'math' }, createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z', projects: [],
  units: [unit('limits01', '导数的概念', lesson('rate0001', '平均变化率', ['平均变化率']), lesson('deriv001', '导数的定义', ['导数'])), unit('rules001', '求导法则', lesson('chain001', '复合函数求导', ['链式法则']), lesson('sumrule1', '和差积商', ['积的导数']))],
}
const GEO = { ...MATH, id: 'crs_people001', title: '人口地理', emoji: '🌏', filing: { subject: 'geography' }, createdAt: '2026-12-01T00:00:00.000Z', units: [unit('people01', '人口分布', lesson('spread01', '人口的分布', ['人口分布']), lesson('moving01', '人口迁移', ['人口迁移']))] }

const question = (id, concept, prompt = id) => ({ id, kind: 'number', prompt, answer: 1, conceptIds: [`cpt_${concept}`] })
const missed = (source, item, { at = NOW - 3 * DAY, ...place }) => ({ key: `${source.kind}:${source.lessonId ?? source.unitId}:${item.id}`, sig: itemSig(item), source, lessonId: null, unitId: null, conceptIds: item.conceptIds ?? [], item, firstAt: iso(at), wrongBefore: 0, attempts: [{ id: `evd_${item.id}00000`, at: iso(at), score: 0, correct: false, response: '2' }], ...place })
// How well a concept is known, by the answers given to it.
const known = (id, ...scores) => scores.reduce((state, score, index) => applyEvidence(state, { kind: 'practice', score }, NOW - (10 - index) * DAY), createConceptState(`cpt_${id}`, id))

test('what is due has the place it is of: its lesson, else its unit, else the course', () => {
  const book = [
    missed({ kind: 'practice', lessonId: 'les_rate0001' }, question('q1', 'rate0001'), { lessonId: 'les_rate0001', at: NOW - 2 * DAY }),
    missed({ kind: 'quiz', unitId: 'unt_rules001' }, question('q2', 'chain001'), { unitId: 'unt_rules001', at: NOW - 4 * DAY }),
    missed({ kind: 'quiz', unitId: 'unt_rules001' }, { id: 'q3', kind: 'number', prompt: 'q3', answer: 1 }, { unitId: 'unt_rules001' }),
    missed({ kind: 'original', paperId: 'epr_paper0001' }, { id: 'q4', kind: 'number', prompt: 'q4', answer: 1 }, {}),
    missed({ kind: 'practice', lessonId: 'les_deriv001' }, question('q5', 'deriv001'), { lessonId: 'les_deriv001', at: NOW - 60_000 }),
  ]
  const progress = { reviews: { cpt_rate0001: { dueAt: iso(NOW - DAY) }, cpt_sumrule1: { dueAt: iso(NOW - DAY) }, cpt_deriv001: { dueAt: iso(NOW + DAY) }, cpt_gone0001: { dueAt: iso(NOW - DAY) } } }
  const due = dueIn(MATH, progress, book, NOW)
  assert.deepEqual(due.map(({ place, entry, conceptId }) => [place, entry?.item.id ?? conceptId]), [
    ['les_chain001', 'q2'], ['unt_rules001', 'q3'], ['crs_calculus1', 'q4'], ['les_rate0001', 'q1'],
    ['les_sumrule1', 'cpt_sumrule1'],
  ], 'mistakes first, the longest due first; a concept a mistake is on is not counted again, nor one of no lesson')
})

test('a course on the map: how far every lesson is, how well it is known and what is due', () => {
  const progress = {
    lessons: { les_rate0001: { status: 'done', lastAt: '2026-12-30T10:00:00.000Z' }, les_deriv001: { status: 'learning', lastAt: '2026-12-31T10:00:00.000Z' } },
    concepts: { cpt_rate0001: known('rate0001', 1, 1, 1), cpt_deriv001: known('deriv001', 0, 0) },
    reviews: { cpt_rate0001: { dueAt: iso(NOW - DAY) } },
    events: [{ at: '2026-12-31T11:00:00.000Z' }],
  }
  const row = mapRow(MATH, { progress, written: ['les_rate0001', 'les_chain001'], now: NOW })
  assert.deepEqual([row.id, row.title, row.status, row.archived, row.filing, row.lastAt], [MATH.id, '函数与导数', 'ready', false, { subject: 'math' }, '2026-12-31T11:00:00.000Z'])
  const [limits, rules] = row.units
  assert.deepEqual(limits.lessons.map(({ id, chapter, status, stage, taught, due }) => [id, chapter, status, stage, taught, due]), [
    ['les_rate0001', '导数的概念这一章', 'done', 'mastered', true, 1],
    ['les_deriv001', '导数的概念这一章', 'learning', 'weak', false, undefined],
  ], 'taught takes a board')
  assert.deepEqual(limits.lessons[0].ideas, [{ name: '平均变化率', stage: 'mastered' }])
  assert.deepEqual(rules.lessons.map(({ status, stage, percent, taught }) => [status, stage, percent, taught]), [['new', 'none', 0, false], ['new', 'none', 0, false]], 'a board prepared ahead is not taught yet')
  // One still being made has no lessons to show, whatever its outline has.
  const draft = mapRow({ ...MATH, status: 'blueprint', title: '', goal: '学好导数', emoji: undefined })
  assert.deepEqual([draft.title, draft.emoji, draft.status, draft.units, draft.lastAt], ['学好导数', '📘', 'blueprint', [], null])
})

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'aha-overview-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const llm = { supportsImages: () => false, complete: async () => '{}', stream: async () => '{}' }
  const now = () => new Date(NOW)
  const courses = createCourses({ store, llm, jobs, now })
  const learner = createLearner({ store, llm, now })
  t.after(async () => { jobs.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const course of [MATH, GEO]) await store.writeJson(store.paths.course(course.id), course)
  const practice = (course, id, ...items) => store.writeJson(store.paths.practice(course.id, `les_${id}`), { items })
  await practice(MATH, 'rate0001', question('r1', 'rate0001', '变化率一'), question('r2', 'rate0001', '变化率二'))
  await practice(MATH, 'deriv001', question('d1', 'deriv001', '定义一'))
  await practice(MATH, 'chain001', question('c1', 'chain001', '链式一'))
  await practice(GEO, 'spread01', question('s1', 'spread01', '分布一'))
  await practice(GEO, 'moving01', question('m1', 'moving01', '迁移一'))
  await store.writeJson(store.paths.progress(MATH.id), {
    courseId: MATH.id,
    lessons: { les_rate0001: { status: 'done' }, les_deriv001: { status: 'done' }, les_chain001: { status: 'learning' } },
    concepts: { cpt_rate0001: known('rate0001', 1, 1, 1), cpt_deriv001: known('deriv001', 0, 1) },
    reviews: { cpt_rate0001: { dueAt: iso(NOW - DAY) } },
  })
  await store.writeJson(store.paths.progress(GEO.id), { courseId: GEO.id, lessons: { les_spread01: { status: 'done' } }, concepts: { cpt_spread01: known('spread01', 0, 0) }, reviews: { cpt_spread01: { dueAt: iso(NOW + DAY) } } })
  const asked = round => round.items.map(({ item, courseId }) => `${courseId === MATH.id ? 'math' : 'geo'}:${item.prompt}`)
  return { store, courses, learner, asked }
}

test('the map has every course in the order they were made, drafts and archived ones too', async t => {
  const { store, courses } = await setup(t)
  await store.writeJson(store.paths.course('crs_draft00001'), { id: 'crs_draft00001', status: 'intake', goal: '学琴', createdAt: '2026-12-03T00:00:00.000Z' })
  await store.writeJson(store.paths.course('crs_old0000001'), { ...MATH, id: 'crs_old0000001', title: '旧课', archived: true, createdAt: '2026-11-01T00:00:00.000Z' })
  const { courses: rows } = await courses.map()
  assert.deepEqual(rows.map(({ title, status, archived, units }) => [title, status, archived, units.length]), [['旧课', 'ready', true, 2], ['人口地理', 'ready', false, 1], ['函数与导数', 'ready', false, 2], ['学琴', 'intake', false, 0]])
  assert.deepEqual(rows[2].units[0].lessons.map(({ due }) => due), [1, undefined])
})

test('a round on what was picked asks what is due first, then what is known least of what was begun', async t => {
  const { learner, asked } = await setup(t)
  const all = await learner.reviewSession({ picks: [{ courseId: MATH.id, keys: null }, { courseId: GEO.id, keys: null }] })
  // Due; then begun without an answer yet, then the weakest.
  assert.equal(asked(all).length, 4)
  assert.match(asked(all)[0], /^math:变化率/u)
  assert.deepEqual(asked(all).slice(1), ['math:链式一', 'geo:分布一', 'math:定义一'], 'nothing of a lesson not begun')
  assert.equal(all.more, 0)
  assert.deepEqual([all.items[2].courseTitle, all.items[2].lessonTitle, all.items[2].conceptName], ['人口地理', '人口的分布', '人口分布'])
  const some = await learner.reviewSession({ picks: [{ courseId: MATH.id, keys: ['les_deriv001'] }, { courseId: GEO.id, keys: ['unt_people01'] }] })
  assert.deepEqual(asked(some), ['geo:分布一', 'math:定义一'], 'nothing due outside of it')
  const short = await learner.reviewSession({ limit: 2, picks: [{ courseId: MATH.id, keys: null }, { courseId: GEO.id, keys: null }] })
  assert.deepEqual([short.items.length, short.more], [2, 2])
  assert.deepEqual(await learner.reviewSession({ picks: [{ courseId: GEO.id, keys: ['les_moving01'] }, { courseId: 'crs_missing001', keys: null }] }), { items: [], more: 0 })
})

test('mistakes due again come first in it, also those of a unit\'s quiz when the unit was picked whole', async t => {
  const { store, learner, asked } = await setup(t)
  const general = { id: 'g1', kind: 'number', prompt: '综合题', answer: 1 }
  await store.writeJson(store.paths.mistakes(MATH.id), { items: [
    missed({ kind: 'quiz', unitId: 'unt_limits01' }, general, { unitId: 'unt_limits01' }),
    missed({ kind: 'practice', lessonId: 'les_deriv001' }, question('d1', 'deriv001', '定义一'), { lessonId: 'les_deriv001', at: NOW - 5 * DAY }),
  ] })
  const unitRound = await learner.reviewSession({ picks: [{ courseId: MATH.id, keys: ['unt_limits01'] }] })
  assert.deepEqual(asked(unitRound).slice(0, 2), ['math:定义一', 'math:综合题'])
  assert.match(asked(unitRound)[2], /^math:变化率/u)
  assert.deepEqual([unitRound.items.length, unitRound.items[0].mistake.wrong], [3, 1], 'the concept of a mistake is not asked a second time')
  const lessonRound = await learner.reviewSession({ picks: [{ courseId: MATH.id, keys: ['les_deriv001'] }] })
  assert.deepEqual(asked(lessonRound), ['math:定义一'], 'a question of the quiz goes with the whole unit')
})

test('an idea that got a lesson to go over it again is asked before that one is taken, in every kind of review', async t => {
  const { store, courses, learner, asked } = await setup(t)
  const again = { ...lesson('again001', '巩固：导数', []), concepts: [{ id: 'cpt_deriv001', name: '导数' }], kind: 'remedial' }
  await store.updateJson(store.paths.course(MATH.id), null, course => {
    course.units[0].lectures[0].lessons.push(again)
    return course
  })
  await store.updateJson(store.paths.progress(MATH.id), null, progress => ({ ...progress, reviews: { cpt_deriv001: { dueAt: iso(NOW - DAY) } } }))
  await store.writeJson(store.paths.plan(), { exams: [{ id: 'exm_finals001', title: '期末', day: '2027-01-05', courseId: MATH.id }], checks: [] })
  const today = '2027-01-02'
  const [, math] = (await courses.map()).courses
  assert.deepEqual(math.units[0].lessons.map(({ title, due }) => [title, due]), [['平均变化率', undefined], ['导数的定义', undefined], ['巩固：导数', 1]])
  assert.ok(asked(await learner.reviewSession({ today })).includes('math:定义一'), 'what is due')
  assert.ok(asked(await learner.reviewSession({ examId: 'exm_finals001', today })).includes('math:定义一'), 'what an exam asks once more')
  for (const keys of [['les_deriv001'], ['les_again001']]) assert.deepEqual(asked(await learner.reviewSession({ picks: [{ courseId: MATH.id, keys }] })), ['math:定义一'], `what was picked: ${keys}`)
  // Once it has questions of its own, those never answered come before.
  await store.writeJson(store.paths.practice(MATH.id, 'les_again001'), { items: [question('a1', 'deriv001', '巩固一')] })
  await store.updateJson(store.paths.progress(MATH.id), null, progress => ({ ...progress, evidenceLog: [{ id: 'evd_first00001', at: iso(NOW - 2 * DAY), lessonId: 'les_deriv001', conceptIds: ['cpt_deriv001'], evidence: { kind: 'practice', score: 1 }, item: { key: 'practice:les_deriv001:d1' } }] }))
  assert.deepEqual(asked(await learner.reviewSession({ picks: [{ courseId: MATH.id, keys: ['les_again001'] }] })), ['math:巩固一'])
})

test('the browser asks for the map, a part of a course and a round on it; anything else is refused', async () => {
  const seen = []
  const keep = name => request => { seen.push([name, request]); return {} }
  const routes = createRoutes({ courses: { map: keep('map'), pickParts: keep('parts') }, learner: { reviewSession: keep('review') } })
  await routes['course/map']({})
  const picks = [{ courseId: MATH.id, keys: ['unt_limits01', 'les_chain001'] }, { courseId: GEO.id }]
  await routes['library/cut']({ picks })
  await routes['review/session']({ picks: [picks[1]], today: '2027-01-02' })
  await routes['review/session']({})
  assert.deepEqual(seen[1], ['parts', { picks: [picks[0], { courseId: GEO.id, keys: null }] }])
  assert.deepEqual(seen[2][1].picks, [{ courseId: GEO.id, keys: null }])
  assert.ok(!('picks' in seen[3][1]), 'a review as it always was')
  for (const wrong of [undefined, [], 'all', [{}], [{ courseId: '../x' }], [{ courseId: MATH.id, keys: [] }], [{ courseId: MATH.id, keys: ['cpt_rate0001'] }], [{ courseId: MATH.id, keys: 'unt_limits01' }], Array.from({ length: 31 }, () => picks[1])]) {
    assert.throws(() => routes['library/cut']({ picks: wrong }), { code: 'invalid' }, JSON.stringify(wrong)?.slice(0, 80))
  }
})
