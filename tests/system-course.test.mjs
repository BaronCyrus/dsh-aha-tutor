import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons } from '../src/core/course-model.js'
import { prerequisiteGaps } from '../src/core/syllabus.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons } from '../src/host/lessons.js'
import { createResearch } from '../src/host/research.js'
import { createStore } from '../src/host/store.js'

// A 系统课 from the questions to its first lesson: a skeleton the learner
// edits, units written out one by one (a stop keeps what is written), large
// courses changed unit by unit, and a lesson for an idea nothing taught.

const SKELETON = {
  title: '数字电子技术',
  emoji: '🔌',
  summary: '从数制到时序逻辑。',
  level: 'beginner',
  assumed: [{ name: '欧姆定律', detail: '电压电流电阻' }, { name: '二进制计数', detail: '逢二进一' }],
  units: [
    { title: '数制与编码', summary: '二进制和补码', points: ['二进制', '补码'], lessons: 3 },
    { title: '逻辑代数', summary: '逻辑运算和化简', points: ['与或非', '卡诺图'], lessons: 3 },
    { title: '组合逻辑', summary: '常用组合器件', points: ['译码器', '加法器'], lessons: 3 },
  ],
  projects: [{ title: '三人表决器', kind: 'design', brief: '用门电路做表决器', unitIndex: 2 }],
}

// A model for the whole flow, keeping every prompt it was given. fail(user)
// may throw to make one call fail.
function systemLlm({ fail = () => {} } = {}) {
  const calls = []
  const answer = request => {
    const { user } = request
    calls.push(request)
    fail(user)
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the skeleton of a complete, systematic course')) return JSON.stringify(SKELETON)
    if (user.includes('return the complete revised skeleton')) return JSON.stringify({ ...SKELETON, units: [...JSON.parse(/<current_skeleton>\n([\s\S]*?)\n<\/current_skeleton>/u.exec(user)[1]).units, { title: '时序逻辑', summary: '触发器', points: ['触发器'], lessons: 4 }] })
    const unit = /(Write out|Rewrite) unit (\d+), "([^"]+)"/u.exec(user)
    if (unit) {
      const title = unit[3]
      const kept = unit[1] === 'Rewrite' ? JSON.parse(/<current_unit>\n([\s\S]*?)\n<\/current_unit>/u.exec(user)[1]) : null
      if (kept) return JSON.stringify({ lectures: [...kept, { title: `${title}（补充）`, lessons: [{ title: `${title} 补充讲`, concepts: [`${title}补充`], estMinutes: 25 }] }] })
      return JSON.stringify({ lectures: [{ title: `${title} 上`, lessons: [
        { title: `${title} 第一讲`, concepts: [`${title}一`], requires: [], estMinutes: 25, depth: 'intuition' },
        { title: `${title} 第二讲`, concepts: [`${title}二`], requires: [`${title}一`], estMinutes: 25, depth: 'definition' },
      ] }, { title: `${title} 下`, lessons: [{ title: `${title} 第三讲`, concepts: [`${title}三`], requires: ['从没讲过的概念'], estMinutes: 25, depth: 'application' }] }] })
    }
    if (user.includes('Decide what this change does to the course, unit by unit')) return JSON.stringify({ units: [{ index: 1, change: '多加一讲练习' }], add: [{ after: 0, title: '数字系统概览', summary: '先看全貌', points: ['数字信号'], lessons: 2 }], remove: [] })
    if (user.includes('which nothing before it teaches')) return JSON.stringify({ title: '补：从没讲过的概念', summary: '补上', objectives: ['说清它'], concepts: ['基础'], estMinutes: 20, depth: 'definition' })
    if (user.includes('For EACH lesson write')) return '{"lessons":{}}'
    if (user.includes('Teach this lesson')) {
      return [
        { say: '我们开始。', ops: [{ t: 'title', text: '课' }] },
        { say: '看一个例子。', ops: [{ t: 'p', text: '例子' }] },
        { say: '总结一下。', ops: [{ t: 'note', tone: 'key', text: '要点' }] },
      ].map(line => JSON.stringify(line)).join('\n')
    }
    return '{}'
  }
  return {
    calls,
    prompts: needle => calls.filter(call => call.user.includes(needle)),
    supportsImages: () => false,
    async complete(request) { return answer(request) },
    async stream(request) {
      const full = answer(request)
      request.onText?.(full)
      return full
    },
  }
}

