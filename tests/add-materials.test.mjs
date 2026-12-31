import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons } from '../src/core/course-model.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

const blueprint = {
  title: '微积分',
  emoji: '📐',
  summary: '从极限到导数。',
  units: [{ title: '导数', lectures: [{ title: '定义', lessons: [{ title: '导数是什么', concepts: ['导数'], estMinutes: 12, depth: 'intuition' }] }] }],
  projects: [],
}

function fakeLlm() {
  const calls = []
  const answer = ({ user }) => {
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零', '一些'] }] })
    if (user.includes('Design the course blueprint')) return JSON.stringify(blueprint)
    if (user.includes('For EACH lesson write')) {
      const lessons = [...user.matchAll(/\[(les_[a-z0-9]+)\][^|]*\| concepts: (cpt_[a-z0-9]+)/gu)]
      return JSON.stringify({ lessons: Object.fromEntries(lessons.map(([, id, concept]) => [id, { items: [{ kind: 'choice', prompt: 'Q?', options: ['a', 'b'], answer: 0, conceptIds: [concept] }] }])) })
    }
    if (user.includes('The learner added these materials')) {
      const current = JSON.parse(/<current_blueprint>\n([\s\S]*?)\n<\/current_blueprint>/u.exec(user)[1])
      current.units.push({ title: '泰勒展开', lectures: [{ title: '多项式逼近', lessons: [{ title: '泰勒公式', concepts: ['泰勒公式'], estMinutes: 15, depth: 'derivation' }] }] })
      return JSON.stringify(current)
    }
    return '{}'
  }
  return {
    calls,
    supportsImages: () => false,
    async complete(request) { calls.push(request); return answer(request) },
    async stream(request) { calls.push(request); const full = answer(request); request.onText?.(full); return full },
  }
}

async function finish(jobs, started) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
      return job.result
    }
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('job timed out')
}

