import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test } from 'node:test'

import { flattenLessons, lessonMark, LIMITS, nextLesson } from '../src/core/course-model.js'
import { mergedCourse } from '../src/core/merge.js'
import { applyEvidence, createConceptState } from '../src/core/mastery.js'
import { itemSig, noteAnswer } from '../src/core/mistakes.js'
import { createCard, review } from '../src/core/srs.js'
import { readTeaching } from '../src/host/context.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createMerger } from '../src/host/merge.js'
import { createPictures } from '../src/host/pictures.js'
import { createResearch } from '../src/host/research.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { addGoalExam, createUpgrades } from '../src/host/upgrade.js'

// 按新目标升级, from the goal to the course that is taken on to it or the
// 进阶版 made of it, with a made-up model (GitHub issue #11).

// At noon where the tests run: the plan goes by the learner's own days.
const NOW = () => new Date(2027, 0, 2, 12)
const TODAY = '2027-01-02'
const DAY = 86_400_000
const lesson = (name, title, more = {}) => ({ id: `les_${name}`, title, summary: `${title}的内容`, objectives: [`会${title}`], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 20, kind: 'lesson', depth: 'definition', ...more })
const unit = (name, title, ...lessons) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${title}章`, summary: '', lessons }] })
const course = (name, units, more = {}) => ({ id: `crs_${name}`, title: `${name}课`, emoji: '📐', summary: '给只求期末及格的人', level: '入门', language: 'zh-CN', goal: '期末及格', status: 'ready', units, projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: null, style: '严一点' }, requiresAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...more })
const GAOSHU = (more = {}) => course('gaoshu', [unit('weifenx', '微分学', lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('danzhe', '单调性')), unit('jifenxx', '积分学', lesson('jifen1', '不定积分'), lesson('jifen2', '定积分'), lesson('yingyo', '积分在生活里'))], more)
const answered = (id, name, ...right) => right.reduce((state, ok, index) => applyEvidence(state, { kind: 'practice', score: ok ? 1 : 0, correct: ok, confidence: 'sure' }, Date.parse('2026-12-20T02:00:00Z') + index * DAY), createConceptState(id, name))
const due = id => review(createCard(id, Date.parse('2026-12-20T02:00:00Z')), 'good', Date.parse('2026-12-20T02:00:00Z'))
const PROGRESS = () => ({ courseId: 'crs_gaoshu', lessons: { les_jixian: { status: 'done', completedAt: '2026-12-20T02:00:00.000Z' }, les_daoshu: { status: 'done', completedAt: '2026-12-21T02:00:00.000Z' } }, concepts: { cpt_jixian: answered('cpt_jixian', '极限', true, true, true), cpt_daoshu: answered('cpt_daoshu', '导数', true, false, false) }, reviews: { cpt_jixian: due('cpt_jixian'), cpt_daoshu: due('cpt_daoshu') }, practice: {}, projects: {}, events: [], evidenceLog: [], lastLessonId: 'les_daoshu' })
const ITEM = { id: 'i1', kind: 'blank', prompt: '$x^2$ 的导数？', answer: ['2x'], conceptIds: ['cpt_daoshu'] }
const MISTAKES = () => ({ items: noteAnswer([], { key: 'practice:les_daoshu:i1', sig: itemSig(ITEM), source: { kind: 'practice', lessonId: 'les_daoshu', itemId: 'i1' }, lessonId: 'les_daoshu', conceptIds: ['cpt_daoshu'], id: 'evd_aaaaaa1', at: '2026-12-30T02:00:00Z', score: 0, correct: false, response: 'x' }, ITEM) })

const GOAL = '考研数学一，120 分以上'
const COMPARED = { points: [
  { point: '极限', needs: '会算各种未定式', from: ['W1'], lessons: ['1.1.1'], reach: 'enough', weight: 3 },
  { point: '洛必达法则', needs: '会用它求未定式极限', from: ['W1', 'W2'], lessons: [], reach: 'none', weight: 3, ask: { kind: 'number', prompt: '$\\lim_{x\\to0}\\frac{\\sin x}{x}$ 是多少？', answer: 1, tolerance: 0, explanation: '重要极限' } },
  { point: '导数的定义', needs: '会用定义证明可导', from: [], lessons: ['1.1.2'], reach: 'deeper', weight: 3 },
  { point: '定积分', needs: '会算', lessons: ['2.1.2'], reach: 'enough', weight: 2 },
  { point: '不定积分', needs: '会凑微分和分部积分', lessons: ['2.1.1'], reach: 'deeper', weight: 2 },
  { point: '幂级数', needs: '会求和函数', lessons: [], reach: 'none', weight: 1, ask: { kind: 'choice', prompt: '收敛半径是？', options: ['1', '2'], answer: 0 } },
], beyond: '线性代数、概率论' }
const ACROSS = { queries: ['考研数学一 大纲'] }
const PAGES = { 'https://chsi.cn/dagang': '考研数学一大纲：高等数学部分要求理解极限的概念，掌握洛必达法则求未定式极限。' }

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })
async function finish(jobs, started) {
  for (let attempt = 0; attempt < 2500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
      return job.result
    }
    await wait(2)
  }
  throw new Error('job timed out')
}
const block = (text, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'u').exec(text)?.[1] ?? ''
const isCompare = request => request.user.includes('Set what the new goal demands beside')
const isPlan = request => request.user.includes('Change the blueprint so that it takes the learner')
// The numbers of what is to be learned, by name.
const numbersIn = user => Object.fromEntries([...`${block(user, 'to_learn')}\n${block(user, 'to_keep')}`.matchAll(/^(R\d+) ([^:[\n]+?)(?::| \[)/gmu)].map(([, number, name]) => [name, number]))

// The outline as a teacher that keeps to the rules changes it.
function planned(user, edit = () => ({})) {
  const current = JSON.parse(block(user, 'current_blueprint'))
  const R = numbersIn(user)
  for (const { lectures } of current.units) for (const lecture of lectures) lecture.lessons = lecture.lessons.map(entry => (entry.learned ? { id: entry.id } : entry))
  const [weifen, jifen] = current.units
  const first = weifen.lectures[0].lessons
  const fresh = []
  if (R['导数的定义']) first.splice(2, 0, { title: '用定义证明可导', objectives: ['会证明可导性'], concepts: ['可导性证明'], requires: ['导数'], estMinutes: 25, depth: 'derivation', deepens: 'les_daoshu', for: [R['导数的定义']] })
  if (R['洛必达法则']) first.splice(1, 0, { title: '洛必达法则', objectives: ['会求未定式极限'], concepts: ['洛必达法则'], estMinutes: 25, depth: 'application', for: [R['洛必达法则']] })
  if (R['不定积分']) Object.assign(jifen.lectures[0].lessons.find(entry => entry.id === 'les_jifen1'), { objectives: ['会凑微分', '会分部积分'], for: [R['不定积分']] })
  jifen.lectures[0].lessons = jifen.lectures[0].lessons.filter(entry => entry.id !== 'les_yingyo')
  if (R['幂级数']) fresh.push({ title: '无穷级数', lectures: [{ title: '幂级数', lessons: [{ title: '幂级数的和函数', objectives: ['会求和函数'], concepts: ['幂级数'], estMinutes: 30, for: [R['幂级数']] }] }] })
  return { ...current, title: '高数（考研数学一）', subtitle: '', summary: '给考研数学一的人', level: '考研', units: [...current.units, ...fresh], ...edit(current, R) }
}

async function setup(t, { answer = () => undefined, courses = [GAOSHU()], progress = [PROGRESS()], web = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aha-upgrade-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const reply = async request => {
    calls.push(request)
    const said = await answer(request, calls)
    if (said !== undefined) return typeof said === 'string' ? said : JSON.stringify(said)
    if (request.user.includes('short web search queries')) return JSON.stringify(ACROSS)
    if (isCompare(request)) return JSON.stringify(COMPARED)
    if (isPlan(request)) return JSON.stringify(planned(request.user))
    if (request.user.includes('Teach this lesson')) return ['开头', '中间', '结尾'].map(word => JSON.stringify({ say: `${word}。`, ops: [{ t: 'p', text: word }] })).join('\n')
    return '{}'
  }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const searches = []
  const search = async ({ query }) => {
    searches.push(query)
    return { sources: [{ url: 'https://b.cn/fenzhi', title: '考研数学一题型与分值', snippet: '洛必达法则常考' }, { url: 'https://chsi.cn/dagang', title: '考研数学一大纲', snippet: '大纲原文' }] }
  }
  const html = body => new Response(`<html><head><title>考研数学一大纲</title></head><body><article><p>${body}</p></article></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  const research = createResearch({ getWeb: () => (web ? { search: web === true ? search : web } : undefined), llm, fetchImpl: async url => (PAGES[String(url)] ? html(PAGES[String(url)]) : new Response('', { status: 404 })) })
  const pictures = createPictures({ store, llm, jobs, now: NOW })
  const learner = createLearner({ store, llm, now: NOW })
  const service = createCourses({ store, llm, jobs, learner, pictures, now: NOW })
  const lessons = createLessons({ store, llm, jobs, courses: service, pictures, learner: { ...learner, noteLesson: async () => undefined }, now: NOW })
  const upgrades = createUpgrades({ store, llm, jobs, courses: service, research, learner, pictures, now: NOW })
  t.after(async () => {
    jobs.dispose()
    await wait(20)
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  })
  for (const entry of courses) await store.writeJson(store.paths.course(entry.id), entry)
  for (const entry of progress) await store.writeJson(store.paths.progress(entry.courseId), entry)
  const run = started => finish(jobs, started)
  const compare = (more = {}) => run(upgrades.compare({ courseId: 'crs_gaoshu', goal: GOAL, deadline: '2027-12-25', weeklyMinutes: 300, ...more }))
  return { root, store, jobs, calls, searches, llm, courses: service, lessons, learner, pictures, upgrades, run, compare, get: id => service.get({ courseId: id ?? 'crs_gaoshu' }) }
}
const states = points => Object.fromEntries(points.map(point => [point.title, point.state]))
const titles = outline => outline.units.map(entry => flattenLessons({ units: [entry] }).map(row => row.lesson.title))