async function settle(jobs, started) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') return job
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('job timed out')
}

async function finish(jobs, started) {
  const job = await settle(jobs, started)
  if (job.status !== 'done') throw new Error(`job ${job.kind} ${job.status}: ${job.error?.message}`)
  return job.result
}

async function withSystem(options, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-system-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = systemLlm(options)
    const read = []
    const research = {
      run: async () => ({ queries: ['数字电路 教学大纲'], sources: [{ url: 'https://example.edu/a', title: '新闻', snippet: '' }, { url: 'https://example.edu/syllabus', title: '数字电子技术 教学大纲', snippet: '课程目录' }] }),
      pages: async ({ sources }) => {
        read.push(...sources.map(source => source.url))
        return [{ url: 'https://example.edu/syllabus', title: '数字电子技术 教学大纲', text: '第一章 数制与编码 第二章 逻辑代数' }]
      },
    }
    const courses = createCourses({ store, llm, jobs, research })
    const lessons = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined } })
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '系统学数字电路', web: true }))
    await run({ store, llm, jobs, courses, lessons, courseId, read })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('a 系统课 starts as a skeleton the learner edits, read against a syllabus', async () => {
  await withSystem({}, async ({ llm, jobs, courses, courseId, read }) => {
    const { course } = await finish(jobs, courses.submitIntake({ courseId, answers: {}, size: 'system', weeklyMinutes: 240, deadline: '2027-06-30' }))
    assert.equal(course.status, 'skeleton')
    assert.equal(course.scope, 'system')
    assert.deepEqual(course.skeleton.units.map(unit => [unit.title, unit.lessons]), [['数制与编码', 3], ['逻辑代数', 3], ['组合逻辑', 3]])
    assert.deepEqual(course.assumed.map(item => [item.name, item.known]), [['欧姆定律', true], ['二进制计数', true]])
    assert.deepEqual(course.units, [])
    assert.equal(course.projects[0].unitId, course.skeleton.units[2].id)
    assert.deepEqual(read, ['https://example.edu/a', 'https://example.edu/syllabus'], 'the pages are picked from what the research found')
    const [skeletonCall] = llm.prompts('Design the skeleton of a complete, systematic course')
    assert.match(skeletonCall.user, /第一章 数制与编码/u, 'the page read in full reaches the prompt')
    assert.match(skeletonCall.user, /about 240 minutes a week and wants to finish by 2027-06-30\. Do not cut the course to fit that/u)
    assert.equal(skeletonCall.whole, true)

    // The learner unticks what they do not know, and changes a count.
    const edited = { ...course, units: course.skeleton.units.map((unit, index) => (index === 1 ? { ...unit, lessons: 4 } : unit)), assumed: course.assumed.map(item => (item.name === '欧姆定律' ? { ...item, known: false } : item)) }
    const saved = (await courses.saveSkeleton({ courseId, skeleton: edited })).course
    assert.equal(saved.skeleton.units[1].lessons, 4)
    assert.equal(saved.assumed[0].known, false)
    assert.equal(saved.skeleton.units[1].id, course.skeleton.units[1].id, 'units keep their ids')

    // A change in words is proposed first, then applied.
    const revised = await finish(jobs, courses.reviseSkeleton({ courseId, instruction: '加一个时序逻辑单元' }))
    assert.deepEqual(revised.proposal.skeleton.units.map(unit => unit.title), ['数制与编码', '逻辑代数', '组合逻辑', '时序逻辑'])
    assert.equal((await courses.get({ courseId })).course.skeleton.units.length, 3, 'nothing changes before it is applied')
    const applied = (await courses.applyProposal({ courseId })).course
    assert.equal(applied.skeleton.units.length, 4)
    assert.equal(applied.assumed[0].known, false, 'what the learner unticked stays unticked')
  })
})

