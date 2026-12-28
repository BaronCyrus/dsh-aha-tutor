import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons, normalizeBlueprint } from '../src/core/course-model.js'
import { countsSince, examScope, roundState } from '../src/core/exam-round.js'
import { applyEvidence, createConceptState } from '../src/core/mastery.js'
import { itemSig } from '../src/core/mistakes.js'
import { addDays, buildPlan, REVIEW_MINUTES, roundStarts, WEEKLY_CHOICES } from '../src/core/planner.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// Before an exam, what the learner has learned for it is asked once more:
// the plan brings those reviews forward, the review session and the exam's
// page ask them, and the review schedule itself is left alone.

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const pace = { weeklyMinutes: 300, studyDays: EVERY_DAY } // 43 minutes a day, up to 4 reviews for exams
const today = '2026-12-21'
const round = (total, { id = 'A', day = '2026-12-28', start = '2026-12-21', due = () => null, ...rest } = {}) => ({
  examId: `exm_${id}`, courseId: `crs_${id}`, title: id, day, start, total,
  items: Array.from({ length: total }, (_, rank) => ({ id: `${id}${rank}`, courseId: `crs_${id}`, title: `${id}${rank}`, dueDay: due(rank), rank })),
  ...rest,
})
const planOf = ({ rounds, ...rest }) => buildPlan({ today, settings: pace, rounds, exams: rounds.map(({ examId, title, day }) => ({ id: examId, title, day })), ...rest })
const reviewsOf = (plan, day) => (plan.days.find(entry => entry.day === day)?.items ?? []).filter(item => item.kind === 'review')
const perDay = (plan, from = today, days = 7) => Array.from({ length: days }, (_, index) => reviewsOf(plan, addDays(from, index)).length)

test('an exam covers the concepts its topics name, else the whole course', () => {
  const course = normalizeBlueprint({ title: '高中数学', units: [
    { title: '三角函数', lectures: [{ title: '图像', lessons: [{ title: '正弦曲线', concepts: ['周期', '振幅'] }, { title: '相位', concepts: ['相位平移'] }] }] },
    { title: '数列', lectures: [{ title: '等差数列', lessons: [{ title: '通项', concepts: ['通项公式'] }, { title: '求和', concepts: ['前 n 项和'] }] }] },
  ] })
  const id = Object.fromEntries(flattenLessons(course).flatMap(({ lesson }) => lesson.concepts.map(concept => [concept.name, concept.id])))
  const names = scope => Object.keys(id).filter(name => scope.weights.has(id[name]))
  const topics = [{ name: '图像', weight: 2, conceptIds: [id['周期'], 'cpt_gone'] }, { name: '周期性', weight: 3, conceptIds: [id['周期']] }]
  const mapped = examScope(course, topics, { mapped: true })
  assert.deepEqual([names(mapped), mapped.weights.get(id['周期']), mapped.unmatched], [['周期'], 3, []], 'the higher weight of two topics')
  // One from 1.24 or earlier names four concepts of a topic at most: the
  // rest of the chapter it is called after is taken by name.
  assert.deepEqual(names(examScope(course, topics)), ['周期', '振幅', '相位平移'])
  // Topics typed in by the learner are matched by name: a unit, a concept.
  const typed = examScope(course, [{ name: '第一章 三角函数', weight: 1, conceptIds: [] }, { name: '通项公式', weight: 2, conceptIds: [] }, { name: '立体几何', weight: 1, conceptIds: [] }])
  assert.deepEqual([names(typed), typed.unmatched, typed.whole], [['周期', '振幅', '相位平移', '通项公式'], ['立体几何'], false])
  const [none, stray] = [examScope(course, []), examScope(course, [{ name: '立体几何' }])]
  assert.deepEqual([none.weights.size, none.unmatched, none.whole], [5, [], true])
  assert.deepEqual([stray.weights.size, stray.unmatched, stray.whole], [5, ['立体几何'], true], 'topics that match nothing leave the whole course')
  // Short words of other scripts are not found inside longer ones.
  const logic = normalizeBlueprint({ title: 'Logic', units: [{ title: 'Gates', lectures: [{ title: 'Basic gates', lessons: [{ title: 'OR and AND', concepts: ['OR', 'AND'] }] }] }] })
  assert.equal(examScope(logic, [{ name: 'Word order', conceptIds: [] }, { name: 'Basic gates', conceptIds: [] }]).unmatched[0], 'Word order')
})

