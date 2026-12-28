import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { normalizeBlueprint, thinKeeping } from '../src/core/course-model.js'
import { applyEvidence, createConceptState } from '../src/core/mastery.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons, DRILL_SIZE, DRILL_WRITTEN } from '../src/host/lessons.js'
import { createStore } from '../src/host/store.js'

// 掌握 takes one answer given without options to pick from (see
// core/mastery.js), so reviews and sets on one concept have to bring one.

const on = (day, hour = 10) => new Date(2026, 10, day, hour).getTime()
const item = (id, kind, extra = {}) => ({ id, kind, prompt: `第 ${id} 题`, options: ['choice', 'multi', 'order'].includes(kind) ? [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }] : [], answer: kind === 'choice' ? 'a' : kind === 'multi' || kind === 'order' ? ['a', 'b'] : kind === 'number' ? 3 : kind === 'blank' ? ['三'] : '说明理由。', rubric: [], hints: [], explanation: '', difficulty: 1, ...extra })

async function withCourse({ reply = () => '{}', at = on(4) }, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-written-'))
  const jobs = createJobs()
  const calls = []
  try {
    const now = () => new Date(at)
    const store = createStore({ root: join(root, 'data') })
    const answer = request => { calls.push(request); return JSON.stringify(reply(request, calls.length)) }
    const llm = { supportsImages: () => false, async complete(request) { return answer(request) }, async stream(request) { const text = answer(request); request.onText(text); return text } }
    const courses = createCourses({ store, llm, jobs, now })
    const learner = createLearner({ store, llm, now })
    const lessons = createLessons({ store, llm, jobs, courses, learner, now })
    const course = { id: 'crs_written001', status: 'ready', language: 'zh-CN', ...normalizeBlueprint({ title: '数', units: [{ title: '数', lectures: [{ title: '数', lessons: [{ title: '认识数', concepts: ['数'], estMinutes: 10 }] }] }] }) }
    await store.writeJson(store.paths.course(course.id), course)
    const [lesson] = course.units[0].lectures[0].lessons
    const concept = lesson.concepts[0].id
    const finish = async started => {
      for (let attempt = 0; attempt < 500; attempt += 1) {
        const job = jobs.get(started.id)
        if (job.status === 'done') return job.result
        if (job.status !== 'running') throw new Error(`${job.status}: ${job.error?.message}`)
        await new Promise(resolve => setTimeout(resolve, 2))
      }
      throw new Error('job timed out')
    }
    await run({ store, learner, lessons, calls, course, lesson, concept, finish })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

// The kinds a review asks on a concept that is due, over many sessions (it
// picks at random among questions not answered yet).
async function askedKinds({ kinds, answers }) {
  const asked = new Set()
  await withCourse({}, async ({ store, learner, course, lesson, concept }) => {
    const state = answers.reduce((value, [itemKind, at]) => applyEvidence(value, { kind: 'practice', score: 1, correct: true, confidence: 'sure', itemKind, question: `${itemKind}${at}` }, at), createConceptState(concept, '数'))
    await store.writeJson(store.paths.practice(course.id, lesson.id), { lessonId: lesson.id, items: kinds.map((kind, index) => item(`i${index + 1}`, kind, { conceptIds: [concept] })) })
    await store.writeJson(store.paths.progress(course.id), { courseId: course.id, lessons: {}, concepts: { [concept]: state }, reviews: { [concept]: { id: concept, dueAt: new Date(on(4, 1)).toISOString() } }, events: [] })
    for (let round = 0; round < 24; round += 1) for (const entry of (await learner.reviewSession({ courseId: course.id })).items) asked.add(entry.item.kind)
  })
  return [...asked].sort()
}

test('a review brings a fill-in or number question to a concept answered by picking only', async () => {
  const picked = [['choice', on(3)], ['multi', on(3, 11)]]
  assert.deepEqual(await askedKinds({ kinds: ['choice', 'multi', 'blank', 'number', 'short'], answers: picked }), ['blank', 'number'])
  assert.deepEqual(await askedKinds({ kinds: ['choice', 'short'], answers: picked }), ['short'], 'a graded one when that is all it still needs')
  assert.deepEqual(await askedKinds({ kinds: ['choice', 'multi'], answers: picked }), ['choice', 'multi'], 'whatever there is when none has no options')
})

test('a graded question is not asked before it is what is missing, nor once one was answered', async () => {
  assert.deepEqual(await askedKinds({ kinds: ['choice', 'short', 'work'], answers: [['choice', on(3)]] }), ['choice'], 'not close to 掌握 yet')
  assert.deepEqual(await askedKinds({ kinds: ['choice', 'blank', 'short'], answers: [['number', on(3)], ['choice', on(3, 11)]] }), ['blank', 'choice'])
})

test('a few entries are kept when a list is thinned, in their places', () => {
  const list = ['c1', 'c2', 'c3', 'w1', 'c4', 'c5', 'c6', 'c7', 'w2', 'c8']
  const typed = entry => entry.startsWith('w')
  assert.deepEqual(thinKeeping(list, 5, typed, 2), ['c2', 'w1', 'c5', 'c7', 'w2'].sort((a, b) => list.indexOf(a) - list.indexOf(b)))
  assert.equal(thinKeeping(list, 5, typed, 2).length, 5)
  assert.deepEqual(thinKeeping(['c1', 'c2', 'w1'], 5, typed, 2), ['c1', 'c2', 'w1'], 'as many as there are')
  assert.deepEqual(thinKeeping(['c1', 'c2', 'c3', 'c4'], 2, typed, 2).length, 2)
})

const questions = kinds => ({ items: kinds.map((kind, index) => ({ kind, prompt: `问题 ${index + 1}`, options: kind === 'choice' ? ['甲', '乙', '丙'] : undefined, answer: kind === 'choice' ? 0 : kind === 'number' ? 3 : kind === 'blank' ? ['三'] : '因为。', explanation: '。' })) })
const kindsOf = drill => drill.items.map(entry => entry.kind)

test('a set on one concept has two questions without options', async () => {
  const typed = kinds => kinds.filter(kind => kind !== 'choice').length
  // They are kept when more questions than needed came back, without another call.
  await withCourse({ reply: () => questions(['choice', 'blank', 'choice', 'choice', 'choice', 'choice', 'choice', 'choice', 'choice', 'number']) }, async ({ lessons, calls, course, concept, finish }) => {
    const { drill } = await finish((await lessons.conceptDrill({ courseId: course.id, conceptId: concept })).job)
    assert.deepEqual([drill.items.length, typed(kindsOf(drill)), calls.length], [DRILL_SIZE, DRILL_WRITTEN, 1])
    assert.match(calls[0].user, new RegExp(`At least ${DRILL_WRITTEN} of them have no options to pick from`, 'u'))
  })
  // A set of choices is written once more; if it stays one, it is taken.
  await withCourse({ reply: (_request, call) => questions(call === 1 ? ['choice', 'choice', 'choice', 'choice', 'choice'] : ['choice', 'blank', 'choice', 'short', 'choice']) }, async ({ lessons, calls, course, concept, finish }) => {
    const { drill } = await finish((await lessons.conceptDrill({ courseId: course.id, conceptId: concept })).job)
    assert.deepEqual([typed(kindsOf(drill)), calls.length], [2, 2])
    assert.match(calls[1].user, /must have no options/u)
  })
  await withCourse({ reply: () => questions(['choice', 'choice', 'choice', 'choice', 'choice']) }, async ({ lessons, calls, course, concept, finish }) => {
    const { drill } = await finish((await lessons.conceptDrill({ courseId: course.id, conceptId: concept })).job)
    assert.deepEqual([drill.items.length, calls.length], [5, 2])
  })
})