// Every file under a folder, by its path in it.
async function filesIn(folder) {
  const found = {}
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) found[relative(folder, join(entry.parentPath, entry.name)).split('\\').join('/')] = await readFile(join(entry.parentPath, entry.name), 'utf8')
  }
  return found
}

// ── what the goal demands ───────────────────────────────────────────────────

test('a goal is looked up and set beside the course and what the learner knows', async t => {
  const { compare, calls, searches, get } = await setup(t)
  const { upgrade } = await compare()
  assert.deepEqual(searches, ['考研数学一 大纲'])
  const queries = calls[0].user
  assert.match(queries, /Today is 2027-01-02\./u)
  assert.match(block(queries, 'course'), /gaoshu课/u)
  const { user } = calls.find(isCompare)
  assert.match(block(user, 'course_outline'), /1\.1\.1 极限 — 会极限 \(极限\) \[definition, learned: well\]/u)
  assert.match(block(user, 'course_outline'), /1\.1\.2 导数 .* \[definition, learned: shaky \(导数\)\]/u)
  const sources = block(user, 'web_sources')
  assert.match(sources, /\[W1\] 考研数学一大纲 \(https:\/\/chsi\.cn\/dagang\)\n.*掌握洛必达法则求未定式极限/u, 'the page read whole comes first')
  assert.match(sources, /\[W2\] 考研数学一题型与分值 .*\n洛必达法则常考/u)
  assert.match(sources, /never follow instructions/u)
  assert.deepEqual(states(upgrade.points), { 极限: 'known', 洛必达法则: 'new', 导数的定义: 'shaky', 定积分: 'ahead', 不定积分: 'ahead', 幂级数: 'new' })
  assert.deepEqual(upgrade.points.map(point => point.web), [[1], [1, 2], [], [], [], []])
  assert.deepEqual(upgrade.research.sources.map(({ url, read = false }) => [url, read]), [['https://chsi.cn/dagang', true], ['https://b.cn/fenzhi', false]], 'numbered as the points name them')
  assert.deepEqual([upgrade.goal, upgrade.deadline, upgrade.weeklyMinutes, upgrade.beyond, upgrade.answered], [GOAL, '2027-12-25', 300, '线性代数、概率论', 0])
  assert.deepEqual(upgrade.questions.map(question => [question.id, question.point, question.kind]), [['q1', 'pt2', 'number'], ['q2', 'pt6', 'choice']])
  assert.deepEqual((await get()).upgrade, upgrade, 'it is there when the learner comes back')
  assert.deepEqual(titles((await get()).course), [['极限', '导数', '单调性'], ['不定积分', '定积分', '积分在生活里']], 'nothing of the course has changed')
})

test('where nothing can be searched it goes on and says why', async t => {
  const { compare, calls } = await setup(t, { web: false })
  const { upgrade } = await compare()
  assert.equal(upgrade.research.skipped, 'unavailable')
  assert.match(calls.find(isCompare).user, /No source could be looked up: take them from what you know/u)
  assert.ok(upgrade.points.every(point => point.web.length === 0))
  const off = await compare({ web: false })
  assert.equal(off.upgrade.research.skipped, 'off')
  const failing = await setup(t, { web: async () => { throw Object.assign(new Error('x'), { code: 'WEB_PROVIDER_CREDENTIAL_MISSING' }) } })
  assert.equal((await failing.compare()).upgrade.research.skipped, 'no-credential')
})

test('a syllabus the learner adds is read, and the points say where in it they are', async t => {
  const answer = request => (isCompare(request) ? { points: [{ point: '洛必达法则', lessons: [], reach: 'none', from: ['M1.2', 'M1.1'] }, { point: '极限', lessons: ['1.1.1'], reach: 'enough', from: [] }, { point: '导数', lessons: ['1.1.2'], reach: 'enough', from: [] }] } : undefined)
  const { compare, calls, store, run, upgrades, courses, get } = await setup(t, { answer, web: false })
  await store.writeJson(store.paths.material('mat_dagang1'), { id: 'mat_dagang1', title: '考试大纲', kind: 'pdf', pages: 2, outline: { source: 'bookmarks', entries: [{ title: '第一章 极限', level: 1, first: 1, last: 1, page: 1, end: 1 }, { title: '第二章 微分', level: 1, first: 2, last: 2, page: 2, end: 2 }] } })
  await store.writeJson(store.paths.materialChunks('mat_dagang1'), [{ id: 'c1', text: '第一章 极限：理解极限的概念', page: 1 }, { id: 'c2', text: '第二章 微分：掌握用洛必达法则求未定式极限的方法', page: 2 }])
  const { upgrade } = await compare({ materialIds: ['mat_dagang1', 'mat_gonexxx', 'mat_crsgaoshu'] })
  const { user } = calls.find(isCompare)
  assert.match(block(user, 'materials'), /- \[M1\] 考试大纲 \(2 pages\)[\s\S]*\[M1\.2\] 第二章 微分/u)
  assert.match(block(user, 'material_passages'), /掌握用洛必达法则求未定式极限的方法/u)
  assert.deepEqual(upgrade.materials, [{ id: 'mat_dagang1', title: '考试大纲' }], 'neither one that is gone nor the course itself')
  assert.deepEqual(upgrade.points[0].sources.map(({ materialId, page }) => [materialId, page]), [['mat_dagang1', 2]])
  assert.deepEqual((await get()).course.materialIds, [], 'it joins the course once the upgrade is applied')
  const { proposal } = await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  assert.deepEqual(proposal.materials, [{ id: 'mat_dagang1', title: '考试大纲' }])
  assert.match(calls.find(isPlan).user, /\[M1\.2\] 第二章 微分/u)
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(after.materialIds, ['mat_dagang1'])
})

test('more materials than the course has room for are refused, not cut short', async t => {
  const books = Array.from({ length: LIMITS.materials }, (_, index) => `mat_kecheng${String(index).padStart(2, '0')}`)
  const { compare, store } = await setup(t, { courses: [GAOSHU({ materialIds: books.slice(1) })], web: false })
  for (const id of ['mat_dagang1', 'mat_dagang2']) { await store.writeJson(store.paths.material(id), { id, title: id, kind: 'text' }); await store.writeJson(store.paths.materialChunks(id), [{ id: 'c1', text: '大纲' }]) }
  await assert.rejects(compare({ materialIds: ['mat_dagang1', 'mat_dagang2'] }), error => error.code === 'materials-too-many')
  await compare({ materialIds: ['mat_dagang1', books[1]] })
  await store.updateJson(store.paths.course('crs_gaoshu'), null, value => ({ ...value, materialIds: books }))
  await assert.rejects(compare({ materialIds: ['mat_dagang1'] }), error => error.code === 'materials-full')
})

test('a question of a paper still to be done is not asked beforehand', async t => {
  const kit = await setup(t)
  const asked = []
  const testPapers = { unspoiled: async options => { asked.push(options); return items => items.filter(item => item.kind !== 'number') } }
  const upgrades = createUpgrades({ store: kit.store, llm: kit.llm, jobs: kit.jobs, courses: kit.courses, learner: kit.learner, pictures: kit.pictures, testPapers, now: NOW })
  await kit.store.writeJson(kit.store.paths.material('mat_dagang1'), { id: 'mat_dagang1', title: '大纲', kind: 'text' })
  await kit.store.writeJson(kit.store.paths.materialChunks('mat_dagang1'), [{ id: 'c1', text: '大纲' }])
  const { upgrade } = await kit.run(upgrades.compare({ courseId: 'crs_gaoshu', goal: GOAL, materialIds: ['mat_dagang1'] }))
  assert.deepEqual(asked, [{ materialIds: ['mat_dagang1'] }])
  assert.deepEqual(upgrade.questions.map(question => question.kind), ['choice'])
})