test('a round starts a week before its exam, or earlier when a week is not enough', () => {
  const starts = (exams, more = {}) => Object.fromEntries(roundStarts({ exams, settings: pace, ...more }))
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 10 }]), { a: '2027-01-08' })
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 28 }]), { a: '2027-01-08' }, 'seven days of four')
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 29 }]), { a: '2027-01-07' })
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 20 }], { mocks: [{ day: '2027-01-08', minutes: 90 }, { day: '2027-01-13', minutes: 90 }] }), { a: '2027-01-08' })
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 24 }], { mocks: [{ day: '2027-01-08', minutes: 90 }, { day: '2027-01-13', minutes: 90 }] }), { a: '2027-01-07' }, 'a mock paper takes its day')
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 500 }]), { a: '2027-01-01' }, 'two weeks at most')
  // Exams on neighbouring days share the days before them.
  const both = starts([{ id: 'a', day: '2027-01-15', total: 20 }, { id: 'b', day: '2027-01-16', total: 20 }])
  assert.ok(both.a < '2027-01-08' && both.b < '2027-01-09' && both.a >= '2027-01-01', JSON.stringify(both))
  assert.deepEqual(starts([{ id: 'a', day: '2027-01-15', total: 20 }, { id: 'b', day: '2027-03-16', total: 20 }]), { a: '2027-01-08', b: '2027-03-09' })
  assert.deepEqual(starts([]), {})
})

test('the plan brings a round forward at an even pace, in half of each day', () => {
  // Without an exam none of these would come back before it.
  const course = { id: 'crs_x', title: 'X', lessons: Array.from({ length: 9 }, (_, index) => ({ id: `l${index}`, title: `L${index}`, minutes: 20 })) }
  const own = Array.from({ length: 10 }, (_, rank) => ({ id: `A${rank}`, title: `A${rank}`, dueDay: '2027-01-20', minutes: 5 }))
  assert.deepEqual(perDay(planOf({ rounds: [], reviews: own })), [0, 0, 0, 0, 0, 0, 0])
  const plan = planOf({ rounds: [round(10, { due: () => '2027-01-20' })], reviews: own, courses: [course] })
  assert.deepEqual(perDay(plan), [2, 2, 2, 1, 1, 1, 1])
  const first = reviewsOf(plan, today)
  assert.deepEqual(first.map(item => [item.refId, item.examId, item.minutes]), [['A0', 'exm_A', REVIEW_MINUTES], ['A1', 'exm_A', REVIEW_MINUTES]], 'the weakest first, saying which exam it is for')
  assert.ok(plan.days.slice(0, 7).every(day => day.items.some(item => item.kind === 'lesson')), 'lessons go on in the rest of the day')
  assert.deepEqual(reviewsOf(plan, '2027-01-20'), [], 'a review brought forward does not come a second time')
  assert.deepEqual(plan.warnings, [])
  assert.ok(perDay(planOf({ rounds: [round(28)] })).every(count => count === 4), 'at most half of a day')
  assert.deepEqual(perDay(planOf({ rounds: [round(10)], mocks: [{ id: 'm', day: '2026-12-23', minutes: 90 }] })), [2, 2, 0, 2, 2, 1, 1], 'none on the day of a mock paper')
})

