import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { lessonAfter, lessonContext, normalizeBlueprint } from '../src/core/course-model.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons } from '../src/host/lessons.js'
import { lessonPrompt } from '../src/host/prompts.js'
import { createStore } from '../src/host/store.js'

// A board knows where its lesson sits in the course: what earlier lessons
// taught, what the next ones will, and what the learner said they know. So
// it neither takes for granted what was never taught nor teaches ahead.

const blueprint = {
  title: '数字电路',
  emoji: '🔌',
  summary: '从数制到组合逻辑。',
  level: 'beginner',
  units: [
    { title: '数制与编码', lectures: [{ title: '进位计数制', lessons: [{ title: '二进制', concepts: ['二进制', '位权'] }, { title: '补码', concepts: ['原码', '补码'] }] }] },
    { title: '逻辑代数', lectures: [{ title: '基本运算', lessons: [{ title: '与或非', concepts: ['与', '或', '非'] }, { title: '真值表', concepts: ['真值表'] }, { title: '逻辑函数化简', concepts: ['卡诺图'] }] }] },
    { title: '组合逻辑', lectures: [{ title: '常用器件', lessons: [{ title: '译码器', concepts: ['译码器'] }, { title: '数据选择器', concepts: ['数据选择器'] }] }] },
  ],
  projects: [],
}
const course = normalizeBlueprint(blueprint)
const lessons = course.units.flatMap(unit => unit.lectures.flatMap(lecture => lecture.lessons))
const lesson = title => lessons.find(entry => entry.title === title)

test('a lesson\'s context lists what came before by unit, and the next lessons', () => {
  const context = lessonContext(course, lesson('真值表').id)
  assert.equal(context.before, [
    'Unit 1: 数制与编码 — 二进制, 位权, 原码, 补码',
    'Unit 2: 逻辑代数, before this lesson:',
    '- 与或非 — 与, 或, 非',
  ].join('\n'))
  assert.equal(context.after, [
    '- 逻辑函数化简 — 卡诺图',
    '- 译码器 (Unit 3: 组合逻辑) — 译码器',
    '- 数据选择器 (Unit 3: 组合逻辑) — 数据选择器',
  ].join('\n'))

  const first = lessonContext(course, lessons[0].id)
  assert.equal(first.before, '', 'nothing came before the first lesson')
  assert.equal(first.after.split('\n').length, 3, 'three lessons ahead')
  assert.equal(lessonContext(course, lesson('数据选择器').id).after, '', 'nothing after the last lesson')
  assert.deepEqual(lessonContext(course, 'les_unknown123'), { before: '', after: '' })
})

test('a lesson put among learned ones knows that those after it are learned, and what really comes next', () => {
  const known = new Set(['补码', '与或非', '真值表', '译码器'].map(title => lesson(title).id))
  const context = lessonContext(course, lesson('二进制').id, { known })
  assert.equal(context.before, [
    'Learned already as well, though further on in the outline:',
    '- 补码 — 原码, 补码',
    'Unit 2: 逻辑代数 — 与, 或, 非, 真值表',
    'Unit 3: 组合逻辑 — 译码器',
  ].join('\n'))
  assert.equal(context.after, [
    '- 逻辑函数化简 (Unit 2: 逻辑代数) — 卡诺图',
    '- 数据选择器 (Unit 3: 组合逻辑) — 数据选择器',
  ].join('\n'))
  assert.match(lessonContext(course, lesson('真值表').id, { known }).before, /^- 与或非 — 与, 或, 非\nLearned already as well, though further on in the outline:\nUnit 3: 组合逻辑 — 译码器$/mu)
  const tight = lessonContext(course, lesson('二进制').id, { known, maxChars: context.before.length - 1 }).before
  assert.match(tight, /^Unit 3: 组合逻辑$/mu, 'too long, the furthest unit keeps only its title')
  assert.match(tight, /^Unit 2: 逻辑代数 — /mu)
})

test('after a lesson comes the next one still to be learned', () => {
  const progress = { lessons: { [lesson('补码').id]: { status: 'done' }, [lesson('与或非').id]: { status: 'learning' }, [lesson('数据选择器').id]: { status: 'done' } } }
  const after = (title, ...rest) => lessonAfter(course, lesson(title).id, ...rest)?.lesson.title ?? null
  assert.equal(after('二进制'), '补码', 'in the outline')
  assert.equal(after('二进制', progress), '与或非', 'one begun is still to be finished')
  assert.equal(after('译码器', progress), null, 'nothing further on is left')
  assert.equal(after('数据选择器', progress), null)
  assert.equal(lessonAfter(course, 'les_unknown123', progress), null)
})

