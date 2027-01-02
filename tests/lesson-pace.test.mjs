import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { lessonBefore } from '../src/core/course-model.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons, directiveFor } from '../src/host/lessons.js'
import { createStore } from '../src/host/store.js'

// A lesson is written when it is opened, or once the lesson before it is
// finished, knowing how that one went: after a mastered lesson it goes
// briskly and deeper, as the end of that lesson tells the learner.

const blueprint = {
  title: '数的性质',
  emoji: '🔢',
  summary: '质数、运算顺序和分数。',
  level: 'beginner',
  units: [
    { title: '整数', lectures: [{ title: '质数', lessons: [{ title: '认识质数', objectives: ['判断质数和合数'], concepts: ['质数', '合数'], estMinutes: 12 }, { title: '运算顺序', concepts: ['运算顺序'], estMinutes: 10 }] }] },
    { title: '分数', lectures: [{ title: '分数的意义', lessons: [{ title: '认识分数', concepts: ['分数'], estMinutes: 10 }] }] },
  ],
  projects: [],
}

const DEEPER = /The learner has mastered the prerequisites easily/u

// A model for the course flow that writes a short board for every lesson,
// with a check on the lesson's concept, and keeps every prompt it was given.
function courseLlm() {
  const prompts = []
  const answer = ({ user }) => {
    prompts.push(user)
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the course blueprint')) return JSON.stringify(blueprint)
    if (user.includes('For EACH lesson write')) {
      const lessons = [...user.matchAll(/\[(les_[a-z0-9]+)\][^|]*\| concepts: (cpt_[a-z0-9]+)/gu)]
      return JSON.stringify({ lessons: Object.fromEntries(lessons.map(([, id, concept]) => [id, { items: [{ kind: 'choice', prompt: '下列哪个是质数？', options: ['21', '23', '25'], answer: 1, conceptIds: [concept] }] }])) })
    }
    if (user.includes('Teach this lesson')) {
      const concept = /Concepts \(id=name\): (cpt_[a-z0-9]+)/u.exec(user)?.[1]
      return [
        { say: '我们开始。', ops: [{ t: 'title', text: '课' }] },
        { say: '先看一个例子。', ops: [{ t: 'p', text: '例子' }], check: { kind: 'choice', prompt: '哪个对？', options: ['甲', '乙'], answer: 0, conceptIds: concept ? [concept] : [] } },
        { say: '总结一下。', ops: [{ t: 'note', tone: 'key', text: '要点' }] },
      ].map(line => JSON.stringify(line)).join('\n')
    }
    return '{}'
  }
  return {
    prompts,
    lessonPrompts: () => prompts.filter(user => user.includes('Teach this lesson')),
    supportsImages: () => false,
    async complete(request) { return answer(request) },
    async stream(request) {
      const full = answer(request)
      for (const piece of full.match(/[\s\S]{1,23}/gu) ?? []) request.onText(piece)
      return full
    },
  }
}

async function finish(jobs, started) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw new Error(`job ${job.kind} ${job.status}: ${job.error?.message}`)
      return job.result
    }
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('job timed out')
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30))

async function withCourse(run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-pace-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = courseLlm()
    const courses = createCourses({ store, llm, jobs })
    // The profile refresh after a lesson is not what these tests are about.
    const lessons = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined } })
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '数的性质' }))
    await finish(jobs, courses.submitIntake({ courseId, answers: {} }))
    const { course } = await finish(jobs, courses.confirm({ courseId }))
    const [first, second] = course.units[0].lectures[0].lessons
    const third = course.units[1].lectures[0].lessons[0]
    // Answers to the lesson's checks as the classroom records them.
    const answer = (lesson, concepts, times, evidence) => Array.from({ length: times }).reduce(
      done => done.then(() => lessons.record({ courseId, lessonId: lesson.id, conceptIds: concepts.map(concept => concept.id), evidence: { kind: 'check', score: 1, correct: true, ...evidence } })),
      Promise.resolve(),
    )
    // A lesson's board once it is written, as it is saved.
    const boardOf = async lesson => {
      for (let attempt = 0; attempt < 500 && !(await store.exists(store.paths.board(courseId, lesson.id))); attempt += 1) await new Promise(resolve => setTimeout(resolve, 2))
      return store.readJson(store.paths.board(courseId, lesson.id), null)
    }
    await run({ store, llm, jobs, lessons, courseId, course, first, second, third, answer, boardOf })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('the next lesson is written once this one is finished, and deeper when it was mastered', () => withCourse(async ({ store, llm, jobs, lessons, courseId, first, second, answer, boardOf }) => {
  await finish(jobs, (await lessons.prepare({ courseId, lessonId: first.id })).job)
  await settle()
  assert.equal(await store.exists(store.paths.board(courseId, second.id)), false, 'not while this one is taught')
  assert.equal(llm.lessonPrompts().length, 1)

  // Three sure right answers on both of its concepts, and a 5 at the end.
  await answer(first, first.concepts, 3, { confidence: 'sure' })
  const done = await lessons.complete({ courseId, lessonId: first.id, selfRating: 5 })
  assert.equal(done.recommendation.action, 'challenge')
  assert.deepEqual([done.deeper, done.next.id, done.inserted], [true, second.id, null])
  assert.equal((await boardOf(second)).directive, 'challenge')
  const taught = llm.lessonPrompts()[1]
  assert.match(taught, /Lesson: 运算顺序/u)
  assert.match(taught, DEEPER)
  assert.match(taught, /Mastery of related concepts[^]*- 质数: 9\d\n- 合数: 9\d/u, 'it knows how the lesson before went')

  // Opened now, it is ready and written once.
  assert.ok((await lessons.prepare({ courseId, lessonId: second.id })).board)
  assert.equal(llm.lessonPrompts().length, 2)
}))

