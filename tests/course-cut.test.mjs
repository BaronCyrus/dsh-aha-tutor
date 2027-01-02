import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { shownContents } from '../src/core/contents.js'
import { courseMaterialId, courseOfMaterial } from '../src/core/course-material.js'
import { cutTitle, isCourseMaterial, isCut, newCutId, pickedLessons, pickedTitles, pickOf } from '../src/core/course-cut.js'
import { newId } from '../src/core/ids.js'
import { boundChunks } from '../src/core/lesson-sources.js'
import { aheadText, materialMeta, materialPassages, materialsSummary, outlineText, readMaterials } from '../src/host/context.js'
import { readCuts } from '../src/host/course-material.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createMethods } from '../src/host/methods.js'
import { createOriginals } from '../src/host/originals.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

// A part of a course, picked by its units and lessons, as a material.

const lesson = (id, title, ideas, summary = '') => ({ id: `les_${id}`, title, summary, objectives: [], concepts: ideas.map((name, index) => ({ id: `cpt_${id}${index}`, name })), estMinutes: 15, kind: 'lesson' })
const unit = (id, title, ...lectures) => ({ id: `unt_${id}`, title, summary: '', objectives: [], lectures: lectures.map(([name, ...lessons], index) => ({ id: `lec_${id}${index}`, title: name, lessons })) })
const MATH = {
  id: 'crs_calculus1',
  title: '高中数学：函数与导数',
  emoji: '📐',
  summary: '从函数讲到导数。',
  goal: '学好导数',
  status: 'ready',
  language: 'zh-CN',
  filing: { subject: 'math' },
  units: [
    unit('limits01', '导数的概念', ['变化率', lesson('rate0001', '平均变化率', ['平均变化率']), lesson('deriv001', '导数的定义', ['导数', '瞬时变化率'], '从平均变化率取极限。')]),
    unit('rules001', '求导法则', ['四则', lesson('sumrule1', '和差积商', ['积的导数'])], ['复合', lesson('chain001', '复合函数求导', ['链式法则', '外层求导'], '一层一层往里求。')]),
    unit('using001', '导数的应用', ['单调性', lesson('monoton1', '单调性', ['单调区间'])]),
  ],
  projects: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}
const GEO = { ...MATH, id: 'crs_people001', title: '人口地理', emoji: '🌏', summary: '人口怎样分布、怎样迁移。', filing: { subject: 'geography' }, units: [unit('people01', '人口分布', ['分布', lesson('spread01', '人口的分布', ['人口分布']), lesson('moving01', '人口迁移', ['人口迁移', '推力和拉力'])])], createdAt: '2026-12-02T00:00:00.000Z' }

const board = (title, say) => ({ title, pagesChecked: true, steps: [{ id: 's1', say, ops: [{ id: 'o1', t: 'title', text: title }] }] })

