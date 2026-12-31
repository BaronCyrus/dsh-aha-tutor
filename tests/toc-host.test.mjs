import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { contentsTree, entrySource } from '../src/core/contents.js'
import { tocCoverage } from '../src/core/coverage.js'
import { flattenLessons, LIMITS, normalizeBlueprint } from '../src/core/course-model.js'
import { skeletonDiff } from '../src/core/syllabus.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// 对照教材 on the host: sections the learner leaves out, a lesson written on
// one of the others, and all of them written at once as a proposal.

const BOOK = 'mat_book0001'
const COURSE = 'crs_stacks01'

// A book of 40 pages, one passage a page.
const LINES = [
  [1, '第1章 绪论', 1, 6],
  [2, '1.1 基本概念', 1, 3],
  [2, '1.2 算法分析', 4, 5],
  [2, '习题', 6, 6],
  [1, '第2章 线性表', 7, 20],
  [2, '2.1 顺序表', 7, 11],
  [2, '2.2 链表', 12, 19],
  [3, '2.2.1 单链表', 12, 15],
  [3, '2.2.2 循环链表', 16, 19],
  [2, '习题', 20, 20],
  [1, '第3章 栈和队列', 21, 40],
  [2, '3.1 栈', 21, 28],
  [2, '3.2 队列', 29, 36],
  [2, '3.3 栈与递归', 37, 39],
  [2, '习题', 40, 40],
]
const OUTLINE = { source: 'bookmarks', entries: LINES.map(([level, title, page, end]) => ({ level, title, page, end, first: page, last: end })) }
const { nodes } = contentsTree(OUTLINE)
const entry = title => nodes.find(node => node.title === title)
const on = title => entrySource(entry(title), BOOK)
const place = title => ({ materialId: BOOK, n: entry(title).n })
const MATERIAL = { id: BOOK, title: '数据结构', kind: 'pdf', pages: 40, chars: 40_000, outline: OUTLINE }
const CHUNKS = Array.from({ length: 40 }, (_, index) => ({ id: `c${index + 1}`, page: index + 1, text: `第 ${index + 1} 页的正文，讲到标记${index + 1}号。` }))

// 1.1, 1.2 and 2.2 are taught; 2.1 and all of chapter 3 are not.
const lesson = (title, ...sources) => ({ title, concepts: [title], estMinutes: 20, sources })
const stacksCourse = (units = [
  { title: '绪论', lectures: [{ title: '开篇', lessons: [lesson('基本概念', on('1.1 基本概念')), lesson('算法分析', on('1.2 算法分析'))] }] },
  { title: '线性表', lectures: [{ title: '链表', lessons: [lesson('单链表', on('2.2.1 单链表')), lesson('循环链表', on('2.2.2 循环链表'))] }] },
], extra = {}) => ({
  id: COURSE,
  ...normalizeBlueprint({ title: '数据结构', emoji: '🗂', summary: '从线性表到图。', units, projects: [{ title: '计算器', kind: 'code', brief: '写一个计算器' }] }, { language: 'zh-CN' }),
  status: 'ready',
  materialIds: [BOOK],
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
})

const answerOf = title => ({ title, summary: '讲清楚', objectives: ['说清它'], concepts: [title], requires: ['顺序存储'], estMinutes: 22, depth: 'definition' })
// The sections a prompt lists as missing: [{ ref, title }].
const missingIn = user => [.../<missing_sections>\n([\s\S]*?)\n<\/missing_sections>/u.exec(user)[1].matchAll(/^- \[(M\d+\.\d+)\] (.+?) \(p\./gmu)].map(([, ref, title]) => ({ ref, title }))
const unitIn = user => /Write out unit \d+, "([^"]+)"/u.exec(user)?.[1]