test('due concepts come first, and one due during the round waits for its day', () => {
  const due = { 7: '2026-12-15', 0: '2026-12-26', 8: '2026-12-24' }
  const plan = planOf({ rounds: [round(9, { due: rank => due[rank] ?? '2027-02-01' })] })
  const day = id => plan.days.find(entry => entry.items.some(item => item.refId === id)).day
  assert.equal(reviewsOf(plan, today)[0].refId, 'A7')
  assert.deepEqual([day('A8'), day('A0')], ['2026-12-24', '2026-12-26'])
  assert.deepEqual(plan.warnings, [])
})

test('reviews of other concepts go on during a round, within the same half of the day', () => {
  const reviews = Array.from({ length: 6 }, (_, index) => ({ id: `B${index}`, courseId: 'crs_B', title: `B${index}`, dueDay: today, minutes: 5 }))
  const plan = planOf({ rounds: [round(10)], reviews })
  assert.deepEqual(perDay(plan).slice(0, 4), [4, 4, 4, 1])
  assert.deepEqual(reviewsOf(plan, today).map(item => item.examId ?? null), ['exm_A', 'exm_A', null, null])
  assert.equal(reviewsOf(planOf({ rounds: [], reviews }), today).length, 2, 'and in a third of it when there is no exam')
})

test('a concept due before its round starts is planned on its day and again in the round', () => {
  const later = round(3, { day: '2027-01-04', start: '2026-12-28', due: () => '2026-12-22' })
  const plan = planOf({ rounds: [later], reviews: later.items.map(item => ({ ...item, minutes: 5 })) })
  const days = plan.days.filter(entry => entry.items.some(item => item.refId === 'A1')).map(entry => entry.day)
  assert.equal(days.length, 2)
  assert.ok(days[0] < '2026-12-28' && days[1] >= '2026-12-28')
  assert.deepEqual(perDay(plan, '2026-12-28'), [1, 1, 1, 0, 0, 0, 0], 'not all at once: they are not due any more by then')
})

test('what does not fit before an exam is said, and keeps its own day', () => {
  const total = 40
  const reviews = round(total).items.map(item => ({ ...item, dueDay: '2027-01-02', minutes: 5 }))
  const plan = planOf({ rounds: [round(total, { due: () => '2027-01-02' })], reviews })
  assert.deepEqual(plan.warnings, [{ kind: 'exam-reviews-short', examId: 'exm_A', courseId: 'crs_A', title: 'A', day: '2026-12-28', fits: 28, total: 40 }])
  const before = plan.days.filter(entry => entry.day < '2026-12-28').flatMap(entry => entry.items.map(item => item.refId))
  assert.ok(before.includes('A0') && !before.includes('A39'), 'the strongest are the ones left out')
  assert.ok(plan.days.some(entry => entry.day >= '2027-01-02' && entry.items.some(item => item.refId === 'A39' && !item.examId)))
  // No study day before the exam.
  assert.equal(buildPlan({ today, settings: { weeklyMinutes: 300, studyDays: [0] }, rounds: [round(5, { day: '2026-12-26' })], exams: [] }).warnings[0].fits, 0)
})

test('a review done today does not pull the next one in', () => {
  const reviews = Array.from({ length: 6 }, (_, index) => ({ id: `B${index}`, title: `B${index}`, dueDay: today, minutes: 5 }))
  const settings = pace
  assert.equal(reviewsOf(buildPlan({ today, settings, reviews }), today).length, 2)
  assert.equal(reviewsOf(buildPlan({ today, settings, reviews: reviews.slice(2), spentToday: 10, reviewedToday: 10 }), today).length, 0)
  assert.equal(reviewsOf(buildPlan({ today, settings, reviews: reviews.slice(1), spentToday: 25, reviewedToday: 5 }), today).length, 1, 'a lesson done today leaves the share of reviews')
  const rest = round(8, { doneToday: 2 })
  assert.deepEqual(perDay(planOf({ rounds: [rest], spentToday: 10, reviewedToday: 10 })), [0, 2, 2, 1, 1, 1, 1])
})