test('units are written out one by one, the 先修 unit first; a stop keeps what is written', async () => {
  let failOnce = true
  const fail = user => {
    if (failOnce && /Write out unit 3,/u.test(user)) {
      failOnce = false
      throw Object.assign(new Error('rate limited'), { code: 'llm-quota' })
    }
  }
  await withSystem({ fail }, async ({ llm, jobs, courses, courseId }) => {
    const { course } = await finish(jobs, courses.submitIntake({ courseId, answers: {}, size: 'system' }))
    await courses.saveSkeleton({ courseId, skeleton: { ...course, units: course.skeleton.units, assumed: course.assumed.map(item => (item.name === '欧姆定律' ? { ...item, known: false } : item)) } })

    const stopped = await settle(jobs, courses.expand({ courseId }))
    assert.equal(stopped.status, 'failed')
    let current = (await courses.get({ courseId })).course
    assert.equal(current.status, 'skeleton', 'not an outline until every unit is written')
    assert.equal(current.skeleton.units[0].prerequisite, true, 'the 先修 unit goes first')
    assert.deepEqual(current.skeleton.units[0].points, ['欧姆定律'])
    assert.equal(current.units.length, 2, 'the units written before the stop are kept (the fourth never started)')
    assert.ok(current.units.every(unit => current.skeleton.units.some(entry => entry.id === unit.id)))
    await assert.rejects(courses.saveSkeleton({ courseId, skeleton: { ...current, units: current.skeleton.units } }), error => error.code === 'skeleton-locked')

    const before = llm.prompts('Write out unit').length
    const { course: written } = await finish(jobs, courses.expand({ courseId }))
    assert.equal(llm.prompts('Write out unit').length - before, 2, 'the unit that failed and the one after it')
    assert.equal(llm.prompts('Write out unit 1,').length, 1, 'a unit already written is not written again')
    assert.equal(llm.prompts('Write out unit 2,').length, 1)
    assert.equal(written.status, 'blueprint')
    assert.deepEqual(written.units.map(unit => unit.id), written.skeleton.units.map(unit => unit.id), 'in the skeleton\'s order')
    assert.equal(written.units[0].prerequisite, true)
    assert.equal(flattenLessons(written).length, 12)

    // What each unit was told: what the learner knows, what came before, its cap.
    const third = llm.prompts('Write out unit 3,').at(-1).user
    assert.match(third, /<learner_knows>\n二进制计数\n<\/learner_knows>/u, 'only what is still ticked')
    assert.match(third, /never more than 5/u, 'three planned and room for two more')
    const first = llm.prompts('Write out unit 1,')[0].user
    assert.match(first, /This unit teaches what the learner said they do not know yet/u)
    // Lessons that build on what no lesson taught are flagged.
    assert.ok(Object.values(prerequisiteGaps(written)).flat().includes('从没讲过的概念'))
  })
})

