import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { courseMaterialId } from '../src/core/course-material.js'
import { blueprintDiff, courseSpan, flattenLessons, LIMITS } from '../src/core/course-model.js'
import { courseFor, materialRoom, materialsFor, partOf, partsOf } from '../src/core/course-parts.js'
import { itemKey } from '../src/core/evidence-log.js'
import { mergeDecks, mergedCourse, mergeProblem, mergeProgress, movePlan, tidyOutline, tidyUnits } from '../src/core/merge.js'
import { itemSig } from '../src/core/mistakes.js'
import { readMaterials } from '../src/host/context.js'
import { createCourses } from '../src/host/courses.js'
import { createExports } from '../src/host/exports.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createMerger } from '../src/host/merge.js'
import { createMistakes } from '../src/host/mistakes.js'
import { createPapers } from '../src/host/papers.js'
import { createPictures } from '../src/host/pictures.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })
async function settle(jobs, started) {
  for (let attempt = 0; attempt < 1500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') return job
    await wait(2)
  }
  throw new Error('job timed out')
}
async function finish(jobs, started) {
  const job = await settle(jobs, started)
  if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
  return job.result
}

const lesson = (name, more = {}) => ({ id: `les_${name}`, title: `${name}讲`, summary: '', objectives: ['说清它'], concepts: [{ id: `cpt_${name}`, name: `${name}概念` }], estMinutes: 15, kind: 'lesson', ...more })
const unit = (name, ...lessons) => ({ id: `unt_${name}`, title: `${name}单元`, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${name}章`, summary: '', lessons }] })
const course = (name, units, more = {}) => ({ id: `crs_${name}`, title: `${name}课`, subtitle: '', emoji: '📘', summary: `${name}课的介绍`, level: 'beginner', language: 'zh-CN', goal: `学${name}`, status: 'ready', units, projects: [], materialIds: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', settings: { weeklyMinutes: 180, deadline: null }, ...more })
const A = () => course('aaaaaa', [unit('aone01', lesson('aone01'), lesson('atwo01')), unit('atwo02', lesson('athr01'))], { materialIds: ['mat_booka01'], filing: { subject: 'history' } })
const B = () => course('bbbbbb', [unit('bone01', lesson('bone01', { sources: [{ materialId: 'mat_bookb01', first: 1, last: 1, title: '郡县制' }] }), lesson('btwo01'))], { materialIds: ['mat_bookb01'], filing: { subject: 'history' }, summary: '郡县制的来历', level: 'advanced' })

// ── the outline ─────────────────────────────────────────────────────────────

test('a merged course has the units of all, in order, and knows which came from where', () => {
  const [a, b] = [A(), B()]
  const merged = mergedCourse([b, a], { id: 'crs_merged1', title: ' 先秦史 ', at: '2027-01-01T00:00:00.000Z', filing: { subject: 'history' } })
  assert.deepEqual(merged.units.map(entry => entry.id), ['unt_bone01', 'unt_aone01', 'unt_atwo02'])
  assert.deepEqual([merged.title, merged.status, merged.summary, merged.goal], ['先秦史', 'ready', '由《bbbbbb课》《aaaaaa课》合并而成。', '学bbbbbb; 学aaaaaa'])
  assert.equal(merged.level, '', 'no level of its own when theirs differ')
  assert.deepEqual(merged.materialIds, ['mat_bookb01', 'mat_booka01'])
  assert.deepEqual(merged.parts.map(part => [part.courseId, part.units, part.materialIds, part.level]), [['crs_bbbbbb', ['unt_bone01'], ['mat_bookb01'], 'advanced'], ['crs_aaaaaa', ['unt_aone01', 'unt_atwo02'], ['mat_booka01'], 'beginner']])
  assert.deepEqual(merged.origin.courses.map(entry => entry.id), ['crs_bbbbbb', 'crs_aaaaaa'])
  assert.equal(merged.scope, undefined)
  assert.equal(merged.skeleton, undefined)
  assert.deepEqual(a, A(), 'nothing is changed in place')
})

test('a day to finish by, what lessons build on and a 系统课 go along as far as they mean anything', () => {
  const dated = (made, deadline) => ({ ...made, settings: { weeklyMinutes: 120, deadline } })
  assert.equal(mergedCourse([dated(A(), '2027-02-01'), dated(B(), '2027-05-01')], { id: 'x', at: 'now' }).settings.deadline, '2027-05-01')
  assert.equal(mergedCourse([dated(A(), '2027-02-01'), B()], { id: 'x', at: 'now' }).settings.deadline, null)
  const asked = mergedCourse([{ ...A(), requires: { les_atwo01: ['aone01概念'] }, requiresAt: 'then' }, B()], { id: 'x', at: 'now' })
  assert.deepEqual([asked.requires, asked.requiresAt], [{ les_atwo01: ['aone01概念'] }, undefined], 'the other is still to be asked about')
  const system = { scope: 'system', assumed: [{ id: 'asm_a00001', name: '识字', known: true }], skeleton: { units: [{ id: 'unt_aone01', title: 'aone01单元', points: ['甲'], lessons: 2 }, { id: 'unt_atwo02', title: 'atwo02单元', points: ['乙'], lessons: 1 }] } }
  const mixed = mergedCourse([{ ...A(), ...system }, B()], { id: 'x', at: 'now' })
  assert.equal(mixed.scope, undefined, 'only a course of 系统课 alone is one')
  assert.deepEqual(mixed.skeleton.units.map(entry => [entry.id, entry.lessons]), [['unt_aone01', 2], ['unt_atwo02', 1], ['unt_bone01', 2]], 'every unit has a place in it')
  assert.deepEqual([mixed.parts[0].scope, mixed.parts[0].assumed[0].name, mixed.parts[1].scope], ['system', '识字', undefined])
  assert.equal(mergedCourse([{ ...A(), ...system }, { ...B(), scope: 'system', assumed: [] }], { id: 'x', at: 'now' }).scope, 'system')
})

test('courses that are too big together, or hold the same lessons, are not joined', () => {
  const large = (name, mark) => course(name, Array.from({ length: 30 }, (_, n) => unit(`${mark}ig${String(n).padStart(3, '0')}`, ...Array.from({ length: 8 }, (__, at) => lesson(`${mark}${String(n).padStart(3, '0')}${at}xx`)))))
  const big = large('biggie', 'b')
  assert.deepEqual(mergeProblem([big, large('other1', 'c')]), { kind: 'too-big', units: 60, lessons: 480 })
  assert.equal(mergeProblem([big, A()]), null)
  assert.ok(LIMITS.lessons >= 400)
  const merged = mergedCourse([A(), B()], { id: 'crs_merged1', title: '先秦史', at: 'now' })
  assert.deepEqual(mergeProblem([merged, A()]), { kind: 'overlap', titles: ['先秦史', 'aaaaaa课'] })
  // A copy is the same course, whatever its units are called by now.
  const copy = { ...A(), id: 'crs_copy01', title: '副本', units: A().units.map(entry => ({ ...entry, id: `${entry.id}b` })) }
  assert.deepEqual(mergeProblem([B(), A(), copy]), { kind: 'overlap', titles: ['aaaaaa课', '副本'] })
})

test('a unit of a merged course is written from the part it came from', () => {
  const merged = mergedCourse([A(), { ...B(), language: 'en', scope: 'system', assumed: [{ name: '识字' }] }], { id: 'crs_merged1', at: 'now' })
  merged.materialIds.push('mat_added01')
  const [first, , last] = merged.units
  const forB = courseFor(merged, last)
  assert.deepEqual([forB.materialIds, forB.language, forB.level, forB.summary, forB.scope, forB.assumed], [['mat_bookb01', 'mat_added01'], 'en', 'advanced', '郡县制的来历', 'system', [{ name: '识字' }]])
  assert.equal(forB.units.length, 3, 'it still knows the whole course')
  const forA = courseFor(merged, first)
  assert.deepEqual([forA.materialIds, forA.language, forA.scope], [['mat_booka01', 'mat_added01'], 'zh-CN', undefined])
  assert.deepEqual(courseFor(forA, first), forA, 'asked twice, the same')
  // A lesson moved to another part brings its book.
  const moved = { ...first, lectures: [{ ...first.lectures[0], lessons: [...first.lectures[0].lessons, last.lectures[0].lessons[0]] }] }
  assert.deepEqual(courseFor(merged, moved).materialIds, ['mat_bookb01', 'mat_booka01', 'mat_added01'])
  // A unit added since is the whole course's: its own books and the newest are read first.
  const added = unit('newone', lesson('newone', { sources: [{ materialId: 'mat_bookb01', first: 1, last: 1, title: '郡县制' }] }))
  assert.deepEqual(courseFor(merged, added), { ...merged, materialIds: ['mat_bookb01', 'mat_added01', 'mat_booka01'] })
  assert.deepEqual(courseFor(merged, unit('newtwo')).materialIds, ['mat_added01', 'mat_booka01', 'mat_bookb01'])
  assert.deepEqual([materialsFor(merged, [last]), materialsFor(merged, [])], [['mat_bookb01', 'mat_added01', 'mat_booka01'], merged.materialIds])
  assert.deepEqual([materialRoom(merged, 30), materialRoom(A(), 30), materialRoom({ materialIds: Array(31).fill('x') }, 30)], [28, 29, 0], 'one beside a part\'s own, whichever part')
  // A course that was never merged is written from as it is.
  const plain = A()
  assert.equal(courseFor(plain, plain.units[0]), plain)
  // Where a lesson stands in its book goes by its own course.
  assert.deepEqual(courseSpan(merged, ['les_btwo01']), [0.5, 1])
  assert.deepEqual(courseSpan(A(), ['les_athr01']), [2 / 3, 1])
})

test('a merged course can be joined again, and keeps telling its parts apart', () => {
  const merged = mergedCourse([A(), B()], { id: 'crs_merged1', title: '先秦史', at: 'now' })
  merged.units.push(unit('later1', lesson('later1')))
  const again = mergedCourse([merged, course('cccccc', [unit('cone01', lesson('cone01'))])], { id: 'crs_merged2', title: '历史', at: 'now' })
  assert.deepEqual(again.parts.map(part => [part.courseId, part.units.length]), [['crs_aaaaaa', 2], ['crs_bbbbbb', 1], ['crs_merged1', 1], ['crs_cccccc', 1]])
  assert.deepEqual(again.origin.courses.map(entry => entry.id), ['crs_merged1', 'crs_cccccc'])
  assert.equal(partOf(again, 'unt_later1').title, '先秦史')
  // A unit deleted since is in no part.
  assert.deepEqual(partsOf({ ...merged, units: merged.units.slice(2) }).map(part => part.units), [['unt_bone01'], ['unt_later1']])
})

// ── the learner's work ──────────────────────────────────────────────────────

test('progress is put side by side, its lists in time order', () => {
  const one = { courseId: 'crs_a', lessons: { les_1: { status: 'done', lastAt: '2026-12-03' } }, concepts: { cpt_1: { pKnown: 0.9 } }, reviews: { cpt_1: { dueAt: 'x' } }, events: [{ at: '2026-12-01' }, { at: '2026-12-03' }], evidenceLog: Array.from({ length: 40 }, (_, n) => ({ id: `a${n}`, at: `2026-12-01T00:00:${String(n).padStart(2, '0')}` })), lastLessonId: 'les_1' }
  const two = { courseId: 'crs_b', lessons: { les_2: { status: 'learning', lastAt: '2026-12-05' } }, concepts: { cpt_2: { pKnown: 0.3 } }, takenAsKnown: { cpt_3: true }, events: [{ at: '2026-12-02' }], evidenceLog: Array.from({ length: 40 }, (_, n) => ({ id: `b${n}`, at: `2026-12-02T00:00:${String(n).padStart(2, '0')}` })), lastLessonId: 'les_2' }
  const merged = mergeProgress([one, null, two], 'crs_m')
  assert.deepEqual([merged.courseId, merged.lastLessonId, Object.keys(merged.lessons), Object.keys(merged.concepts), merged.takenAsKnown], ['crs_m', 'les_2', ['les_1', 'les_2'], ['cpt_1', 'cpt_2'], { cpt_3: true }])
  assert.deepEqual(merged.events.map(event => event.at), ['2026-12-01', '2026-12-02', '2026-12-03'])
  assert.deepEqual([merged.evidenceLog.length, merged.evidenceLog[0].id, merged.evidenceLog.at(-1).id], [50, 'a30', 'b39'], 'as many as one course keeps, the latest')
  assert.deepEqual(mergeProgress([null, null], 'crs_m'), { courseId: 'crs_m', lastLessonId: null })
})

test('the plan points at the new course: exams, what was planned and what was ticked', () => {
  const plan = {
    settings: { weeklyMinutes: 300 },
    exams: [{ id: 'exm_1', courseId: 'crs_a' }, { id: 'exm_2', courseId: null }, { id: 'exm_3', courseId: 'crs_x' }],
    agenda: { '2026-12-01': [{ kind: 'review', refId: 'crs_a:cpt_1', courseId: 'crs_a', title: '分封制' }, { kind: 'lesson', refId: 'les_1', courseId: 'crs_a' }, { kind: 'review', refId: 'crs_x:cpt_9', courseId: 'crs_x' }] },
    checks: [{ refId: 'crs_a:cpt_1', kind: 'review', day: '2026-12-01', item: { kind: 'review', refId: 'crs_a:cpt_1', courseId: 'crs_a' } }, { refId: 'exm_1:m1', kind: 'mock', day: '2026-12-01', item: { kind: 'mock', refId: 'exm_1:m1', courseId: 'crs_a', examId: 'exm_1' } }, { refId: 'les_old', kind: 'lesson', day: '2026-11-01' }],
  }
  const moved = movePlan(plan, ({ courseId }) => (courseId === 'crs_a' ? 'crs_m' : courseId))
  assert.deepEqual(moved.exams.map(exam => exam.courseId), ['crs_m', null, 'crs_x'])
  assert.deepEqual(moved.agenda['2026-12-01'].map(item => [item.refId, item.courseId]), [['crs_m:cpt_1', 'crs_m'], ['les_1', 'crs_m'], ['crs_x:cpt_9', 'crs_x']])
  assert.deepEqual(moved.checks.map(check => [check.refId, check.item?.refId, check.item?.courseId]), [['crs_m:cpt_1', 'crs_m:cpt_1', 'crs_m'], ['exm_1:m1', 'exm_1:m1', 'crs_m'], ['les_old', undefined, undefined]])
  assert.deepEqual(moved.settings, plan.settings)
  assert.deepEqual(movePlan({}, () => 'crs_m'), {})
})

test('decks from before units had their own become one, each card still known by its old name', async () => {
  const decks = [{ courseId: 'crs_a', deck: { createdAt: '2026-10-01', cards: [{ id: 'c1', front: '甲' }, { id: 'c2', front: '乙' }], srs: { c2: { dueAt: 'x' } } } }, { courseId: 'crs_b', deck: null }, { courseId: 'crs_c', deck: { createdAt: '2026-10-02', cards: [{ id: 'c1', front: '丙' }], srs: {} } }]
  const deck = mergeDecks(decks)
  assert.deepEqual(deck.cards.map(card => [card.id, card.front, card.was.deck, card.was.id]), [['c1', '甲', 'crs_a', 'c1'], ['c2', '乙', 'crs_a', 'c2'], ['c3', '丙', 'crs_c', 'c1']])
  assert.deepEqual(deck.srs, { c2: { dueAt: 'x' } })
  assert.equal(mergeDecks([{ courseId: 'crs_b', deck: null }]), null)
  const twice = mergeDecks([{ courseId: 'crs_m', deck }])
  assert.equal(twice.cards[2].was.deck, 'crs_c', 'joined again, still by its first name')
  const store = { paths: { plan: () => 'plan', cards: () => 'cards', unitCards: () => 'none' }, readJson: async path => (path === 'cards' ? deck : null) }
  const exporter = createExports({ store, courses: { readCourse: async () => ({ id: 'crs_m', title: '历史', units: [] }) }, mistakes: { entries: async () => [] }, papers: {} })
  const { decks: out } = await exporter.anki({ courseId: 'crs_m' })
  assert.deepEqual(out.map(entry => [entry.id, entry.cards.map(card => card.id), entry.createdAt]), [['crs_a', ['c1', 'c2'], Date.parse('2026-10-01')], ['crs_c', ['c1'], Date.parse('2026-10-02')]])
  assert.deepEqual(out[0].cards[1].srs, { dueAt: 'x' })
})

// ── 让老师整理 ──────────────────────────────────────────────────────────────

test('the teacher\'s order and doubles become an outline, never at the cost of what was begun', () => {
  const merged = mergedCourse([A(), B()], { id: 'crs_merged1', title: '先秦史', at: 'now' })
  const outline = tidyOutline(merged, new Set(['les_atwo01']))
  assert.match(outline, /^1 aone01单元 \[from "aaaaaa课"\]\n1\.1 aone01章\n1\.1\.1 aone01讲 \(aone01概念\)\n1\.1\.2 atwo01讲 \(atwo01概念\) \[begun\]/u)
  assert.match(outline, /^3 bone01单元 \[from "bbbbbb课"\]$/mu)
  const say = raw => tidyUnits(merged, raw, { begun: new Set(['les_atwo01']), kept: new Set(['unt_atwo02']) })
  const tidied = say({ order: [3, 1, 2], drop: [{ lesson: '1.1.1', same: '3.1.1' }], rename: [{ unit: 1, title: '西周' }, { unit: 9, title: 'x' }], why: '把郡县制放到前面。' })
  assert.deepEqual(tidied.units.map(entry => entry.title), ['bone01单元', '西周', 'atwo02单元'])
  assert.deepEqual(tidied.order, ['bone01单元', '西周', 'atwo02单元'])
  assert.deepEqual(tidied.dropped, [{ title: 'aone01讲', unit: 'aone01单元', same: 'bone01讲', sameUnit: 'bone01单元' }])
  assert.deepEqual([tidied.renamed, tidied.why, tidied.missing], [[{ from: 'aone01单元', to: '西周' }], '把郡县制放到前面。', 0])
  // What may not be done is left undone.
  assert.deepEqual(say({ drop: [{ lesson: '1.1.2', same: '3.1.1' }] }).dropped, [], 'begun')
  assert.deepEqual(say({ drop: [{ lesson: '3.1.1', same: '3.1.2' }, { lesson: '3.1.2', same: '3.1.1' }] }).dropped.length, 1, 'one of two stays')
  assert.deepEqual(say({ drop: [{ lesson: '3.1.1', same: '3.1.2' }, { lesson: '3.1.2', same: '1.1.1' }] }).dropped.length, 1, 'nor one another goes for')
  assert.deepEqual(say({ drop: [{ lesson: '2.1.1', same: '3.1.1' }] }).dropped, [], 'the unit has cards')
  assert.deepEqual(say({ drop: [{ lesson: '7.7', same: '1.1.1' }, { lesson: '1.1.1', same: '1.1.1' }, null] }).dropped, [])
  const none = say({ order: [1, 2, 3], why: '不用动。' })
  assert.deepEqual([none.order, none.units.length, none.missing], [null, 3, 0])
  assert.deepEqual([say({ order: [2, 2, 'x', 99] }).missing, say({ order: [2] }).units.map(entry => entry.id)], [2, ['unt_atwo02', 'unt_aone01', 'unt_bone01']])
  assert.deepEqual(say(null).units.length, 3)
  // A unit whose lessons all go is gone.
  const gone = tidyUnits(merged, { drop: [{ lesson: '2.1.1', same: '3.1.1' }] }, {})
  assert.deepEqual(gone.units.map(entry => entry.id), ['unt_aone01', 'unt_bone01'])
  const diff = blueprintDiff(merged, { ...merged, units: tidied.units })
  assert.deepEqual([diff.unitsRenamed, diff.unitOrder, diff.removed.map(entry => entry.title), diff.changed], [[{ from: 'aone01单元', to: '西周' }], ['bone01单元', '西周', 'atwo02单元'], ['aone01讲'], []])
})

// ── the files ───────────────────────────────────────────────────────────────

const BOARD = { title: '分封制', pagesChecked: true, steps: [{ id: 's1', say: '讲分封。', ops: [{ id: 'o1', t: 'title', text: '分封制' }], check: { kind: 'choice', prompt: '谁分封？', options: [{ id: 'a', text: '周王' }, { id: 'b', text: '秦王' }], answer: 'a', conceptIds: ['cpt_aone01'] } }] }
const STEPS = [{ say: '我们开始。', ops: [{ t: 'title', text: '课' }] }, { say: '例子。', ops: [{ t: 'p', text: '例子' }] }, { say: '总结。', ops: [{ t: 'note', tone: 'key', text: '要点' }] }].map(line => JSON.stringify(line)).join('\n')

async function setup(t, { reply = () => '{}', list = [A(), B()] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aha-merge-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const answer = async request => { calls.push(request); const said = await reply(request); return typeof said === 'string' ? said : JSON.stringify(said) }
  const llm = { supportsImages: () => false, complete: answer, stream: async request => { const said = await answer(request); request.onText?.(said); return said } }
  const now = () => new Date('2026-12-31T10:00:00')
  const mistakes = createMistakes({ store })
  const pictures = createPictures({ store, llm, jobs, now })
  const learner = createLearner({ store, llm, now, mistakes })
  const courses = createCourses({ store, llm, jobs, mistakes, pictures, learner, now })
  const lessons = createLessons({ store, llm, jobs, courses, learner, mistakes, pictures, papers: createPapers({ store }), now })
  const merger = createMerger({ store, llm, jobs, courses, learner, pictures, now })
  t.after(async () => { jobs.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const made of list) await store.writeJson(store.paths.course(made.id), made)
  const book = (id, title, text) => Promise.all([store.writeJson(store.paths.material(id), { id, title, kind: 'markdown', chars: 10 }), store.writeJson(store.paths.materialChunks(id), [{ id: 'c1', section: title, text }])])
  await book('mat_booka01', '分封制讲义', '分封制：周王封诸侯。')
  await book('mat_bookb01', '郡县制讲义', '郡县制：皇帝派官员。')
  return { store, jobs, calls, courses, lessons, learner, merger, mistakes, pictures, now }
}

const read = (store, courseId, folder) => readdir(store.paths[folder](courseId)).catch(() => [])

test('everything the learner did goes along, and the courses it was made from step back as they were', async t => {
  const { store, jobs, calls, courses, lessons, learner, merger, mistakes, pictures } = await setup(t)
  await store.writeJson(store.paths.board('crs_aaaaaa', 'les_aone01'), BOARD)
  await store.writeJson(store.paths.practice('crs_aaaaaa', 'les_aone01'), { lessonId: 'les_aone01', items: [{ id: 'i1', kind: 'choice', prompt: '谁分封？', options: [{ id: 'a', text: '周王' }, { id: 'b', text: '秦王' }], answer: 'a', conceptIds: ['cpt_aone01'] }] })
  await store.writeJson(store.paths.unitQuiz('crs_bbbbbb', 'unt_bone01'), { unitId: 'unt_bone01', items: [] })
  await store.writeJson(store.paths.unitCards('crs_bbbbbb', 'unt_bone01'), { unitId: 'unt_bone01', cards: [{ id: 'c1', front: '甲', back: '乙' }], srs: {} })
  await store.writeJson(store.paths.sheet('crs_aaaaaa', 'unt_aone01'), { sections: [] })
  await store.writeJson(store.paths.handout('crs_aaaaaa', 'les_aone01'), { title: '讲义' })
  await store.writeJson(store.paths.asides('crs_aaaaaa', 'les_aone01'), { items: [] })
  await store.writeJson(store.paths.drill('crs_bbbbbb', 'cpt_bone01'), { conceptId: 'cpt_bone01', items: [] })
  await store.writeJson(store.paths.intake('crs_aaaaaa'), { questionnaire: { questions: [{ id: 'q1', prompt: '学过吗？', options: [{ id: 'a', label: '初中学过' }] }] }, answers: { q1: { choice: ['a'], other: '' } } })
  // A wrong answer with a photo, a lesson done, a review ticked, an exam.
  const [{ id: pictureId }] = [{ id: 'pic_answer01' }]
  await store.writeBlob(store.paths.pictureBlob(pictureId), Buffer.from('photo'))
  await store.writeJson(store.paths.picture(pictureId), { id: pictureId, answer: true, graded: 'image', mime: 'image/png', createdAt: '2026-12-31T00:00:00.000Z' })
  const source = { kind: 'practice', courseId: 'crs_aaaaaa', lessonId: 'les_aone01', itemId: 'i1' }
  const item = (await store.readJson(store.paths.practice('crs_aaaaaa', 'les_aone01'))).items[0]
  const answered = await lessons.record({ courseId: 'crs_aaaaaa', lessonId: 'les_aone01', conceptIds: ['cpt_aone01'], evidence: { kind: 'practice', score: 0, correct: false }, item: { source, response: 'b', sig: itemSig(item), pictureIds: [pictureId] } })
  await lessons.complete({ courseId: 'crs_aaaaaa', lessonId: 'les_atwo01' })
  await store.updateJson(store.paths.plan(), {}, () => ({ exams: [{ id: 'exm_history1', title: '期末', day: '2027-01-20', courseId: 'crs_aaaaaa' }], checks: [{ refId: 'crs_aaaaaa:cpt_aone01', kind: 'review', day: '2026-12-30', item: { kind: 'review', refId: 'crs_aaaaaa:cpt_aone01', courseId: 'crs_aaaaaa', title: 'aone01概念', minutes: 5 } }] }))
  await store.writeJson(store.paths.profile(), { version: 2, courses: { crs_aaaaaa: { title: 'aaaaaa课', goals: ['弄懂分封'], strengths: [], weaknesses: ['时间线'], notes: ['喜欢例子'], at: 'x' }, crs_bbbbbb: { title: 'bbbbbb课', goals: [], strengths: ['记忆好'], weaknesses: [], notes: ['语速快'], at: 'y' } } })
  // A lesson done has the tutor's note and the next lesson's board asked for
  // in the background: both, however slow the computer is, before counting.
  for (let tries = 0; tries < 2000 && calls.length < 2; tries += 1) await wait(2)
  await wait(20)
  const asked = calls.length
  assert.equal(asked, 2)

  const made = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史' }))
  assert.deepEqual([made.title, made.courses, made.exams], ['先秦史', 2, 1])
  assert.equal(calls.length, asked, 'no model is asked')
  const id = made.courseId
  const whole = await courses.get({ courseId: id })
  assert.deepEqual(whole.course.filing, { subject: 'history' }, 'the subject they share')
  assert.deepEqual([whole.ready.boards, whole.ready.practice, whole.ready.sheets, Object.keys(whole.ready.cards.units)], [['les_aone01'], ['les_aone01'], ['unt_aone01'], ['unt_bone01']])
  for (const [folder, name] of [['handoutsDir', 'les_aone01.json'], ['asidesDir', 'les_aone01.json'], ['quizzesDir', 'unt_bone01.json'], ['drillsDir', 'cpt_bone01.json']]) assert.deepEqual(await read(store, id, folder), [name], folder)
  assert.deepEqual([whole.progress.courseId, whole.progress.lessons.les_atwo01.status, whole.progress.concepts.cpt_aone01.attempts], [id, 'done', 1])
  assert.equal(whole.mistakes.length, 1)

  // The photo is a copy: the mistake shows it, and either course can go.
  const [{ pictures: [copy] }] = (await mistakes.read(id))[0].attempts.map(attempt => attempt)
  assert.notEqual(copy.id, pictureId)
  assert.deepEqual((await pictures.get(copy.id)).owner, { courseId: id, key: itemKey(source), evidenceId: answered.evidenceId })
  assert.equal(whole.progress.evidenceLog.find(entry => entry.id === answered.evidenceId).item.pictures[0].id, copy.id, 'the same copy for both places')
  assert.equal(String(await store.readBlob(store.paths.pictureBlob(copy.id))), 'photo')

  // The plan, the exam and the tutor's notes.
  const plan = await learner.plan({ today: '2026-12-31' })
  assert.deepEqual(plan.exams.map(exam => exam.courseId), [id])
  assert.deepEqual(plan.calendar.find(day => day.day === '2026-12-30').items.map(entry => [entry.refId, entry.checked]), [[`${id}:cpt_aone01`, 'manual']])
  assert.deepEqual([...new Set(plan.plan.courses.map(entry => entry.courseId))], [id], 'nothing is planned twice')
  assert.deepEqual(plan.rounds.map(round => [round.courseId, round.examId]), [[id, 'exm_history1']])
  const profile = await learner.getProfile()
  assert.deepEqual(Object.keys(profile.courses), [id])
  assert.deepEqual([profile.courses[id].goals, profile.courses[id].strengths, profile.courses[id].notes], [['弄懂分封'], ['记忆好'], ['喜欢例子', '语速快']])
  assert.deepEqual((await learner.reviewSession({ today: '2027-01-02', courseId: id })).items.map(entry => entry.courseId), [])

  // The old ones: archived, their files untouched.
  const rows = await courses.list()
  assert.deepEqual(rows.filter(row => row.archived).map(row => [row.id, row.mergedInto?.title]).sort(), [['crs_aaaaaa', '先秦史'], ['crs_bbbbbb', '先秦史']])
  assert.equal(rows.find(row => row.id === id).mergedFrom, 2)
  assert.deepEqual((await store.readJson(store.paths.course('crs_aaaaaa'))).units.map(entry => entry.id), ['unt_aone01', 'unt_atwo02'])
  assert.equal((await mistakes.read('crs_aaaaaa'))[0].attempts[0].pictures[0].id, pictureId)

  // Deleting an old one takes only its own photo.
  await courses.remove({ courseId: 'crs_aaaaaa' })
  assert.equal(await pictures.get(pictureId), null)
  assert.ok(await pictures.get(copy.id))
  await assert.rejects(merger.split({ courseId: id }), error => error.code === 'merge-gone')
})

test('split, the courses are back as they were and the merged one is archived with what was learned since', async t => {
  const { store, jobs, courses, learner, lessons, merger } = await setup(t)
  await store.writeJson(store.paths.plan(), { exams: [{ id: 'exm_bexam001', title: '期中', day: '2027-01-20', courseId: 'crs_bbbbbb' }], checks: [{ refId: 'crs_aaaaaa:cpt_aone01', kind: 'review', day: '2026-12-30', item: { kind: 'review', refId: 'crs_aaaaaa:cpt_aone01', courseId: 'crs_aaaaaa' } }] })
  const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_bbbbbb', 'crs_aaaaaa'], title: '先秦史', subject: '先秦' }))
  assert.deepEqual((await courses.readCourse(courseId)).filing, { subject: '先秦', own: ['subject'] })
  await lessons.complete({ courseId, lessonId: 'les_bone01' })
  await learner.addExam({ title: '新考试', day: '2027-02-01', courseId })
  const { courses: back } = await merger.split({ courseId })
  assert.deepEqual(back.map(entry => entry.title), ['bbbbbb课', 'aaaaaa课'])
  const rows = await courses.list()
  assert.deepEqual(rows.map(row => [row.id, row.archived, row.mergedInto]).sort(), [['crs_aaaaaa', false, undefined], ['crs_bbbbbb', false, undefined], [courseId, true, undefined]].sort())
  assert.equal(rows.find(row => row.id === 'crs_bbbbbb').progress.done, 0, 'as it was')
  assert.equal(rows.find(row => row.id === courseId).progress.done, 1, 'nothing is lost')
  const plan = await store.readJson(store.paths.plan())
  assert.deepEqual(plan.exams.map(exam => exam.courseId), ['crs_bbbbbb', courseId], 'an exam added since stays where it was added')
  assert.equal(plan.checks[0].refId, 'crs_aaaaaa:cpt_aone01')
  await assert.rejects(merger.split({ courseId: 'crs_aaaaaa' }), error => error.code === 'invalid')
  // And they can be joined again, and that one with others: then it is split first.
  const again = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '' }))
  assert.equal(again.title, 'aaaaaa课')
  await store.writeJson(store.paths.course('crs_cccccc'), course('cccccc', [unit('cone01', lesson('cone01'))]))
  const outer = await finish(jobs, merger.merge({ courseIds: [again.courseId, 'crs_cccccc'], title: '历史' }))
  await assert.rejects(merger.split({ courseId: again.courseId }), error => error.code === 'merge-joined')
  assert.deepEqual((await merger.split({ courseId: outer.courseId })).courses.map(entry => entry.id), [again.courseId, 'crs_cccccc'])
  assert.equal((await merger.split({ courseId: again.courseId })).courses.length, 2)
})

test('joined across subjects it belongs to none; without knowing all of them, nobody has said yet', async t => {
  for (const [filing, wanted] of [[{ subject: 'math' }, { subject: null }], [{ subject: null }, { subject: null }], [undefined, undefined]]) {
    const { store, jobs, merger } = await setup(t, { list: [A(), { ...B(), filing }] })
    const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '两门课' }))
    assert.deepEqual((await store.readJson(store.paths.course(courseId))).filing, wanted)
  }
})

test('what cannot be joined is refused before anything is written', async t => {
  // A copy of a course has its ids; so does a lesson moved to a unit of its own there.
  const copy = { ...A(), id: 'crs_dddddd' }
  const moved = course('eeeeee', [{ ...unit('eone01'), lectures: A().units.at(-1).lectures }])
  const { store, jobs, merger } = await setup(t, { list: [A(), B(), { ...course('cccccc', [unit('cone01', lesson('cone01'))]), status: 'blueprint' }, copy, moved] })
  assert.throws(() => merger.merge({ courseIds: ['crs_aaaaaa', 'crs_aaaaaa'] }), error => error.code === 'merge-two')
  const refused = async ids => (await settle(jobs, merger.merge({ courseIds: ids }))).error.code
  assert.equal(await refused(['crs_aaaaaa', 'crs_cccccc']), 'merge-not-ready')
  assert.equal(await refused(['crs_aaaaaa', 'crs_missing1']), 'not-found')
  assert.equal(await refused(['crs_aaaaaa', 'crs_dddddd']), 'merge-overlap')
  assert.equal(await refused(['crs_bbbbbb', 'crs_eeeeee', 'crs_aaaaaa']), 'merge-overlap')
  const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史' }))
  assert.equal(await refused([courseId, 'crs_aaaaaa']), 'merge-overlap')
  assert.equal((await store.listIds(store.paths.courses(), 'crs')).length, 6)
})

test('a merge that breaks off leaves everything as it was', async t => {
  const { store, jobs, courses, merger, learner } = await setup(t)
  await store.writeJson(store.paths.plan(), { exams: [{ id: 'exm_bexam001', title: '期中', day: '2027-01-20', courseId: 'crs_bbbbbb' }] })
  const broken = { ...learner, joinNotes: async () => { throw new Error('disk full') } }
  const failing = createMerger({ store, jobs, courses, learner: broken, pictures: { copyAnswers: async () => new Map(), removeCourse: async () => undefined } })
  assert.equal((await settle(jobs, failing.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'] }))).status, 'failed')
  assert.deepEqual((await store.listIds(store.paths.courses(), 'crs')).sort(), ['crs_aaaaaa', 'crs_bbbbbb'])
  assert.deepEqual((await courses.list()).map(row => row.archived), [false, false])
  assert.equal((await store.readJson(store.paths.plan())).exams[0].courseId, 'crs_bbbbbb')
  assert.equal((await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'] }))).courses, 2)
})

test('its lessons are written from their own course\'s books and answers', async t => {
  const { store, jobs, calls, lessons, merger } = await setup(t, { reply: ({ user }) => (user.includes('Teach this lesson') ? STEPS : { lessons: {} }) })
  const intake = (label) => ({ questionnaire: { questions: [{ id: 'q1', prompt: '学过吗？', options: [{ id: 'a', label }] }] }, answers: { q1: { choice: ['a'], other: '' } } })
  await store.writeJson(store.paths.intake('crs_aaaaaa'), intake('初中学过'))
  await store.writeJson(store.paths.intake('crs_bbbbbb'), intake('完全没学过'))
  const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史' }))
  const started = await lessons.prepare({ courseId, lessonId: 'les_bone01' })
  await finish(jobs, started.job)
  const { user } = calls.find(call => call.user.includes('Teach this lesson'))
  assert.match(user, /<course>\n先秦史 \(advanced\) — 郡县制的来历/u)
  assert.match(user, /皇帝派官员/u)
  assert.doesNotMatch(user, /周王封诸侯/u)
  assert.match(user, /完全没学过/u)
  assert.doesNotMatch(user, /初中学过/u)
  assert.match(user, /Unit 1: aone01单元/u, 'what the whole course taught before it')
  // A remedial lesson put into it is saved with the whole course as it is.
  const saved = await store.readJson(store.paths.course(courseId))
  assert.deepEqual([saved.materialIds, saved.summary.startsWith('由《'), saved.parts.length], [['mat_booka01', 'mat_bookb01'], true, 2])
})

test('a course made from one of them goes on learning from it', async t => {
  const { store, jobs, merger } = await setup(t)
  const material = courseMaterialId('crs_aaaaaa')
  await store.writeJson(store.paths.board('crs_aaaaaa', 'les_aone01'), BOARD)
  await store.writeJson(store.paths.progress('crs_aaaaaa'), { courseId: 'crs_aaaaaa', lessons: { les_aone01: { status: 'done' } } })
  const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史' }))
  await store.writeJson(store.paths.board(courseId, 'les_atwo01'), { ...BOARD, title: '宗法制' })
  await store.writeJson(store.paths.board(courseId, 'les_bone01'), BOARD)
  await store.updateJson(store.paths.progress(courseId), null, progress => ({ ...progress, lessons: { ...progress.lessons, les_atwo01: { status: 'done' }, les_bone01: { status: 'done' } } }))
  const [{ meta, chunks }] = await readMaterials(store, [material])
  assert.deepEqual([meta.title, meta.taught, meta.total, chunks.map(chunk => chunk.section)], ['aaaaaa课', 2, 3, ['aone01讲', 'atwo01讲']], 'its own lessons only, with the one taught since')
  await merger.split({ courseId })
  assert.equal((await readMaterials(store, [material]))[0].meta.taught, 1, 'itself again')
})

test('让老师整理 proposes an order and what to leave out, to apply like any change', async t => {
  let round = 0
  const { store, jobs, calls, courses, merger } = await setup(t, { reply: () => { round += 1; return round === 1 ? { order: [3], drop: [] } : { order: [3, 1, 2], drop: [{ lesson: '1.1.1', same: '3.1.1' }, { lesson: '1.1.2', same: '3.1.2' }], rename: [], why: '先讲郡县制。' } } })
  await store.writeJson(store.paths.progress('crs_aaaaaa'), { courseId: 'crs_aaaaaa', lessons: { les_atwo01: { status: 'learning' } } })
  const { courseId } = await finish(jobs, merger.merge({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史' }))
  const { proposal } = await finish(jobs, merger.tidy({ courseId }))
  assert.equal(calls.length, 2, 'an order that forgets units is asked for again')
  assert.match(calls[0].user, /1\.1\.2 atwo01讲 \(atwo01概念\) \[begun\]/u)
  assert.match(calls[1].user, /"order" leaves out 2 of the 3 units/u)
  assert.deepEqual(proposal.tidy, { dropped: [{ title: 'aone01讲', unit: 'aone01单元', same: 'bone01讲', sameUnit: 'bone01单元' }], why: '先讲郡县制。' })
  assert.deepEqual(flattenLessons(await courses.readCourse(courseId)).length, 5, 'nothing changes before the learner says so')
  const { course: tidied } = await courses.applyProposal({ courseId })
  assert.deepEqual(flattenLessons(tidied).map(row => row.lesson.id), ['les_bone01', 'les_btwo01', 'les_atwo01', 'les_athr01'])
  assert.deepEqual([tidied.parts.length, tidied.origin.kind, tidied.materialIds.length], [2, 'merged', 2])
  assert.deepEqual(tidied.units[0].lectures[0].lessons[0].sources[0].materialId, 'mat_bookb01')
})

test('the browser\'s calls name courses and nothing else', async t => {
  const { jobs, courses, merger, store } = await setup(t)
  const routes = createRoutes({ courses, merger, jobs, filing: {} })
  for (const bad of [{}, { courseIds: [] }, { courseIds: ['crs_aaaaaa', '../x'] }, { courseIds: 'crs_aaaaaa' }, { courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], subject: 7 }]) await assert.rejects(async () => routes['course/merge'](bad), error => error.code === 'invalid', JSON.stringify(bad))
  const { courseId } = await finish(jobs, routes['course/merge']({ courseIds: ['crs_aaaaaa', 'crs_bbbbbb'], title: '先秦史', subject: null }).job)
  assert.deepEqual((await store.readJson(store.paths.course(courseId))).filing, { subject: null, own: ['subject'] })
  await assert.rejects(async () => routes['course/split']({ courseId: 'x' }), error => error.code === 'invalid')
  assert.equal((await routes['course/split']({ courseId })).courses.length, 2)
})