test('a concept in the rounds of a midterm and a final is reviewed for both, evenly', () => {
  const midterm = round(7, { day: '2026-12-28', due: () => '2026-12-24' })
  const final = { ...round(7, { day: '2027-01-29', start: '2027-01-22', due: () => '2026-12-24' }), examId: 'exm_F' }
  const plan = planOf({ rounds: [midterm, final] })
  assert.equal(perDay(plan).reduce((sum, count) => sum + count, 0), 7)
  assert.deepEqual(perDay(plan, '2027-01-22'), [1, 1, 1, 1, 1, 1, 1], 'not all due at its start')
})

test('two exams on neighbouring days are prepared side by side', () => {
  const exams = [{ id: 'exm_A', day: '2027-01-08', total: 14 }, { id: 'exm_B', day: '2027-01-09', total: 14 }]
  const starts = roundStarts({ exams, settings: pace })
  const plan = planOf({ rounds: [round(14, { id: 'A', day: '2027-01-08', start: starts.get('exm_A') }), round(14, { id: 'B', day: '2027-01-09', start: starts.get('exm_B') })] })
  assert.deepEqual(plan.warnings, [])
  const shared = plan.days.filter(day => new Set(day.items.filter(item => item.kind === 'review').map(item => item.examId)).size === 2)
  assert.ok(shared.length >= 5, 'most days hold some of each')
  // Too little time for all of them: each exam gets a like part of its
  // concepts reviewed, and the days only the later ones can use are used.
  const finals = ['2026-12-27', '2026-12-28', '2026-12-29'].map((day, index) => round(40, { id: 'ABC'[index], day, start: today }))
  const crowded = planOf({ rounds: finals })
  assert.deepEqual(crowded.warnings.map(warning => warning.fits), [11, 11, 10])
  assert.ok(crowded.days.filter(day => day.day < '2026-12-27').every(day => new Set(day.items.filter(item => item.kind === 'review').map(item => item.examId)).size === 3))
  const small = planOf({ rounds: [round(40, { id: 'A', day: '2026-12-27' }), round(4, { id: 'B', day: '2026-12-28' })] })
  assert.deepEqual(small.warnings.map(warning => [warning.title, warning.fits]), [['A', 24]], 'the small one waits for the day only it can use')
  // The same concept in the rounds of two exams is reviewed once.
  const twice = planOf({ rounds: [round(4, { day: '2026-12-26' }), { ...round(4, { day: '2026-12-27' }), examId: 'exm_C' }] })
  assert.equal(twice.days.flatMap(day => day.items).filter(item => item.kind === 'review').length, 4)
})

const at = (day, hour = 10) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).getTime()
const card = (reviewed, days, extra = {}) => ({ id: 'x', ease: 2.5, intervalDays: days, reps: 2, lapses: 0, lastReviewedAt: new Date(at(reviewed)).toISOString(), dueAt: new Date(at(addDays(reviewed, days))).toISOString(), ...extra })

test('a concept counts as reviewed once it was answered right in the round, or ticked', () => {
  const state = pKnown => ({ ...createConceptState('x'), attempts: 3, pKnown, history: [{ at: at('2026-12-01') }] })
  const concepts = [
    { id: 'before', state: state(0.6), card: card('2026-12-19', 20), weight: 1 },
    { id: 'today', state: state(0.6), card: card(today, 6), weight: 1 },
    { id: 'missed', state: state(0.3), card: card(today, 0), weight: 1 },
    { id: 'ticked', state: state(0.6), card: card('2026-12-10', 30), weight: 1, tickedOn: '2026-12-20' },
    { id: 'new', state: { ...state(0.6), history: [{ at: at(today, 9) }] }, card: card(today, 1), weight: 1 },
    { id: 'heavy', state: state(0.6), card: card('2026-12-10', 30), weight: 3 },
    { id: 'never', state: null, card: null, weight: 1 },
  ]
  const found = roundState({ concepts, since: '2026-12-20', today })
  assert.deepEqual(found.left.map(entry => entry.id), ['never', 'missed', 'heavy', 'before'], 'the weakest first, then the more important')
  assert.deepEqual([found.done, found.doneToday], [3, 1], 'one first learned today was not part of today\'s share')
  assert.deepEqual(found.left.map(entry => entry.dueDay), [null, today, '2027-01-09', '2027-01-08'])
  // Before a round starts, the last week counts for a learner who starts early.
  assert.equal(countsSince('2026-12-20', today), '2026-12-20')
  assert.equal(countsSince('2026-12-30', today), '2026-12-14')
})

