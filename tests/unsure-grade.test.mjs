import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { normalizeBlueprint } from '../src/core/course-model.js'
import { normalizeItemVerdict, regrade } from '../src/core/item-fix.js'
import { applyEvidence, createConceptState, proofOf } from '../src/core/mastery.js'
import { itemSig } from '../src/core/mistakes.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons } from '../src/host/lessons.js'
import { gradePrompt } from '../src/host/prompts.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// The grader may ask back instead of guessing. Such an answer is looked at
// once more, thinking, and counts for nothing while nobody is sure.

const HEAT = { id: 'i1', kind: 'short', prompt: '热传导和热对流有什么区别？', answer: '热传导时物质不流动；热对流靠流体流动。', rubric: ['说清哪一个需要物质流动'], conceptIds: [], options: [], explanation: '', hints: [], difficulty: 2 }
const ANSWER = '一个要靠东西流动，另一个不用，前面那个快一些'
const ASKS = '你说的“前面那个”是热传导还是热对流？'
const between = (user, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'u').exec(user)?.[1] ?? ''

// reply: what the model says, by the call (complete({ purpose, effort, system, user })).
async function withLessons(reply, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-unsure-'))
  const jobs = createJobs()
  const calls = []
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = { supportsImages: () => false, async complete(request) { calls.push(request); return JSON.stringify(reply(request, calls.length)) } }
    const courses = createCourses({ store, llm, jobs })
    const lessons = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined } })
    const course = { id: 'crs_unsure0001', status: 'ready', language: 'zh-CN', ...normalizeBlueprint({ title: '热学', units: [{ title: '传热', lectures: [{ title: '传热', lessons: [{ title: '三种传热', concepts: ['传热方式'], estMinutes: 10 }] }] }] }) }
    await store.writeJson(store.paths.course(course.id), course)
    const [lesson] = course.units[0].lectures[0].lessons
    const item = { ...HEAT, conceptIds: [lesson.concepts[0].id] }
    await store.writeJson(store.paths.practice(course.id, lesson.id), { lessonId: lesson.id, items: [item] })
    const finish = async started => {
      for (let attempt = 0; attempt < 500; attempt += 1) {
        const job = jobs.get(started.id)
        if (job.status === 'done') return job.result
        if (job.status !== 'running') throw new Error(`${job.status}: ${job.error?.message}`)
        await new Promise(resolve => setTimeout(resolve, 2))
      }
      throw new Error('job timed out')
    }
    await run({ store, lessons, calls, course, lesson, item, finish })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('a grader that is not sure says what it would ask; the second look is taken by the teach model, thinking', async () => {
  const reply = ({ user }) => ({ reading: '“前面那个”指代不明', unsure: user.includes('能看懂') ? '' : ASKS, score: 0.6, verdict: 'partial', feedback: '热对流才需要流动。' })
  await withLessons(reply, async ({ lessons, calls, item }) => {
    const first = await lessons.grade({ item, response: ANSWER })
    assert.deepEqual([first.unsure, first.score, first.verdict], [ASKS, 0.6, 'partial'])
    assert.deepEqual([calls[0].purpose, calls[0].effort], ['quick', undefined])
    assert.doesNotMatch(calls[0].user, /first_grader/u)

    const second = await lessons.grade({ item, response: ANSWER, doubt: first.unsure })
    assert.equal(second.unsure, ASKS)
    assert.deepEqual([calls[1].purpose, calls[1].effort], ['teach', 'low'])
    assert.equal(between(calls[1].user, 'first_grader'), ASKS)

    const clear = await lessons.grade({ item, response: '能看懂的答案' })
    assert.equal('unsure' in clear, false, 'a settled grade carries no question')
  })
})

test('a question without a score is still a question; neither one nor the other is asked for again', async () => {
  await withLessons(() => ({ unsure: ASKS, score: null, feedback: '' }), async ({ lessons, calls, item }) => {
    const graded = await lessons.grade({ item, response: ANSWER })
    assert.deepEqual([graded.unsure, graded.score, calls.length], [ASKS, 0, 1])
  })
  await withLessons((request, call) => (call === 1 ? { unsure: '', feedback: '嗯' } : { unsure: '', score: 0.5, verdict: 'partial' }), async ({ lessons, calls, item }) => {
    assert.equal((await lessons.grade({ item, response: ANSWER })).score, 0.5)
    assert.equal(calls.length, 2)
  })
})