// A model that writes one lesson for every section it is asked for.
function sectionLlm({ reply = () => undefined } = {}) {
  const calls = []
  const answer = request => {
    const { user } = request
    calls.push(request)
    const given = reply(user, calls.length)
    if (given !== undefined) return typeof given === 'string' ? given : JSON.stringify(given)
    if (user.includes('Write the one lesson that does')) return JSON.stringify(answerOf('顺序表的插入和删除'))
    if (user.includes('Write the lessons that do')) return JSON.stringify({ lessons: missingIn(user).map(({ ref, title }) => ({ ...answerOf(`讲 ${title}`), src: [ref] })) })
    if (unitIn(user)) {
      const marked = [...user.matchAll(/^\s*>>\s+- \[(M\d+\.\d+)\] (\d\.\d) (.+?) \(p\./gmu)]
      const lessons = marked.map(([, ref, number, title]) => ({ ...answerOf(`${number} ${title}`), src: [ref] }))
      return JSON.stringify({ lectures: [{ title: unitIn(user), lessons: lessons.length ? lessons : [answerOf(unitIn(user))] }] })
    }
    return '{}'
  }
  return {
    calls,
    prompts: needle => calls.map(call => call.user).filter(user => user.includes(needle)),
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
  if (job.status !== 'done') throw Object.assign(new Error(`${job.status}: ${job.error?.message}`), { code: job.error?.code })
  return job.result
}

async function withCourse({ course = stacksCourse(), material = MATERIAL, chunks = CHUNKS, ...options }, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-toc-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    const llm = sectionLlm(options)
    const courses = createCourses({ store, llm, jobs })
    await store.writeJson(store.paths.material(BOOK), material)
    await store.writeJson(store.paths.materialChunks(BOOK), chunks)
    await store.writeJson(store.paths.course(COURSE), course)
    const stored = () => store.readJson(store.paths.course(COURSE))
    const missing = value => tocCoverage(value, [material])[0].sections.filter(section => !section.lessons.length && !section.skipped).map(section => section.title)
    await run({ store, llm, jobs, courses, stored, missing })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

const outlineOf = units => units.map(unit => [unit.title, ...unit.lectures.flatMap(lecture => lecture.lessons.map(item => item.title))])

test('the browser gets the contents of the course\'s materials, without a model', async () => {
  await withCourse({}, async ({ store, llm, courses }) => {
    assert.deepEqual(await courses.toc.contents({ courseId: COURSE }), { materials: [{ id: BOOK, title: '数据结构', outline: OUTLINE }] })
    // One without contents, or removed from the library, has nothing to compare.
    await store.writeJson(store.paths.course(COURSE), stacksCourse(undefined, { materialIds: [BOOK, 'mat_gone0001', 'mat_notes001'] }))
    await store.writeJson(store.paths.material('mat_notes001'), { id: 'mat_notes001', title: '笔记' })
    assert.deepEqual((await courses.toc.contents({ courseId: COURSE })).materials.map(item => item.id), [BOOK])
    assert.equal(llm.calls.length, 0)
  })
})

test('这节不讲 is kept with the course and can be taken back', async () => {
  await withCourse({}, async ({ courses, stored, missing }) => {
    assert.deepEqual(missing(await stored()), ['2.1 顺序表', '3.1 栈', '3.2 队列', '3.3 栈与递归'])
    const { tocSkips } = await courses.toc.skip({ courseId: COURSE, sections: [place('3.2 队列'), place('3.3 栈与递归')], skipped: true })
    assert.deepEqual(tocSkips, [{ ...place('3.2 队列'), title: '3.2 队列' }, { ...place('3.3 栈与递归'), title: '3.3 栈与递归' }])
    assert.deepEqual(missing(await stored()), ['2.1 顺序表', '3.1 栈'])
    // Asked twice, it is kept once; edits to the outline keep it.
    await courses.toc.skip({ courseId: COURSE, sections: [place('3.2 队列')], skipped: true })
    const saved = (await courses.saveBlueprint({ courseId: COURSE, blueprint: { ...await stored(), title: '数据结构（上）' } })).course
    assert.equal(saved.tocSkips.length, 2)
    await courses.toc.skip({ courseId: COURSE, sections: [place('3.2 队列')], skipped: false })
    assert.deepEqual(missing(await stored()), ['2.1 顺序表', '3.1 栈', '3.2 队列'])
    await assert.rejects(courses.toc.skip({ courseId: COURSE, sections: [{ materialId: BOOK, n: 99 }], skipped: true }), error => error.code === 'not-found')
  })
})

test('补一讲 writes a lesson from the section\'s own text, bound to its pages, and saves nothing', async () => {
  const reply = user => (user.includes('Write the one lesson that does') ? { ...answerOf('顺序表'), summary: '见第 8 页，也见第 33 页。', src: ['M1.12'] } : undefined)
  await withCourse({ reply }, async ({ llm, jobs, courses, stored }) => {
    const before = await stored()
    const { lesson: written } = await finish(jobs, courses.toc.lesson({ courseId: COURSE, ...place('2.1 顺序表') }))
    assert.equal(written.title, '顺序表')
    assert.deepEqual(written.sources, [on('2.1 顺序表')], 'on the section asked for, whatever the model names')
    assert.match(written.summary, /第 8 页/u)
    assert.doesNotMatch(written.summary, /33/u, 'a page it was not given is taken out')
    assert.deepEqual(written.requires, ['顺序存储'])
    assert.deepEqual(await stored(), before)

    const [{ user, purpose }] = llm.calls
    assert.equal(purpose, 'teach')
    assert.match(user, /<section>\n2\.1 顺序表 \(p\.7–11\), in "第2章 线性表" of "数据结构"\n<\/section>/u)
    assert.match(user, /<position>\nUnit 2: 线性表\nLecture: 链表\nRight before the lesson: 单链表\n<\/position>/u, '2.1 goes before 2.2')
    assert.match(user, /<taught_before>\nUnit 1: 绪论 — 基本概念, 算法分析\n<\/taught_before>/u)
    assert.match(user, /<coming_up>\n- 单链表 — 单链表\n- 循环链表 — 循环链表\n<\/coming_up>/u)
    assert.match(user, /标记7号[\s\S]*标记11号/u)
    assert.doesNotMatch(user, /标记12号/u, 'only the section\'s own pages')
    await assert.rejects(finish(jobs, courses.toc.lesson({ courseId: COURSE, materialId: BOOK, n: 99 })), error => error.code === 'not-found')
  })
})

test('补一讲 several times before saving: the teacher sees the lessons added so far', async () => {
  await withCourse({}, async ({ llm, jobs, courses, stored }) => {
    const before = await stored()
    const draft = [...before.units, { title: '栈和队列', objectives: [], lectures: [{ title: '栈', lessons: [lesson('栈的实现', on('3.1 栈'))] }] }]
    await finish(jobs, courses.toc.lesson({ courseId: COURSE, ...place('3.2 队列'), units: draft }))
    assert.match(llm.calls[0].user, /<position>\nUnit 3: 栈和队列\nLecture: 栈\nRight after the lesson: 栈的实现\n<\/position>/u)
    assert.match(llm.calls[0].user, /<taught_before>\nUnit 1: 绪论 — 基本概念, 算法分析\nUnit 2: 线性表 — 单链表, 循环链表\n- 栈的实现 — 栈的实现\n<\/taught_before>/u)
    assert.deepEqual(await stored(), before)
  })
})

test('全部补上 proposes a unit for a chapter nothing teaches and lessons for the rest, and keeps what there is', async () => {
  await withCourse({ course: stacksCourse(undefined, { scope: 'system', assumed: [{ id: 'asm_basics1', name: 'C 语言', detail: '指针', known: true }], tocSkips: [{ ...place('3.3 栈与递归'), title: '3.3 栈与递归' }] }) }, async ({ llm, jobs, courses, stored, missing }) => {
    const course = await stored()
    const { proposal } = await finish(jobs, courses.toc.fill({ courseId: COURSE }))
    assert.deepEqual(outlineOf(proposal.blueprint.units), [
      ['绪论', '基本概念', '算法分析'],
      ['线性表', '讲 2.1 顺序表', '单链表', '循环链表'],
      ['栈和队列', '3.1 栈', '3.2 队列'],
    ])
    assert.deepEqual(proposal.toc, { filled: 3, left: 0 })
    assert.deepEqual(await stored(), course, 'nothing changes before it is applied')
    assert.deepEqual(proposal.blueprint.units[0], course.units[0])
    assert.deepEqual(proposal.blueprint.units[1].lectures[0].lessons.slice(1), course.units[1].lectures[0].lessons, 'lessons keep their ids')
    assert.deepEqual(proposal.blueprint.units[1].lectures[0].lessons[0].sources, [on('2.1 顺序表')])
    assert.equal(proposal.blueprint.projects[0].unitId, course.projects[0].unitId)
    assert.deepEqual([proposal.blueprint.scope, proposal.blueprint.assumed[0].name], ['system', 'C 语言'])

    // One call a task: the lessons of the 线性表 unit, and the new unit.
    assert.equal(llm.calls.length, 2)
    const [group] = llm.prompts('Write the lessons that do')
    assert.match(group, /<missing_sections>\n- \[M1\.6\] 2\.1 顺序表 \(p\.7–11\) — goes right before the lesson "单链表"\n<\/missing_sections>/u)
    assert.match(group, /<written_so_far>\nUnit 1: 绪论\n- 基本概念 — 基本概念/u)
    assert.match(group, /<current_unit>\nUnit 2: 线性表\nLecture: 链表\n- 单链表 — 单链表/u)
    const [chapter] = llm.prompts('Write out unit')
    assert.match(chapter, /Write out unit 3, "栈和队列"/u)
    assert.match(chapter, /Teach every key point of this unit: 栈, 队列\./u, 'without the section the learner left out')
    assert.match(chapter, /^\s*>>\s+- \[M1\.12\] 3\.1 栈 \(p\.21–28\)$/mu)
    assert.doesNotMatch(chapter, />>\s+- \[M1\.14\]/u)

    const applied = (await courses.applyProposal({ courseId: COURSE })).course
    assert.deepEqual(missing(applied), [])
    assert.equal(applied.tocSkips.length, 1)
    assert.equal(applied.status, 'ready')
    await assert.rejects(finish(jobs, courses.toc.fill({ courseId: COURSE })), error => error.code === 'toc-complete')
  })
})

test('every one of many sections written together is read, however many they are', async () => {
  // Eight sections of two pages, 2,000 characters each; the last line matters.
  const sections = Array.from({ length: 8 }, (_, index) => ({ level: 2, title: `1.${index + 1} 主题${index + 1}`, page: index * 2 + 1, end: index * 2 + 2, first: index * 2 + 1, last: index * 2 + 2 }))
  const outline = { source: 'bookmarks', entries: [{ level: 1, title: '第1章 全部', page: 1, end: 16, first: 1, last: 16 }, ...sections] }
  const chunks = Array.from({ length: 16 }, (_, index) => ({ id: `c${index + 1}`, page: index + 1, text: `${'正文'.repeat(490)}\n第${index + 1}页的结论` }))
  const course = stacksCourse([{ title: '全部', lectures: [{ title: '全部', lessons: [lesson('主题1', entrySource(contentsTree(outline).nodes[1], BOOK))] }] }])
  // Up to three sections a lesson.
  const reply = user => ({ lessons: [0, 3, 6].map(at => ({ ...answerOf(`主题${at + 2}`), src: missingIn(user).slice(at, at + 3).map(({ ref }) => ref) })) })
  await withCourse({ course, reply, material: { ...MATERIAL, outline }, chunks }, async ({ llm, jobs, courses }) => {
    const { proposal } = await finish(jobs, courses.toc.fill({ courseId: COURSE }))
    assert.deepEqual(proposal.toc, { filled: 7, left: 0 })
    assert.equal(llm.calls.length, 1)
    for (let page = 3; page <= 16; page += 1) assert.ok(llm.calls[0].user.includes(`第${page}页的结论`), `page ${page}`)
  })
})

test('全部补上 can be asked for some sections only', async () => {
  await withCourse({}, async ({ llm, jobs, courses }) => {
    const { proposal } = await finish(jobs, courses.toc.fill({ courseId: COURSE, sections: [place('2.1 顺序表')] }))
    assert.deepEqual(outlineOf(proposal.blueprint.units).map(unit => unit[0]), ['绪论', '线性表'])
    assert.deepEqual(proposal.toc, { filled: 1, left: 0 })
    assert.equal(llm.calls.length, 1)
  })
})

test('a section the model forgets is asked for once more, and what is still left is said', async () => {
  const units = [{ title: '数据结构', lectures: [{ title: '全部', lessons: [lesson('基本概念', on('1.1 基本概念')), lesson('单链表', on('2.2.1 单链表')), lesson('栈', on('3.1 栈'))] }] }]
  // Every answer leaves 3.3 out, and one lesson names a section that is taught already.
  const reply = user => (user.includes('Write the lessons that do') ? { lessons: [...missingIn(user).filter(({ title }) => !title.startsWith('3.3')).map(({ ref, title }) => ({ ...answerOf(title), src: [ref] })), { ...answerOf('又讲栈'), src: ['M1.12'] }] } : undefined)
  await withCourse({ course: stacksCourse(units, { scope: 'system' }), reply }, async ({ llm, jobs, courses }) => {
    const { proposal } = await finish(jobs, courses.toc.fill({ courseId: COURSE }))
    assert.equal(llm.calls.length, 2)
    assert.match(llm.calls[1].user, /Problem: These sections are in no lesson's "src": \[M1\.14\] 3\.3 栈与递归\./u)
    assert.deepEqual(outlineOf(proposal.blueprint.units), [['数据结构', '基本概念', '1.2 算法分析', '2.1 顺序表', '单链表', '2.2.2 循环链表', '栈', '3.2 队列']], 'each in its place in the book')
    assert.deepEqual(proposal.toc, { filled: 4, left: 1 })
  })
})

test('what one failed answer costs is left for another try; with no quota left, nothing more is asked', async () => {
  // The new unit comes back unusable twice; the lessons are proposed anyway.
  const unusable = user => (unitIn(user) ? { lectures: [] } : undefined)
  await withCourse({ reply: unusable }, async ({ jobs, courses }) => {
    const { proposal } = await finish(jobs, courses.toc.fill({ courseId: COURSE }))
    assert.deepEqual(proposal.toc, { filled: 1, left: 3, error: 'bad-output' })
    assert.deepEqual(outlineOf(proposal.blueprint.units).map(unit => unit[0]), ['绪论', '线性表'], 'no empty unit')
  })
  const broke = () => { throw Object.assign(new Error('no quota'), { name: 'TutorError', code: 'llm-quota' }) }
  await withCourse({ reply: broke }, async ({ store, jobs, courses }) => {
    await assert.rejects(finish(jobs, courses.toc.fill({ courseId: COURSE })), error => error.code === 'llm-quota')
    assert.equal(await store.readJson(store.paths.proposal(COURSE)), null)
  })
})

test('a course without room for what is missing says so before asking the model', async () => {
  const full = Array.from({ length: 7 }, (_, index) => ({ title: `单元${index}`, lectures: Array.from({ length: index === 6 ? 2 : 8 }, (_, at) => ({ title: `第${at}章`, lessons: Array.from({ length: index === 6 && at > 0 ? 7 : 8 }, () => lesson('基本概念', on('1.1 基本概念'))) })) }))
  const course = stacksCourse(full)
  assert.ok(LIMITS.lessons - flattenLessons(course).length < 12, `${flattenLessons(course).length} lessons`)
  await withCourse({ course }, async ({ llm, jobs, courses }) => {
    await assert.rejects(finish(jobs, courses.toc.fill({ courseId: COURSE })), error => error.code === 'outline-too-big')
    assert.equal(llm.calls.length, 0)
  })
})

test('the endpoints check what the browser sends', async () => {
  await withCourse({}, async ({ llm, jobs, courses }) => {
    const routes = createRoutes({ courses, jobs })
    assert.equal((await routes['course/toc']({ courseId: COURSE })).materials.length, 1)
    assert.deepEqual((await routes['course/toc-skip']({ courseId: COURSE, sections: [{ ...place('3.2 队列'), title: '别的', extra: 1 }], skipped: true })).tocSkips, [{ ...place('3.2 队列'), title: '3.2 队列' }])
    const { job } = routes['course/toc-lesson']({ courseId: COURSE, ...place('2.1 顺序表') })
    assert.equal((await finish(jobs, job)).lesson.sources[0].title, '2.1 顺序表')
    const draft = [{ title: '只有一单元', lectures: [{ title: '开篇', lessons: [lesson('基本概念', on('1.1 基本概念'))] }] }]
    await finish(jobs, routes['course/toc-lesson']({ courseId: COURSE, ...place('2.1 顺序表'), units: draft }).job)
    assert.match(llm.calls.at(-1).user, /Unit 1: 只有一单元/u)
    const some = routes['course/toc-fill']({ courseId: COURSE, sections: [place('2.1 顺序表')] })
    assert.equal((await finish(jobs, some.job)).proposal.toc.filled, 1)
    for (const payload of [{ sections: [] }, { sections: [{ materialId: '../x', n: 1 }] }, { sections: [{ materialId: BOOK, n: 0 }] }, { sections: [{ materialId: BOOK, n: '3' }] }]) {
      assert.throws(() => routes['course/toc-fill']({ courseId: COURSE, ...payload }), error => error.code === 'invalid')
    }
  })
})

// ── a 系统课 designed from the contents ─────────────────────────────────────

const SKELETON = {
  title: '数据结构',
  summary: '从线性表到图。',
  units: [
    { title: '绪论', summary: '概念和分析', points: ['算法'], lessons: 2, src: ['M1.1'] },
    { title: '线性表', summary: '两种存储', points: ['顺序表', '链表'], lessons: 4, src: ['M1.5'] },
    { title: '编程准备', summary: '指针', points: ['指针'], lessons: 2, src: [] },
  ],
  projects: [],
}
const shownSkeleton = user => JSON.parse(/<current_skeleton>\n([\s\S]*?)\n<\/current_skeleton>/u.exec(user)[1])

test("a 系统课's units name the chapters they cover, and each is written from their whole contents", async () => {
  const reply = user => {
    if (user.includes('multiple-choice questions whose answers')) return { questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] }
    if (user.includes('Design the skeleton of a complete, systematic course')) return SKELETON
    if (user.includes('return the complete revised skeleton')) {
      // Keeps the units without naming their entries again, but for the one it changes.
      const units = shownSkeleton(user).units.map(({ src, ...unit }) => (unit.title === '绪论' ? { ...unit, src: ['M1.2'] } : unit))
      return { ...SKELETON, units: [...units, { title: '栈和队列', points: ['栈'], lessons: 4, src: ['M1.12', 'M1.13', 'M1.99'] }] }
    }
    return undefined
  }
  await withCourse({ reply }, async ({ llm, jobs, courses, missing }) => {
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '系统学数据结构', materialIds: [BOOK] }))
    const { course } = await finish(jobs, courses.submitIntake({ courseId, answers: {}, size: 'system' }))
    assert.deepEqual(course.skeleton.units.map(unit => unit.sources), [[on('第1章 绪论')], [on('第2章 线性表')], undefined])
    const [design] = llm.prompts('Design the skeleton of a complete, systematic course')
    assert.match(design, /- \[M1\.5\] 第2章 线性表 \(p\.7–20\)/u)
    assert.match(design, /"src" on each unit: the bracketed references/u)
    assert.match(design, /"lessons":8,"src":\["M1\.3"\]\}/u)
    assert.deepEqual((await courses.toc.contents({ courseId })).materials.map(item => item.id), [BOOK], 'for the chapters no unit is on')

    // The learner's edits keep what the units cover; a change in words may name others.
    const edited = (await courses.saveSkeleton({ courseId, skeleton: { ...course, units: course.skeleton.units.map((unit, index) => (index ? unit : { ...unit, lessons: 3 })) } })).course
    assert.deepEqual(edited.skeleton.units[0].sources, [on('第1章 绪论')])
    const { proposal } = await finish(jobs, courses.reviseSkeleton({ courseId, instruction: '加上栈和队列' }))
    const [change] = llm.prompts('return the complete revised skeleton')
    assert.deepEqual(shownSkeleton(change).units.map(unit => unit.src), [['M1.1'], ['M1.5'], []], 'named by reference')
    assert.doesNotMatch(change, /"materialId"/u)
    assert.match(change, /<materials>[\s\S]*- \[M1\.12\] 3\.1 栈 \(p\.21–28\)/u)
    assert.deepEqual(proposal.skeleton.units.map(unit => unit.sources), [[on('1.1 基本概念')], [on('第2章 线性表')], undefined, [on('3.1 栈'), on('3.2 队列')]])
    const diff = skeletonDiff({ units: edited.skeleton.units, assumed: [] }, proposal.skeleton)
    assert.deepEqual([diff.changed, diff.added.length], [['绪论'], 1], 'a unit on other sections is a change')
    await courses.applyProposal({ courseId })

    const { course: written } = await finish(jobs, courses.expand({ courseId }))
    const [lists] = llm.prompts('Write out unit 2, "线性表"')
    const marked = [...lists.matchAll(/^\s*>>\s+- \[M1\.\d+\] (.+?) \(p\./gmu)].map(match => match[1])
    assert.deepEqual(marked, ['第2章 线性表', '2.1 顺序表', '2.2 链表', '2.2.1 单链表', '2.2.2 循环链表'], 'every level, without the exercises')
    assert.match(lists, /^\s+- \[M1\.10\] 习题/mu)
    assert.match(lists, /Teach every one of them, in their order/u)
    assert.deepEqual(lists.match(/at most \d+, in reading order/gu), ['at most 3, in reading order'], 'a 系统课 goes deeper in each lesson')
    const [plain] = llm.prompts('Write out unit 3, "编程准备"')
    assert.doesNotMatch(plain, /entries marked >>/u, 'a unit on no part of the book')
    assert.match(plain, /- \[M1\.5\] 第2章 线性表/u)

    // What the units were not given is found by the check: 1.2, and 3.3.
    assert.deepEqual(missing(written).filter(title => !title.startsWith('2')), ['1.2 算法分析', '3.3 栈与递归'])
  })
})