// ── on the host ─────────────────────────────────────────────────────────────

const CONCEPTS = ['集合', '函数', '指数', '对数', '数列', '向量', '导数', '积分', '概率', '统计']

// A course with a lesson a concept, each with one question, all learned long
// ago and due again in a month, and an exam on the given day.
async function withExam({ examDay = '2026-12-28', learned = CONCEPTS.length, topics = null, bare = [], weekly = 300 }, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-round-'))
  const jobs = createJobs()
  let clock = at(today)
  const now = () => new Date(clock)
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = { supportsImages: () => false, complete: async () => '{}', stream: async () => '{}' }
    const courses = createCourses({ store, llm, jobs, now })
    let exams = []
    const learner = createLearner({ store, llm, now, examInfo: async () => exams })
    const lessons = createLessons({ store, llm, jobs, courses, learner, now })
    const course = { id: 'crs_round00001', status: 'ready', language: 'zh-CN', emoji: '📐', ...normalizeBlueprint({ title: '数学', units: [{ title: '必修', lectures: [CONCEPTS.slice(0, 5), CONCEPTS.slice(5)].map((names, index) => ({ title: `第${index + 1}部分`, lessons: names.map(name => ({ title: `认识${name}`, concepts: [name], estMinutes: 20 })) })) }] }) }
    await store.writeJson(store.paths.course(course.id), course)
    const rows = flattenLessons(course).map(({ lesson }) => ({ lesson, concept: lesson.concepts[0] }))
    const progress = { courseId: course.id, lessons: {}, concepts: {}, reviews: {}, events: [] }
    for (const [index, { lesson, concept }] of rows.entries()) {
      if (index >= learned) continue
      const right = { kind: 'practice', score: 1, correct: true, confidence: 'sure', itemKind: 'blank' }
      let state = createConceptState(concept.id, concept.name)
      for (let count = 0; count <= index % 3; count += 1) state = applyEvidence(state, { ...right, question: `q${count}` }, at(addDays('2026-12-01', count)))
      progress.concepts[concept.id] = state
      progress.reviews[concept.id] = { ...card('2026-12-05', 40), id: concept.id }
      progress.lessons[lesson.id] = { status: 'done', completedAt: new Date(at('2026-12-01')).toISOString() }
      if (!bare.includes(index)) await store.writeJson(store.paths.practice(course.id, lesson.id), { lessonId: lesson.id, items: [{ id: 'i1', kind: 'blank', prompt: `${concept.name}？`, options: [], answer: ['是'], conceptIds: [concept.id], hints: [], explanation: '', difficulty: 1, rubric: [] }] })
    }
    await store.writeJson(store.paths.progress(course.id), progress)
    await learner.savePlanSettings({ weeklyMinutes: weekly, studyDays: EVERY_DAY })
    const examId = (await learner.addExam({ title: '期末考试', day: examDay, courseId: course.id })).exams[0].id
    if (topics) exams = [{ id: examId, title: '期末考试', day: examDay, courseId: course.id, minutes: 90, topics, mapped: true, handedIn: ['2026-12-01', '2026-12-02'] }]
    const idOf = name => rows.find(row => row.concept.name === name).concept.id
    // The learner answers a question of a session.
    const answer = (entry, score = 1) => lessons.record({ courseId: entry.courseId, lessonId: entry.lessonId, conceptIds: entry.item.conceptIds, evidence: { kind: 'practice', score, correct: score === 1, confidence: 'sure', itemKind: entry.item.kind }, item: { source: entry.source, response: score === 1 ? '是' : '否', sig: itemSig(entry.item) } })
    await run({ store, learner, lessons, course, rows, examId, idOf, answer, setTopics: (list, { mapped = true } = {}) => { exams = [{ id: examId, title: '期末考试', day: examDay, courseId: course.id, minutes: 90, topics: list, mapped, handedIn: ['2026-12-01', '2026-12-02'] }] }, pass: days => { clock += days * 24 * 60 * 60_000 } })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}