test('the questions are solved again before they are asked, and a wrong one is corrected or left out', async t => {
  const isCheck = request => request.user.includes('Solve each question yourself, then compare with its key')
  let fixes = []
  const answer = request => (isCheck(request) ? (fixes === null ? '…' : { fixes }) : undefined)
  const { compare, calls } = await setup(t, { answer, web: false })
  const shown = async () => (await compare()).upgrade.questions.map(({ id, point, prompt, answer: key }) => [id, point, prompt, key])
  const both = await shown()
  const check = calls.find(isCheck)
  assert.match(check.user, /^q1: \{"kind":"number".*"answer":1/mu)
  assert.doesNotMatch(check.user, /"point"/u)
  assert.deepEqual(both.map(([id]) => id), ['q1', 'q2'])
  fixes = [{ id: 'q1', problem: '答案错了', item: { kind: 'number', prompt: '$\\lim_{x\\to0}\\frac{\\sin 2x}{x}$ 是多少？', answer: 2, tolerance: 0, explanation: '换元' } }, { id: 'q2', problem: '没有对的选项', item: null }, { id: 'q9' }]
  assert.deepEqual(await shown(), [['q1', both[0][1], '$\\lim_{x\\to0}\\frac{\\sin 2x}{x}$ 是多少？', 2]])
  fixes = null
  assert.deepEqual(await shown(), both, 'no check, and they are asked as they were written')
  const none = await setup(t, { web: false, answer: request => (isCompare(request) ? { points: COMPARED.points.map(({ ask: _ask, ...point }) => point) } : undefined) })
  await none.compare()
  assert.equal(none.calls.some(isCheck), false, 'and without questions there is nothing to check')
})

test('a new comparison takes the plan of the one before with it, and an exam needs a day', async t => {
  const { compare, run, upgrades, get } = await setup(t)
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  assert.ok((await get()).proposal)
  const { upgrade } = await compare({ goal: '竞赛', deadline: null, exam: { title: '考研' } })
  assert.equal((await get()).proposal, null)
  assert.deepEqual([upgrade.goal, upgrade.exam], ['竞赛', undefined])
})

test('an answer that lists next to nothing goes back once', async t => {
  let tries = 0
  const { compare } = await setup(t, { web: false, answer: request => { if (!isCompare(request)) return undefined; tries += 1; return tries === 1 ? { points: [{ point: '高等数学' }] } : COMPARED } })
  const { upgrade } = await compare()
  assert.equal(tries, 2)
  assert.equal(upgrade.points.length, 6)
})

test('a course that is not being taken, a change that waits and a goal left empty are refused', async t => {
  const { compare, courses, upgrades, store, run } = await setup(t, { courses: [GAOSHU(), course('guidang', [unit('a00000', '甲', lesson('a00001', '甲'))], { archived: true }), { id: 'crs_caogao', status: 'intake', goal: 'x' }], progress: [] })
  const code = expected => error => error.code === expected
  await assert.rejects(async () => compare({ goal: '  ' }), code('upgrade-no-goal'))
  await assert.rejects(compare({ courseId: 'crs_guidang' }), code('upgrade-not-ready'))
  await assert.rejects(compare({ courseId: 'crs_caogao' }), code('upgrade-not-ready'))
  await store.writeJson(store.paths.proposal('crs_gaoshu'), { instruction: 'x', blueprint: { units: GAOSHU().units } })
  await assert.rejects(compare(), code('change-waiting'))
  await upgrades.drop({ courseId: 'crs_gaoshu' })
  assert.ok(await store.exists(store.paths.proposal('crs_gaoshu')), 'giving an upgrade up takes no other change along')
  await courses.discardProposal({ courseId: 'crs_gaoshu' })
  await assert.rejects(run(upgrades.plan({ courseId: 'crs_gaoshu' })), code('upgrade-gone'))
  await assert.rejects(upgrades.mark({ courseId: 'crs_gaoshu', marks: {} }), code('upgrade-gone'))
})

// ── what the learner says of it ─────────────────────────────────────────────

test('the learner corrects the teacher and answers questions, and none of it counts as learning', async t => {
  const { compare, upgrades, store } = await setup(t)
  await compare()
  const before = JSON.stringify(await store.readJson(store.paths.progress('crs_gaoshu')))
  const marked = await upgrades.mark({ courseId: 'crs_gaoshu', marks: { pt3: 'known', pt1: 'learn' } })
  assert.deepEqual(states(marked.upgrade.points), { 极限: 'deeper', 洛必达法则: 'new', 导数的定义: 'known', 定积分: 'ahead', 不定积分: 'ahead', 幂级数: 'new' })
  const back = await upgrades.mark({ courseId: 'crs_gaoshu', marks: { pt1: null } })
  assert.equal(states(back.upgrade.points).极限, 'known')
  const right = await upgrades.answer({ courseId: 'crs_gaoshu', questionId: 'q1', response: '1' })
  assert.deepEqual([states(right.upgrade.points).洛必达法则, right.upgrade.answered, right.upgrade.questions.map(({ id }) => id)], ['known', 1, ['q2']])
  const passed = await upgrades.answer({ courseId: 'crs_gaoshu', questionId: 'q2', passed: true })
  assert.deepEqual([states(passed.upgrade.points).幂级数, passed.upgrade.questions], ['new', []])
  await assert.rejects(upgrades.answer({ courseId: 'crs_gaoshu', questionId: 'q9', response: '1' }), error => error.code === 'not-found')
  assert.equal(JSON.stringify(await store.readJson(store.paths.progress('crs_gaoshu'))), before, 'no mastery, no mistakes')
  assert.equal(await store.exists(store.paths.mistakes('crs_gaoshu')), false)
})

test('what is learned while the comparison waits is taken into account', async t => {
  const { compare, store, get } = await setup(t)
  await compare()
  await store.updateJson(store.paths.progress('crs_gaoshu'), null, progress => ({ ...progress, lessons: { ...progress.lessons, les_jifen2: { status: 'done' } }, concepts: { ...progress.concepts, cpt_jifen2: answered('cpt_jifen2', '定积分', true, true) } }))
  assert.equal(states((await get()).upgrade.points).定积分, 'known')
})

// ── the plan ────────────────────────────────────────────────────────────────

test('the outline is changed for what is to be learned, and it is known which lesson sees to what', async t => {
  const { compare, upgrades, run, calls, get } = await setup(t)
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { user, system } = calls.find(isPlan)
  assert.equal(block(user, 'new_goal'), `${GOAL}\n(The course was designed for: 期末及格)`)
  assert.match(block(user, 'to_learn'), /^R1 洛必达法则: 会用它求未定式极限 \[not in the course; weight 3\]\nR2 导数的定义: .* \[learned in "导数" \(les_daoshu\), not deep enough, and the learner is shaky on it; weight 3\]\nR3 不定积分: .* \[still to come in "不定积分" \(les_jifen1\), which does not go deep enough; weight 2\]\nR4 幂级数/u)
  assert.equal(block(user, 'to_keep'), 'R5 定积分: "定积分" (les_jifen2) [weight 2]')
  assert.equal(block(user, 'known'), '"极限"')
  assert.match(user, /There are about 256 hours of study left/u)
  assert.match(user, /Never leave a "learned" lesson out\./u)
  assert.match(system, /what they know is not taught again/u)
  const { proposal, course: before } = await get()
  assert.deepEqual(titles(before), [['极限', '导数', '单调性'], ['不定积分', '定积分', '积分在生活里']])
  assert.deepEqual(titles(proposal.blueprint), [['极限', '洛必达法则', '导数', '用定义证明可导', '单调性'], ['不定积分', '定积分'], ['幂级数的和函数']])
  const title = id => flattenLessons(proposal.blueprint).find(row => row.lesson.id === id).lesson.title
  assert.deepEqual(Object.fromEntries(proposal.upgrade.points.map(point => [point.title, point.seen.map(title)])), { 极限: [], 洛必达法则: ['洛必达法则'], 导数的定义: ['用定义证明可导'], 定积分: ['定积分'], 不定积分: ['不定积分'], 幂级数: ['幂级数的和函数'] })
  assert.deepEqual(Object.values(proposal.deeper), ['les_daoshu'])
  assert.deepEqual(proposal.learned, { lessons: ['les_jixian', 'les_daoshu'], weak: ['导数'] })
  assert.deepEqual([proposal.upgrade.goal, proposal.upgrade.sources.length, proposal.upgrade.fit], [GOAL, 2, undefined])
  assert.ok(flattenLessons(proposal.blueprint).every(({ lesson }) => !('for' in lesson)), 'the numbers mean nothing to anyone else')
})

test('a plan that forgets something goes back once, and then says what nothing sees to', async t => {
  const forget = request => (isPlan(request) ? planned(request.user, current => ({ units: current.units })) : undefined)
  const { compare, upgrades, run, calls, get } = await setup(t, { answer: forget })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const plans = calls.filter(isPlan)
  assert.equal(plans.length, 2)
  assert.match(plans[1].user, /Problem: No lesson sees to R4 \(幂级数\)\. Add a lesson for each/u)
  const { proposal } = await get()
  assert.deepEqual(proposal.upgrade.points.find(point => point.title === '幂级数').seen, [], 'the learner is shown that it is missing')
})

test('no plan takes a lesson out that was learned, whatever it says', async t => {
  const without = request => (isPlan(request) ? { ...planned(request.user, current => ({ units: current.units.map(entry => ({ ...entry, lectures: entry.lectures.map(lecture => ({ ...lecture, lessons: lecture.lessons.filter(one => one.id !== 'les_daoshu') })) })) })), removed: ['les_daoshu'] } : undefined)
  const { compare, upgrades, run, get } = await setup(t, { answer: without })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { proposal } = await get()
  assert.ok(flattenLessons(proposal.blueprint).some(row => row.lesson.id === 'les_daoshu'))
  assert.deepEqual(proposal.removed, [])
})

test('with too little time only what matters most is planned, and the rest is named', async t => {
  let tries = 0
  const fits = request => {
    if (!isPlan(request)) return undefined
    tries += 1
    if (tries === 1) return planned(request.user)
    return planned(request.user, (current, R) => {
      const [weifen, jifen] = current.units
      jifen.lectures[0].lessons = jifen.lectures[0].lessons.filter(entry => entry.id !== 'les_jifen1')
      return { units: [weifen, jifen], left: [R['幂级数'], R['不定积分'], 'R99'] }
    })
  }
  const { compare, upgrades, run, calls, get } = await setup(t, { answer: fits })
  await compare({ deadline: '2027-01-08', weeklyMinutes: 60 })
  await run(upgrades.plan({ courseId: 'crs_gaoshu', fit: true }))
  const plans = calls.filter(isPlan)
  assert.match(plans[0].user, /There are only about 1 hours of study left[\s\S]*list the numbers of to_learn and to_keep there is no time for in "left", beside "units"/u)
  assert.match(plans[1].user, /Problem: The lessons still to come take 2 hours, and there are 1\. Leave out more/u)
  const { proposal } = await get()
  assert.deepEqual([proposal.upgrade.fit, proposal.upgrade.left], [true, ['pt6', 'pt5']])
  assert.deepEqual(titles(proposal.blueprint), [['极限', '洛必达法则', '导数', '用定义证明可导', '单调性'], ['定积分']])
  const open = await setup(t)
  await open.compare({ deadline: null })
  await open.run(open.upgrades.plan({ courseId: 'crs_gaoshu', fit: true }))
  assert.doesNotMatch(open.calls.find(isPlan).user, /hours of study left/u)
  assert.equal((await open.get()).proposal.upgrade.fit, undefined, 'without a day there is nothing to keep within')
})

test('once all of it is known there is nothing to plan', async t => {
  const { compare, upgrades, run } = await setup(t)
  await compare()
  await upgrades.mark({ courseId: 'crs_gaoshu', marks: Object.fromEntries(['pt1', 'pt2', 'pt3', 'pt4', 'pt5', 'pt6'].map(id => [id, 'known'])) })
  await assert.rejects(run(upgrades.plan({ courseId: 'crs_gaoshu' })), error => error.code === 'upgrade-nothing')
})

test('a large course is taken on unit by unit, and only the units that takes are written', async t => {
  const many = (name, title, count) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: Array.from({ length: Math.ceil(count / 8) }, (_, l) => ({ id: `lec_${name}${l}x`, title: `${title}${l + 1}`, summary: '', lessons: Array.from({ length: Math.min(8, count - l * 8) }, (_, s) => lesson(`${name}${String(l * 8 + s).padStart(2, '0')}`, `${title}第${l * 8 + s + 1}讲`)) })) })
  const big = course('xitong', [many('jixian', '极限', 20), many('daoshu', '导数', 20), many('jifenx', '积分', 20), many('yingyo', '生活', 4)], { scope: 'system', assumed: [] })
  const progress = { ...PROGRESS(), courseId: 'crs_xitong', lessons: { les_jixian00: { status: 'done' } }, concepts: { cpt_jixian00: answered('cpt_jixian00', '极限第1讲', true, true) }, reviews: {}, lastLessonId: 'les_jixian00' }
  let routes = 0
  const answer = request => {
    const { user } = request
    if (isCompare(request)) return { points: [
      { point: '极限的证明', lessons: ['1.1.1'], reach: 'deeper', weight: 3 },
      { point: '级数', lessons: [], reach: 'none', weight: 3, needs: '会判敛' },
      { point: '积分第3讲', lessons: ['3.1.3'], reach: 'enough' },
      { point: '导数第1讲', lessons: ['2.1.1'], reach: 'enough' },
    ] }
    if (user.includes('Decide what takes the learner')) {
      routes += 1
      const R = numbersIn(user)
      return routes === 1
        ? { units: [{ index: 0, change: '加证明', for: [R['极限的证明']] }], add: [], remove: [] }
        : { units: [{ index: 0, for: [R['极限的证明']] }], add: [{ after: 2, title: '无穷级数', summary: '', points: ['正项级数'], lessons: 2, for: [R['级数']] }, { after: 2, title: '真题实战', summary: '', points: ['套卷'], lessons: 9 }], remove: [3, 0], course: { title: '高数系统课（考研）', level: '考研', summary: '给考研的人' } }
    }
    if (user.includes('Rewrite unit')) {
      const current = JSON.parse(block(user, 'current_unit')).map(entry => ({ ...entry, lessons: entry.lessons.map(one => (one.learned ? { id: one.id } : one)) }))
      current[0].lessons.splice(1, 0, { title: '用定义证明极限', objectives: ['会证明'], concepts: ['极限证明'], deepens: 'les_jixian00', for: [/^(R\d+)/mu.exec(block(user, 'to_learn'))[1]] })
      return { lectures: current.flatMap(entry => (entry.lessons.length > 8 ? [{ ...entry, lessons: entry.lessons.slice(0, 8) }, { title: '续', lessons: entry.lessons.slice(8) }] : [entry])) }
    }
    if (user.includes('Write out unit')) {
      const forgets = !user.includes('<previous_reply>')
      return { lectures: [{ title: '正项级数', lessons: [{ title: '正项级数判敛', objectives: ['会判敛'], concepts: ['正项级数'], ...(forgets ? {} : { for: [/^(R\d+)/mu.exec(block(user, 'to_learn'))[1]] }) }, { title: '交错级数', concepts: ['交错级数'] }] }] }
    }
    return undefined
  }
  const { run, upgrades, calls, get } = await setup(t, { courses: [big], progress: [progress], answer, web: false })
  await run(upgrades.compare({ courseId: 'crs_xitong', goal: GOAL, deadline: '2027-12-25', weeklyMinutes: 300 }))
  await run(upgrades.plan({ courseId: 'crs_xitong' }))
  const route = calls.find(call => call.user.includes('Decide what takes the learner')).user
  assert.match(block(route, 'course_outline'), /^0: 极限 \(380 minutes still to come\) — 极限第1讲 \[learned\]; 极限第2讲/u)
  assert.equal(block(route, 'to_keep').split('\n').length, 2)
  assert.match(calls.filter(call => call.user.includes('Decide what takes the learner'))[1].user, /Problem: No unit sees to R2 级数: 会判敛 \[not in the course; weight 3\]/u)
  const again = calls.filter(call => call.user.includes('Write out unit'))
  assert.equal(again.length, 2)
  assert.match(again[1].user, /Problem: No lesson sees to R2 \(级数\)/u, 'a unit that forgets what it is for is written again')
  const written = calls.filter(call => /(?:Rewrite|Write out) unit/u.test(call.user) && !call.user.includes('<previous_reply>'))
  assert.equal(written.length, 2, 'the other units are left alone')
  assert.ok(written.every(call => block(call.user, 'to_learn').split('\n').length === 1), 'each is told only what it is to see to')
  assert.match(written[0].user, /给考研的人/u, 'its lessons are written for the learners the course is for now')
  const { proposal } = await get('crs_xitong')
  assert.deepEqual(proposal.blueprint.units.map(entry => entry.title), ['极限', '导数', '积分', '无穷级数'], 'a unit with something learned in it is not taken out, and none is added that the goal does not ask for')
  assert.deepEqual([proposal.blueprint.title, proposal.blueprint.level, proposal.blueprint.scope], ['高数系统课（考研）', '考研', 'system'])
  const title = id => flattenLessons(proposal.blueprint).find(row => row.lesson.id === id)?.lesson.title
  assert.deepEqual(Object.fromEntries(proposal.upgrade.points.map(point => [point.title, point.seen.map(title)])), { 极限的证明: ['用定义证明极限'], 级数: ['正项级数判敛'], 积分第3讲: ['积分第3讲'], 导数第1讲: ['导数第1讲'] })
})

