import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { DESIGN, LIMITS, outlineOverflow, overflowProblem } from '../src/core/course-model.js'
import { createCourses } from '../src/host/courses.js'
import { generateJson, streamCounter } from '../src/host/generate.js'
import { createJobs } from '../src/host/jobs.js'
import { createLlmPort } from '../src/host/llm.js'
import { createStore } from '../src/host/store.js'
import { en, zh } from '../src/ui/i18n.js'

// An outline is never cut short without a word: one past what a course holds
// goes back to the model or is refused, and an answer that stopped at the
// output limit is written again or fails, instead of being patched up.

// An outline of `units` units, each with lectures of `perLecture` lessons.
function outline({ units = 1, lectures = 1, perLecture = 3 } = {}) {
  return Array.from({ length: units }, (_, unit) => ({
    title: `单元 ${unit + 1}`,
    lectures: Array.from({ length: lectures }, (__, lecture) => ({
      title: `章 ${unit + 1}.${lecture + 1}`,
      lessons: Array.from({ length: perLecture }, (___, lesson) => ({ title: `讲 ${unit + 1}.${lecture + 1}.${lesson + 1}`, concepts: [`概念 ${unit + 1}.${lecture + 1}.${lesson + 1}`] })),
    })),
  }))
}

test('an outline past what a course holds is measured, not cut', () => {
  assert.equal(outlineOverflow(outline({ units: DESIGN.units, lectures: 2, perLecture: 5 }), DESIGN), null, '240 lessons in 24 units can be planned')
  assert.equal(outlineOverflow(outline({ units: LIMITS.units - 10, lectures: 2, perLecture: 4 })), null, 'a course holds 400 lessons')
  assert.equal(outlineOverflow(outline({ units: 26, lectures: 2, perLecture: 8 })).total, true)
  const big = outlineOverflow(outline({ units: 21, lectures: 2, perLecture: 6 }), DESIGN)
  assert.deepEqual(big, { units: 21, lessons: 252, total: true, crowded: [] })
  assert.match(overflowProblem(big, DESIGN), /it has 252 lessons and a course holds at most 240/u)
  const crowded = outlineOverflow(outline({ units: 1, lectures: 1, perLecture: 9 }))
  assert.deepEqual(crowded, { units: 1, lessons: 9, total: false, crowded: [{ kind: 'lessons', title: '章 1.1', count: 9 }] })
  assert.match(overflowProblem(crowded), /lecture "章 1\.1" has 9 lessons and a lecture holds at most 8\. Split a crowded unit or lecture in two/u)
  const wide = outlineOverflow(outline({ units: 1, lectures: 9, perLecture: 1 }))
  assert.equal(wide.crowded[0].kind, 'lectures')
  assert.equal(outlineOverflow(outline({ units: 25, perLecture: 1 }), DESIGN).total, true)
  assert.equal(outlineOverflow(outline({ units: 61, perLecture: 1 })).total, true)
  // What the normalizers drop anyway does not count.
  const untitled = [...outline({ units: 24, lectures: 2, perLecture: 5 }), { title: '', lectures: [{ title: 'x', lessons: [{ title: 'y' }] }] }, { title: '空单元', lectures: [{ title: '空章', lessons: [{ title: '' }] }] }]
  assert.equal(outlineOverflow(untitled), null)
  assert.equal(outlineOverflow(undefined), null)
})

// A stand-in for DSH's LLM service: `script(n)` gives the chunks of the nth call.
function fakeDshLlm(script) {
  const calls = []
  const model = { reasoning: { efforts: [{ id: 'off' }, { id: 'high' }], defaultEffort: 'high' }, defaultMaxTokens: 256_000 }
  return {
    calls,
    async resolveModelInfo() { return model },
    async prepareCall(target, signal, adjust) {
      const controls = adjust ? adjust({ maxTokens: target.maxTokens }, model) : { maxTokens: target.maxTokens }
      calls.push(controls)
      const chunks = script(calls.length)
      return { config: { ...target, ...controls }, inputModalities: ['text'], async *stream() { yield* chunks } }
    },
  }
}
const port = dsh => createLlmPort({ getLlm: () => dsh, getDefault: () => ({ provider: 'deepseek', model: 'flash' }), getAttachments: () => null, prefs: { read: () => ({}) } })
const cut = text => [{ type: 'text-delta', text }, { type: 'finish', reason: { kind: 'max-tokens' } }]
const whole = text => [{ type: 'text-delta', text }, { type: 'finish', reason: { kind: 'stop' } }]

test('an answer that has to be whole fails when it stops at the limit, and one nobody watched gets more room', async () => {
  const request = { purpose: 'teach', system: 's', user: 'u', maxTokens: 8000 }
  // Other calls take what came, as before.
  assert.equal(await port(fakeDshLlm(() => cut('{"a":1'))).complete(request), '{"a":1')
  // Not watched: written again with twice the room.
  const quiet = fakeDshLlm(n => (n === 1 ? cut('{"a":') : whole('{"a":1}')))
  assert.equal(await port(quiet).complete({ ...request, whole: true }), '{"a":1}')
  assert.deepEqual(quiet.calls.map(controls => controls.maxTokens), [32_000, 40_000])
  // Streamed: the learner saw it being written, so it is the caller's to retry.
  const streamed = fakeDshLlm(() => cut('{"a":'))
  await assert.rejects(port(streamed).stream({ ...request, whole: true, onText: () => {} }), error => error.code === 'llm-cut-off')
  assert.equal(streamed.calls.length, 1)
})

