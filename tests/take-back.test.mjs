import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { conceptIndex } from '../src/core/course-model.js'
import { logEvidence, stateBefore, takeEvidence, withdrawEvidence } from '../src/core/evidence-log.js'
import { createConceptState, masteryPercent } from '../src/core/mastery.js'
import { ATTEMPTS_KEPT, dropAnswer, dueMistakes, itemSig, mistakeState, noteAnswer } from '../src/core/mistakes.js'
import { rateCard, unrateCard } from '../src/core/srs.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createPictures } from '../src/host/pictures.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

// An answer given by mistake is taken back as if it had never been given.

const DAY = 86_400_000
const on = (day, hour = 10, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()
const iso = value => new Date(value).toISOString()
const copy = value => JSON.parse(JSON.stringify(value))

// ── the evidence log ────────────────────────────────────────────────────────

// Answers as the host records them (see lessons.record).
function give(progress, { id, at, conceptIds, evidence }) {
  const before = {}
  for (const conceptId of conceptIds) {
    before[conceptId] = stateBefore(progress.concepts[conceptId], progress.reviews[conceptId])
    const { state, card } = takeEvidence(progress.concepts[conceptId] ?? createConceptState(conceptId, conceptId), progress.reviews[conceptId], evidence, at)
    progress.concepts[conceptId] = state
    if (card) progress.reviews[conceptId] = card
  }
  logEvidence(progress, { id, at: iso(at), lessonId: null, conceptIds, evidence, before })
}
const run = answers => answers.reduce((progress, answer) => { give(progress, copy(answer)); return copy(progress) }, { concepts: {}, reviews: {}, evidenceLog: [] })

test('taking back any answer leaves what the others alone would have made', () => {
  let seed = 7
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const one = list => list[Math.floor(random() * list.length)]
  let checked = 0
  for (let round = 0; round < 250; round += 1) {
    let at = on(1)
    const answers = Array.from({ length: 2 + Math.floor(random() * 9) }, (_, index) => {
      at += one([60_000, 15 * 60_000, 5 * 60 * 60_000, DAY, 4 * DAY])
      const kind = one(['practice', 'practice', 'check', 'quiz', 'self', 'reexplain'])
      const score = one([0, 0, 0.5, 0.7, 1, 1, 1])
      return {
        id: `evd_${index}`, at, conceptIds: one([['a'], ['a'], ['b'], ['a', 'b']]),
        evidence: kind === 'self' ? { kind, rating: 1 + Math.floor(random() * 5) } : kind === 'reexplain' ? { kind }
          : { kind, score, correct: score === 1, partial: score > 0 && score < 1, confidence: one(['sure', 'unsure', 'guess', undefined]), hintsUsed: one([0, 0, 1]), errorTag: score < 1 ? one(['混淆', '']) : '', question: one(['q1', 'q2', 'q3', undefined]), itemKind: one(['choice', 'blank', undefined]) },
      }
    })
    for (const { id, evidence } of answers) {
      const progress = run(answers)
      const taken = withdrawEvidence(progress, id)
      if (evidence.kind === 'self' || evidence.kind === 'reexplain') {
        assert.equal(taken, null, 'only answers are taken back')
        continue
      }
      assert.deepEqual(copy(progress), run(answers.filter(answer => answer.id !== id)), `round ${round}, ${id} of ${answers.length}`)
      checked += 1
    }
  }
  assert.ok(checked > 800, `${checked} answers taken back`)
})

test('a concept nothing else was answered on is not seen again; one the course dropped stays as it is', () => {
  const answer = { id: 'evd_1', at: on(3), conceptIds: ['a', 'b'], evidence: { kind: 'practice', score: 0, correct: false } }
  const progress = run([answer])
  assert.deepEqual(withdrawEvidence(progress, 'evd_1'), { conceptIds: ['a', 'b'], pictures: [] })
  assert.deepEqual(progress, { concepts: {}, reviews: {}, evidenceLog: [] })
  const kept = run([answer])
  const { b } = copy(kept.concepts)
  assert.deepEqual(withdrawEvidence(kept, 'evd_1', { known: id => (id === 'a' ? 'A' : null) }).conceptIds, ['a'])
  assert.deepEqual([Object.keys(kept.concepts), kept.concepts.b], [['b'], b])
  assert.equal(withdrawEvidence(progress, 'evd_1'), null, 'gone from the log')
  assert.equal(withdrawEvidence({}, 'evd_1'), null)
})

// ── the mistake book ────────────────────────────────────────────────────────

const PRIME = { id: 'i1', kind: 'choice', prompt: '下列哪个是质数？', options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }], answer: 'b', conceptIds: ['a'] }
const answerTo = (id, at, correct) => ({ key: 'practice:les_a:i1', sig: itemSig(PRIME), source: { kind: 'practice', lessonId: 'les_a', itemId: 'i1' }, lessonId: 'les_a', id, at: iso(at), score: correct ? 1 : 0, correct, response: correct ? 'b' : 'a' })
const book = answers => answers.reduce((entries, answer) => noteAnswer(entries, answer, PRIME) ?? entries, [])