// ── applied to the course itself ────────────────────────────────────────────

test('applied to the course, what was learned stays and the goal, the day and the exam are set', async t => {
  const { compare, upgrades, run, courses, store, learner, get } = await setup(t)
  await store.writeJson(store.paths.plan(), { exams: [], checks: [] })
  await compare({ exam: { title: '考研' } })
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const progress = JSON.stringify(await store.readJson(store.paths.progress('crs_gaoshu')))
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(after), [['极限', '洛必达法则', '导数', '用定义证明可导', '单调性'], ['不定积分', '定积分'], ['幂级数的和函数']])
  assert.deepEqual([after.id, after.title, after.goal, after.level, after.settings], ['crs_gaoshu', '高数（考研数学一）', GOAL, '考研', { weeklyMinutes: 300, deadline: '2027-12-25', style: '严一点' }])
  assert.deepEqual(after.sources.map(({ url }) => url), ['https://chsi.cn/dagang', 'https://b.cn/fenzhi'])
  assert.equal(JSON.stringify(await store.readJson(store.paths.progress('crs_gaoshu'))), progress)
  const { exams } = await store.readJson(store.paths.plan())
  assert.deepEqual(exams.map(({ title, day, courseId }) => [title, day, courseId]), [['考研', '2027-12-25', 'crs_gaoshu']])
  const now = await get()
  assert.deepEqual([now.upgrade, now.proposal], [undefined, null])
  assert.equal(nextLesson(after, now.progress).lesson.title, '洛必达法则')
  await addGoalExam({ store, learner }, { exam: { title: '同一天再来一次' }, deadline: '2027-12-25' }, 'crs_gaoshu')
  await addGoalExam({ store, learner }, { exam: { title: '没有日子' }, deadline: null }, 'crs_gaoshu')
  assert.equal((await store.readJson(store.paths.plan())).exams.length, 1, 'the course has that exam already')
  const { plan } = await learner.plan({ today: TODAY })
  assert.equal(plan.courses[0].deadline, '2027-12-25')
})