test('the prompt keeps weak answers graded, and never shows the way to the answer when it asks', () => {
  const { user } = gradePrompt({ item: HEAT, response: '不知道', language: 'zh-CN' })
  assert.match(user, /"unsure" is "" for almost every answer/u)
  assert.match(user, /short, vague, incomplete, off the point or wrong simply loses marks/u)
  assert.match(user, /without hinting at the right answer/u)
  assert.match(user, /Return \{"reading":"…","unsure":"…","score"/u)
})

test('a check gives an answer nobody graded its first grade, whatever it finds about the question', async () => {
  const check = { verdict: 'right', summary: '题目没有错。', explanation: '你指的是热对流。', grade: { score: 1, verdict: 'correct', feedback: '热对流更快，对。' } }
  await withLessons(() => check, async ({ store, lessons, calls, course, lesson, item, finish }) => {
    const source = { kind: 'practice', courseId: course.id, lessonId: lesson.id, itemId: item.id }
    const result = await finish(lessons.challengeItem({ source, response: ANSWER, shown: { score: 0, correct: false, partial: false, unscored: true, doubt: ASKS }, note: '指热对流', sig: itemSig(item) }))
    assert.deepEqual([result.verdict, result.result.correct, result.result.score, result.item], ['right', true, 1, null])
    assert.match(calls[0].system, /were not sure how to grade/u)
    assert.match(between(calls[0].user, 'grading'), new RegExp(ASKS, 'u'))
    assert.match(calls[0].user, /Always \(unless "credit" is true\) grade the learner's answer/u)
    assert.equal((await store.readJson(store.paths.progress(course.id), null))?.evidenceLog, undefined, 'recording it is left to whoever asked')

    // The same check of an answer that had a grade: right, and nothing changes.
    const graded = await finish(lessons.challengeItem({ source, response: ANSWER, shown: { score: 0.5, correct: false, partial: true } }))
    assert.equal(graded.result, null)
    assert.doesNotMatch(calls[1].system, /were not sure/u)
  })
  assert.throws(() => normalizeItemVerdict({ verdict: 'right', summary: '没错' }, HEAT, { ungraded: true }), /grade/u)
  const settled = normalizeItemVerdict({ verdict: 'right', grade: { score: 0.5, verdict: 'partial' } }, HEAT, { ungraded: true })
  assert.deepEqual([regrade(HEAT, ANSWER, settled).partial, regrade(HEAT, ANSWER, normalizeItemVerdict({ verdict: 'right' }, HEAT))], [true, null])
})

test('an earlier answer keeps its grade when the grader is not sure about it against the fixed question', async () => {
  const fixed = { ...HEAT, answer: '热传导靠粒子碰撞，热对流靠流体流动。' }
  const reply = ({ system }) => (system.includes('You grade open answers')
    ? { unsure: ASKS, score: 0.1, verdict: 'incorrect' }
    : { verdict: 'wrong', summary: '参考答案不完整。', explanation: '补全了。', item: { kind: 'short', prompt: fixed.prompt, answer: fixed.answer, rubric: fixed.rubric }, grade: { score: 0.8, verdict: 'correct' } })
  await withLessons(reply, async ({ store, lessons, course, lesson, item, finish }) => {
    const source = { kind: 'practice', courseId: course.id, lessonId: lesson.id, itemId: item.id }
    const keep = score => lessons.record({ courseId: course.id, lessonId: lesson.id, conceptIds: item.conceptIds, evidence: { kind: 'practice', score, partial: true }, item: { source, response: ANSWER, sig: itemSig(item) } })
    const { evidenceId: earlier } = await keep(0.6)
    const { evidenceId } = await keep(0.5)
    const result = await finish(lessons.challengeItem({ source, response: ANSWER, shown: { score: 0.5, correct: false, partial: true }, evidenceId, sig: itemSig(item) }))
    assert.deepEqual([result.result.score, result.earlier], [0.8, 0])
    const { evidenceLog } = await store.readJson(store.paths.progress(course.id), null)
    assert.deepEqual(evidenceLog.map(entry => [entry.id, entry.evidence.score]), [[earlier, 0.6], [evidenceId, 0.8]])
  })
})

test('a partly right answer never starts the count toward 掌握 again, however few points it got', () => {
  const at = hour => new Date(2026, 10, 3, hour).getTime()
  const right = { kind: 'practice', score: 1, correct: true, confidence: 'sure' }
  const two = [right, right].reduce((state, evidence, index) => applyEvidence(state, evidence, at(9 + index)), createConceptState('cpt_aaaaaaaa', '传热'))
  assert.equal(proofOf(applyEvidence(two, { ...right, score: 0.4, correct: false, partial: true }, at(12))).count, 2)
  assert.equal(proofOf(applyEvidence(two, { ...right, score: 0.4, correct: false, partial: false }, at(12))).count, 0)
})

test('the routes pass on what a second look and a check need, and nothing else', async () => {
  const seen = []
  const keep = name => request => { seen.push([name, request]); return {} }
  const routes = createRoutes({ lessons: { grade: keep('grade'), challengeItem: keep('check'), record: keep('record') } })
  await routes['lesson/grade']({ item: HEAT, response: ANSWER, doubt: 'x'.repeat(500) })
  await routes['lesson/grade']({ item: HEAT, response: ANSWER, doubt: { evil: true } })
  assert.deepEqual(seen.map(([, request]) => request.doubt), ['x'.repeat(300), ''])
  const source = { kind: 'practice', courseId: 'crs_unsure0001', lessonId: 'les_unsure0001', itemId: 'i1' }
  await routes['item/challenge']({ source, response: ANSWER, shown: { score: 0, unscored: true, doubt: ASKS } })
  await routes['item/challenge']({ source, response: ANSWER, shown: { score: 0.5, unscored: 'yes', doubt: ASKS } })
  assert.deepEqual([seen[2][1].shown.unscored, seen[2][1].shown.doubt, 'unscored' in seen[3][1].shown, 'doubt' in seen[3][1].shown], [true, ASKS, false, false])
  await routes['lesson/record']({ courseId: 'crs_unsure0001', evidence: { kind: 'practice', score: 0.5, partial: true } })
  await routes['lesson/record']({ courseId: 'crs_unsure0001', evidence: { kind: 'practice', score: 0.5, partial: 'x' } })
  assert.deepEqual(seen.slice(4).map(([, request]) => request.evidence.partial), [true, undefined])
})