test('a slip leaves the mistake book as it was before it', () => {
  // The only wrong answer: no mistake at all.
  assert.deepEqual(dropAnswer(book([answerTo('evd_1', on(3), false)]), 'evd_1'), [])
  // A mistake got wrong again by a slip is due when it was; a resolved one opened by a slip is resolved.
  const due = book([answerTo('evd_1', on(3), false)])
  assert.deepEqual(dropAnswer(book([answerTo('evd_1', on(3), false), answerTo('evd_2', on(5), false)]), 'evd_2'), due)
  assert.deepEqual(dueMistakes(due, on(5)), due)
  const resolved = book([answerTo('evd_1', on(3), false), answerTo('evd_2', on(4), true)])
  const opened = noteAnswer(resolved, answerTo('evd_3', on(9), false), PRIME)
  assert.equal(mistakeState(opened[0]).resolvedAt, null)
  assert.deepEqual(dropAnswer(opened, 'evd_3'), resolved)
  // The first wrong answer taken back after a second one: the mistake starts with that.
  const later = dropAnswer(book([answerTo('evd_1', on(3), false), answerTo('evd_2', on(5), false)]), 'evd_1')
  assert.deepEqual([later[0].firstAt, mistakeState(later[0]).wrong], [iso(on(5)), 1])
  assert.equal(dropAnswer(resolved, 'evd_9'), null)
  assert.equal(dropAnswer(resolved, null), null)
  assert.equal(dropAnswer(undefined, 'evd_1'), null)
})

test('a slip on a mistake with as many answers as are kept still leaves the wrong answer before it', () => {
  const same = Array.from({ length: ATTEMPTS_KEPT - 1 }, (_, index) => answerTo(`evd_r${index}`, on(3, 11, index), true))
  const before = book([answerTo('evd_w', on(3), false), ...same])
  assert.equal(before[0].attempts.length, ATTEMPTS_KEPT)
  const [after] = dropAnswer(noteAnswer(before, answerTo('evd_slip', on(3, 12), false), PRIME), 'evd_slip')
  assert.deepEqual(mistakeState(after), mistakeState(before[0]))
})

// ── flashcards ──────────────────────────────────────────────────────────────

test('the last rating of a deck can be taken back once', () => {
  const deck = { cards: [{ id: 'c1' }, { id: 'c2' }] }
  rateCard(deck, 'c1', 'good', on(1))
  const known = copy(deck.srs)
  assert.equal(rateCard(deck, 'c1', 'easy', on(8)).reps, 2)
  assert.equal(unrateCard(deck, 'c2'), false, 'another card was rated last')
  assert.equal(unrateCard(deck, 'c1'), true)
  assert.deepEqual(copy(deck), { cards: deck.cards, srs: known })
  assert.equal(unrateCard(deck, 'c1'), false, 'once')
  rateCard(deck, 'c2', 'easy', on(8))
  assert.equal(unrateCard(deck, 'c2'), true)
  assert.equal('c2' in deck.srs, false, 'not seen yet, as before')
  assert.equal(unrateCard(undefined, 'c1'), false)
})