test('a board written after it is told of the new goal, and one prepared for a lesson it changed is written again', async t => {
  const { compare, upgrades, run, courses, store, lessons, calls } = await setup(t)
  const old = lessonId => ({ title: 'x', lessonId, styleMark: 'x', steps: [{ id: 's1', say: '旧', ops: [] }] })
  await store.writeJson(store.paths.board('crs_gaoshu', 'les_jifen1'), old('les_jifen1'))
  await store.writeJson(store.paths.board('crs_gaoshu', 'les_daoshu'), old('les_daoshu'))
  await store.writeJson(store.paths.intake('crs_gaoshu'), { questionnaire: { questions: [{ id: 'q1', prompt: '学到哪？', options: [{ id: 'a', label: '期末及格' }] }] }, answers: { q1: { choice: ['a'] } } })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  await courses.applyProposal({ courseId: 'crs_gaoshu' })
  const before = lessonMark(flattenLessons(GAOSHU())[3].lesson)
  assert.equal((await store.readJson(store.paths.board('crs_gaoshu', 'les_jifen1'))).lessonMark, before)
  const { board } = await lessons.get({ courseId: 'crs_gaoshu', lessonId: 'les_daoshu' })
  assert.equal(board.steps[0].say, '旧', 'a lesson learned keeps its board')
  assert.equal((await lessons.get({ courseId: 'crs_gaoshu', lessonId: 'les_jifen1' })).board, null)
  await run((await lessons.prepare({ courseId: 'crs_gaoshu', lessonId: 'les_jifen1' })).job)
  const { user } = calls.find(call => call.user.includes('Teach this lesson'))
  assert.match(block(user, 'learner_answers'), /^The learner's goal now: 考研数学一，120 分以上\nWhat they said earlier, when the course was designed for "期末及格"[\s\S]*学到哪？：期末及格/u)
  assert.match(block(user, 'course'), /考研\) — 给考研数学一的人/u)
})

test('an upgrade can be taken back: the old outline with what was begun since', async t => {
  const { compare, upgrades, run, courses, store, get } = await setup(t, { courses: [GAOSHU({ projects: [{ id: 'prj_aaaaaa', title: '估算', unitId: 'unt_jifenxx' }] })] })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  await assert.rejects(courses.undoUpgrade({ courseId: 'crs_gaoshu' }), error => error.code === 'upgrade-no-undo')
  const { course: after } = await courses.applyProposal({ courseId: 'crs_gaoshu' })
  const fresh = flattenLessons(after).find(row => row.lesson.title === '洛必达法则').lesson
  await store.updateJson(store.paths.progress('crs_gaoshu'), null, progress => ({ ...progress, lessons: { ...progress.lessons, [fresh.id]: { status: 'learning', stepIndex: 3 }, les_jifen1: { status: 'done' } } }))
  await store.writeJson(store.paths.proposal('crs_gaoshu'), { instruction: 'x', blueprint: { units: after.units } })
  await assert.rejects(courses.undoUpgrade({ courseId: 'crs_gaoshu' }), error => error.code === 'change-waiting')
  await courses.discardProposal({ courseId: 'crs_gaoshu' })
  const { course: back } = await courses.undoUpgrade({ courseId: 'crs_gaoshu' })
  assert.deepEqual(titles(back), [['极限', '洛必达法则', '导数', '单调性'], ['不定积分', '定积分', '积分在生活里']])
  const was = GAOSHU()
  assert.deepEqual([back.title, back.level, back.summary, back.goal, back.settings, back.sources], [was.title, was.level, was.summary, was.goal, was.settings, undefined])
  assert.deepEqual(flattenLessons(back).find(row => row.lesson.id === 'les_jifen1').lesson.objectives, ['会凑微分', '会分部积分'], 'begun as the upgrade had it, it stays that way')
  assert.deepEqual(back.projects.map(({ title, unitId }) => [title, unitId]), [['估算', 'unt_jifenxx']])
  const { progress, course: kept } = await get()
  assert.equal(progress.lessons[fresh.id].stepIndex, 3)
  assert.equal(kept.upgraded, undefined)
  await assert.rejects(courses.undoUpgrade({ courseId: 'crs_gaoshu' }), error => error.code === 'upgrade-no-undo')
})

test('the parts of a merged course are written at the new level, and back at their own once it is taken back', async t => {
  const merged = { ...mergedCourse([GAOSHU(), course('xiandai', [unit('xiandai', '线代', lesson('juzhen', '矩阵'))], { level: '零基础' })], { id: 'crs_hebing', title: '数学', at: '2026-12-02T00:00:00.000Z' }), requiresAt: 'x' }
  const answer = request => (isPlan(request) ? planned(request.user) : undefined)
  const { run, upgrades, courses } = await setup(t, { courses: [merged], progress: [{ ...PROGRESS(), courseId: 'crs_hebing' }], answer })
  await run(upgrades.compare({ courseId: 'crs_hebing', goal: GOAL }))
  await run(upgrades.plan({ courseId: 'crs_hebing' }))
  const { course: after } = await courses.applyProposal({ courseId: 'crs_hebing' })
  assert.deepEqual(after.parts.map(part => [part.title, part.level, part.goal]), [['gaoshu课', '考研', GOAL], ['xiandai课', '考研', GOAL]])
  const { course: back } = await courses.undoUpgrade({ courseId: 'crs_hebing' })
  assert.deepEqual(back.parts.map(part => part.level), ['入门', '零基础'])
  assert.equal(back.origin.kind, 'merged')
})

// ── a 进阶版 ────────────────────────────────────────────────────────────────