async function setup(t, answer = () => '{}') {
  const root = await mkdtemp(join(tmpdir(), 'aha-course-cut-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const reply = async request => { calls.push(request); const said = await answer(request); return typeof said === 'string' ? said : JSON.stringify(said) }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const courses = createCourses({ store, llm, jobs })
  t.after(async () => { jobs.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const course of [MATH, GEO]) await store.writeJson(store.paths.course(course.id), course)
  const teach = async (course, lessonId, title, say) => {
    await store.writeJson(store.paths.board(course.id, lessonId), board(title, say))
    await store.updateJson(store.paths.progress(course.id), null, progress => ({ ...progress, courseId: course.id, lessons: { ...progress?.lessons, [lessonId]: { status: 'done' } } }))
  }
  const finish = async started => {
    const job = await jobs.wait(started.id)
    if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
    return job.result
  }
  const pick = async (...picks) => (await courses.pickParts({ picks: picks.map(([course, keys = null]) => ({ courseId: course.id, keys })) })).materials
  return { store, jobs, calls, llm, courses, teach, finish, pick }
}

test('a part of a course has an id that no other material has', () => {
  const id = newCutId()
  assert.match(id, /^mat_cut[a-z0-9]{14}$/u)
  assert.ok(isCut(id) && isCourseMaterial(id))
  assert.equal(courseOfMaterial(id), null)
  assert.ok(isCourseMaterial(courseMaterialId(MATH.id)) && !isCut(courseMaterialId(MATH.id)))
  for (const other of [newId('mat'), 'mat_cut', 'mat_abcdef01', '', null]) assert.ok(!isCut(other) && !isCourseMaterial(other), String(other))
})

test('what was picked is kept in one form: units whole by their own ids, in the course\'s order', () => {
  assert.deepEqual(pickOf(MATH, ['les_chain001', 'les_deriv001', 'les_rate0001']), ['unt_limits01', 'les_chain001'], 'every lesson of a unit is the unit')
  assert.deepEqual(pickOf(MATH, ['unt_rules001', 'les_sumrule1', 'les_gone0001', 'unt_gone0001']), ['unt_rules001'], 'nothing twice, nothing that is gone')
  assert.equal(pickOf(MATH, ['unt_using001', 'unt_limits01', 'les_sumrule1', 'les_chain001']), null, 'all of it is the course')
  assert.equal(pickOf(MATH, null), null)
  assert.deepEqual(pickOf(MATH, ['les_gone0001']), [])
  assert.deepEqual(pickOf(MATH, []), [])
  // The rows of the map have their lessons in the units themselves.
  const row = { units: [{ id: 'unt_a', lessons: [{ id: 'les_1' }, { id: 'les_2' }] }, { id: 'unt_b', lessons: [] }] }
  assert.equal(pickOf(row, ['les_1', 'les_2']), null, 'a unit without lessons is nothing to leave out')
  assert.deepEqual(pickOf(row, ['les_2']), ['les_2'])
  assert.deepEqual(pickedLessons(MATH, ['unt_limits01', 'les_chain001']).map(({ lesson: { id } }) => id), ['les_rate0001', 'les_deriv001', 'les_chain001'])
  assert.equal(pickedLessons(MATH, null).length, 5)
})

test('it is called by its course and what was picked of it', () => {
  assert.equal(cutTitle(MATH, ['unt_limits01']), '高中数学 · 导数的概念')
  assert.equal(cutTitle(MATH, ['unt_limits01', 'les_chain001']), '高中数学 · 导数的概念、复合函数求导')
  assert.equal(cutTitle(MATH, ['les_deriv001', 'les_chain001', 'les_monoton1']), '高中数学 · 导数的定义、复合函数求导 +1')
  const english = { ...MATH, title: 'Calculus', language: 'en', units: [unit('longname', 'A unit whose title goes on for rather a long time', ['x', lesson('one00001', 'One', [])]), unit('second01', 'Two', ['y', lesson('two00001', 'Two', []), lesson('three001', 'Three', [])])] }
  assert.equal(cutTitle(english, ['unt_longname', 'les_three001']), 'Calculus · A unit whose title goes …, Three')
  assert.deepEqual(pickedTitles(MATH, ['unt_rules001', 'les_monoton1']), ['求导法则', '单调性'])
})

test('it gives what was taught in it, and lists what is still to come', async t => {
  const { store, teach, pick } = await setup(t)
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  await teach(MATH, 'les_monoton1', '单调性', '导数为正就往上走。')
  const [cut] = await pick([MATH, ['unt_limits01', 'les_chain001']])
  assert.deepEqual([cut.kind, cut.courseId, cut.title, cut.courseTitle, cut.taught, cut.total, cut.filing], ['course', MATH.id, '高中数学 · 导数的概念、复合函数求导', '高中数学：函数与导数', 1, 3, { subject: 'math' }])
  const [{ meta, chunks }] = await readMaterials(store, [cut.id])
  assert.deepEqual(chunks.map(chunk => [chunk.section, chunk.text]), [['平均变化率', '平均变化率\n先看两点连线的斜率。']], 'the lesson taught elsewhere in the course is not part of it')
  assert.deepEqual(meta.outline.entries, [
    { title: '导数的概念', level: 1, key: 'unt_limits01', first: 1, last: 1, note: '1 of the 2 lessons picked taught so far' },
    { title: '变化率', level: 2, key: 'lec_limits010', first: 1, last: 1 },
    { title: '平均变化率', level: 3, key: 'les_rate0001', first: 1, last: 1 },
    { title: '导数的定义', level: 3, key: 'les_deriv001', note: 'not taught yet', about: '导数; 瞬时变化率' },
    { title: '求导法则', level: 1, key: 'unt_rules001', note: 'not taught yet' },
    { title: '复合', level: 2, key: 'lec_rules0011' },
    { title: '复合函数求导', level: 3, key: 'les_chain001', note: 'not taught yet', about: '链式法则; 外层求导' },
  ])
  assert.deepEqual(meta.ahead.map(({ key }) => key), ['les_deriv001', 'les_chain001'])
  assert.deepEqual([(await materialMeta(store, cut.id)).title, (await materialMeta(store, cut.id)).taught], [cut.title, 1])

  // It follows the course: what is taught later, and a lesson the unit gets.
  await teach(MATH, 'les_deriv001', '导数的定义', '让两点越来越近。')
  const grown = structuredClone(MATH)
  grown.units[0].lectures[0].lessons.push(lesson('tangent1', '切线', ['切线方程']))
  await store.writeJson(store.paths.course(MATH.id), grown)
  const [later] = await readMaterials(store, [cut.id])
  assert.deepEqual([later.meta.taught, later.meta.total, later.meta.ahead.map(({ key }) => key)], [2, 4, ['les_tangent1', 'les_chain001']])
  const source = { materialId: cut.id, first: 1, last: 1, title: '导数的定义', key: 'les_deriv001' }
  assert.deepEqual(boundChunks([source], cut.id, later.chunks, later.meta.outline).map(chunk => chunk.section), ['导数的定义'], 'a lesson bound to it finds it by its key')

  // Nothing of it left in the course: like any material that is gone.
  await store.writeJson(store.paths.course(MATH.id), { ...MATH, units: [MATH.units[2]] })
  assert.deepEqual(await readMaterials(store, [cut.id]), [])
  assert.equal(await materialMeta(store, 'mat_cutunknown1'), null)
})

test('the same part picked again is the same material; a whole course is the course', async t => {
  const { store, courses, pick } = await setup(t)
  const [first, whole] = await pick([MATH, ['les_rate0001', 'les_deriv001']], [GEO])
  assert.ok(isCut(first.id))
  assert.equal(whole.id, courseMaterialId(GEO.id))
  const again = await pick([GEO, ['unt_people01']], [MATH, ['unt_limits01']])
  assert.deepEqual(again.map(({ id }) => id), [whole.id, first.id], 'in the order they were picked')
  const [other] = await pick([MATH, ['les_rate0001']])
  assert.notEqual(other.id, first.id)
  assert.equal(Object.keys(await readCuts(store)).length, 2)
  // What is gone is left out, and with nothing left it says so.
  assert.deepEqual((await pick([MATH, ['les_gone0001']], [{ id: 'crs_missing001' }], [GEO])).map(({ id }) => id), [whole.id])
  await assert.rejects(courses.pickParts({ picks: [{ courseId: MATH.id, keys: ['unt_gone0001'] }] }), error => error.code === 'not-found')
})

test('a part goes on with its course once that was joined with another one', async t => {
  const { store, teach, pick } = await setup(t)
  const [cut] = await pick([MATH, ['unt_rules001']])
  const joined = { ...GEO, id: 'crs_joined0001', title: '文理合一', units: [...MATH.units, ...GEO.units], parts: [{ courseId: MATH.id, title: MATH.title, materialIds: [], units: MATH.units.map(({ id }) => id) }, { courseId: GEO.id, title: GEO.title, materialIds: [], units: GEO.units.map(({ id }) => id) }] }
  await store.writeJson(store.paths.course(joined.id), joined)
  await store.updateJson(store.paths.course(MATH.id), null, course => ({ ...course, archived: true, mergedInto: joined.id }))
  await teach(joined, 'les_chain001', '复合函数求导', '从外往里。')
  const [{ meta, chunks }] = await readMaterials(store, [cut.id])
  assert.deepEqual([meta.courseTitle, meta.taught, chunks.map(chunk => chunk.section)], [MATH.title, 1, ['复合函数求导']])
})

test('a course and a part of it go on with the 进阶版 once the course is archived, and not before', async t => {
  const { store, teach, pick } = await setup(t)
  const [whole, cut] = await pick([MATH], [MATH, ['unt_rules001']])
  const advanced = { ...MATH, id: 'crs_advanced01', title: '函数与导数（考研）', units: [...MATH.units, unit('series01', '级数', ['级数', lesson('series001', '幂级数', ['幂级数'])])], origin: { kind: 'advanced', from: { id: MATH.id, title: MATH.title, emoji: '' } } }
  await store.writeJson(store.paths.course(advanced.id), advanced)
  await teach(advanced, 'les_chain001', '复合函数求导', '从外往里。')
  await teach(advanced, 'les_series001', '幂级数', '先求收敛域。')
  const sections = async () => (await readMaterials(store, [whole.id, cut.id])).map(({ meta, chunks }) => [meta.courseTitle ?? meta.title, chunks.map(chunk => chunk.section)])
  await store.updateJson(store.paths.course(MATH.id), null, course => ({ ...course, continuedIn: advanced.id }))
  assert.deepEqual(await sections(), [[MATH.title, []], [MATH.title, []]], 'kept in the list, it is what was taught in it')
  await store.updateJson(store.paths.course(MATH.id), null, course => ({ ...course, archived: true }))
  assert.deepEqual(await sections(), [[MATH.title, ['复合函数求导', '幂级数']], [MATH.title, ['复合函数求导']]])
  // The 进阶版 joined with another course: what it has got since goes along, what the other one has does not.
  const joined = { ...GEO, id: 'crs_joined0001', units: [...advanced.units, ...GEO.units], parts: [{ courseId: advanced.id, title: advanced.title, materialIds: [], units: advanced.units.map(({ id }) => id) }, { courseId: GEO.id, title: GEO.title, materialIds: [], units: GEO.units.map(({ id }) => id) }] }
  await store.writeJson(store.paths.course(joined.id), joined)
  await store.updateJson(store.paths.course(advanced.id), null, course => ({ ...course, archived: true, mergedInto: joined.id }))
  await teach(joined, 'les_deriv001', '导数的定义', '取极限。')
  await teach(joined, 'les_series001', '幂级数', '先求收敛域。')
  await teach(joined, 'les_spread01', '人口的分布', '沿海多。')
  assert.deepEqual(await sections(), [[MATH.title, ['导数的定义', '幂级数']], [MATH.title, []]])
})

test('a course designed from it is told what is known and what is to be taught here', async t => {
  const { store, teach, pick } = await setup(t)
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  const [cut, geo] = await pick([MATH, ['unt_limits01', 'les_chain001']], [GEO])
  const both = materialsSummary(await readMaterials(store, [cut.id, geo.id]), { refs: true })
  assert.match(both, /- \[M1\] 高中数学 · 导数的概念、复合函数求导 \(part of "高中数学：函数与导数", another course the learner takes with you in this app; 1 of the 3 lessons picked taught so far\)/u)
  assert.match(both, /- \[M1\.3\] 平均变化率\n/u)
  assert.match(both, / - 导数的定义 \(not taught yet: 导数; 瞬时变化率\)/u, 'nothing to refer to, but what it is on')
  assert.doesNotMatch(both, /单调性|从函数讲到导数/u, 'nothing of the rest of that course')
  assert.match(both, /\(The learner picked these for the course: .* lessons of other courses they take/u)
  assert.match(both, /What was taught there they know: .*this course is where they learn them: .*Of the rest of those courses plan nothing\.\)/u)
  assert.doesNotMatch(both, /is another course the learner takes with you in this app: what they know/u)
  // A course not begun yet, picked whole, is listed lesson by lesson too.
  const untaught = materialsSummary(await readMaterials(store, [geo.id]))
  assert.match(untaught, /- 人口迁移 \(not taught yet: 人口迁移; 推力和拉力\)/u)
  assert.match(untaught, /The learner picked this for the course: "人口地理" above, lessons of another course/u)
  assert.doesNotMatch(untaught, /What was taught there they know/u, 'there is nothing they know of it')
  // One they are in the middle of stays what it was: known ground.
  await teach(GEO, 'les_spread01', '人口的分布', '沿海多，内陆少。')
  const begun = materialsSummary(await readMaterials(store, [geo.id]))
  assert.match(begun, /\("人口地理" above is another course the learner takes with you in this app: what they know, not a syllabus/u)
  assert.doesNotMatch(begun, /The learner picked|人口迁移/u)
  const known = materialsSummary(await readMaterials(store, [(await pick([GEO, ['les_spread01']]))[0].id]))
  assert.match(known, /What was taught there they know/u)
  assert.doesNotMatch(known, /not taught yet/u)
})

test('a long pick loses what its lessons are on before it loses lessons', () => {
  const entries = [{ title: '单元', level: 1, key: 'unt_long0001', note: 'not taught yet' }, ...Array.from({ length: 30 }, (_, index) => ({ title: `第${index}讲的题目`, level: 3, key: `les_long${index}`, note: 'not taught yet', about: '一个知识点; 又一个知识点; 再一个知识点' }))]
  const outline = { source: 'course', entries }
  assert.match(outlineText(outline, { maxChars: 4000 }), /- 第29讲的题目 \(not taught yet: 一个知识点/u)
  const short = outlineText(outline, { maxChars: 1600 })
  assert.match(short, /- 第29讲的题目 \(not taught yet\)/u)
  assert.ok(short.length <= 1600)
  assert.deepEqual(shownContents(outline, { maxChars: 600 }).map(({ title, n, said }) => [title, n, said]), [['单元', 1, undefined]])
})

test('among books a pick keeps every one of its lessons', () => {
  const entries = [{ title: '单元', level: 1, key: 'unt_long0001', note: 'not taught yet' }, ...Array.from({ length: 60 }, (_, index) => ({ title: `第${index}讲的题目`, level: 3, key: `les_long${index}`, note: 'not taught yet', about: '一个知识点' }))]
  const pick = { meta: { id: 'mat_cutlong00001', kind: 'course', title: '数学 · 单元', courseTitle: '数学', taught: 0, total: 60, outline: { source: 'course', entries } }, chunks: [] }
  const books = Array.from({ length: 8 }, (_, index) => ({ meta: { id: `mat_book0000${index}`, kind: 'markdown', title: `课本${index}`, chars: 10 }, chunks: [] }))
  const summary = materialsSummary([...books, pick])
  assert.deepEqual(entries.filter(({ title }) => !summary.includes(title)), [])
})

test('what the teacher says of it in class and in an answer names the course, never the pick', async t => {
  const { store, teach, pick } = await setup(t)
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  const [cut] = await pick([MATH, ['les_rate0001', 'les_chain001']])
  const materials = await readMaterials(store, [cut.id])
  const { text } = materialPassages(materials, { query: '斜率' })
  assert.match(text, /what you taught the learner in "高中数学：函数与导数", another course of theirs/u)
  assert.match(text, /<<高中数学：函数与导数 · 平均变化率>>/u)
  assert.doesNotMatch(text, /高中数学 · /u)
})

test('a question about what was not taught yet is answered as new, and so the teacher is told', async t => {
  const { store, jobs, calls, llm, teach, finish, pick } = await setup(t, () => [{ say: '我们来看。', ops: [{ t: 'title', text: '复合函数' }] }].map(line => JSON.stringify(line)).join('\n'))
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  const [cut] = await pick([MATH, ['les_rate0001', 'les_chain001']])
  const studio = createStudio({ store, llm, jobs })
  await finish(studio.assist({ request: '复合函数怎么求导？', materialIds: [cut.id] }))
  assert.match(calls.at(-1).user, /\(The lessons below are in "高中数学：函数与导数", a course of the learner's in this app, and are still to come: they have NOT been taught them\./u)
  assert.match(calls.at(-1).user, /- "复合函数求导" in "求导法则" — 一层一层往里求。 — 链式法则; 外层求导/u)
  // Of a part all of which was taught there is nothing to say.
  const [taught] = await pick([MATH, ['les_rate0001']])
  assert.equal(aheadText(await readMaterials(store, [taught.id]), '斜率'), '')
  // Nothing taught at all: the question is asked all the same.
  const [untaught] = await pick([GEO])
  await finish(studio.assist({ request: '人口迁移是什么？', materialIds: [untaught.id] }))
  assert.match(calls.at(-1).user, /they have NOT been taught them/u)
  assert.match(calls.at(-1).user, /- "人口迁移" in "人口分布" — 人口迁移; 推力和拉力/u)
})

test('of a course in the middle only the lessons that fit the question are named, of a pick as many as there is room for', () => {
  const ahead = count => Array.from({ length: count }, (_, index) => ({ key: `les_${index}`, unit: '单元', title: `函数第${index}讲`, summary: '讲函数的一个方面，写得长一些，好占地方。'.repeat(3), ideas: [`函数知识点${index}`] }))
  const begun = { meta: { kind: 'course', title: '函数', taught: 3, total: 40, ahead: ahead(37) } }
  assert.equal(aheadText([begun], '函数').split('\n').length, 1 + 6)
  assert.equal(aheadText([begun], '历史'), '')
  const picked = { meta: { ...begun.meta, courseTitle: '函数', title: '函数 · 一部分' } }
  const text = aheadText([picked], '历史')
  assert.match(text, /- … and \d+ more$/u)
  assert.ok(text.length < 3600, String(text.length))
})

test('a course that uses a part of another one uses that one; deleting it takes the parts along', async t => {
  const { store, courses, pick } = await setup(t)
  const [cut] = await pick([MATH, ['unt_limits01']])
  await store.updateJson(store.paths.course(GEO.id), null, course => ({ ...course, materialIds: [cut.id] }))
  const usage = await courses.materialUsage()
  assert.deepEqual(usage.courses.map(({ id, materialIds }) => [id, materialIds]), [[GEO.id, [cut.id, courseMaterialId(MATH.id)]]])
  const listed = await courses.asMaterials()
  assert.deepEqual(listed.cuts.map(({ id, title, keys }) => [id, title, keys]), [[cut.id, '高中数学 · 导数的概念', ['unt_limits01']]])
  await courses.remove({ courseId: MATH.id })
  assert.deepEqual(await readCuts(store), {})
  assert.deepEqual((await courses.asMaterials()).cuts, [])
})

test('a part of a course is no material of that course, and joins another one as any does', async t => {
  const { courses, calls, finish, pick } = await setup(t, () => ({ ...GEO }))
  const [cut] = await pick([MATH, ['unt_limits01']])
  await assert.rejects(finish(courses.addMaterials({ courseId: MATH.id, materialIds: [cut.id] })), error => error.code === 'not-found')
  const { proposal } = await finish(courses.addMaterials({ courseId: GEO.id, materialIds: [cut.id] }))
  assert.deepEqual(proposal.materials, [{ id: cut.id, title: '高中数学 · 导数的概念' }])
  assert.match(calls.at(-1).user, /导数的定义 \(not taught yet: 导数; 瞬时变化率\)/u)
})

test('beside the board it is a book once something of it was taught', async t => {
  const { store, jobs, teach, pick } = await setup(t)
  const originals = createOriginals({ store, jobs })
  const [cut, whole] = await pick([MATH, ['unt_rules001']], [GEO])
  await store.updateJson(store.paths.course(GEO.id), null, course => ({ ...course, materialIds: [cut.id] }))
  const beside = async scope => (await originals.books({ scope })).books.map(({ title }) => title)
  assert.deepEqual(await beside({ kind: 'course', courseId: GEO.id }), [])
  assert.deepEqual(await beside({ kind: 'materials', ids: [whole.id, cut.id] }), [])
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  assert.deepEqual(await beside({ kind: 'course', courseId: GEO.id }), [], 'that lesson was not picked')
  await teach(MATH, 'les_chain001', '复合函数求导', '从外往里，一层一层。')
  assert.deepEqual(await beside({ kind: 'course', courseId: GEO.id }), ['高中数学 · 求导法则'])
})

test('study tools read what was taught of it, and say so when nothing was', async t => {
  const { store, jobs, llm, teach, finish, pick } = await setup(t, () => ({ sections: [{ title: '要点', items: [{ text: '斜率' }] }] }))
  const studio = createStudio({ store, llm, jobs })
  const [cut] = await pick([MATH, ['unt_limits01']])
  await assert.rejects(finish(studio.makeSheet({ materialIds: [cut.id] })), error => error.code === 'material-no-text')
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  const { item } = await finish(studio.makeSheet({ materialIds: [cut.id] }))
  assert.deepEqual([item.title, item.materialIds], ['高中数学 · 导数的概念', [cut.id]])
  assert.throws(() => studio.digest({ id: cut.id }), error => error.code === 'invalid')
})

test('a method distilled from it is from that lesson of the course', async t => {
  const { store, jobs, llm, teach, finish, pick } = await setup(t, () => ({ methods: [{ title: '割线逼近法', when: '求切线斜率', steps: ['取两点', '让它们靠近'], in: [1] }] }))
  await teach(MATH, 'les_rate0001', '平均变化率', '先看两点连线的斜率。')
  await teach(MATH, 'les_chain001', '复合函数求导', '从外往里，一层一层。')
  const [cut] = await pick([MATH, ['les_chain001']])
  const methods = createMethods({ store, llm, jobs })
  await finish(methods.distill({ materialIds: [cut.id] }))
  const [found] = (await methods.list()).found.items
  assert.deepEqual(found.sources, [{ materialId: courseMaterialId(MATH.id), title: '高中数学：函数与导数', places: [{ unit: 'section', place: 1, title: '复合函数求导', key: 'les_chain001' }] }])
})