// ── the host ────────────────────────────────────────────────────────────────

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'aha-take-back-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const clock = { at: on(10) }
  const store = createStore({ root })
  const jobs = createJobs()
  const grade = { score: 0.4, verdict: 'partial', feedback: '还差一步。' }
  const options = { store, jobs, now: () => new Date(clock.at), llm: { supportsImages: () => true, complete: async () => JSON.stringify(grade) } }
  const pictures = createPictures(options)
  const courses = createCourses({ ...options, pictures })
  const learner = createLearner(options)
  const lessons = createLessons({ ...options, pictures, courses, learner })
  const studio = createStudio({ ...options, pictures })
  const routes = createRoutes({ lessons, pictures, learner, courses, studio })
  const { id: courseId } = await courses.importPack({ json: await readFile(new URL('../samples/bayes-thinking.aha-course.json', import.meta.url), 'utf8') })
  const course = await courses.readCourse(courseId)
  const { items } = await store.readJson(store.paths.practice(courseId, course.units[0].lectures[0].lessons[0].id))
  const lessonId = course.units[0].lectures[0].lessons[0].id
  // Each answer a minute after the one before.
  const answer = (item, right, extra = {}) => {
    clock.at += 60_000
    return routes['lesson/record']({
      courseId, lessonId, conceptIds: item.conceptIds, sig: itemSig(item), source: { kind: 'practice', courseId, lessonId, itemId: item.id }, response: right ? item.answer : 'zz',
      evidence: { kind: 'practice', score: right ? 1 : 0, correct: right, confidence: 'sure', itemKind: item.kind, errorTag: right ? '' : '看反了条件' }, ...extra,
    })
  }
  const files = async () => {
    const { events, ...progress } = await store.readJson(store.paths.progress(courseId), { events: [] })
    return { progress, book: (await store.readJson(store.paths.mistakes(courseId), { items: [] })).items }
  }
  return { store, clock, jobs, routes, courseId, course, lessonId, items, answer, files, takeBack: evidenceId => routes['item/take-back']({ courseId, evidenceId }) }
}

test('a slip in practice leaves mastery, reviews and the mistake book as they were', async t => {
  const { routes, clock, courseId, course, items, answer, files, takeBack } = await setup(t)
  const [first, second] = items.filter(item => item.kind !== 'short' && item.conceptIds[0] === items[0].conceptIds[0])
  const [concept] = first.conceptIds
  await answer(first, true)
  const before = await files()

  const slip = await answer(second, false)
  const wrong = await files()
  assert.deepEqual(wrong.book.map(entry => entry.item.id), [second.id])
  assert.deepEqual([wrong.progress.concepts[concept].misconceptions, wrong.progress.concepts[concept].proof.count, wrong.progress.reviews[concept].lapses], [['看反了条件'], 0, 1])
  const back = await takeBack(slip.evidenceId)
  assert.deepEqual(await files(), before)
  assert.deepEqual(back.mastery, { [concept]: masteryPercent(before.progress.concepts[concept]) })
  assert.equal(typeof back.recommendation.action, 'string')
  // Asked for twice, it stays done.
  assert.deepEqual(await takeBack(slip.evidenceId), { mastery: {}, needs: {}, recommendation: null })
  assert.deepEqual(await files(), before)

  // Taken back after a later answer, that one counts as if it had been the only one.
  const early = await answer(second, false)
  await answer(first, true)
  const { at } = clock
  await takeBack(early.evidenceId)
  const now = await files()
  assert.deepEqual([now.book, now.progress.evidenceLog.map(entry => entry.at)], [[], [before.progress.evidenceLog[0].at, iso(at)]])
  assert.deepEqual([now.progress.concepts[concept].attempts, now.progress.concepts[concept].correct, now.progress.concepts[concept].streak], [2, 2, 2])

  // A concept with no other answer has not been studied.
  const other = [...conceptIndex(course).keys()].find(id => !now.progress.concepts[id])
  const only = await routes['lesson/record']({ courseId, conceptIds: [other], evidence: { kind: 'check', score: 0, correct: false } })
  assert.deepEqual(await takeBack(only.evidenceId), { mastery: { [other]: null }, needs: { [other]: null }, recommendation: null })
  assert.deepEqual(await files(), now)
})

test('the plan and the reviews forget a slip too', async t => {
  const { routes, clock, store, courseId, items, answer, takeBack } = await setup(t)
  const [item] = items
  const [concept] = item.conceptIds
  await answer(item, true)
  clock.at += 6 * DAY
  const day = iso(clock.at).slice(0, 10)
  const due = async () => (await store.readJson(store.paths.progress(courseId))).reviews[concept].dueAt
  const planned = await due()
  const slip = await answer(item, false)
  assert.notEqual(await due(), planned)
  await takeBack(slip.evidenceId)
  assert.equal(await due(), planned)
  const { items: session } = await routes['review/session']({ courseId, today: day })
  assert.ok(session.some(entry => entry.conceptId === concept && !entry.mistake), 'its review is still to do, not as a mistake')
})