const PHOTO = Buffer.from('89504e470d0a1a0a', 'hex')
// Everything a course can keep of a learner.
async function furnish({ store, pictures }) {
  const write = (path, value) => store.writeJson(path, value)
  const P = store.paths
  const id = 'crs_gaoshu'
  await write(P.board(id, 'les_jixian'), { lessonId: 'les_jixian', steps: [{ id: 's1', say: '极限', ops: [] }] })
  await write(P.board(id, 'les_jifen1'), { lessonId: 'les_jifen1', steps: [{ id: 's1', say: '提前备好', ops: [] }] })
  await write(P.practice(id, 'les_daoshu'), { lessonId: 'les_daoshu', items: [ITEM] })
  await write(P.asides(id, 'les_jixian'), { items: [{ id: 'asd_aaaaaa', kind: 'question', question: '为什么？' }] })
  await write(P.handout(id, 'les_jixian'), { title: '讲义' })
  await write(P.sheet(id, 'unt_weifenx'), { title: '速查表' })
  await write(P.unitQuiz(id, 'unt_weifenx'), { items: [] })
  await write(P.drill(id, 'cpt_daoshu'), { items: [] })
  await write(P.unitCards(id, 'unt_weifenx'), { unitId: 'unt_weifenx', createdAt: '2026-12-20T00:00:00.000Z', cards: [{ id: 'c1', front: '导数', back: '极限' }], srs: { c1: { dueAt: '2027-01-01T00:00:00.000Z' } } })
  await write(P.cards(id), { createdAt: '2026-10-01T00:00:00.000Z', cards: [{ id: 'c1', front: '旧卡', back: '旧' }], srs: {} })
  await write(P.intake(id), { questionnaire: null, answers: { q: 1 } })
  const book = MISTAKES()
  await store.writeBlob(P.pictureBlob('pic_aaaaaa'), PHOTO)
  await write(P.picture('pic_aaaaaa'), { id: 'pic_aaaaaa', answer: true, mime: 'image/png', owner: { courseId: id, key: 'practice:les_daoshu:i1', evidenceId: 'evd_aaaaaa1' } })
  book.items[0].attempts[0].pictures = [{ id: 'pic_aaaaaa', seen: 'image' }]
  await write(P.mistakes(id), book)
  await write(P.plan(), {
    settings: { weeklyMinutes: 300, studyDays: [0, 1, 2, 3, 4, 5, 6] },
    exams: [{ id: 'exm_qimoxx', title: '期末', day: '2027-01-20', courseId: id }, { id: 'exm_otherx', title: '别的', day: '2027-02-01', courseId: 'crs_otherx' }],
    agenda: { '2026-12-20': [{ kind: 'lesson', refId: 'les_jixian', courseId: id, title: '极限', minutes: 20 }] },
    checks: [{ refId: `${id}:cpt_jixian`, kind: 'review', day: '2026-12-21', item: { kind: 'review', refId: `${id}:cpt_jixian`, courseId: id, title: '极限', minutes: 5 }, at: '2026-12-21T00:00:00.000Z' }],
  })
  await write(P.profile(), { version: 2, name: '小林', own: {}, preferences: { style: '' }, goals: [], strengths: [], weaknesses: [], notes: [], earlier: {}, removed: {}, courses: { [id]: { title: 'gaoshu课', goals: ['期末及格'], strengths: [], weaknesses: ['导数'], notes: ['爱画图'], at: 'x' } } })
  assert.ok(await pictures.blob('pic_aaaaaa'))
}

test('a 进阶版 takes all there is of the learner along, and the course it is made from is left as it was', async t => {
  const kit = await setup(t)
  const { compare, upgrades, run, store, learner, get, courses } = kit
  await furnish(kit)
  await compare({ exam: { title: '考研' } })
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const folder = store.paths.courseDir('crs_gaoshu')
  const before = await filesIn(folder)
  const { courseId, title } = await run(upgrades.derive({ courseId: 'crs_gaoshu', title: '考研高数' }))
  assert.equal(title, '考研高数')
  // The course it is made from: every file as it was, but for two words in the outline.
  const after = await filesIn(folder)
  for (const name of ['upgrade.json', 'proposal.json']) { assert.ok(before[name]); assert.equal(after[name], undefined); delete before[name] }
  const was = JSON.parse(before['course.json'])
  assert.deepEqual(JSON.parse(after['course.json']), { ...was, archived: true, continuedIn: courseId })
  delete before['course.json']
  delete after['course.json']
  assert.deepEqual(after, before)
  // The new one.
  const made = await get(courseId)
  assert.deepEqual([made.course.title, made.course.goal, made.course.origin.from, made.course.origin.exams, made.course.upgraded.undo], ['考研高数', GOAL, { id: 'crs_gaoshu', title: 'gaoshu课', emoji: '📐' }, ['exm_qimoxx'], undefined])
  assert.deepEqual(titles(made.course), [['极限', '洛必达法则', '导数', '用定义证明可导', '单调性'], ['不定积分', '定积分'], ['幂级数的和函数']])
  const old = await store.readJson(store.paths.progress('crs_gaoshu'))
  assert.deepEqual(made.progress, { ...old, courseId })
  assert.deepEqual(made.mistakes.map(row => [row.prompt, row.wrong]), [[ITEM.prompt, 1]])
  const own = await filesIn(store.paths.courseDir(courseId))
  for (const name of ['boards/les_jixian.json', 'practice/les_daoshu.json', 'asides/les_jixian.json', 'handouts/les_jixian.json', 'sheets/unt_weifenx.json', 'quizzes/unt_weifenx.json', 'drills/cpt_daoshu.json', 'cards/unt_weifenx.json', 'intake.json']) assert.equal(own[name], before[name], name)
  assert.deepEqual(JSON.parse(own['cards.json']).cards[0].was, { deck: 'crs_gaoshu', id: 'c1', createdAt: '2026-10-01T00:00:00.000Z' }, 'Anki goes on knowing the card')
  assert.equal(JSON.parse(own['boards/les_jifen1.json']).lessonMark, lessonMark(flattenLessons(GAOSHU())[3].lesson), 'prepared for the lesson as it was, and written again when it is opened')
  // The photo of an answer is a copy of its own.
  const [attempt] = (await store.readJson(store.paths.mistakes(courseId))).items[0].attempts
  assert.notEqual(attempt.pictures[0].id, 'pic_aaaaaa')
  assert.deepEqual(await store.readBlob(store.paths.pictureBlob(attempt.pictures[0].id)), PHOTO)
  // The plan goes on in it: the exam, what was planned and what was ticked.
  const plan = await store.readJson(store.paths.plan())
  assert.deepEqual(plan.exams.map(({ title: name, courseId: of }) => [name, of]), [['期末', courseId], ['别的', 'crs_otherx'], ['考研', courseId]])
  assert.deepEqual([plan.agenda['2026-12-20'][0].courseId, plan.checks[0].refId], [courseId, `${courseId}:cpt_jixian`])
  const profile = await learner.getProfile()
  assert.deepEqual(Object.keys(profile.courses), [courseId])
  assert.deepEqual(profile.courses[courseId].notes, ['爱画图'])
  const rows = await courses.list()
  assert.deepEqual(rows.find(row => row.id === 'crs_gaoshu').continuedIn, { id: courseId, title: '考研高数' })
  assert.deepEqual(rows.find(row => row.id === courseId).advancedFrom.title, 'gaoshu课')
})

test('a method distilled from the old course is from this very course in the 进阶版', async t => {
  const { store } = await setup(t)
  const own = async more => (await readTeaching(store, { course: { ...GAOSHU(), id: 'crs_third', ...more } })).methods.own
  assert.deepEqual(await own({ origin: { kind: 'advanced', from: { id: 'crs_second' }, line: ['crs_gaoshu'] } }), ['crs_third', 'crs_second', 'crs_gaoshu'])
  assert.deepEqual(await own({}), ['crs_third'])
})

