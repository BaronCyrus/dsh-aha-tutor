import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { normalizeBlueprint } from '../src/core/course-model.js'
import { exportCoursePack, importCoursePack } from '../src/core/coursepack.js'
import { correctEvidence, logEvidence, stateBefore, takeEvidence } from '../src/core/evidence-log.js'
import { applyEvidence, createConceptState, lacksWritten, masteryNeeds, masteryPercent, masteryStage, proofOf, recommendNext, summarizeForPrompt } from '../src/core/mastery.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons } from '../src/host/lessons.js'
import { createStore } from '../src/host/store.js'

// 掌握 takes a high estimate and three right answers in a row, each without
// a hint or a guess, at least one of them on a later day than the first and
// at least one to a question without options. The same question counts once
// a day.

// Times on the learner's own calendar (November 2026), whatever the zone the
// tests run in.
const on = (day, hour = 10, minute = 0) => new Date(2026, 10, day, hour, minute).getTime()
const CONCEPT = 'cpt_aaaaaaaa'
const RIGHT = { kind: 'practice', score: 1, correct: true, confidence: 'sure', hintsUsed: 0 }
const WRONG = { kind: 'practice', score: 0, correct: false, confidence: 'sure', hintsUsed: 0, errorTag: '看错了' }
const rightOn = question => ({ ...RIGHT, question })

// A concept after these answers: [evidence, when], in order.
const after = (...answers) => answers.reduce((state, [evidence, at]) => applyEvidence(state, evidence, at), createConceptState(CONCEPT, '质数'))
const shown = state => [masteryStage(state), masteryPercent(state)]

test('two sure answers are not mastered yet, and neither is any number of them in one day', () => {
  const two = after([RIGHT, on(3)], [RIGHT, on(3, 10, 5)])
  assert.equal(Math.round(two.pKnown * 100), 90, 'the estimate alone was enough before')
  assert.deepEqual(shown(two), ['proficient', 89])
  const ten = after(...Array.from({ length: 10 }, (_, index) => [RIGHT, on(3, 10, index)]))
  assert.deepEqual(shown(ten), ['proficient', 89])
  const nextDay = applyEvidence(ten, RIGHT, on(4))
  assert.equal(masteryStage(nextDay), 'mastered')
  assert.ok(masteryPercent(nextDay) >= 90)
})

test('three right answers in a row over two days are mastered, however they are spread', () => {
  assert.equal(masteryStage(after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(4)])), 'mastered')
  assert.equal(masteryStage(after([RIGHT, on(3)], [RIGHT, on(4)], [RIGHT, on(4, 11)])), 'mastered')
  assert.deepEqual(shown(after([RIGHT, on(3)], [RIGHT, on(4)])), ['proficient', 89], 'two are not enough')
  const unsure = { ...RIGHT, confidence: 'unsure' }
  assert.equal(masteryStage(after([unsure, on(3)], [unsure, on(3, 11)], [unsure, on(4)])), 'mastered', 'right but hesitant counts')
  // Days are calendar days, as in the mistake book.
  assert.equal(masteryStage(after([RIGHT, on(3, 23, 40)], [RIGHT, on(3, 23, 50)], [RIGHT, on(4, 0, 10)])), 'mastered')
})

test('a guess, a hint or a partly right answer neither counts nor starts the count again', () => {
  const weaker = {
    guess: { ...RIGHT, confidence: 'guess' },
    hint: { ...RIGHT, hintsUsed: 1 },
    partly: { ...RIGHT, score: 0.7, correct: false },
  }
  for (const [name, evidence] of Object.entries(weaker)) {
    const state = after([RIGHT, on(3)], [RIGHT, on(3, 11)], [evidence, on(4)])
    assert.equal(proofOf(state).count, 2, name)
    assert.equal(masteryStage(state), 'proficient', name)
    assert.equal(masteryStage(applyEvidence(state, RIGHT, on(4, 11))), 'mastered', name)
  }
  // Rating oneself or asking for another explanation is no answer either.
  const asked = [{ kind: 'self', rating: 5 }, { kind: 'reexplain' }].reduce((state, evidence) => applyEvidence(state, evidence, on(4)), after([RIGHT, on(3)], [RIGHT, on(3, 11)]))
  assert.deepEqual(proofOf(asked), { count: 2, first: new Date(on(3)).toISOString(), last: new Date(on(3, 11)).toISOString(), questions: [], written: true })
})

