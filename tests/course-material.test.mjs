import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { courseMaterialId, courseOfMaterial, taughtLessons } from '../src/core/course-material.js'
import { newId } from '../src/core/ids.js'
import { boundChunks, normalizeSource } from '../src/core/lesson-sources.js'
import { placeOf } from '../src/core/pages.js'
import { designFrom, materialMeta, materialPassages, materialsSummary, readMaterials } from '../src/host/context.js'
import { createCourses } from '../src/host/courses.js'
import { createExams } from '../src/host/exams.js'
import { createJobs } from '../src/host/jobs.js'
import { createLessons } from '../src/host/lessons.js'
import { createOriginals } from '../src/host/originals.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })
async function finish(jobs, started) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
      return job.result
    }
    await wait(2)
  }
  throw new Error('job timed out')
}

const lesson = (id, title, concept) => ({ id, title, summary: '', objectives: [], concepts: [{ id: `cpt_${id.slice(4)}`, name: concept }], estMinutes: 15, kind: 'lesson' })
const OLD = {
  id: 'crs_methods001',
  title: '历史选择题技巧',
  emoji: '🏛️',
  summary: '怎样做历史选择题。',
  goal: '学会做历史选择题',
  status: 'ready',
  language: 'zh-CN',
  filing: { subject: 'history' },
  units: [
    { id: 'unt_errors01', title: '错误类型', summary: '', objectives: [], lectures: [{ id: 'lec_errors01', title: '先看错在哪', lessons: [lesson('les_time0001', '时间限定法', '时间限定'), lesson('les_scope001', '范围限定法', '范围限定'), lesson('les_partial1', '片面结论', '片面结论')] }] },
    { id: 'unt_essays01', title: '大题规范', summary: '', objectives: [], lectures: [{ id: 'lec_essays01', title: '赋分术语', lessons: [lesson('les_score001', '踩点给分', '赋分术语')] }] },
  ],
  projects: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}
const board = (title, say) => ({ title, pagesChecked: true, steps: [
  { id: 's1', say, ops: [{ id: 'o1', t: 'title', text: title }, { id: 'o2', t: 'list', items: ['圈出时间词', '排除超出时间的选项'] }] },
  { id: 's2', say: '见课本第12页的例题。', ops: [{ id: 'o3', t: 'math', tex: 'a^2' }], check: { kind: 'choice', prompt: '考考你', options: [], answer: 'a' } },
] })