const forExam = items => items.filter(item => item.kind === 'review' && item.examId)

test('today\'s share of a round is on the plan, in the review session, and ticked once answered', async () => {
  await withExam({}, async ({ store, learner, course, examId, answer, pass }) => {
    const plan = await learner.plan({ today })
    const planned = forExam(plan.today)
    assert.equal(planned.length, 2, 'ten concepts over seven days')
    assert.deepEqual([planned[0].examId, planned[0].courseTitle, planned[0].checked], [examId, '数学', false])
    const [view] = plan.rounds
    assert.deepEqual([view.examId, view.start, view.total, view.done, view.today.length, view.pending, view.unready, view.fits], [examId, '2026-12-21', 10, 0, 2, 10, [], undefined])
    // None of them is due, yet the session has just those.
    const session = await learner.reviewSession({ today })
    assert.deepEqual(session.items.map(item => `${item.courseId}:${item.conceptId}`), planned.map(item => item.refId))
    assert.deepEqual(session.items[0].exam, { id: examId, title: '期末考试' })
    const before = (await store.readJson(store.paths.progress(course.id), null)).reviews
    await answer(session.items[0])
    const after = await learner.plan({ today })
    assert.deepEqual(forExam(after.today).map(item => item.checked), ['auto', false], 'nothing new is pulled into today')
    assert.deepEqual([after.rounds[0].done, after.rounds[0].today.length], [1, 1])
    assert.equal((await learner.reviewSession({ today })).items.length, 1)
    const reviews = (await store.readJson(store.paths.progress(course.id), null)).reviews
    const moved = Object.keys(reviews).filter(id => reviews[id].dueAt !== before[id].dueAt)
    assert.deepEqual(moved, [session.items[0].conceptId], 'the schedule changes by answers only')
    // A miss stays in the round, for the next day.
    await answer(session.items[1], 0)
    assert.equal((await learner.plan({ today })).rounds[0].done, 1)
    pass(1)
    const next = await learner.plan({ today: addDays(today, 1) })
    assert.equal(forExam(next.today)[0].refId, `${course.id}:${session.items[1].conceptId}`)
    // Taken off the plan, the exam takes its reviews along.
    const without = await learner.removeExam({ id: examId })
    assert.deepEqual([forExam(without.today), without.rounds], [[], []])
    assert.ok(without.plan.days.every(day => !forExam(day.items).length))
  })
})