test('the same question counts once a day, however often it is done again', () => {
  const again = after([rightOn('q1'), on(3)], [rightOn('q1'), on(3, 11)], [rightOn('q1'), on(3, 12)])
  assert.deepEqual([proofOf(again).count, proofOf(again).questions], [1, ['q1']])
  assert.deepEqual(masteryNeeds(again, on(3, 13)), { answers: 2, laterDay: true, written: false, other: true })
  const nextDay = applyEvidence(again, rightOn('q1'), on(4))
  assert.equal(proofOf(nextDay).count, 2, 'a new day, and it counts again')
  assert.deepEqual(shown(nextDay), ['proficient', 89])
  assert.deepEqual(masteryNeeds(nextDay, on(4, 11)), { answers: 1, laterDay: false, written: false, other: true }, 'today only another question helps')
  assert.equal(masteryStage(applyEvidence(nextDay, rightOn('q1'), on(4, 11))), 'proficient')
  assert.equal(masteryStage(applyEvidence(nextDay, rightOn('q2'), on(4, 11))), 'mastered')
  assert.deepEqual(masteryNeeds(nextDay, on(5)), { answers: 1, laterDay: false, written: false, other: false })
  assert.equal(masteryStage(applyEvidence(nextDay, rightOn('q1'), on(5))), 'mastered')
  // Two questions on one day and one of them the next day are enough.
  assert.equal(masteryStage(after([rightOn('q1'), on(3)], [rightOn('q2'), on(3, 11)], [rightOn('q1'), on(4)])), 'mastered')
  // Got wrong, then right once its answer was shown: that counts once too.
  assert.equal(proofOf(after([{ ...WRONG, question: 'q1' }, on(3)], [rightOn('q1'), on(3, 11)], [rightOn('q1'), on(3, 12)])).count, 1)
  // An answer that did not count leaves the question open for the day.
  assert.equal(proofOf(after([{ ...rightOn('q1'), hintsUsed: 1 }, on(3)], [rightOn('q1'), on(3, 11)])).count, 1)
  // The list stays short, and a long day still counts.
  const drilled = after(...Array.from({ length: 40 }, (_, index) => [rightOn(`q${index}`), on(3, 10, index)]))
  assert.ok(proofOf(drilled).questions.length <= 20)
  assert.equal(masteryStage(applyEvidence(drilled, rightOn('q0'), on(4))), 'mastered')
})

test('one of the answers has to be typed or worked out, not picked', () => {
  const of = (itemKind, question = itemKind) => ({ ...RIGHT, itemKind, question })
  const picked = after([of('choice', 'q1'), on(3)], [of('multi', 'q2'), on(3, 11)], [of('order', 'q3'), on(4)])
  assert.deepEqual(shown(picked), ['proficient', 89], 'picked every time')
  assert.deepEqual(masteryNeeds(picked, on(4, 11)), { answers: 1, laterDay: false, written: true, other: true })
  assert.equal(masteryStage(applyEvidence(picked, of('choice', 'q4'), on(4, 11))), 'proficient', 'another choice is not it')
  for (const kind of ['blank', 'number', 'short', 'work']) {
    assert.equal(masteryStage(applyEvidence(picked, of(kind), on(4, 11))), 'mastered', kind)
    assert.equal(masteryStage(after([of(kind), on(3)], [of('choice', 'q1'), on(3, 11)], [of('choice', 'q2'), on(4)])), 'mastered', `${kind} first`)
  }
  assert.equal(masteryStage(applyEvidence(picked, { ...of('blank'), hintsUsed: 1 }, on(4, 11))), 'proficient', 'one with a hint does not count')
  // A miss takes it back with the rest.
  const missed = after([of('blank'), on(3)], [of('choice', 'q1'), on(3, 11)], [of('choice', 'q2'), on(4)], [WRONG, on(5)], [of('choice', 'q1'), on(5, 11)], [of('choice', 'q2'), on(5, 12)], [of('choice', 'q3'), on(6)])
  assert.equal(masteryStage(missed), 'proficient')
  assert.equal(masteryNeeds(missed, on(6, 11)).written, true)
})