async function setup(t, answer = () => '{}') {
  const root = await mkdtemp(join(tmpdir(), 'aha-course-material-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const reply = async request => { calls.push(request); const said = await answer(request); return typeof said === 'string' ? said : JSON.stringify(said) }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const courses = createCourses({ store, llm, jobs })
  t.after(async () => { jobs.dispose(); await rm(root, { recursive: true, force: true }) })
  await store.writeJson(store.paths.course(OLD.id), OLD)
  const teach = async (lessonId, title, say, status = 'done') => {
    await store.writeJson(store.paths.board(OLD.id, lessonId), board(title, say))
    await store.updateJson(store.paths.progress(OLD.id), null, progress => ({ ...progress, courseId: OLD.id, lessons: { ...progress?.lessons, ...(status ? { [lessonId]: { status, stepIndex: 2 } } : {}) } }))
  }
  return { store, jobs, calls, llm, courses, teach }
}
const ID = courseMaterialId(OLD.id)

test('a course has one id as a material, which no other material can have', () => {
  assert.equal(ID, 'mat_crsmethods001')
  assert.equal(courseOfMaterial(ID), OLD.id)
  for (const other of [newId('mat'), 'mat_abcdef01', 'crs_methods001', '', null]) assert.equal(courseOfMaterial(other), null, String(other))
})

test('it holds the lessons the learner has begun; those of an imported course came with it', () => {
  const progress = { lessons: { les_time0001: { status: 'done' }, les_scope001: { status: 'learning' }, les_score001: { status: 'learning' } } }
  const written = ['les_time0001', 'les_scope001', 'les_partial1']
  const taught = course => taughtLessons(course, progress, written).map(row => row.lesson.id)
  assert.deepEqual(taught(OLD), ['les_time0001', 'les_scope001'], 'not the one only prepared, nor the one without a board')
  assert.deepEqual(taught({ ...OLD, origin: { kind: 'pack' } }), written)
  assert.deepEqual(taughtLessons(OLD, null, written), [])
  const joined = { ...OLD, parts: [{ courseId: 'crs_packed001', brought: true, materialIds: [], units: ['unt_errors01'] }] }
  assert.deepEqual(taught(joined), written, 'also once it was joined with others')
})

test('what it says is what the teacher taught, without the pages of its own books and the learner\'s work', async t => {
  const { store, teach } = await setup(t)
  await teach('les_time0001', '时间限定法', '做题先看时间。')
  await store.writeJson(store.paths.asides(OLD.id, 'les_time0001'), { items: [{ question: '我没听懂' }] })
  await store.writeJson(store.paths.mistakes(OLD.id), { items: [{ item: { prompt: '我做错的题' } }] })
  const [{ meta, chunks }] = await readMaterials(store, [ID])
  assert.deepEqual([meta.kind, meta.title, meta.taught, meta.total, meta.filing], ['course', '历史选择题技巧', 1, 4, { subject: 'history' }])
  assert.deepEqual(chunks.map(chunk => [chunk.id, chunk.section]), [['c1', '时间限定法']])
  assert.equal(chunks[0].text, '时间限定法\n• 圈出时间词\n• 排除超出时间的选项\n做题先看时间。\n\n$a^2$\n见课本的例题。')
  assert.deepEqual(meta.outline.entries, [
    { title: '错误类型', level: 1, key: 'unt_errors01', first: 1, last: 1, note: '1 of its 3 lessons taught so far' },
    { title: '先看错在哪', level: 2, key: 'lec_errors01', first: 1, last: 1 },
    { title: '时间限定法', level: 3, key: 'les_time0001', first: 1, last: 1 },
    { title: '大题规范', level: 1, key: 'unt_essays01', note: 'not taught yet' },
  ])
  assert.deepEqual([(await materialMeta(store, ID)).title, (await materialMeta(store, ID)).taught], ['历史选择题技巧', 1])
  // Deleted, or not a course to take yet: nothing, like any material that is gone.
  await store.writeJson(store.paths.course('crs_draft00001'), { id: 'crs_draft00001', status: 'intake', goal: 'x' })
  assert.deepEqual(await readMaterials(store, [courseMaterialId('crs_missing001'), courseMaterialId('crs_draft00001')]), [])
})

test('prompts say what such a course is, and that it is known ground', async t => {
  const { store, teach } = await setup(t)
  await teach('les_time0001', '时间限定法', '做题先看时间。')
  await store.writeJson(store.paths.material('mat_book0001'), { id: 'mat_book0001', title: '必修上册', kind: 'pdf', pages: 2, outline: { source: 'bookmarks', entries: [{ title: '分封制', level: 1, page: 1, end: 1, first: 1, last: 1 }, { title: '郡县制', level: 1, page: 2, end: 2, first: 2, last: 2 }] } })
  await store.writeJson(store.paths.materialChunks('mat_book0001'), [{ id: 'c1', page: 1, text: '分封制的时间是西周。' }, { id: 'c2', page: 2, text: '郡县制。' }])
  const materials = await readMaterials(store, ['mat_book0001', ID])
  const summary = materialsSummary(materials, { refs: true })
  assert.match(summary, /- \[M2\] 历史选择题技巧 \(another course the learner takes with you in this app; 1 of its 4 lessons taught so far\)/u)
  assert.match(summary, /- \[M2\.1\] 错误类型 \(1 of its 3 lessons taught so far\)/u)
  assert.match(summary, /- \[M2\.3\] 时间限定法\n/u)
  assert.match(summary, /- 大题规范 \(not taught yet\)/u, 'nothing to refer to yet')
  assert.match(summary, /\("历史选择题技巧" above is another course .*Do not plan lessons that teach it again/u)
  assert.doesNotMatch(materialsSummary(materials.slice(0, 1), { refs: true }), /another course/u)

  const { text } = materialPassages(materials, { query: '时间 分封制' })
  assert.ok(text.indexOf('<<必修上册 · p.1>>') < text.indexOf('(The passages below are what you taught the learner in "历史选择题技巧", another course'), 'books first')
  assert.match(text, /<<历史选择题技巧 · 时间限定法>>\n时间限定法/u)
  assert.match(text, /say by the course's title that they know it from there\..*never call it the last lesson/u)
  assert.doesNotMatch(materialPassages(materials.slice(0, 1), { query: '时间' }).text, /taught the learner/u)
  // Of a course with nothing taught there is nothing to refer lessons to.
  await store.writeJson(store.paths.progress(OLD.id), { lessons: {} })
  assert.equal(designFrom(await readMaterials(store, [ID]), 'zh-CN').plan.refs, false)
})

test('a lesson bound to a lesson of that course stays bound to it as the course grows', async t => {
  const { store, jobs, calls, llm, courses, teach } = await setup(t, ({ user }) => {
    if (user.includes('Design the course blueprint')) return { title: '河南卷精讲', emoji: '📝', summary: '', units: [{ title: '选择题', lectures: [{ title: '第一组', lessons: [{ title: '先圈时间词', concepts: ['时间词'], estMinutes: 15, src: ['M1.3'] }] }] }], projects: [] }
    if (user.includes('Teach this lesson')) return [{ say: '我们开始。', ops: [{ t: 'title', text: '课' }] }, { say: '例子。', ops: [{ t: 'p', text: '例子' }] }, { say: '总结。', ops: [{ t: 'note', tone: 'key', text: '要点' }] }].map(line => JSON.stringify(line)).join('\n')
    return { questions: [{ prompt: '基础？', options: ['零基础', '学过'] }], lessons: {} }
  })
  await teach('les_scope001', '范围限定法', '看清题干问的是哪一国、哪一个阶级。')
  const { courseId } = await finish(jobs, courses.startCraft({ goal: '做河南卷', quick: true, materialIds: [ID] }))
  const { course } = await finish(jobs, courses.submitIntake({ courseId }))
  const [source] = course.units[0].lectures[0].lessons[0].sources
  assert.deepEqual(source, { materialId: ID, first: 1, last: 1, title: '范围限定法', key: 'les_scope001' })
  assert.deepEqual(course.filing, { subject: 'history' }, 'and it is filed under what it came from')

  // A lesson before it is taught: the passages move.
  await teach('les_time0001', '时间限定法', '先看时间。'.repeat(700))
  const [{ chunks, meta }] = await readMaterials(store, [ID])
  assert.ok(meta.outline.entries.find(entry => entry.key === 'les_scope001').first > 1)
  assert.deepEqual([...new Set(boundChunks([source], ID, chunks, meta.outline).map(chunk => chunk.section))], ['范围限定法'])
  await store.writeJson(store.paths.course(courseId), { ...course, status: 'ready' })
  const lessons = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined } })
  const started = await lessons.prepare({ courseId, lessonId: course.units[0].lectures[0].lessons[0].id })
  await finish(jobs, started.job)
  const taught = calls.find(call => call.user.includes('Teach this lesson')).user
  assert.match(taught, /<<历史选择题技巧 · 范围限定法>>/u)
  assert.match(taught, /This is the first lesson of the course: there is no lesson before it to speak of\./u)
  assert.doesNotMatch(taught, /Connect to the previous lesson/u)
  assert.equal((await lessons.get({ courseId, lessonId: course.units[0].lectures[0].lessons[0].id })).sources[0].materialTitle, '历史选择题技巧')

  // The page beside the board opens at that lesson, wherever it is by now.
  const originals = createOriginals({ store, jobs })
  const places = await originals.places({ id: ID })
  assert.deepEqual([places.unit, places.titles, places.original], ['section', ['时间限定法', '范围限定法'], null])
  assert.equal(placeOf(places, { chunk: source.first, key: source.key }), 2)
  assert.equal(placeOf(places, { chunk: 1 }), 1)
  assert.match((await originals.placeText({ id: ID, place: 2 })).text, /哪一个阶级/u)
  const { start } = await originals.books({ scope: { kind: 'course', courseId, lessonId: course.units[0].lectures[0].lessons[0].id } })
  assert.deepEqual(start, { materialId: ID, chunk: 1, key: 'les_scope001' })
  // A lesson no longer in that course is nothing to read from.
  assert.deepEqual(boundChunks([{ ...source, key: 'les_gone0001' }], ID, chunks, meta.outline), [])
  assert.equal(normalizeSource({ ...source, key: '../x' }).key, undefined)
})

test('the library lists the courses to use, with how much of each was taught', async t => {
  const { store, courses, teach } = await setup(t)
  await teach('les_time0001', '时间限定法', '先看时间。')
  await teach('les_scope001', '范围限定法', '只备好了。', null)
  await store.writeJson(store.paths.course('crs_fresh00001'), { ...OLD, id: 'crs_fresh00001', title: '唐宋变革', updatedAt: '2026-12-09T00:00:00.000Z' })
  await store.writeJson(store.paths.course('crs_archive001'), { ...OLD, id: 'crs_archive001', archived: true })
  await store.writeJson(store.paths.course('crs_draft00001'), { ...OLD, id: 'crs_draft00001', status: 'blueprint' })
  const { courses: rows } = await courses.asMaterials()
  assert.deepEqual(rows.map(row => [row.title, row.taught, row.total, row.id]), [['唐宋变革', 0, 4, 'mat_crsfresh00001'], ['历史选择题技巧', 1, 4, ID]])
  // An archived one still serves the courses made from it.
  await store.updateJson(store.paths.course(OLD.id), null, course => ({ ...course, archived: true }))
  assert.equal((await readMaterials(store, [ID]))[0].chunks.length, 1)
})

test('a course is no material of itself; another one joins it as any material does', async t => {
  const other = { ...OLD, id: 'crs_other00001', title: '河南卷精讲', materialIds: [] }
  const { store, jobs, calls, courses, teach } = await setup(t, () => ({ ...other, units: other.units }))
  await teach('les_time0001', '时间限定法', '先看时间。')
  await store.writeJson(store.paths.course(other.id), other)
  assert.throws(() => courses.addMaterials({ courseId: OLD.id, materialIds: [ID] }), error => error.code === 'no-materials')
  const { proposal } = await finish(jobs, courses.addMaterials({ courseId: other.id, materialIds: [ID] }))
  assert.deepEqual(proposal.materials, [{ id: ID, title: '历史选择题技巧' }])
  assert.match(calls[0].user, /what you taught the learner in "历史选择题技巧"/u)
  await courses.applyProposal({ courseId: other.id })
  assert.deepEqual((await courses.materialUsage()).courses.map(course => [course.id, course.materialIds]), [[other.id, [ID]]])
})

test('questions, study tools and exams take a course too, a digest does not', async t => {
  const { store, jobs, calls, llm, courses, teach } = await setup(t, ({ user }) => (user.includes('Return {"cards"') || user.includes('flashcard') ? { cards: [{ front: '先看什么？', back: '时间' }] } : { sections: [{ title: '方法', items: [{ text: '先看时间' }] }] }))
  await teach('les_time0001', '时间限定法', '先看时间。')
  const studio = createStudio({ store, llm, jobs })
  const { item } = await finish(jobs, studio.makeSheet({ materialIds: [ID] }))
  assert.deepEqual([item.title, item.materialIds], ['历史选择题技巧', [ID]])
  assert.match(calls.at(-1).user, /先看时间/u)
  assert.throws(() => studio.digest({ id: ID }), error => error.code === 'invalid')
  const pictures = { forExam: async () => [], claimExam: async () => undefined, list: async () => ({ pictures: [] }) }
  const exams = createExams({ store, llm, jobs, courses, lessons: {}, pictures, research: null, mistakes: { list: async () => [] }, papers: { bookList: async () => [] } })
  await store.writeJson(store.paths.plan(), { exams: [{ id: 'exm_history01', title: '高考历史', day: '2027-06-07' }] })
  const saved = await exams.saveRequirements({ examId: 'exm_history01', text: '', materialIds: [ID, courseMaterialId('crs_missing001')] })
  assert.deepEqual(saved.requirements.materials, [{ id: ID, title: '历史选择题技巧', kind: 'course' }])
})