test('a streamed outline that stops at the limit is written again from the start, and fails if it stops again', async () => {
  const shown = []
  const counter = streamCounter('"t"', count => shown.push(count))
  const prompt = { system: 's', user: 'u' }
  const tries = []
  const llm = {
    async complete() { throw new Error('not used') },
    async stream(request) {
      tries.push(request.maxTokens)
      request.onText('{"t":1,"t":2')
      if (tries.length === 1) throw Object.assign(new Error('cut'), { code: 'llm-cut-off', streamed: true })
      request.onText(',"t":3}')
      return '{"t":1,"t":2,"t":3}'
    },
  }
  const result = await generateJson(llm, { prompt, maxTokens: 16000, whole: true, onText: counter })
  assert.deepEqual(result, { t: 3 })
  assert.deepEqual(tries, [16000, 32000], 'twice the room the second time')
  assert.deepEqual(shown, [2, 0, 2, 3], 'the count starts again with the new answer')

  const stubborn = { async complete() { throw new Error('not used') }, async stream(request) { request.onText('{'); throw Object.assign(new Error('cut'), { code: 'llm-cut-off', streamed: true }) } }
  await assert.rejects(generateJson(stubborn, { prompt, maxTokens: 1000, whole: true, onText: streamCounter('x', () => {}) }), error => error.code === 'llm-cut-off')
})

// The course flow with a model whose outline answers come from `outlines`
// (one per blueprint or revision call, in order).
function outlineLlm(outlines) {
  const asked = []
  const answer = ({ user }) => {
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the course blueprint') || user.includes('Apply the change request')) {
      asked.push(user)
      return JSON.stringify({ title: '大课', units: outlines.shift() })
    }
    return '{}'
  }
  return {
    asked,
    supportsImages: () => false,
    async complete(request) { return answer(request) },
    async stream(request) {
      const full = answer(request)
      request.onText(full)
      return full
    },
  }
}

async function settle(jobs, started) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') return job
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('job timed out')
}

async function withCourses(outlines, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-limits-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = outlineLlm(outlines)
    const courses = createCourses({ store, llm, jobs })
    const { courseId } = (await settle(jobs, courses.startCraft({ goal: '大课' }))).result
    await run({ courses, jobs, llm, courseId })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('a new outline past the limit goes back to the model to fit; a change past it is refused', async () => {
  const fits = outline({ units: 2, lectures: 2, perLecture: 3 })
  await withCourses([outline({ units: 21, lectures: 2, perLecture: 6 }), fits, outline({ units: 24, lectures: 3, perLecture: 6 }), outline({ units: 2, lectures: 1, perLecture: 9 }), outline({ units: 2, lectures: 2, perLecture: 3 })], async ({ courses, jobs, llm, courseId }) => {
    const designed = await settle(jobs, courses.submitIntake({ courseId, answers: {} }))
    assert.equal(designed.status, 'done')
    assert.equal(designed.result.course.units.length, 2, 'the rewritten outline is the one kept')
    assert.match(llm.asked[1], /Problem: The outline does not fit: it has 252 lessons and a course holds at most 240/u)

    // A change that would make the course too big is the learner's to rethink.
    const refused = await settle(jobs, courses.revise({ courseId, instruction: '扩展到 432 讲' }))
    assert.equal(refused.status, 'failed')
    assert.equal(refused.error.code, 'outline-too-big')
    assert.equal(llm.asked.length, 3, 'not sent back to the model')
    assert.equal((await courses.get({ courseId })).proposal, null, 'nothing proposed')

    // A crowded lecture is only a matter of shape: the model splits it.
    const split = await settle(jobs, courses.revise({ courseId, instruction: '第一章多加几讲' }))
    assert.equal(split.status, 'done')
    assert.match(llm.asked[4], /lecture "章 1\.1" has 9 lessons and a lecture holds at most 8/u)
    assert.equal(split.result.proposal.blueprint.units[0].lectures[0].lessons.length, 3)
  })
})

test('an outline edited past the limit is not saved', async () => {
  await withCourses([outline({ units: 1, lectures: 1, perLecture: 2 })], async ({ courses, jobs, courseId }) => {
    await settle(jobs, courses.submitIntake({ courseId, answers: {} }))
    const { course } = await courses.get({ courseId })
    await assert.rejects(courses.saveBlueprint({ courseId, blueprint: { ...course, units: outline({ units: 1, lectures: 1, perLecture: 9 }) } }), error => error.code === 'outline-too-big')
    assert.equal((await courses.get({ courseId })).course.units[0].lectures[0].lessons.length, 2, 'the saved outline is unchanged')
    await courses.saveBlueprint({ courseId, blueprint: { ...course, units: outline({ units: 1, lectures: 1, perLecture: 8 }) } })
  })
})

test('the limits the learner reads are the ones the course model keeps', () => {
  const numbers = [LIMITS.units, LIMITS.lecturesPerUnit, LIMITS.lessonsPerLecture, LIMITS.lessons].map(String)
  for (const copy of [zh['err_outline-too-big'], en['err_outline-too-big'], zh.outlineFull, en.outlineFull, zh.outlineOver, en.outlineOver]) {
    assert.deepEqual(copy.match(/\d+/gu), numbers, copy)
  }
  for (const copy of [zh['err_merge-too-big'], en['err_merge-too-big']]) assert.deepEqual(copy.match(/\d+/gu), [String(LIMITS.units), String(LIMITS.lessons)], copy)
})