test('a long context keeps the newest: old units lose their concepts first, then the oldest lines go', () => {
  const id = lesson('数据选择器').id
  const roomy = lessonContext(course, id, { maxChars: 100 }).before
  assert.match(roomy, /^Unit 1: 数制与编码$/mu, 'the oldest unit keeps only its title')
  assert.match(roomy, /^Unit 2: 逻辑代数 — 与, 或, 非, 真值表, 卡诺图$/mu)
  assert.ok(roomy.length <= 100)
  assert.equal(lessonContext(course, id, { maxChars: 60 }).before, '(3 earlier lines left out)\n- 译码器 — 译码器')
})

test('the board prompt is told what it may build on and what to leave for later', () => {
  const base = { course: { title: '数字电路', summary: '' }, unit: { title: '逻辑代数' }, lecture: { title: '基本运算' }, lesson: { title: '真值表', objectives: [], concepts: [], estMinutes: 15 }, language: 'zh-CN', learner: {} }
  const plain = lessonPrompt(base).user
  assert.doesNotMatch(plain, /taught_before|coming_next|learner_answers|Take nothing else for granted/u, 'no context, no rule about it')

  const grounded = lessonPrompt({ ...base, context: lessonContext(course, lesson('真值表').id), answers: '- 你学过哪些？：高中物理' }).user
  assert.match(grounded, /<taught_before>\nUnit 1: 数制与编码 — 二进制/u)
  assert.match(grounded, /<coming_next>\n- 逻辑函数化简 — 卡诺图/u)
  assert.match(grounded, /<learner_answers>\n- 你学过哪些？：高中物理\n<\/learner_answers>/u)
  assert.match(grounded, /Earlier lessons of this course taught what taught_before lists: build on it, and say so when you do\./u)
  assert.match(grounded, /Take nothing else for granted except what anyone at this course's level knows and what the learner said they know \(learner_answers\): when this lesson needs another idea, explain it briefly before you use it instead of assuming it\./u)
  assert.match(grounded, /Leave what coming_next lists to those lessons: at most say that it comes later\./u)

  const opening = lessonPrompt({ ...base, context: lessonContext(course, lessons[0].id) }).user
  assert.doesNotMatch(opening, /<taught_before>|build on it/u, 'the first lesson has nothing before it')
  assert.match(opening, /Take nothing else for granted except what anyone at this course's level knows: when/u)
})

// The course flow with a model that writes this course and a short board for
// every lesson, keeping every prompt it was given.
function courseLlm() {
  const prompts = []
  const answer = ({ user }) => {
    prompts.push(user)
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the course blueprint')) return JSON.stringify(blueprint)
    if (user.includes('Teach this lesson')) {
      return [
        { say: '我们开始。', ops: [{ t: 'title', text: '课' }] },
        { say: '先看一个例子。', ops: [{ t: 'p', text: '例子' }] },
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

test('a lesson\'s board is written knowing the course around it and the learner\'s answers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aha-context-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = courseLlm()
    const courses = createCourses({ store, llm, jobs })
    const service = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined } })
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '数字电路' }))
    await finish(jobs, courses.submitIntake({ courseId, answers: { q1: { choice: ['b'], other: '学过 C 语言' } } }))
    const { course: made } = await finish(jobs, courses.confirm({ courseId }))
    const second = made.units[0].lectures[0].lessons[1]
    const { job } = await service.prepare({ courseId, lessonId: second.id })
    await finish(jobs, job)
    const prompt = llm.lessonPrompts().at(-1)
    assert.match(prompt, /<taught_before>\nUnit 1: 数制与编码, before this lesson:\n- 二进制 — 二进制, 位权\n<\/taught_before>/u)
    assert.match(prompt, /<coming_next>\n- 与或非 \(Unit 2: 逻辑代数\) — 与, 或, 非\n/u)
    assert.match(prompt, /<learner_answers>\n- 基础？：学过；学过 C 语言\n<\/learner_answers>/u)
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
