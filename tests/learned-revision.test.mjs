import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons, lessonMark, nextLesson } from '../src/core/course-model.js'
import { mergedCourse } from '../src/core/merge.js'
import { createConceptState, applyEvidence } from '../src/core/mastery.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createMerger } from '../src/host/merge.js'
import { createPictures } from '../src/host/pictures.js'
import { createStore } from '../src/host/store.js'

// Changing the outline of a course one is in the middle of: the teacher is
// told what has been learned, that stays, and a lesson prepared ahead is
// prepared again when the change reached it (GitHub issue #11).

const lesson = (name, title, more = {}) => ({ id: `les_${name}`, title, summary: `${title}的内容`, objectives: [`会${title}`], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 15, kind: 'lesson', depth: 'definition', ...more })
const unit = (name, title, ...lessons) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${title}章`, summary: '', lessons }] })
const course = (name, units, more = {}) => ({ id: `crs_${name}`, title: `${name}课`, emoji: '📐', summary: 's', level: '入门', language: 'zh-CN', goal: 'g', status: 'ready', units, projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: null }, requiresAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...more })
const GAOSHU = () => course('gaoshu', [unit('weifenx', '微分学', lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('weifen', '微分')), unit('jifenxx', '积分学', lesson('jifen1', '不定积分'), lesson('jifen2', '定积分'))])
const answered = (id, name, ...right) => right.reduce((state, ok, index) => applyEvidence(state, { kind: 'practice', score: ok ? 1 : 0, correct: ok, confidence: 'sure' }, Date.parse('2026-12-20T02:00:00Z') + index * 86_400_000), createConceptState(id, name))
const PROGRESS = () => ({ courseId: 'crs_gaoshu', lessons: { les_jixian: { status: 'done' }, les_daoshu: { status: 'done' } }, concepts: { cpt_jixian: answered('cpt_jixian', '极限', true, true, true, true), cpt_daoshu: answered('cpt_daoshu', '导数', true, false, false) }, reviews: {}, practice: {}, projects: {}, events: [], lastLessonId: 'les_daoshu' })

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })
async function finish(jobs, started) {
  for (let attempt = 0; attempt < 1500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
      return job.result
    }
    await wait(2)
  }
  throw new Error('job timed out')
}
const block = (text, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'u').exec(text)?.[1]

// answer(request): what the model says; undefined for the usual board,
// practice and the like.
async function setup(t, answer = () => undefined, courses = [GAOSHU()], progress = [PROGRESS()]) {
  const root = await mkdtemp(join(tmpdir(), 'aha-learned-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const model = { hold: null }
  const reply = async request => {
    calls.push(request)
    const said = await answer(request)
    if (said !== undefined) return typeof said === 'string' ? said : JSON.stringify(said)
    if (request.user.includes('Teach this lesson')) {
      if (model.hold) await model.hold
      const goal = /Objectives: (.*)/u.exec(request.user)[1]
      return ['开头', '中间', '结尾'].map(word => JSON.stringify({ say: `${word}：${goal}`, ops: [{ t: 'p', text: word }] })).join('\n')
    }
    if (request.user.includes('For EACH lesson')) {
      if (model.hold) await model.hold
      const lessons = [...request.user.matchAll(/\[(les_[a-z0-9]+)\] ([^|]*)\|/gu)]
      return JSON.stringify({ lessons: Object.fromEntries(lessons.map(([, id, title]) => [id, { items: [{ kind: 'blank', prompt: `${title.trim()}？`, answer: ['对'] }] }])) })
    }
    return '{}'
  }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const pictures = createPictures({ store, llm, jobs })
  const learner = createLearner({ store, llm })
  const service = createCourses({ store, llm, jobs, learner, pictures })
  const lessons = createLessons({ store, llm, jobs, courses: service, pictures, learner: { ...learner, noteLesson: async () => undefined } })
  const merger = createMerger({ store, llm, jobs, courses: service, learner, pictures })
  t.after(async () => {
    jobs.dispose()
    await wait(20)
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  })
  for (const entry of courses) await store.writeJson(store.paths.course(entry.id), entry)
  for (const entry of progress) await store.writeJson(store.paths.progress(entry.courseId), entry)
  return { store, jobs, calls, model, courses: service, lessons, learner, merger, run: started => finish(jobs, started), prompts: text => calls.filter(call => call.user.includes(text)) }
}
const titles = outline => outline.units.map(entry => flattenLessons({ units: [entry] }).map(row => row.lesson.title))
// A revision as a model writes it that keeps to the rules: what was learned by
// its id alone. edit(units): changes them.
const revision = edit => request => {
  if (!request.user.includes('Apply the change request and return the complete revised blueprint')) return undefined
  const current = JSON.parse(block(request.user, 'current_blueprint'))
  for (const { lectures } of current.units) for (const lecture of lectures) lecture.lessons = lecture.lessons.map(entry => (entry.learned ? { id: entry.id } : entry))
  return { ...current, removed: [], ...edit(current.units) }
}
const GOAL = '我要考研，数学一 120 分以上。学过的不用重学，不够深的加深，没学过的补上。'

test('the teacher is told what has been learned and how well, and the rest as before', async t => {
  const { courses, run, calls } = await setup(t, revision(() => ({})))
  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  const { user } = calls[0]
  const shown = flattenLessons(JSON.parse(block(user, 'current_blueprint'))).map(row => row.lesson)
  assert.deepEqual(shown.map(({ title, learned, shaky }) => [title, learned, shaky]), [['极限', 'well', undefined], ['导数', 'shaky', ['导数']], ['微分', undefined, undefined], ['不定积分', undefined, undefined], ['定积分', undefined, undefined]])
  assert.match(user, /These lessons stay exactly as they are\. Write each as \{"id":"<its id>"\} alone/u)
  assert.match(user, /name its id in "removed", a list beside "units"/u)
})

test('before anything is learned a revision asks what it always did', async t => {
  const { courses, run, calls } = await setup(t, revision(() => ({})), [GAOSHU()], [])
  const { proposal } = await run(courses.revise({ courseId: 'crs_gaoshu', instruction: '第二单元讲浅一点' }))
  assert.doesNotMatch(calls[0].user, /learned/u)
  assert.deepEqual(proposal.blueprint.units, GAOSHU().units)
  assert.deepEqual([proposal.removed, proposal.deeper], [[], {}])
})

test('a course is taken to a higher goal: what was learned stays, lessons go on from it', async t => {
  const { courses, run, store } = await setup(t, revision(units => {
    units[0].lectures[0].lessons.splice(2, 0, { title: '导数的证明题', objectives: ['会证明可导性'], concepts: ['可导性证明'], requires: ['导数'], estMinutes: 25, depth: 'derivation', deepens: 'les_daoshu' })
    units[0].lectures[0].lessons[3].objectives = ['会用微分证明不等式']
    units.push({ title: '中值定理', lectures: [{ title: '中值定理', lessons: [{ title: '拉格朗日中值定理', objectives: ['会用它证明'], concepts: ['拉格朗日中值定理'], estMinutes: 25 }] }] })
    return { title: '高数（考研数学一）', level: '考研' }
  }))
  await store.writeJson(store.paths.mistakes('crs_gaoshu'), { items: [] })
  const { proposal } = await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  const before = await courses.get({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(before.course), [['极限', '导数', '微分'], ['不定积分', '定积分']], 'nothing changes before it is applied')
  assert.deepEqual(titles(before.proposal.blueprint), [['极限', '导数', '导数的证明题', '微分'], ['不定积分', '定积分'], ['拉格朗日中值定理']])
  const deeper = flattenLessons(before.proposal.blueprint)[2].lesson
  assert.deepEqual(before.proposal.deeper, { [deeper.id]: 'les_daoshu' })
  assert.deepEqual(before.proposal.learned, { lessons: ['les_jixian', 'les_daoshu'], weak: ['导数'] })
  assert.equal(proposal.learned, undefined, 'looked up when it is shown, not kept')

  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual([after.title, after.level, after.status], ['高数（考研数学一）', '考研', 'ready'])
  const lessons = flattenLessons(after).map(row => row.lesson)
  assert.deepEqual(lessons.slice(0, 2), flattenLessons(GAOSHU()).slice(0, 2).map(row => row.lesson))
  const { progress } = await courses.get({ courseId: 'crs_gaoshu' })
  assert.equal(nextLesson(after, progress).lesson.title, '导数的证明题', 'that is what comes next')
  assert.equal(progress.concepts[lessons[2].concepts[0].id], undefined)
})

test('what an answer does not say of the course stays as it was', async t => {
  const project = { id: 'prj_aaaaaa1', title: '估算桥梁', kind: 'analysis', brief: 'b', skills: [], milestones: [], rubric: [], starterFiles: [], unitId: 'unt_jifenxx' }
  let more = {}
  const { courses, run } = await setup(t, request => {
    if (!request.user.includes('return the complete revised blueprint')) return undefined
    return { units: JSON.parse(block(request.user, 'current_blueprint')).units, ...more }
  }, [{ ...GAOSHU(), subtitle: '期末及格', projects: [project] }])
  const revise = async said => { more = said; return (await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))).proposal.blueprint }
  const { title, subtitle, emoji, summary, level, projects } = await revise({ level: null, title: ' ' })
  assert.deepEqual([title, subtitle, emoji, summary, level, projects], ['gaoshu课', '期末及格', '📐', 's', '入门', [project]])
  assert.deepEqual([(await revise({ level: '考研' })).level, (await revise({ projects: [] })).projects], ['考研', []], 'what it does say counts')
})

test('a learned lesson written anew goes back once; a request to take one out is followed', async t => {
  let answer = 0
  const { courses, run, calls } = await setup(t, request => {
    answer += 1
    if (answer === 1) return revision(units => { units[0].lectures[0].lessons[1] = { id: 'les_daoshu', title: '导数', objectives: ['会证明可导性'], concepts: ['可导性'] }; return {} })(request)
    return revision(units => { units[0].lectures[0].lessons.splice(1, 1); return { removed: ['les_daoshu'] } })(request)
  })
  const { proposal } = await run(courses.revise({ courseId: 'crs_gaoshu', instruction: '去掉导数这一讲' }))
  assert.equal(calls.length, 2)
  assert.match(calls[1].user, /Problem: The learner has begun these lessons, and they stay as they are: "导数" \(les_daoshu\)/u)
  assert.deepEqual([proposal.removed, titles(proposal.blueprint)[0]], [['les_daoshu'], ['极限', '微分']])
  assert.deepEqual((await courses.get({ courseId: 'crs_gaoshu' })).proposal.learned.lessons, ['les_jixian', 'les_daoshu'], 'so that the preview can say it was learned')
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(after)[0], ['极限', '微分'])
})

test('a teacher that leaves learned lessons out twice gets them put back', async t => {
  const { courses, run, calls } = await setup(t, revision(units => ({ units: units.slice(1) })))
  const { proposal } = await run(courses.revise({ courseId: 'crs_gaoshu', instruction: '只留下积分学' }))
  assert.equal(calls.length, 2)
  assert.match(calls[1].user, /These lessons the learner has begun are missing: "极限" \(les_jixian\), "导数" \(les_daoshu\)/u)
  assert.deepEqual(titles(proposal.blueprint), [['极限', '导数'], ['不定积分', '定积分']])
})

test('what is learned while a change waits stays too, and so does a lesson added meanwhile', async t => {
  const { courses, lessons, run, store } = await setup(t, revision(units => {
    Object.assign(units[0].lectures[0].lessons[2], { title: '微分的应用', objectives: ['会用微分估算'] })
    units[1].lectures[0].lessons.splice(0, 1)
    return {}
  }))
  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  // The learner takes 微分 as it is, badly, which brings a remedial lesson.
  await lessons.savePosition({ courseId: 'crs_gaoshu', lessonId: 'les_weifen', stepIndex: 2 })
  await lessons.record({ courseId: 'crs_gaoshu', lessonId: 'les_weifen', evidence: { kind: 'check', score: 0, correct: false, confidence: 'sure' } })
  const { inserted } = await lessons.complete({ courseId: 'crs_gaoshu', lessonId: 'les_weifen' })
  assert.equal(inserted.title, '巩固：微分')
  const { proposal } = await courses.get({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(proposal.blueprint), [['极限', '导数', '微分', '巩固：微分'], ['定积分']])
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(after), [['极限', '导数', '微分', '巩固：微分'], ['定积分']])
  assert.equal(await store.exists(store.paths.proposal('crs_gaoshu')), false)
})

test('materials that join a course never take a learned lesson out', async t => {
  const { courses, run, calls, store } = await setup(t, request => {
    if (!request.user.includes('The learner added these materials')) return undefined
    const current = JSON.parse(block(request.user, 'current_blueprint'))
    current.units[0].lectures[0].lessons = [{ id: 'les_jixian' }, { title: '泰勒公式', concepts: ['泰勒公式'], deepens: 'les_daoshu' }]
    return { ...current, removed: ['les_daoshu'] }
  })
  await store.writeJson(store.paths.material('mat_taylor01'), { id: 'mat_taylor01', title: '泰勒讲义', kind: 'pdf', chars: 20, createdAt: '2026-12-31T00:00:00.000Z', brief: { summary: 's', topics: [] } })
  await store.writeJson(store.paths.materialChunks('mat_taylor01'), [{ id: 'c1', text: '泰勒公式与余项。' }])
  const { proposal } = await run(courses.addMaterials({ courseId: 'crs_gaoshu', materialIds: ['mat_taylor01'] }))
  assert.match(calls[0].user, /Never leave a "learned" lesson out\./u)
  assert.doesNotMatch(calls[0].user, /"removed"/u)
  assert.deepEqual([proposal.removed, titles(proposal.blueprint)[0]], [[], ['极限', '泰勒公式', '导数']])
  assert.deepEqual(Object.values(proposal.deeper), ['les_daoshu'])
})

// A textbook with two sections; its second is what 导数 teaches.
async function textbook(store) {
  await store.writeJson(store.paths.material('mat_jiaocai1'), { id: 'mat_jiaocai1', title: '高数教材', kind: 'pdf', pages: 2, chars: 40, createdAt: '2026-12-31T00:00:00.000Z', brief: { summary: 's', topics: [] }, outline: { source: 'bookmarks', entries: [{ title: '1.1 极限', level: 1, first: 1, last: 1, page: 1, end: 1 }, { title: '1.2 导数', level: 1, first: 2, last: 2, page: 2, end: 2 }] } })
  await store.writeJson(store.paths.materialChunks('mat_jiaocai1'), [{ id: 'c1', text: '极限的定义。', page: 1 }, { id: 'c2', text: '导数的定义。', page: 2 }])
}

test('a learned lesson is told where it is in new materials, and nothing else of it changes', async t => {
  const { courses, run, calls, store } = await setup(t, request => {
    if (!request.user.includes('The learner added these materials')) return undefined
    const current = JSON.parse(block(request.user, 'current_blueprint'))
    current.units[0].lectures[0].lessons = current.units[0].lectures[0].lessons.map(({ id, learned, ...entry }) => (learned ? { id, src: [id === 'les_jixian' ? 'M1.1' : 'M1.2'] } : { id, ...entry }))
    return current
  })
  await textbook(store)
  await run(courses.addMaterials({ courseId: 'crs_gaoshu', materialIds: ['mat_jiaocai1'] }))
  assert.match(calls[0].user, /alone, or as \{"id":"<its id>","src":\["M1\.2"\]\} when the new materials have entries on what it teaches/u)
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  const [jixian, daoshu, weifen] = flattenLessons(after).map(row => row.lesson)
  assert.deepEqual([jixian, daoshu].map(entry => entry.sources.map(source => source.title)), [['1.1 极限'], ['1.2 导数']])
  const { sources: _sources, ...rest } = daoshu
  assert.deepEqual(rest, lesson('daoshu', '导数'))
  assert.equal(weifen.sources, undefined)
})

// ── a large course, unit by unit ────────────────────────────────────────────

test('a large course is told unit by unit what was learned, and keeps it', async t => {
  const big = course('daxing', [unit('weifenx', '微分学', lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('weifen', '微分')), unit('jifenxx', '积分学', lesson('jifen1', '不定积分')), unit('jihexx', '几何', lesson('jihe01', '向量'))], { scope: 'system', assumed: [] })
  const progress = { ...PROGRESS(), courseId: 'crs_daxing', lessons: { ...PROGRESS().lessons, les_jihe01: { status: 'done' } } }
  const { courses, run, prompts } = await setup(t, ({ user }) => {
    if (user.includes('Decide what this change does to the course')) return { units: [{ index: 0, change: '导数后面加证明题' }], add: [], remove: [2], course: { title: '高数（考研）', level: 'advanced', summary: '给考研的同学。', subtitle: '' } }
    if (!user.includes('Rewrite unit')) return undefined
    const lectures = JSON.parse(block(user, 'current_unit'))
    lectures[0].lessons = [{ id: 'les_jixian' }, { id: 'les_daoshu' }, { title: '导数的证明题', objectives: ['会证'], concepts: ['可导性证明'], requires: ['导数'], estMinutes: 25, deepens: 'les_daoshu' }, lectures[0].lessons[2]]
    return { lectures, removed: [] }
  }, [big], [progress])
  const { proposal } = await run(courses.revise({ courseId: 'crs_daxing', instruction: '加深导数，几何整个单元不要了' }))
  const [route] = prompts('Decide what this change does to the course')
  assert.match(block(route.user, 'course_outline'), /^0: 微分学 — 极限 \[learned\]; 导数 \[learned, shaky\]; 微分\n1: 积分学 — 不定积分\n2: 几何 — 向量 \[learned\]$/u)
  assert.match(route.user, /These lessons stay as they are whatever the change is/u)
  assert.equal(block(route.user, 'course'), 'daxing课 (入门) — s')
  const [unitCall] = prompts('Rewrite unit 1,')
  assert.equal(block(unitCall.user, 'course'), '高数（考研） (advanced) — 给考研的同学。', 'written for whom the course is from now on')
  const { title, level, summary, subtitle } = proposal.blueprint
  assert.deepEqual([title, level, summary, subtitle], ['高数（考研）', 'advanced', '给考研的同学。', big.subtitle ?? ''])
  assert.match(unitCall.user, /It has 3 lessons now\. Add only as many as the change needs/u)
  assert.match(unitCall.user, /a list beside "lectures"/u)
  assert.deepEqual(JSON.parse(block(unitCall.user, 'current_unit'))[0].lessons.map(entry => entry.learned), ['well', 'shaky', undefined])
  assert.deepEqual(titles(proposal.blueprint), [['极限', '导数', '导数的证明题', '微分'], ['不定积分']])
  assert.deepEqual([proposal.removed, Object.values(proposal.deeper)], [['les_jihe01'], ['les_daoshu']])
  assert.deepEqual(titles((await courses.applyProposal({ courseId: 'crs_daxing' })).course), [['极限', '导数', '导数的证明题', '微分'], ['不定积分']])
})

test('materials that join a large course take no learned lesson out of it either', async t => {
  const big = course('daxing', [unit('weifenx', '微分学', lesson('jixian', '极限'), lesson('daoshu', '导数')), unit('jifenxx', '积分学', lesson('jifen1', '不定积分'))], { scope: 'system', assumed: [] })
  const { courses, run, prompts, store } = await setup(t, ({ user }) => {
    if (user.includes('Decide which units take them up')) return { units: [{ index: 0, change: '用上教材' }], add: [], course: { title: '别的课' } }
    return user.includes('Rewrite unit') ? { lectures: [{ title: '微分学章', lessons: [{ id: 'les_jixian' }, { title: '夹逼准则', concepts: ['夹逼准则'], deepens: 'les_jixian' }] }], removed: ['les_daoshu'] } : undefined
  }, [big], [{ ...PROGRESS(), courseId: 'crs_daxing' }])
  await textbook(store)
  const { proposal } = await run(courses.addMaterials({ courseId: 'crs_daxing', materialIds: ['mat_jiaocai1'] }))
  assert.match(block(prompts('Decide which units take them up')[0].user, 'course_outline'), /极限 \[learned\]; 导数 \[learned, shaky\]/u)
  for (const { user } of prompts('Rewrite unit 1,')) assert.match(user, /Never leave a "learned" lesson out\./u)
  assert.deepEqual([proposal.removed, titles(proposal.blueprint), proposal.blueprint.title], [[], [['极限', '夹逼准则', '导数'], ['不定积分']], 'daxing课'])
})

test('a unit of a large course nothing was learned in is rewritten as before', async t => {
  const big = course('daxing', [unit('weifenx', '微分学', lesson('jixian', '极限')), unit('jifenxx', '积分学', lesson('jifen1', '不定积分'), lesson('jifen2', '定积分'))], { scope: 'system', assumed: [] })
  const { courses, run, prompts } = await setup(t, ({ user }) => {
    if (user.includes('Decide what this change does to the course')) return { units: [{ index: 1, change: '多一讲' }], add: [], remove: [] }
    if (!user.includes('Rewrite unit')) return undefined
    const lectures = JSON.parse(block(user, 'current_unit'))
    lectures[0].lessons.push({ title: '分部积分', concepts: ['分部积分'], estMinutes: 25 })
    return { lectures }
  }, [big], [{ ...PROGRESS(), courseId: 'crs_daxing' }])
  const { proposal } = await run(courses.revise({ courseId: 'crs_daxing', instruction: '积分多一讲' }))
  assert.deepEqual([proposal.blueprint.title, proposal.blueprint.level], [big.title, big.level], 'the course is what it was')
  const [unitCall] = prompts('Rewrite unit 2,')
  assert.match(unitCall.user, /About 2 lessons and never more than/u)
  assert.doesNotMatch(unitCall.user, /learned/u)
  assert.deepEqual(titles(proposal.blueprint), [['极限'], ['不定积分', '定积分', '分部积分']])
})

// ── what was prepared for a lesson the change reached ───────────────────────

const changedWeifen = revision(units => { units[0].lectures[0].lessons[2].objectives = ['会用微分证明不等式']; return {} })
const opening = { courseId: 'crs_gaoshu', lessonId: 'les_weifen' }

test('a lesson prepared ahead is prepared again once its outline changed, with its practice', async t => {
  const { courses, lessons, run, store } = await setup(t, changedWeifen)
  const first = await run((await lessons.prepare(opening)).job)
  assert.match(first.board.steps[0].say, /会微分/u)
  const practised = async () => { const set = await lessons.practice(opening); return set.practice ?? (await run(set.job)).sets[opening.lessonId] }
  const { createdAt } = await practised()
  assert.equal((await lessons.practice(opening)).practice.createdAt, createdAt)
  // Nothing changed for it: both stay.
  assert.match((await lessons.prepare(opening)).board.steps[0].say, /会微分/u)

  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  await courses.applyProposal({ courseId: 'crs_gaoshu' })
  const shown = await lessons.get(opening)
  assert.deepEqual([shown.board, shown.practice], [null, null], 'neither is given out any more')
  const again = await lessons.prepare(opening)
  assert.match((await run(again.job)).board.steps[0].say, /会用微分证明不等式/u)
  assert.ok(await practised())
  const { course: after } = await courses.get({ courseId: 'crs_gaoshu' })
  const mark = lessonMark(flattenLessons(after)[2].lesson)
  assert.equal((await store.readJson(store.paths.practice('crs_gaoshu', 'les_weifen'), null)).lessonMark, mark)
  assert.equal((await store.readJson(store.paths.board('crs_gaoshu', 'les_weifen'), null)).lessonMark, mark)
  assert.match((await lessons.prepare(opening)).board.steps[0].say, /证明不等式/u, 'once is enough')
})

// As a version before boards and practice kept a mark of their lesson left them.
const OLD_BOARD = { title: 't', lessonId: 'les_weifen', styleMark: '', createdAt: '2026-12-22T05:00:00Z', steps: [{ id: 's1', say: '旧板书', ops: [] }] }
const OLD_SET = { lessonId: 'les_weifen', items: [{ id: 'i1', kind: 'blank', prompt: '旧题', answer: ['x'], conceptIds: ['cpt_weifen'] }] }
async function oldWork({ store, lessons }) {
  await store.writeJson(store.paths.board('crs_gaoshu', 'les_weifen'), OLD_BOARD)
  await store.writeJson(store.paths.practice('crs_gaoshu', 'les_weifen'), OLD_SET)
  return async () => [(await lessons.prepare(opening)).board?.steps[0].say, (await lessons.practice(opening)).practice?.items[0].prompt]
}

test('what an older version prepared stays until the outline changes its lesson, by the teacher or by hand', async t => {
  const made = await setup(t, changedWeifen)
  const { courses, run, store } = made
  const given = await oldWork(made)
  const { course: same } = await courses.saveBlueprint({ courseId: 'crs_gaoshu', blueprint: { ...GAOSHU(), title: '高数' } })
  assert.equal(same.title, '高数')
  assert.deepEqual(await given(), ['旧板书', '旧题'])
  assert.equal((await store.readJson(store.paths.board('crs_gaoshu', 'les_weifen'), null)).lessonMark, undefined)

  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(await given(), [undefined, undefined], 'both are written again')

  const byHand = await setup(t)
  const again = await oldWork(byHand)
  const edited = GAOSHU()
  edited.units[0].lectures[0].lessons[2].depth = 'derivation'
  await byHand.courses.saveBlueprint({ courseId: 'crs_gaoshu', blueprint: edited })
  assert.deepEqual(await again(), [undefined, undefined])
})

test('a lesson that came with its board keeps it when it is renamed by hand, not when the teacher changes it', async t => {
  const made = await setup(t, changedWeifen, [{ ...GAOSHU(), origin: { kind: 'pack' } }])
  const { courses, run } = made
  const given = await oldWork(made)
  const edited = GAOSHU()
  edited.units[0].lectures[0].lessons[2].title = '微分学入门'
  await courses.saveBlueprint({ courseId: 'crs_gaoshu', blueprint: edited })
  assert.deepEqual(await given(), ['旧板书', '旧题'])
  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(await given(), [undefined, undefined])
})

test('a lesson begun keeps its board and the practice answered, also when it is renamed by hand', async t => {
  const made = await setup(t)
  const { courses, lessons } = made
  const given = await oldWork(made)
  await lessons.savePosition({ ...opening, stepIndex: 1 })
  await lessons.record({ ...opening, evidence: { kind: 'practice', score: 1, correct: true } })
  const edited = GAOSHU()
  Object.assign(edited.units[0].lectures[0].lessons[2], { title: '微分学入门', depth: 'application' })
  await courses.saveBlueprint({ courseId: 'crs_gaoshu', blueprint: edited })
  assert.deepEqual(await given(), ['旧板书', '旧题'])
})

test('work under way for a lesson the change reached is stopped and begun again', async t => {
  const { courses, lessons, run, store, model } = await setup(t, changedWeifen)
  let go
  model.hold = new Promise(resolve => { go = resolve })
  const stale = (await lessons.prepare(opening)).job
  const stalePractice = (await lessons.practice(opening)).job
  await run(courses.revise({ courseId: 'crs_gaoshu', instruction: GOAL }))
  await courses.applyProposal({ courseId: 'crs_gaoshu' })
  const fresh = (await lessons.prepare(opening)).job
  const freshPractice = (await lessons.practice(opening)).job
  assert.ok(fresh.id !== stale.id && freshPractice.id !== stalePractice.id)
  model.hold = null
  go()
  assert.match((await run(fresh)).board.steps[0].say, /证明不等式/u)
  await run(freshPractice)
  await wait(30)
  const { course: after } = await courses.get({ courseId: 'crs_gaoshu' })
  const mark = lessonMark(flattenLessons(after)[2].lesson)
  for (const path of [store.paths.board, store.paths.practice]) assert.equal((await store.readJson(path('crs_gaoshu', 'les_weifen'), null)).lessonMark, mark, 'the work that was stopped did not come after it')
})

test('让老师整理 and 对照教材 go by the same rules', async t => {
  const merged = mergedCourse([GAOSHU(), course('wuli11', [unit('lixuexx', '力学', lesson('lixue1', '牛顿定律'), lesson('lixue2', '导数在力学里'))])], { id: 'crs_merged', title: '理科', at: '2027-01-01T00:00:00.000Z' })
  const { courses, merger, run, prompts, store } = await setup(t, ({ user }) => (user.includes('The learner joined several courses') ? { order: [1, 2, 3], drop: [{ lesson: '3.1.2', same: '1.1.2' }], rename: [], why: 'w' } : undefined), [merged], [{ ...PROGRESS(), courseId: 'crs_merged' }])
  // Something was asked at the board of the lesson that would go: it is begun.
  await store.writeJson(store.paths.asides('crs_merged', 'les_lixue2'), { items: [{ id: 'asd_aaaaaa1', kind: 'question', question: 'q', anchorStepId: 's1', steps: [] }] })
  const { proposal } = await run(merger.tidy({ courseId: 'crs_merged' }))
  assert.match(block(prompts('The learner joined several courses')[0].user, 'outline'), /3\.1\.2 导数在力学里 \[begun\]/u)
  assert.deepEqual(proposal.tidy.dropped, [])
  assert.equal(proposal.base.length, 7)
})