test('a large course is changed unit by unit, and the rest is kept as it is', async () => {
  await withSystem({}, async ({ llm, jobs, courses, courseId }) => {
    await finish(jobs, courses.submitIntake({ courseId, answers: {}, size: 'system' }))
    const { course } = await finish(jobs, courses.expand({ courseId }))
    const asked = llm.calls.length
    const { proposal } = await finish(jobs, courses.revise({ courseId, instruction: '第二单元多加练习，开头加一个概览' }))
    const units = proposal.blueprint.units
    assert.deepEqual(units.map(unit => unit.title), ['数制与编码', '数字系统概览', '逻辑代数', '组合逻辑'])
    assert.deepEqual(units[0], course.units[0], 'an untouched unit is kept exactly')
    assert.deepEqual(units[3], course.units[2])
    const kept = course.units[1].lectures.flatMap(lecture => lecture.lessons).map(lesson => lesson.id)
    const now = units[2].lectures.flatMap(lecture => lecture.lessons).map(lesson => lesson.id)
    assert.deepEqual(now.slice(0, kept.length), kept, 'lessons kept keep their ids (and progress)')
    assert.equal(now.length, kept.length + 1)
    const concepts = unit => unit.lectures.flatMap(lecture => lecture.lessons).slice(0, kept.length).map(lesson => lesson.concepts)
    assert.deepEqual(concepts(units[2]), concepts(course.units[1]), 'and their concepts keep theirs, so what is mastered stays mastered')
    assert.equal(proposal.blueprint.scope, 'system')
    // One call to plan the change, one for each unit written: two units.
    assert.equal(llm.calls.length - asked, 3)
    assert.match(llm.prompts('Rewrite unit 3,')[0].user, /<change_request>\n多加一讲练习/u)
  })
})

test('补一讲 writes a lesson for the idea a lesson lacks, and a 系统课 lesson is taught more thoroughly', async () => {
  await withSystem({}, async ({ llm, jobs, courses, lessons, courseId }) => {
    await finish(jobs, courses.submitIntake({ courseId, answers: {}, size: 'system' }))
    const { course } = await finish(jobs, courses.expand({ courseId }))
    const gaps = prerequisiteGaps(course)
    const [lessonId, [idea]] = Object.entries(gaps)[0]
    const { lesson } = await finish(jobs, courses.bridgeLesson({ courseId, lessonId, idea }))
    assert.equal(lesson.concepts[0].name, idea, 'it teaches the idea by that name')
    assert.ok(!lesson.id.includes(lessonId))
    await assert.rejects(async () => courses.bridgeLesson({ courseId, lessonId, idea: '' }), error => error.code === 'invalid')

    await finish(jobs, courses.confirm({ courseId }))
    const first = course.units[0].lectures[0].lessons[0]
    const { job } = await lessons.prepare({ courseId, lessonId: first.id })
    await finish(jobs, job)
    const [board] = llm.prompts('Teach this lesson')
    assert.equal(board.effort, 'low', 'thought through first, at the lightest effort that thinks')
    assert.equal(board.maxTokens, 32000, 'room for a long board after thinking')
    assert.match(board.user, /teach it as thoroughly as a good textbook does/u)
    assert.match(board.user, /Teach this lesson in about 19 steps \(~25 minutes\)/u)
    assert.match(board.user, /<learner_knows>\n欧姆定律, 二进制计数\n<\/learner_knows>/u)
  })
})

test('the pages read in full for a 系统课 are syllabi and contents first', async () => {
  const fetched = []
  const fetchImpl = async url => {
    fetched.push(String(url))
    return new Response(`<html><head><title>页面</title></head><body><article><h1>标题</h1><p>${String(url)} 的正文内容，第一章、第二章。</p></article></body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  const research = createResearch({ getWeb: () => null, llm: {}, fetchImpl })
  const pages = await research.pages({
    sources: [
      { url: 'https://news.example.org/a', title: '数字电路新闻', snippet: '' },
      { url: 'https://uni.example.edu/b', title: '数字电子技术', snippet: '课程教学大纲与学时安排' },
      { url: 'https://book.example.com/c', title: 'Digital Design: Table of Contents', snippet: '' },
      { url: 'https://blog.example.net/d', title: '学习心得', snippet: '' },
    ],
  })
  assert.deepEqual(fetched, ['https://uni.example.edu/b', 'https://book.example.com/c', 'https://news.example.org/a'], 'three pages, syllabi and contents first')
  assert.equal(pages.length, 3)
  assert.match(pages[0].text, /第一章/u)
})