test('a round covers the exam\'s topics, and says what is not learned or has no question', async () => {
  await withExam({ learned: 6, bare: [2] }, async ({ learner, idOf, setTopics }) => {
    setTopics([{ id: 't1', name: '基础', weight: 1, conceptIds: [idOf('集合'), idOf('指数')] }, { id: 't2', name: '导数', weight: 3, conceptIds: [] }, { id: 't3', name: '复数', weight: 1, conceptIds: [] }])
    const [view] = (await learner.plan({ today })).rounds
    assert.equal(view.total, 1)
    assert.deepEqual(view.unready.map(entry => [entry.name, entry.kind]), [['指数', 'questions'], ['导数', 'lesson']])
    assert.deepEqual([view.unmatched, view.whole, view.outside], [['复数'], false, ['函数', '对数', '数列', '向量']])
    const { items } = await learner.reviewSession({ today })
    assert.deepEqual(items.map(item => item.conceptName), ['集合'])
    // The name of a concept left out, added to the topics, puts it in.
    setTopics([{ id: 't1', name: '基础', weight: 1, conceptIds: [idOf('集合')] }, { id: 't4', name: '对数', weight: 1, conceptIds: [] }])
    const [wider] = (await learner.plan({ today })).rounds
    assert.deepEqual([wider.total, wider.outside, wider.partial], [2, ['函数', '指数', '数列', '向量'], false])
    // Topics from 1.24 or earlier may leave concepts out: the page says so.
    setTopics([{ id: 't1', name: '基础', weight: 1, conceptIds: [idOf('集合')] }], { mapped: false })
    assert.equal((await learner.plan({ today })).rounds[0].partial, true)
    setTopics([], { mapped: false })
    assert.deepEqual([(await learner.plan({ today })).rounds[0].whole, (await learner.plan({ today })).rounds[0].partial], [true, false])
  })
})

test('an exam\'s page asks what is left of its round, whatever day it is planned for', async () => {
  await withExam({}, async ({ learner, examId, answer, pass }) => {
    const first = await learner.reviewSession({ examId, today })
    assert.deepEqual([first.items.length, first.more], [8, 2])
    for (const entry of first.items) await answer(entry)
    const plan = await learner.plan({ today })
    assert.deepEqual([plan.rounds[0].done, plan.rounds[0].pending], [8, 2])
    const rest = await learner.reviewSession({ examId, today })
    assert.deepEqual([rest.items.length, rest.more], [2, 0])
    for (const entry of rest.items) await answer(entry)
    assert.deepEqual((await learner.reviewSession({ examId, today })).items, [])
    const done = await learner.plan({ today })
    assert.deepEqual([done.rounds[0].done, done.rounds[0].pending], [10, 0])
    assert.ok(done.plan.days.every(day => !forExam(day.items).some(item => !item.checked) || day.day === today))
    assert.deepEqual(await learner.reviewSession({ examId: 'exm_nothing01', today }), { items: [], more: 0 })
    // A concept missed later in the round is back in it, but its question
    // waits for the next day, as a mistake to redo.
    await answer(first.items[3], 0)
    const [missed] = (await learner.plan({ today })).rounds
    assert.deepEqual([missed.done, missed.pending], [9, 0], 'one to go, but nothing to ask right now')
    assert.deepEqual((await learner.reviewSession({ examId, today })).items, [], 'not again on the same day')
    pass(1)
    assert.equal((await learner.plan({ today: addDays(today, 1) })).rounds[0].pending, 1)
    const [again, ...others] = (await learner.reviewSession({ examId, today: addDays(today, 1) })).items
    assert.deepEqual([again.conceptId, again.mistake.wrong, again.exam.id, others.length], [first.items[3].conceptId, 1, examId, 0])
  })
})

test('starting before the round does not ask the same concepts again', async () => {
  await withExam({ examDay: '2027-01-02' }, async ({ learner, examId, answer, pass }) => {
    const [view] = (await learner.plan({ today })).rounds
    assert.deepEqual([view.start, view.done, view.pending], ['2026-12-26', 0, 10])
    for (const entry of (await learner.reviewSession({ examId, today })).items) await answer(entry)
    const [early] = (await learner.plan({ today })).rounds
    assert.deepEqual([early.done, early.pending], [0, 2], 'the round itself is still to come')
    assert.equal((await learner.reviewSession({ examId, today })).items.length, 2)
    pass(5)
    const [started] = (await learner.plan({ today: '2026-12-26' })).rounds
    assert.deepEqual([started.done, started.pending], [0, 10])
  })
})