test('materials added to a course become a proposal, and applying it attaches them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aha-addmat-'))
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = fakeLlm()
    const jobs = createJobs()
    const courses = createCourses({ store, llm, jobs })
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '学微积分' }))
    await finish(jobs, courses.submitIntake({ courseId, answers: {} }))
    const { course } = await finish(jobs, courses.confirm({ courseId }))
    const kept = course.units[0].lectures[0].lessons[0]
    const add = async (id, title, chunks) => {
      await store.writeJson(store.paths.material(id), { id, title, kind: 'pdf', chars: 100, createdAt: new Date().toISOString(), brief: { summary: `${title}的概要`, topics: ['泰勒'] } })
      await store.writeJson(store.paths.materialChunks(id), chunks.map((text, index) => ({ text, page: index + 1 })))
    }
    await add('mat_taylor0001', '泰勒讲义', ['泰勒公式与余项。', '常用展开式。'])

    const result = await finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_taylor0001', 'mat_taylor0001'], instruction: '重点补上余项' }))
    assert.deepEqual(result.proposal.materials, [{ id: 'mat_taylor0001', title: '泰勒讲义' }])
    assert.equal(result.proposal.instruction, '重点补上余项')
    const prompt = llm.calls.find(call => call.user.includes('The learner added these materials')).user
    assert.match(prompt, /<new_materials>[\s\S]*泰勒讲义/u)
    assert.match(prompt, /<material_passages>[\s\S]*泰勒公式与余项/u)
    assert.match(prompt, /<learner_request>\n重点补上余项/u)
    // Nothing changes until the proposal is applied.
    assert.equal((await courses.get({ courseId })).course.units.length, 1)
    assert.equal((await courses.get({ courseId })).proposal.materials[0].id, 'mat_taylor0001')
    const applied = await courses.applyProposal({ courseId })
    assert.deepEqual(applied.course.materialIds, ['mat_taylor0001'])
    assert.equal(applied.course.units.length, 2)
    assert.equal(applied.course.units[0].lectures[0].lessons[0].id, kept.id, 'a lesson left alone keeps its id, so its progress stays')
    assert.equal(applied.course.status, 'ready')

    // Errors say what went wrong.
    await assert.rejects(async () => courses.addMaterials({ courseId, materialIds: [] }), error => error.code === 'no-materials')
    await assert.rejects(finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_taylor0001'] })), error => error.code === 'materials-known')
    await assert.rejects(finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_missing001'] })), error => error.code === 'not-found')
    // The endpoint keeps only material ids.
    const seen = []
    const routes = createRoutes({ courses: { addMaterials: request => { seen.push(request); return { id: 'job_x' } } } })
    routes['course/add-materials']({ courseId, materialIds: ['mat_taylor0001', '../x', 5], instruction: 'x' })
    assert.deepEqual(seen[0].materialIds, ['mat_taylor0001'])
    jobs.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// A course of 66 lessons, too many to write back in one answer.
const lessonOf = (unit, n) => ({ id: `les_u${unit}n${n}xxxx`, title: `第${unit}单元第${n}讲`, summary: '', objectives: ['说清它'], concepts: [{ id: `cpt_u${unit}n${n}xxxx`, name: `概念${unit}-${n}` }], estMinutes: 15, kind: 'lesson' })
const largeCourse = more => ({
  id: 'crs_large0001', title: '高中数学', summary: '高中数学全部内容。', emoji: '📐', level: 'beginner', language: 'zh-CN', goal: '学高中数学', status: 'ready', projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: null },
  units: [1, 2, 3].map(unit => ({ id: `unt_large00${unit}`, title: ['函数', '数列', '几何'][unit - 1], summary: '', objectives: [], lectures: [1, 2, 3].map(at => ({ id: `lec_u${unit}a${at}xxxx`, title: `第${at}章`, summary: '', lessons: Array.from({ length: at < 3 ? 8 : 6 }, (_, n) => lessonOf(unit, (at - 1) * 8 + n + 1)) })) })),
  ...more,
})

// Answers the plan of a change with `route`, and a unit with one more lesson.
function unitLlm(route) {
  const calls = []
  const answer = request => {
    calls.push(request)
    const { user } = request
    if (user.includes('unit by unit (units are numbered from 0)')) return JSON.stringify(route)
    if (/(Write out|Rewrite) unit/u.test(user)) {
      const current = /<current_unit>\n([\s\S]*?)\n<\/current_unit>/u.exec(user)
      return JSON.stringify({ lectures: [...(current ? JSON.parse(current[1]) : []), { title: '新资料', lessons: [{ title: '错位相减法', concepts: ['错位相减'], estMinutes: 20, depth: 'application', src: ['M1.2'] }] }] })
    }
    return '{}'
  }
  return { calls, supportsImages: () => false, complete: async request => answer(request), stream: async request => { const full = answer(request); request.onText?.(full); return full } }
}

async function withLarge(route, course, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-addlarge-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = unitLlm(route)
    const courses = createCourses({ store, llm, jobs })
    await store.writeJson(store.paths.course(course.id), course)
    const book = async (id, title, texts, outline) => {
      await store.writeJson(store.paths.material(id), { id, title, kind: 'pdf', chars: 100, createdAt: '2026-12-01T00:00:00.000Z', brief: { summary: `${title}的概要`, topics: [] }, ...(outline ? { outline } : {}) })
      await store.writeJson(store.paths.materialChunks(id), texts.map((text, index) => ({ id: `c${index + 1}`, text, page: index + 1 })))
    }
    await run({ store, llm, jobs, courses, courseId: course.id, book })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('materials join a large course unit by unit: only the units that take them up are written', async () => {
  const course = largeCourse()
  const route = { units: [{ index: 1, change: '加一讲错位相减法，用讲义第 2 页的例题', src: ['M1.2'] }], add: [], remove: [0] }
  await withLarge(route, course, async ({ llm, jobs, courses, courseId, book }) => {
    await book('mat_tricks0001', '数列求和技巧', ['公式法求和。', '错位相减法：等差乘等比。'], { source: 'bookmarks', entries: [{ title: '公式法', level: 1, page: 1, end: 1, first: 1, last: 1 }, { title: '错位相减', level: 1, page: 2, end: 2, first: 2, last: 2 }] })
    const { proposal } = await finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_tricks0001'], instruction: '放进数列' }))
    assert.equal(llm.calls.length, 2, 'one call to see where they go, one for the unit')
    const [plan, unit] = llm.calls.map(call => call.user)
    assert.match(plan, /<new_materials>[\s\S]*\[M1\.2\] 错位相减/u)
    assert.match(plan, /<material_passages>[\s\S]*等差乘等比/u)
    assert.match(plan, /<learner_request>\n放进数列/u)
    assert.match(plan, /1: 数列 —/u)
    assert.match(unit, /Rewrite unit 2, "数列"/u)
    assert.match(unit, /<change_request>\n加一讲错位相减法/u)
    assert.match(unit, /<new_material_passages>[\s\S]*等差乘等比/u)
    assert.match(unit, />>\s+- \[M1\.2\] 错位相减/u, 'what of its contents the unit covers')
    assert.deepEqual(proposal.materials, [{ id: 'mat_tricks0001', title: '数列求和技巧' }])
    assert.equal(proposal.blueprint.units.length, 3, 'adding materials takes no unit away')
    assert.deepEqual([proposal.blueprint.units[0], proposal.blueprint.units[2]], [course.units[0], course.units[2]])
    const { course: applied } = await courses.applyProposal({ courseId })
    assert.deepEqual(applied.materialIds, ['mat_tricks0001'])
    const lessons = applied.units[1].lectures.flatMap(lecture => lecture.lessons)
    assert.deepEqual([lessons.length, lessons[0].id, lessons.at(-1).title], [23, 'les_u2n1xxxx', '错位相减法'])
    assert.deepEqual(lessons.at(-1).sources.map(({ materialId, page }) => [materialId, page]), [['mat_tricks0001', 2]])
  })
})

test('a new material without contents reaches the unit as its text, and may take no unit at all', async () => {
  await withLarge({ units: [], add: [{ after: 2, title: '错题技巧', summary: '老师的技巧', points: ['验算'], lessons: 2 }] }, largeCourse(), async ({ llm, jobs, courses, courseId, book }) => {
    await book('mat_plain00001', '验算技巧', ['代回原式验算。'])
    const { proposal } = await finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_plain00001'] }))
    assert.doesNotMatch(llm.calls[0].user, /"src"/u, 'nothing to refer to')
    assert.match(llm.calls[1].user, /<new_material_passages>[\s\S]*代回原式验算/u)
    assert.deepEqual(proposal.blueprint.units.map(unit => unit.title), ['函数', '数列', '几何', '错题技巧'])
  })
  await withLarge({ units: [], add: [] }, largeCourse(), async ({ llm, jobs, courses, courseId, book }) => {
    await book('mat_plain00001', '验算技巧', ['代回原式验算。'])
    const { proposal } = await finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_plain00001'] }))
    assert.equal(llm.calls.length, 1)
    assert.equal(flattenLessons(proposal.blueprint).length, 66)
    assert.deepEqual((await courses.applyProposal({ courseId })).course.materialIds, ['mat_plain00001'], 'they are there for its lessons all the same')
  })
})

test('a course of several others keeps all of their materials, and has room for as many as a lesson can read', async () => {
  const ids = (name, count) => Array.from({ length: count }, (_, index) => `mat_${name}${String(index).padStart(4, '0')}`)
  const [first, second, third] = [ids('one', 12), ids('two', 28), ids('three', 1)]
  const parts = [{ courseId: 'crs_first00001', title: '函数课', level: '', language: 'zh-CN', summary: '', materialIds: first, units: ['unt_large001'] }, { courseId: 'crs_second0001', title: '数列和几何课', level: '', language: 'zh-CN', summary: '', materialIds: second, units: ['unt_large002', 'unt_large003'] }]
  const joined = largeCourse({ parts, materialIds: [...first, ...second] })
  await withLarge({ units: [{ index: 2, change: '讲深一点' }], add: [], remove: [] }, joined, async ({ store, llm, jobs, courses, courseId, book }) => {
    for (const id of [...first, ...second, ...third, 'mat_four00001', 'mat_five00001']) await book(id, `资料${id.slice(4)}`, ['正文。'], { source: 'bookmarks', entries: [{ title: `${id.slice(4)}的一章`, level: 1, page: 1, end: 1, first: 1, last: 1 }] })
    await finish(jobs, courses.revise({ courseId, instruction: '几何讲深一点' }))
    const unit = llm.calls[1].user
    assert.match(unit, /two0027的一章/u, 'the unit is written from its own course\'s books, though the course has 40')
    assert.equal((await courses.applyProposal({ courseId })).course.materialIds.length, 40, 'a change leaves the materials alone')
    // The fullest part has 28, so there is room for two more.
    await assert.rejects(finish(jobs, courses.addMaterials({ courseId, materialIds: [...third, 'mat_four00001', 'mat_five00001'] })), error => error.code === 'materials-too-many')
    await finish(jobs, courses.addMaterials({ courseId, materialIds: [...third, 'mat_four00001'] }))
    const { course } = await courses.applyProposal({ courseId })
    assert.deepEqual(course.materialIds.slice(-3), ['mat_two0027', 'mat_three0000', 'mat_four00001'])
    await assert.rejects(finish(jobs, courses.addMaterials({ courseId, materialIds: ['mat_five00001'] })), error => error.code === 'materials-full')
    assert.equal((await store.readJson(store.paths.course(courseId))).materialIds.length, 42)
  })
})