test('answers recorded before their kind was kept pass, until a miss', () => {
  const pick = question => ({ ...RIGHT, itemKind: 'choice', question })
  const { written: _written, ...proof } = proofOf(after([rightOn('q1'), on(3)], [rightOn('q2'), on(3, 11)], [rightOn('q3'), on(4)]))
  const before = { ...after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(4)]), proof }
  assert.equal(masteryStage(before), 'mastered', 'as 1.24.0 saved it')
  assert.equal(masteryStage(applyEvidence(before, pick('q4'), on(5))), 'mastered')
  const again = [[WRONG, on(5)], [pick('q1'), on(5, 11)], [pick('q2'), on(5, 12)], [pick('q3'), on(6)]].reduce((state, [evidence, at]) => applyEvidence(state, evidence, at), before)
  assert.deepEqual([masteryStage(again), masteryNeeds(again, on(6, 11)).written], ['proficient', true])
  // One saved right after a miss has no run to vouch for.
  const missed = { ...before, proof: { count: 0, first: null, last: null, questions: [] } }
  assert.equal(lacksWritten(missed), true)
  assert.equal(lacksWritten(before), false)
})

test('a wrong answer takes 掌握 away, and the count starts again from there', () => {
  const mastered = after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(4)])
  let state = applyEvidence(mastered, WRONG, on(5))
  assert.equal(masteryStage(state), 'proficient')
  assert.deepEqual(proofOf(state), { count: 0, first: null, last: null, questions: [], written: false })
  for (const minute of [1, 2, 3]) state = applyEvidence(state, RIGHT, on(5, 10, minute))
  assert.deepEqual(shown(state), ['proficient', 89], 'the days before the miss no longer count')
  assert.equal(masteryStage(applyEvidence(state, RIGHT, on(6))), 'mastered')
})

test('what is still missing is named by answers and by day', () => {
  const needs = (now, ...answers) => masteryNeeds(after(...answers), now)
  const two = [[RIGHT, on(3)], [RIGHT, on(3, 11)]]
  assert.deepEqual(needs(on(3, 12), ...two), { answers: 1, laterDay: true, written: false, other: false })
  assert.deepEqual(needs(on(4), ...two), { answers: 1, laterDay: false, written: false, other: false }, 'today is that later day')
  assert.deepEqual(needs(on(3, 12), ...two, [RIGHT, on(3, 11, 30)], [RIGHT, on(3, 11, 40)]), { answers: 1, laterDay: true, written: false, other: false }, 'enough answers, all on one day')
  assert.deepEqual(needs(on(4, 12), [RIGHT, on(3)], [RIGHT, on(4)]), { answers: 1, laterDay: false, written: false, other: false })
  const missed = [...two, [RIGHT, on(4)], [WRONG, on(5)], [RIGHT, on(5, 11)]]
  assert.deepEqual(needs(on(5, 12), ...missed), { answers: 2, laterDay: true, written: false, other: false })
  assert.deepEqual(needs(on(6), ...missed), { answers: 2, laterDay: false, written: false, other: false })
  const guessed = Array.from({ length: 6 }, (_, index) => [{ ...RIGHT, confidence: 'guess' }, on(3, 10, index)])
  assert.deepEqual(needs(on(3, 12), ...guessed), { answers: 3, laterDay: true, written: true, other: false })
  // Nothing to say about a concept that is mastered, or not close to it.
  assert.equal(needs(on(4, 12), ...two, [RIGHT, on(4)]), null)
  assert.equal(needs(on(3, 12), [RIGHT, on(3)]), null)
  assert.equal(masteryNeeds(undefined), null)
})

test('a concept studied before the rule is judged from its answers on record', () => {
  const { proof, ...spread } = after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(4)])
  assert.deepEqual(proofOf(spread), proof)
  assert.equal(masteryStage(spread), 'mastered')
  const { proof: _proof, ...sameDay } = after([WRONG, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(3, 12)], [RIGHT, on(3, 13)])
  assert.deepEqual(shown(sameDay), ['proficient', 89])
  assert.equal(masteryStage(applyEvidence(sameDay, RIGHT, on(5))), 'mastered', 'the next answer goes on from there')
  // One without its answers (a course pack of an old version) has nothing to show it.
  assert.deepEqual(shown({ id: CONCEPT, name: '质数', pKnown: 0.97, attempts: 4, history: [] }), ['proficient', 89])
})

test('how deep the next lesson goes still follows the estimate, on the same day too', () => {
  const state = after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(3, 12)])
  assert.equal(masteryStage(state), 'proficient')
  assert.equal(recommendNext([state]).action, 'challenge')
  assert.equal(summarizeForPrompt([state])[0].mastery, Math.round(state.pKnown * 100))
})