test('changing a large course marks what the unit covers, and new units may name theirs', async () => {
  const reply = user => {
    if (user.includes('Decide what this change does to the course, unit by unit')) return { units: [{ index: 1, change: '多讲一讲' }], add: [{ after: 1, title: '栈和队列', points: ['栈'], lessons: 2, src: ['M1.11'] }] }
    if (user.includes('Rewrite unit 2')) return { lectures: JSON.parse(/<current_unit>\n([\s\S]*?)\n<\/current_unit>/u.exec(user)[1]) }
    return undefined
  }
  await withCourse({ course: stacksCourse(undefined, { scope: 'system' }), reply }, async ({ llm, jobs, courses, stored }) => {
    const { proposal } = await finish(jobs, courses.revise({ courseId: COURSE, instruction: '链表多讲一点，再加一个栈和队列的单元' }))
    assert.deepEqual(proposal.blueprint.units.map(unit => unit.title), ['绪论', '线性表', '栈和队列'])
    assert.deepEqual(proposal.blueprint.units[1].lectures[0].lessons, (await stored()).units[1].lectures[0].lessons, 'lessons kept keep their pages')
    assert.match(llm.prompts('Decide what this change does')[0], /<materials>[\s\S]*\[M1\.11\] 第3章 栈和队列/u)
    // The unit names no chapter of its own: its lessons tell which it is on.
    const [rewrite] = llm.prompts('Rewrite unit 2')
    assert.match(rewrite, /^\s*>>\s+- \[M1\.6\] 2\.1 顺序表/mu)
    assert.match(rewrite, /The contents entries marked >> are this unit's part of the materials\./u)
    assert.doesNotMatch(rewrite, /Teach every one of them/u, 'only the change it was asked for')
    const [added] = llm.prompts('Write out unit 3, "栈和队列"')
    assert.match(added, /^\s*>>\s+- \[M1\.14\] 3\.3 栈与递归/mu)
  })
})