test('a review ticked by hand counts for the round, until it is unticked', async () => {
  await withExam({}, async ({ learner, pass }) => {
    const [item] = forExam((await learner.plan({ today })).today)
    const ticked = await learner.check({ today, day: today, item })
    assert.deepEqual([ticked.rounds[0].done, forExam(ticked.today).find(entry => entry.refId === item.refId).checked], [1, 'manual'])
    pass(1)
    const next = await learner.plan({ today: addDays(today, 1) })
    assert.ok(!next.plan.days.some(day => forExam(day.items).some(entry => entry.refId === item.refId)), 'it does not come back')
    assert.equal((await learner.uncheck({ today: addDays(today, 1), day: today, refId: item.refId })).rounds[0].done, 0)
  })
})

test('a review stays ticked on its day when the concept is reviewed again later', async () => {
  await withExam({ examDay: '2027-01-02' }, async ({ store, learner, course, answer, pass }) => {
    // One concept is due today; its round comes five days later.
    const progress = await store.readJson(store.paths.progress(course.id), null)
    const [conceptId] = Object.keys(progress.reviews)
    progress.reviews[conceptId].dueAt = new Date(at(today, 1)).toISOString()
    await store.writeJson(store.paths.progress(course.id), progress)
    const refId = `${course.id}:${conceptId}`
    const on = async day => (await learner.plan({ today: day })).calendar.find(entry => entry.day === today).items.find(item => item.refId === refId).checked
    assert.equal(await on(today), false)
    const [entry] = (await learner.reviewSession({ today })).items
    await answer(entry)
    assert.equal(await on(today), 'auto')
    pass(6)
    await answer(entry)
    assert.equal(await on('2026-12-27'), 'auto')
  })
})

test('when a round does not fit, the study time suggested is enough', async () => {
  await withExam({ examDay: '2026-12-23', weekly: 120 }, async ({ learner }) => {
    const plan = await learner.plan({ today })
    const [warning] = plan.plan.warnings.filter(entry => entry.kind === 'exam-reviews-short')
    assert.deepEqual([warning.fits, warning.total, plan.rounds[0].fits], [2, 10, 2])
    assert.ok(WEEKLY_CHOICES.includes(warning.neededWeeklyMinutes) && plan.rounds[0].neededWeeklyMinutes === warning.neededWeeklyMinutes)
    const enough = await learner.savePlanSettings({ weeklyMinutes: warning.neededWeeklyMinutes, studyDays: EVERY_DAY })
    assert.equal(enough.rounds[0].fits, undefined)
  })
  await withExam({ examDay: '2026-12-22', weekly: 900 }, async ({ learner }) => {
    assert.deepEqual([(await learner.plan({ today })).rounds[0].fits, (await learner.plan({ today })).rounds[0].neededWeeklyMinutes], [undefined, undefined])
  })
})

test('a course page gets each exam ahead with its round', async () => {
  const round = { examId: 'exm_aaaaaa', total: 3 }
  let plans = 0
  const routes = createRoutes({ exams: { forCourse: async () => ({ exams: [{ id: 'exm_aaaaaa' }, { id: 'exm_bbbbbb' }] }) }, learner: { plan: async () => { plans += 1; return { rounds: [round] } } } })
  assert.deepEqual(await routes['exam/for-course']({ courseId: 'crs_aaaaaa', today }), { exams: [{ id: 'exm_aaaaaa', round }, { id: 'exm_bbbbbb', round: null }] })
  const none = createRoutes({ exams: { forCourse: async () => ({ exams: [] }) }, learner: { plan: async () => { plans += 1; return { rounds: [] } } } })
  assert.deepEqual([await none['exam/for-course']({ courseId: 'crs_aaaaaa' }), plans], [{ exams: [] }, 1], 'no plan is worked out for a course without exams')
})