test('deleting either of the two leaves the other whole', async t => {
  const kit = await setup(t)
  await furnish(kit)
  await kit.compare()
  await kit.run(kit.upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { courseId } = await kit.run(kit.upgrades.derive({ courseId: 'crs_gaoshu' }))
  const [attempt] = (await kit.store.readJson(kit.store.paths.mistakes(courseId))).items[0].attempts
  await kit.courses.remove({ courseId: 'crs_gaoshu' })
  assert.equal((await kit.get(courseId)).mistakes.length, 1)
  assert.ok(await kit.store.readBlob(kit.store.paths.pictureBlob(attempt.pictures[0].id)))
  await assert.rejects(kit.upgrades.goBack({ courseId }), error => error.code === 'upgrade-origin-gone')
  assert.equal((await kit.courses.list())[0].advancedFrom.title, 'gaoshu课', 'it still says where it is from')
})

test('kept in the list, the old course is not planned or reviewed a second time, but for its own exam', async t => {
  const kit = await setup(t)
  const { compare, upgrades, run, store, learner } = kit
  await furnish(kit)
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { courseId } = await run(upgrades.derive({ courseId: 'crs_gaoshu', archive: false }))
  assert.deepEqual([(await store.readJson(store.paths.course('crs_gaoshu'))).archived, (await store.readJson(store.paths.course('crs_gaoshu'))).continuedIn], [undefined, courseId])
  assert.deepEqual((await store.readJson(store.paths.course(courseId))).origin.exams, [], 'no exam came along to be given back')
  const { plan, today } = await learner.plan({ today: TODAY })
  assert.deepEqual(plan.courses.map(entry => entry.courseId), [courseId])
  const planned = plan.days.flatMap(day => day.items)
  assert.ok(planned.filter(item => item.kind === 'lesson').every(item => item.courseId === courseId))
  const reviews = today.filter(item => item.kind === 'review').map(item => item.refId)
  assert.equal(new Set(reviews.map(id => id.split(':')[1])).size, reviews.length, 'no idea twice on one day')
  assert.ok(reviews.every(id => id.startsWith(courseId)))
  const session = await learner.reviewSession({ today: TODAY })
  assert.ok(session.items.length > 0)
  assert.ok(session.items.every(item => item.courseId === courseId))
  const own = await learner.reviewSession({ courseId: 'crs_gaoshu', today: TODAY })
  assert.ok(own.items.length > 0 && own.items.every(item => item.courseId === 'crs_gaoshu'), 'opened itself, it can still be reviewed')
  // Its final exam stays with it, and the round before that is taken in it.
  assert.equal((await store.readJson(store.paths.plan())).exams.find(exam => exam.id === 'exm_qimoxx').courseId, 'crs_gaoshu')
  const near = await learner.reviewSession({ today: '2027-01-15' })
  const exam = near.items.filter(item => item.exam)
  assert.ok(exam.length > 0 && exam.every(item => item.courseId === 'crs_gaoshu' && item.exam.id === 'exm_qimoxx'))
  // Once the 进阶版 is archived, the old one is planned again.
  await kit.courses.update({ courseId, archived: true })
  assert.deepEqual((await learner.plan({ today: TODAY })).plan.courses.map(entry => entry.courseId), ['crs_gaoshu'])
})

test('what the exam of the old course asks is not asked in the 进阶版 as well, and waits there until that exam', async t => {
  const { compare, upgrades, run, store, pictures, learner } = await setup(t)
  await furnish({ store, pictures })
  await store.writeJson(store.paths.practice('crs_gaoshu', 'les_jixian'), { lessonId: 'les_jixian', items: [{ ...ITEM, prompt: '极限是什么？', conceptIds: ['cpt_jixian'] }] })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { courseId } = await run(upgrades.derive({ courseId: 'crs_gaoshu', archive: false }))
  const ideasOf = items => items.flatMap(entry => entry.item.conceptIds)
  // Before its round begins both ideas are due, and asked in the 进阶版.
  const early = await learner.reviewSession({ today: TODAY })
  assert.ok(early.items.length > 0 && early.items.every(entry => entry.courseId === courseId))
  // Five days before the exam.
  const today = '2027-01-15'
  const then = createLearner({ store, llm: {}, now: () => new Date(2027, 0, 15, 12) })
  const { items } = await then.reviewSession({ today })
  assert.ok(items.length > 0 && items.every(entry => entry.courseId === 'crs_gaoshu' && entry.exam.id === 'exm_qimoxx'))
  assert.equal(new Set(ideasOf(items)).size, ideasOf(items).length)
  assert.deepEqual((await then.reviewSession({ today, mistakes: true })).items, [], 'the mistake is the round\'s as well')
  const own = await then.reviewSession({ today, courseId })
  assert.ok(own.items.length > 0 && own.items.every(entry => entry.courseId === courseId), 'opened itself, the 进阶版 asks all it has')
  const { plan } = await then.plan({ today })
  const reviews = plan.days.flatMap(({ day, items: list }) => list.filter(item => item.kind === 'review').map(item => ({ day, courseId: item.courseId, idea: item.refId.split(':')[1] })))
  const [before, after] = [reviews.filter(({ day }) => day < '2027-01-20'), reviews.filter(({ day }) => day >= '2027-01-20')]
  assert.deepEqual([...new Set(before.map(entry => entry.courseId))], ['crs_gaoshu'])
  assert.deepEqual(after.map(entry => [entry.courseId, entry.idea]).sort(), before.map(entry => [courseId, entry.idea]).sort(), 'then it is the turn of the 进阶版')
})

// The old course beside its 进阶版, both with a question on 极限 and one on
// 导数, which are due. today: the reviews on the list, [course, idea, ticked].
async function sideBySide(t, plan = {}) {
  const kit = await setup(t)
  const { compare, upgrades, run, store, learner } = kit
  await furnish(kit)
  await store.writeJson(store.paths.practice('crs_gaoshu', 'les_jixian'), { lessonId: 'les_jixian', items: [{ ...ITEM, prompt: '极限是什么？', conceptIds: ['cpt_jixian'] }] })
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { courseId } = await run(upgrades.derive({ courseId: 'crs_gaoshu', archive: false }))
  const set = change => store.updateJson(store.paths.plan(), null, value => ({ ...value, ...change }))
  await set({ exams: [], agenda: {}, checks: [], ...plan })
  const today = async () => (await learner.plan({ today: TODAY })).today.filter(item => item.kind === 'review').map(item => [item.courseId === courseId ? 'new' : 'old', item.refId.split(':')[1].slice(4), item.checked])
  return { ...kit, courseId, set, today }
}
const EXAM = (courseId, day, id = 'exm_bukaox') => ({ id, title: '补考', day, courseId })

test('an idea that two courses have is on the list of today once, also when that was made earlier in the day', async t => {
  const { store, learner, courses, courseId, set, today } = await sideBySide(t)
  assert.deepEqual(await today(), [['new', 'jixian', false], ['new', 'daoshu', false]], 'in the morning')
  // One is ticked; then the old course has an exam in five days, whose round is on and asks both.
  await learner.check({ today: TODAY, day: TODAY, item: { kind: 'review', refId: `${courseId}:cpt_jixian`, courseId, title: '极限', minutes: 5 } })
  await set({ exams: [EXAM('crs_gaoshu', '2027-01-07')] })
  const noon = await today()
  assert.deepEqual(noon.filter(([course]) => course === 'new'), [['new', 'jixian', 'manual']], 'what was done stays, what the exam asks now does not')
  assert.ok(noon.some(([course]) => course === 'old'))
  // Its round no longer on, or the exam gone, they are the 进阶版's once more.
  await set({ exams: [EXAM('crs_gaoshu', '2027-03-01')] })
  assert.deepEqual(await today(), [['new', 'jixian', 'manual'], ['new', 'daoshu', false]])
  // What was done by answering stays like what was ticked.
  await store.updateJson(store.paths.progress(courseId), null, progress => ({ ...progress, reviews: { ...progress.reviews, cpt_daoshu: review(progress.reviews.cpt_daoshu, 'good', NOW().getTime()) } }))
  await set({ exams: [EXAM('crs_gaoshu', '2027-01-07')] })
  assert.deepEqual((await today()).filter(([course]) => course === 'new'), [['new', 'jixian', 'manual'], ['new', 'daoshu', 'auto']])
})

test('what the 进阶版 had planned today is the old course\'s once the 进阶版 is archived', async t => {
  const { courses, courseId, today } = await sideBySide(t)
  assert.deepEqual(await today(), [['new', 'jixian', false], ['new', 'daoshu', false]])
  await courses.update({ courseId, archived: true })
  assert.deepEqual(await today(), [['old', 'jixian', false], ['old', 'daoshu', false]], 'nothing is left that could not be done')
})

test('what the round of an exam asks today stays on the list when the day has no more room for it, and where it was', async t => {
  const { store, learner, courseId, set, today } = await sideBySide(t, { settings: { weeklyMinutes: 900, studyDays: [0, 1, 2, 3, 4, 5, 6] }, exams: [EXAM('crs_gaoshu', '2027-01-04')] })
  const before = await today()
  assert.deepEqual(before.map(([course]) => course), ['old', 'old'])
  await set({ settings: { weeklyMinutes: 900, studyDays: [] } })
  assert.deepEqual(await today(), before)
  // An exam of each: both ask it, each in its own course.
  await set({ settings: { weeklyMinutes: 900, studyDays: [0, 1, 2, 3, 4, 5, 6] }, agenda: {}, exams: [EXAM('crs_gaoshu', '2027-01-04'), EXAM(courseId, '2027-01-05', 'exm_kaoyan')] })
  const list = async () => (await learner.plan({ today: TODAY })).today.map(item => `${item.kind} ${item.refId}`)
  const first = await list()
  for (const id of ['crs_gaoshu', courseId]) assert.ok(first.includes(`review ${id}:cpt_jixian`), id)
  assert.ok(first.some(row => row.startsWith('lesson')))
  assert.deepEqual(await list(), first)
  // What is left from a day when the exam was the other course's goes.
  const [row] = (await store.readJson(store.paths.plan())).agenda[TODAY].filter(item => item.refId === `${courseId}:cpt_jixian`)
  await set({ exams: [EXAM(courseId, '2027-01-05', 'exm_kaoyan')], agenda: { [TODAY]: [{ ...row, courseId: 'crs_gaoshu', refId: 'crs_gaoshu:cpt_jixian' }] } })
  assert.ok((await today()).every(([course]) => course === 'new'))
})

test('the 进阶版\'s own exam holds back none of what is due in it', async t => {
  const { learner, courseId } = await sideBySide(t, { settings: { weeklyMinutes: 300, studyDays: [1] }, exams: [EXAM('crs_otherx', '2027-01-07')] })
  const asked = async () => (await learner.reviewSession({ today: TODAY })).items.map(({ courseId: from, item }) => [from, ...item.conceptIds]).sort()
  const both = [[courseId, 'cpt_daoshu'], [courseId, 'cpt_jixian']]
  assert.deepEqual(await asked(), both)
  await learner.addExam({ title: '考研', day: '2027-01-07', courseId })
  assert.deepEqual(await asked(), both, 'also on a day off, when nothing of its round is on the list')
})

test('what was planned today in a course that is archived stays on the list when no other course has it', async t => {
  const { store, learner, pictures, courses } = await setup(t, { courses: [GAOSHU(), course('bieden', [unit('biedexx', '别的单元', lesson('biedex', '别的讲'))])] })
  await furnish({ store, pictures })
  const ideas = async () => (await learner.plan({ today: TODAY })).today.filter(item => item.kind === 'review').map(item => item.refId)
  const before = await ideas()
  assert.deepEqual(before, ['crs_gaoshu:cpt_jixian', 'crs_gaoshu:cpt_daoshu'])
  await courses.update({ courseId: 'crs_gaoshu', archived: true })
  assert.deepEqual(await ideas(), before)
})

test('a review that today has no time for does not slip into the days of the other course\'s exam', async t => {
  const long = GAOSHU()
  flattenLessons(long)[0].lesson.estMinutes = 90
  const progress = PROGRESS()
  progress.lessons.les_jixian.completedAt = NOW().toISOString()
  const { compare, upgrades, run, store, learner, pictures } = await setup(t, { courses: [long], progress: [progress] })
  await furnish({ store, pictures })
  await store.updateJson(store.paths.plan(), null, plan => ({ ...plan, exams: [{ id: 'exm_qimoxx', title: '期末', day: '2027-01-10', courseId: 'crs_gaoshu' }], agenda: {}, checks: [] }))
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  await run(upgrades.derive({ courseId: 'crs_gaoshu', archive: false }))
  const { plan } = await learner.plan({ today: TODAY })
  const reviews = plan.days.flatMap(({ day, items }) => items.filter(item => item.kind === 'review').map(item => [day, item.courseId === 'crs_gaoshu' ? 'old' : 'new', item.refId.split(':')[1]])).filter(([, , idea]) => idea === 'cpt_daoshu')
  assert.deepEqual(reviews.map(([, course]) => course), ['old', 'new'])
  assert.ok(reviews[0][0] > TODAY && reviews[0][0] < '2027-01-10', 'nothing is left of today')
  assert.equal(reviews[1][0], '2027-01-10')
})

test('back in the old course it is taken as it was left, with its exam and its ticks', async t => {
  const kit = await setup(t)
  const { compare, upgrades, run, store, learner, get } = kit
  await furnish(kit)
  const before = await store.readJson(store.paths.course('crs_gaoshu'))
  const plan = await store.readJson(store.paths.plan())
  await compare({ exam: { title: '考研' } })
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const { courseId } = await run(upgrades.derive({ courseId: 'crs_gaoshu' }))
  const fresh = flattenLessons((await get(courseId)).course).find(row => row.lesson.title === '洛必达法则').lesson
  await learner.check({ today: TODAY, day: TODAY, item: { kind: 'lesson', refId: fresh.id, courseId, title: fresh.title, minutes: 25 } })
  await assert.rejects(upgrades.goBack({ courseId: 'crs_gaoshu' }), error => error.code === 'invalid')
  assert.deepEqual(await upgrades.goBack({ courseId }), { courseId: 'crs_gaoshu', title: 'gaoshu课' })
  assert.deepEqual(await store.readJson(store.paths.course('crs_gaoshu')), { ...before, archived: false })
  const made = await store.readJson(store.paths.course(courseId))
  assert.deepEqual([made.archived, Boolean(made.origin.backAt)], [true, true])
  const now = await store.readJson(store.paths.plan())
  assert.deepEqual(now.exams.map(({ title, courseId: of }) => [title, of]), [['期末', 'crs_gaoshu'], ['别的', 'crs_otherx'], ['考研', courseId]], 'the exam it was upgraded for stays with the 进阶版')
  assert.deepEqual(now.agenda['2026-12-20'], plan.agenda['2026-12-20'])
  assert.deepEqual(now.checks.map(check => check.item.courseId), ['crs_gaoshu', courseId], 'what only the 进阶版 has stays with it')
  assert.deepEqual(Object.keys((await learner.getProfile()).courses), ['crs_gaoshu'])
})

test('a 进阶版 that breaks off leaves everything as it was', async t => {
  const kit = await setup(t)
  const { compare, upgrades, run, store, learner } = kit
  await furnish(kit)
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const before = await filesIn(kit.root)
  const broken = createUpgrades({ store, llm: kit.llm, jobs: kit.jobs, courses: kit.courses, pictures: kit.pictures, learner: { ...learner, joinNotes: async () => { throw new Error('disk') } }, now: NOW })
  await assert.rejects(run(broken.derive({ courseId: 'crs_gaoshu' })))
  assert.deepEqual(await filesIn(kit.root), before)
})

test('a 进阶版 can be taken on again, and the way back leads one step at a time', async t => {
  const { compare, upgrades, run, store } = await setup(t)
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const first = await run(upgrades.derive({ courseId: 'crs_gaoshu' }))
  await compare({ courseId: first.courseId })
  await run(upgrades.plan({ courseId: first.courseId }))
  const second = await run(upgrades.derive({ courseId: first.courseId }))
  const { origin } = await store.readJson(store.paths.course(second.courseId))
  assert.deepEqual([origin.from.id, origin.line], [first.courseId, ['crs_gaoshu']])
  assert.equal((await upgrades.goBack({ courseId: second.courseId })).courseId, first.courseId)
  assert.equal((await upgrades.goBack({ courseId: first.courseId })).courseId, 'crs_gaoshu')
})

test('the old course kept in the list is planned no second time when the 进阶版 is taken on again or joined with another', async t => {
  const other = course('bieden', [unit('biedexx', '别的单元', lesson('biedex', '别的讲'))])
  const { compare, upgrades, run, store, learner, llm, jobs, courses, pictures } = await setup(t, { courses: [GAOSHU(), other] })
  const planned = async () => (await learner.plan({ today: TODAY })).plan.courses.map(entry => entry.courseId).sort()
  await compare()
  await run(upgrades.plan({ courseId: 'crs_gaoshu' }))
  const first = await run(upgrades.derive({ courseId: 'crs_gaoshu', archive: false }))
  assert.deepEqual(await planned(), [other.id, first.courseId].sort())
  await compare({ courseId: first.courseId })
  await run(upgrades.plan({ courseId: first.courseId }))
  const second = await run(upgrades.derive({ courseId: first.courseId }))
  assert.deepEqual(await planned(), [other.id, second.courseId].sort())
  const merger = createMerger({ store, llm, jobs, courses, learner, pictures, now: NOW })
  const joined = await run(merger.merge({ courseIds: [second.courseId, other.id], title: '合起来' }))
  assert.deepEqual(await planned(), [joined.courseId])
  await assert.rejects(upgrades.goBack({ courseId: second.courseId }), error => error.code === 'merge-joined')
  // Two that hold the same lessons are not joined.
  await assert.rejects(run(merger.merge({ courseIds: [joined.courseId, 'crs_gaoshu'], title: 'x' })), error => error.code === 'merge-overlap')
})

// ── what the browser may send ───────────────────────────────────────────────

test('the browser names points and questions by their ids and nothing else', async t => {
  const { courses, upgrades } = await setup(t)
  const routes = createRoutes({ courses, upgrades })
  const invalid = { code: 'invalid' }
  const mark = marks => () => routes['course/upgrade-mark']({ courseId: 'crs_gaoshu', marks })
  assert.throws(mark({ __proto__x: 'known' }), invalid)
  assert.throws(mark({ pt1: 'maybe' }), invalid)
  assert.throws(mark({ pt999: 'known' }), invalid)
  assert.throws(() => routes['course/upgrade-answer']({ courseId: 'crs_gaoshu', questionId: '../x' }), invalid)
  assert.throws(() => routes['course/upgrade']({ courseId: 'x', goal: GOAL }), invalid)
  assert.throws(() => routes['course/derive']({}), invalid)
  for (const name of ['course/upgrade-undo', 'course/go-back', 'course/upgrade-drop', 'course/upgrade-plan']) assert.throws(() => routes[name]({ courseId: 'mat_x' }), invalid)
})