test('an answer graded again counts on the day it was given', () => {
  const progress = { concepts: {}, reviews: {} }
  const answers = [
    ['evd_aaaaaa01', rightOn('q1'), on(3)],
    ['evd_aaaaaa02', { ...WRONG, question: 'q2' }, on(3, 11)],
    ['evd_aaaaaa03', rightOn('q1'), on(3, 12)],
    ['evd_aaaaaa04', rightOn('q3'), on(4)],
  ]
  for (const [id, evidence, at] of answers) {
    const before = { [CONCEPT]: stateBefore(progress.concepts[CONCEPT], progress.reviews[CONCEPT]) }
    const taken = takeEvidence(progress.concepts[CONCEPT] ?? createConceptState(CONCEPT, '质数'), progress.reviews[CONCEPT], evidence, at)
    progress.concepts[CONCEPT] = taken.state
    progress.reviews[CONCEPT] = taken.card
    logEvidence(progress, { id, at: new Date(at).toISOString(), lessonId: null, conceptIds: [CONCEPT], evidence, before })
  }
  assert.equal(proofOf(progress.concepts[CONCEPT]).count, 2, 'q1 after the miss, and q3')
  correctEvidence(progress, 'evd_aaaaaa02', { score: 1, correct: true, errorTag: '' })
  // q1 and q2 on the 3rd (q1 again adds nothing now), q3 on the 4th.
  assert.deepEqual(proofOf(progress.concepts[CONCEPT]), { count: 3, first: new Date(on(3)).toISOString(), last: new Date(on(4)).toISOString(), questions: ['q3'], written: true })
  assert.equal(masteryStage(progress.concepts[CONCEPT]), 'mastered')
  correctEvidence(progress, 'evd_aaaaaa02', { score: 0, correct: false })
  assert.equal(proofOf(progress.concepts[CONCEPT]).count, 2, 'and is taken back the same way')
  assert.notEqual(masteryStage(progress.concepts[CONCEPT]), 'mastered')
})

const blueprint = { title: '数的性质', units: [{ title: '整数', lectures: [{ title: '质数', lessons: [{ title: '认识质数', concepts: ['质数', '合数'], estMinutes: 12 }] }] }] }

test('a course pack brings 掌握 along, from a version before the rule too', () => {
  const course = { id: 'crs_mastered1', ...normalizeBlueprint(blueprint), goal: '数的性质' }
  const [prime, composite] = course.units[0].lectures[0].lessons[0].concepts
  const mastered = after([RIGHT, on(3)], [RIGHT, on(3, 11)], [RIGHT, on(4)])
  const { proof: _proof, ...old } = mastered
  const pack = exportCoursePack({ course, progress: { lessons: {}, concepts: { [prime.id]: { ...mastered, id: prime.id }, [composite.id]: { ...old, id: composite.id } } } }, { includeProgress: true })
  const { course: copy, progress } = importCoursePack(JSON.stringify(pack))
  const states = copy.units[0].lectures[0].lessons[0].concepts.map(concept => progress.concepts[concept.id])
  assert.deepEqual(states.map(masteryStage), ['mastered', 'mastered'])
  assert.deepEqual(states.map(state => state.history.length), [0, 0])
})

test('a recorded answer says what its concepts still need', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aha-mastered-'))
  const jobs = createJobs()
  try {
    const clock = { at: on(3) }
    const now = () => new Date(clock.at)
    const store = createStore({ root: join(root, 'data') })
    const courses = createCourses({ store, llm: {}, jobs, now })
    const lessons = createLessons({ store, llm: {}, jobs, courses, learner: { noteLesson: async () => undefined }, now })
    const courseId = 'crs_mastered1'
    const course = { id: courseId, status: 'ready', language: 'zh-CN', ...normalizeBlueprint(blueprint) }
    await store.writeJson(store.paths.course(courseId), course)
    const [lesson] = course.units[0].lectures[0].lessons
    const [prime, composite] = lesson.concepts.map(concept => concept.id)
    const answer = (evidence, conceptIds = [prime]) => { clock.at += 60_000; return lessons.record({ courseId, lessonId: lesson.id, conceptIds, evidence }) }

    assert.deepEqual((await answer(rightOn('q1'))).needs, { [prime]: null }, 'not close yet')
    const second = await answer(rightOn('q2'), [prime, composite])
    assert.deepEqual([second.mastery[prime], second.needs], [89, { [prime]: { answers: 1, laterDay: true, written: false, other: true }, [composite]: null }])
    clock.at = on(4)
    const { evidenceId, ...next } = await answer(rightOn('q1'))
    assert.ok(next.mastery[prime] >= 90)
    assert.deepEqual(next.needs, { [prime]: null })
    assert.match(evidenceId, /^evd_/u)
    assert.equal(proofOf((await store.readJson(store.paths.progress(courseId), null)).concepts[prime]).count, 3, 'saved with the concept')
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