test('a lesson not yet mastered is followed by the usual one, and finishing it again rewrites nothing', () => withCourse(async ({ llm, lessons, courseId, first, second, answer, boardOf }) => {
  // Right, but unsure: known, not yet for sure.
  await answer(first, first.concepts, 1, { confidence: 'unsure' })
  const done = await lessons.complete({ courseId, lessonId: first.id, selfRating: 4 })
  assert.equal(done.recommendation.action, 'review')
  assert.equal(done.deeper, false)
  assert.equal('directive' in (await boardOf(second)), false)
  assert.doesNotMatch(llm.lessonPrompts()[0], DEEPER)

  // Mastered later and finished again: the next lesson is written already,
  // and the end of the lesson promises nothing it will not do.
  await answer(first, first.concepts, 3, { confidence: 'sure' })
  const again = await lessons.complete({ courseId, lessonId: first.id, selfRating: 5 })
  assert.equal(again.recommendation.action, 'challenge')
  assert.equal(again.deeper, false)
  await settle()
  assert.equal(llm.lessonPrompts().length, 1)
}))

test('a lesson opened before the one before it is finished goes deeper only after every concept of that one is mastered', () => withCourse(async ({ jobs, lessons, courseId, first, second, answer }) => {
  const [prime, composite] = first.concepts
  await answer(first, [prime], 3, { confidence: 'sure' })
  const opened = await finish(jobs, (await lessons.prepare({ courseId, lessonId: second.id })).job)
  assert.equal('directive' in opened.board, false, 'one of its concepts was never checked')

  await answer(first, [composite], 3, { confidence: 'sure' })
  const rewritten = await finish(jobs, (await lessons.prepare({ courseId, lessonId: second.id, force: true })).job)
  assert.equal(rewritten.board.directive, 'challenge')
}))

test('a lesson put among learned ones leads on to what is still to be learned, and is taught knowing them', () => withCourse(async ({ store, llm, jobs, lessons, courseId, first, second, third, boardOf }) => {
  await store.updateJson(store.paths.progress(courseId), null, value => ({ courseId, concepts: {}, reviews: {}, events: [], ...value, lessons: { [second.id]: { status: 'done' } } }))
  assert.equal((await lessons.get({ courseId, lessonId: first.id })).next.id, third.id)
  await finish(jobs, (await lessons.prepare({ courseId, lessonId: first.id })).job)
  const [told] = llm.lessonPrompts()
  assert.match(told, /<taught_before>\nLearned already as well, though further on in the outline:\n- 运算顺序 — 运算顺序\n<\/taught_before>/u)
  assert.match(told, /<coming_next>\n- 认识分数/u)
  const done = await lessons.complete({ courseId, lessonId: first.id, selfRating: 4 })
  assert.equal(done.next.id, third.id)
  assert.ok((await boardOf(third)).steps.length, 'and that one is prepared')
  await settle()
  assert.equal(await store.exists(store.paths.board(courseId, second.id)), false)
  // Gone through again it leads to the one after it, learned or not.
  assert.equal((await lessons.get({ courseId, lessonId: first.id })).next.id, second.id)
  assert.equal((await lessons.complete({ courseId, lessonId: first.id, selfRating: 4 })).next.id, second.id)
}))

test('the last lesson prepares nothing and promises nothing', () => withCourse(async ({ llm, lessons, courseId, third, answer }) => {
  await answer(third, third.concepts, 3, { confidence: 'sure' })
  const done = await lessons.complete({ courseId, lessonId: third.id, selfRating: 5 })
  assert.equal(done.recommendation.action, 'challenge')
  assert.deepEqual([done.deeper, done.next], [false, null])
  await settle()
  assert.equal(llm.lessonPrompts().length, 0)
}))

test('a lesson of a kind is taught as its kind says, and the first lesson the usual way', () => withCourse(async ({ course, first, second, third }) => {
  assert.equal(lessonBefore(course, first.id), null)
  assert.equal(lessonBefore(course, second.id).lesson.id, first.id)
  assert.equal(lessonBefore(course, third.id).lesson.id, second.id, 'across units')
  assert.equal(lessonBefore(course, 'les_missing1'), null)

  const mastered = { concepts: Object.fromEntries(first.concepts.map(concept => [concept.id, { id: concept.id, name: concept.name, pKnown: 0.95, attempts: 3, correct: 3, streak: 3, fragile: 0, reexplains: 0, misconceptions: [], history: [] }])) }
  const row = lesson => ({ lesson })
  assert.equal(directiveFor(course, mastered, row(second)), 'challenge')
  assert.equal(directiveFor(course, mastered, row(first)), undefined, 'no lesson before it')
  assert.equal(directiveFor(course, {}, row(second)), undefined)
  assert.equal(directiveFor(course, mastered, row({ ...second, kind: 'remedial' })), 'remediate')
  assert.equal(directiveFor(course, {}, row({ ...second, kind: 'review' })), 'review')
  assert.equal(directiveFor(course, {}, row({ ...second, kind: 'challenge' })), 'challenge')
  const askedAgain = { concepts: { ...mastered.concepts, [first.concepts[0].id]: { ...mastered.concepts[first.concepts[0].id], reexplains: 1 } } }
  assert.equal(directiveFor(course, askedAgain, row(second)), undefined, 'a lesson the learner asked to hear again is not mastered easily')
}))