test('the photos of an answer taken back can be used again, and are swept when they are not', async t => {
  const { store, clock, jobs, routes, courseId, lessonId, items, takeBack } = await setup(t)
  const item = items.find(entry => entry.kind === 'short')
  const upload = async () => {
    const { job } = await routes['picture/upload']({ name: 'page.png', base64: Buffer.from('89504e470d0a1a0a010203', 'hex').toString('base64'), answer: true })
    return (await jobs.wait(job.id)).result.picture.id
  }
  const id = await upload()
  const grade = () => routes['lesson/grade']({ item, response: '', pictureIds: [id] })
  const record = () => routes['lesson/record']({ courseId, lessonId, conceptIds: item.conceptIds, sig: itemSig(item), source: { kind: 'practice', courseId, lessonId, itemId: item.id }, response: '', pictureIds: [id], evidence: { kind: 'practice', score: 0.4, correct: false, partial: true } })
  await grade()
  const slip = await record()
  await assert.rejects(grade(), { code: 'picture-missing' }, 'the answer has them')
  await takeBack(slip.evidenceId)
  assert.deepEqual([(await store.readJson(store.paths.picture(id))).owner, (await store.readJson(store.paths.mistakes(courseId))).items], [null, []])
  assert.equal((await grade()).verdict, 'partial')
  const kept = await record()
  assert.equal((await store.readJson(store.paths.picture(id))).owner.evidenceId, kept.evidenceId)
  await takeBack(kept.evidenceId)
  clock.at += 2 * DAY
  await upload()
  assert.equal(await store.readJson(store.paths.picture(id), null), null)
})

test('flashcard ratings are taken back where the deck is kept', async t => {
  const { store, clock, routes, courseId, course } = await setup(t)
  const unitId = course.units[0].id
  const paths = [store.paths.unitCards(courseId, unitId), store.paths.cards(courseId)]
  for (const path of paths) await store.writeJson(path, { cards: [{ id: 'c1', front: '?', back: '!' }], srs: {} })
  for (const [path, place] of [[paths[0], { courseId, unitId }], [paths[1], { courseId }]]) {
    await routes['course/card-review']({ ...place, cardId: 'c1', grade: 'hard' })
    const before = (await store.readJson(path)).srs
    clock.at += 3 * DAY
    const rated = await routes['course/card-review']({ ...place, cardId: 'c1', grade: 'easy' })
    const back = await routes['course/card-take-back']({ ...place, cardId: 'c1' })
    assert.notDeepEqual(rated.srs, back.srs)
    assert.deepEqual([(await store.readJson(path)).srs, back.srs], [before, before.c1])
    assert.deepEqual(await routes['course/card-take-back']({ ...place, cardId: 'c1' }), back, 'nothing more to take back')
    await assert.rejects(routes['course/card-take-back']({ ...place, cardId: 'c9' }), { code: 'not-found' })
  }
  const id = 'dck_takeback01'
  await store.writeJson(store.paths.item('decks', id), { id, cards: [{ id: 'c1' }], srs: {} })
  await routes['items/card-review']({ id, cardId: 'c1', grade: 'easy' })
  assert.deepEqual(await routes['items/card-take-back']({ id, cardId: 'c1' }), { srs: null })
  assert.deepEqual((await store.readJson(store.paths.item('decks', id))).srs, {})
})

test('the browser can name only an answer of a course or an exam', () => {
  const seen = []
  const routes = createRoutes({ lessons: { takeBack: request => seen.push(['course', request]) }, exams: { takeBack: request => seen.push(['exam', request]) } })
  routes['item/take-back']({ courseId: 'crs_aaaaaaaa', evidenceId: 'evd_aaaaaaaa', more: 1 })
  routes['item/take-back']({ examId: 'exm_aaaaaaaa', evidenceId: 'evd_aaaaaaaa' })
  assert.deepEqual(seen, [['course', { courseId: 'crs_aaaaaaaa', evidenceId: 'evd_aaaaaaaa' }], ['exam', { examId: 'exm_aaaaaaaa', evidenceId: 'evd_aaaaaaaa' }]])
  for (const payload of [{ courseId: 'crs_aaaaaaaa' }, { evidenceId: 'evd_aaaaaaaa' }, { courseId: '../x', evidenceId: 'evd_aaaaaaaa' }, { examId: null, evidenceId: 'evd_aaaaaaaa' }, { courseId: 'crs_aaaaaaaa', evidenceId: 7 }]) assert.throws(() => routes['item/take-back'](payload), { code: 'invalid' })
})
