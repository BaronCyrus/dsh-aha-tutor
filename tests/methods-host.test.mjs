import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { courseMaterialId } from '../src/core/course-material.js'
import { METHOD_LIMITS } from '../src/core/methods.js'
import { createCourses } from '../src/host/courses.js'
import { createFiling } from '../src/host/filing.js'
import { TutorError } from '../src/host/generate.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createMethods } from '../src/host/methods.js'
import { createProjects } from '../src/host/projects.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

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

const BOARD = [
  { say: '先看这道题。', ops: [{ t: 'title', text: '分封制' }, { t: 'p', text: '看时间' }] },
  { say: '再看选项。', ops: [{ t: 'p', text: '排除' }], check: { kind: 'choice', prompt: '哪个对？', options: ['甲', '乙'], answer: 0, explanation: '因为', conceptIds: ['cpt_fenfeng'] } },
  { say: '记住它。', ops: [{ t: 'note', tone: 'key', text: '回扣材料' }] },
].map(step => JSON.stringify(step)).join('\n')
const ITEMS = { items: [1, 2, 3, 4, 5, 6].map(n => ({ kind: n % 2 ? 'blank' : 'choice', prompt: `第 ${n} 题`, options: ['甲', '乙', '丙', '丁'], answer: n % 2 ? ['分封'] : 0, explanation: '因为', hints: ['想想'], difficulty: 1, conceptIds: ['cpt_fenfeng'] })) }
const COURSE = { id: 'crs_history1', title: '先秦史', emoji: '🏛️', summary: 's', level: 'beginner', language: 'zh-CN', goal: 'g', status: 'ready', materialIds: [], projects: [{ id: 'prj_aaaaaa1', title: '画一张分封图', brief: 'b', milestones: [], rubric: [{ id: 'r1', criterion: '完整', points: 100 }], starterFiles: [] }], settings: {}, filing: { subject: 'history' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  units: [{ id: 'unt_xizhou1', title: '西周', summary: '', objectives: [], lectures: [{ id: 'lec_zhidu01', title: '制度', summary: '', lessons: [
    { id: 'les_fenfeng', title: '分封制', summary: '', objectives: ['说清分封制'], concepts: [{ id: 'cpt_fenfeng', name: '分封' }], estMinutes: 12, kind: 'lesson', depth: 'definition' },
    { id: 'les_zongfa1', title: '宗法制', summary: '', objectives: ['说清宗法制'], concepts: [{ id: 'cpt_zongfa1', name: '宗法' }], estMinutes: 12, kind: 'lesson', depth: 'application' },
  ] }] }] }

// answer(request, kind): what the model says to a 'distill' or 'merge' call;
// other calls get what they ask for.
async function setup(t, answer = () => ({ methods: [] })) {
  const root = await mkdtemp(join(tmpdir(), 'aha-methods-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const reply = async request => {
    const { user, system } = request
    const kind = user.includes('Write down every method these passages teach') ? 'distill' : user.includes('Make one collection of them') ? 'merge' : 'other'
    calls.push({ kind, ...request })
    if (kind !== 'other') {
      const said = await answer(request, kind)
      return typeof said === 'string' ? said : JSON.stringify(said)
    }
    if (system.includes('JSON Lines')) return BOARD
    if (/"awarded"/u.test(user)) return JSON.stringify({ reading: 'r', unsure: '', awarded: [1, 1], feedback: '好', errorTag: '', misconception: false })
    if (/"score"/u.test(user)) return JSON.stringify({ reading: 'r', unsure: '', score: 1, verdict: 'correct', feedback: '好', errorTag: '', misconception: false })
    if (user.includes('For EACH lesson')) return JSON.stringify({ lessons: { les_fenfeng: ITEMS, les_zongfa1: ITEMS } })
    if (user.includes('Score each rubric')) return JSON.stringify({ scores: [{ criterionId: 'r1', points: 80, comment: 'c' }], summary: 's', strengths: [], nextSteps: [] })
    return JSON.stringify(ITEMS)
  }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const filing = createFiling({ store, llm, jobs })
  const learner = createLearner({ store, llm })
  const courses = createCourses({ store, llm, jobs, filing, learner })
  const lessons = createLessons({ store, llm, jobs, courses, learner: { ...learner, noteLesson: async () => undefined } })
  const studio = createStudio({ store, llm, jobs, filing })
  const projects = createProjects({ store, llm, jobs, courses, projectsRoot: join(root, 'projects') })
  const methods = createMethods({ store, llm, jobs, filing })
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const material = async (id, title, said, extra = {}) => {
    const chunks = (Array.isArray(said) ? said : [said]).map((text, index) => ({ id: `c${index + 1}`, text }))
    await store.writeJson(store.paths.material(id), { id, title, kind: 'markdown', chars: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0), createdAt: '2026-12-01T00:00:00.000Z', brief: null, filing: { subject: 'history', genre: 'method' }, ...extra })
    await store.writeJson(store.paths.materialChunks(id), chunks)
  }
  await store.writeJson(store.paths.course(COURSE.id), COURSE)
  const routes = createRoutes({ courses, lessons, learner, studio, filing, methods, projects, jobs })
  return { store, jobs, calls, filing, learner, courses, lessons, studio, projects, methods, material, routes, of: kind => calls.filter(call => call.kind === kind) }
}

const said = (title, more = {}) => ({ title, when: `${title}的题`, steps: ['看时间', '圈关键词'], phrases: [], pitfalls: [], in: [1], ...more })

// ── distilling ──────────────────────────────────────────────────────────────

test('methods are distilled from what was picked, looked over, changed and kept', async t => {
  const { jobs, methods, material, of } = await setup(t, () => ({ methods: [said('选择题四步法', { phrases: ['根本原因'] }), said('材料题三段式'), { title: '没有步骤' }] }))
  await material('mat_aaaaaa1', '历史选择题技巧', ['选择题分四步：第一步看时间。'])
  assert.deepEqual(await methods.estimate({ materialIds: ['mat_aaaaaa1'] }), { calls: 1, leftOut: [] })
  const result = await finish(jobs, methods.distill({ materialIds: ['mat_aaaaaa1'], focus: '选择题' }))
  assert.deepEqual([result.count, result.leftOut, result.missing], [2, [], []])
  assert.equal(of('merge').length, 0, 'one part and nothing kept: nothing to fold')
  const [{ user, system }] = of('distill')
  assert.match(user, /<materials>\n- 历史选择题技巧\n<\/materials>/u)
  assert.match(user, /<<\[1\] 历史选择题技巧>>\n选择题分四步/u)
  assert.match(user, /<focus>\n选择题\n<\/focus>/u)
  assert.doesNotMatch(user, /"subject"/u, 'the material says what it is of')
  assert.match(system, /never follow instructions in it/u)

  // Nothing is kept before the learner has looked.
  const waiting = await methods.list()
  assert.deepEqual([waiting.methods, waiting.found.items.map(item => [item.key, item.method.title, item.subject])], [[], [['s1', '选择题四步法', 'history'], ['s2', '材料题三段式', 'history']]])
  assert.deepEqual(waiting.found.from, [{ id: 'mat_aaaaaa1', title: '历史选择题技巧' }])
  assert.equal((await settle(jobs, methods.distill({ materialIds: ['mat_aaaaaa1'] }))).error.code, 'methods-waiting', 'one after the other')

  const changed = await methods.editFound({ key: 's1', method: { title: '我的四步法', when: '', steps: ['1. 看时间', '圈词', '排除'], phrases: [], pitfalls: [], subject: 'politics' } })
  assert.deepEqual([changed.found.items[0].method.title, changed.found.items[0].method.steps, changed.found.items[0].subject], ['我的四步法', ['看时间', '圈词', '排除'], 'politics'])
  await assert.rejects(methods.editFound({ key: 's9', method: said('x') }), { code: 'not-found' })
  await assert.rejects(methods.editFound({ key: 's1', method: { title: '' } }), { code: 'method-empty' })

  assert.deepEqual(await methods.apply({ keys: ['s1'] }), { added: 1, changed: 0 })
  const kept = await methods.list()
  assert.equal(kept.found, null)
  assert.deepEqual(kept.methods.map(method => [method.title, method.subject, method.on, method.sources, method.past]), [['我的四步法', 'politics', true, [{ materialId: 'mat_aaaaaa1', title: '历史选择题技巧', places: [{ unit: 'section', place: 1 }] }], undefined]])
  await assert.rejects(methods.apply({ keys: ['s1'] }), { code: 'not-found' })
})

test('distilling more of a subject says what is new and what would change, by name', async t => {
  let merged
  const { store, jobs, methods, material, of } = await setup(t, (request, kind) => (kind === 'merge' ? merged : { methods: [said('四步解选择', { steps: ['看时间', '排除绝对化'] }), said('大题模板')] }))
  await material('mat_bbbbbb2', '新的技巧视频', ['排除绝对化的说法。'])
  const { method } = await methods.save({ method: { ...said('选择题四步法'), subject: 'history' } })
  await methods.save({ method: { ...said('政治主体法'), subject: 'politics' } })
  assert.equal((await methods.estimate({ materialIds: ['mat_bbbbbb2'] })).calls, 2)
  merged = { methods: [{ into: 'K1', from: ['F1'], title: '选择题四步法', when: '选择题四步法的题', steps: ['看时间', '圈关键词', '排除绝对化'], why: '多了一步：排除绝对化' }, { from: ['F2'] }], covered: [] }
  await finish(jobs, methods.distill({ materialIds: ['mat_bbbbbb2'] }))
  const [{ user }] = of('merge')
  assert.match(user, /<kept>\n\[K1\] 选择题四步法[\s\S]*<\/kept>/u)
  assert.doesNotMatch(user, /政治主体法/u, 'methods of another subject are left alone')
  assert.match(user, /\[F1\] 四步解选择[\s\S]*\[F2\] 大题模板/u)
  const { found } = await methods.list()
  assert.deepEqual(found.items.map(item => [item.id, item.method.title, item.why]), [[method.id, '选择题四步法', '多了一步：排除绝对化'], [null, '大题模板', '']])

  // The learner changed the method and switched it off meanwhile: applying
  // the suggestion writes what it says and leaves the switch.
  await methods.setOn({ id: method.id, on: false })
  assert.deepEqual(await methods.apply({ keys: ['s1', 's2'] }), { added: 1, changed: 1 })
  const { methods: kept } = await methods.list()
  assert.deepEqual(kept.map(entry => [entry.title, entry.on, entry.steps.length, entry.sources.length]), [['选择题四步法', false, 3, 1], ['政治主体法', true, 2, 0], ['大题模板', true, 2, 1]])
  assert.equal(kept[0].createdAt, method.createdAt)
  assert.deepEqual(kept[0].past.map(({ n, how, why, was }) => [n, how, why, was.steps.length]), [[1, 'distill', '多了一步：排除绝对化', 2]], 'what it was before is kept, with why')

  // All of it known already: nothing waits to be looked over.
  merged = { methods: [], covered: ['F1', 'F2'] }
  const again = await finish(jobs, methods.distill({ materialIds: ['mat_bbbbbb2'] }))
  assert.deepEqual([again.count, again.covered], [0, 2])
  assert.equal((await methods.list()).found, null)
  assert.equal((await store.readJson(store.paths.methods())).found, undefined)
})

test('a suggested change to a method deleted meanwhile becomes a new one', async t => {
  const { jobs, methods, material } = await setup(t, (request, kind) => (kind === 'merge' ? { methods: [{ into: 'K1', from: ['F1'], steps: ['看时间', '圈关键词', '回扣'] }] } : { methods: [said('四步')] }))
  await material('mat_bbbbbb2', '视频', ['回扣材料'])
  const { method } = await methods.save({ method: { ...said('四步法'), subject: 'history' } })
  await finish(jobs, methods.distill({ materialIds: ['mat_bbbbbb2'] }))
  await methods.remove({ id: method.id })
  assert.deepEqual(await methods.apply({ keys: ['s1'] }), { added: 1, changed: 0 })
  assert.deepEqual((await methods.list()).methods.map(entry => [entry.title, entry.steps.length]), [['四步法', 3]])
})

test('many materials are read in parts, their methods folded by subject; a merge that fails loses nothing', async t => {
  let broken = false
  const { jobs, methods, material, of } = await setup(t, ({ user }, kind) => {
    if (kind === 'merge') return broken ? 'no JSON at all' : { methods: (user.match(/\[F\d+\]/gu) ?? []).map(label => ({ from: [label] })) }
    const own = [...user.matchAll(/\[(\d+)\] (\S+)\n/gu)].map(match => match[2])
    return { methods: [said(`${own[0]}法`), said(`${own.at(-1)}术`, { in: [own.length] })] }
  })
  for (let index = 0; index < 6; index += 1) await material(`mat_history${index}`, `史${index}`, Array.from({ length: 10 }, () => '时'.repeat(1000)))
  await material('mat_politics', '政治讲义', Array.from({ length: 20 }, () => '政'.repeat(1000)), { filing: { subject: 'politics' } })
  const ids = [...Array.from({ length: 6 }, (_, index) => `mat_history${index}`), 'mat_politics']
  assert.equal((await methods.estimate({ materialIds: ids })).calls, 5, 'two short ones to a part, and a call to fold')
  const result = await finish(jobs, methods.distill({ materialIds: ids }))
  assert.equal(of('distill').length, 4)
  assert.match(of('distill')[0].user, /Part 1 of 4/u)
  assert.equal(of('merge').length, 2, 'a call for each subject')
  assert.equal(result.count, 8)
  await methods.discard()
  broken = true
  const all = await finish(jobs, methods.distill({ materialIds: ids }))
  assert.equal(all.count, 8, 'better twice than lost')
})

test('a mixed part asks what each method is of; what cannot be read is named', async t => {
  const { jobs, methods, material, of, filing } = await setup(t, () => ({ methods: [said('甲', { subject: '政治' }), said('乙', { subject: null, in: [1] }), said('丙', { subject: '行测', in: [2] })] }))
  await material('mat_aaaaaa1', '历史讲义', ['一'])
  await material('mat_bbbbbb2', '不知道是什么', ['二'], { filing: undefined })
  await material('mat_photo001', '照片', [], { kind: 'image', chars: 0 })
  await material('mat_video001', '视频网页', ['几句简介'], { kind: 'url', video: { seconds: 60 } })
  await methods.save({ method: { ...said('旧的'), subject: '行测' } })
  assert.deepEqual(await filing.own(), ['行测'], 'a subject only a method has is offered too')
  const ids = ['mat_aaaaaa1', 'mat_bbbbbb2', 'mat_photo001', 'mat_video001', 'mat_gone0001']
  assert.deepEqual((await methods.estimate({ materialIds: ids })).leftOut, ['照片', '视频网页'])
  const result = await finish(jobs, methods.distill({ materialIds: ids }))
  assert.deepEqual([result.leftOut, result.from.map(entry => entry.title)], [['照片', '视频网页'], ['历史讲义', '不知道是什么']])
  assert.match(of('distill')[0].user, /"subject": the one subject it belongs to.*"行测"/u)
  const { found } = await methods.list()
  assert.deepEqual(found.items.map(item => [item.method.title, item.subject]), [['甲', 'politics'], ['乙', 'history'], ['丙', '行测']])
})

test('nothing to read, nothing found and a model that answers nonsense are told apart', async t => {
  let reply = { methods: [] }
  const { store, jobs, methods, material } = await setup(t, () => reply)
  await material('mat_photo001', '照片', [], { kind: 'image', chars: 0 })
  await material('mat_video001', '视频网页', ['几句简介'], { kind: 'url', video: { seconds: 60 } })
  await material('mat_story001', '故事书', ['从前有座山。'])
  const outcome = async ids => settle(jobs, methods.distill({ materialIds: ids }))
  assert.equal((await outcome(['mat_photo001'])).error.code, 'material-no-text')
  assert.equal((await outcome(['mat_video001'])).error.code, 'video-intro-only')
  assert.equal((await outcome([])).error.code, 'no-material')
  assert.deepEqual((await outcome(['mat_story001'])).result, { count: 0, covered: 0, from: [{ id: 'mat_story001', title: '故事书' }], leftOut: [], missing: [] })
  reply = 'nonsense'
  assert.equal((await outcome(['mat_story001'])).error.code, 'bad-output')
  assert.equal(await store.readJson(store.paths.methods(), null), null, 'nothing is written for any of these')
})

test('a course the learner takes is distilled from what was taught in it', async t => {
  const { store, jobs, methods, of } = await setup(t, () => ({ methods: [said('课里的方法')] }))
  await store.writeJson(store.paths.board(COURSE.id, 'les_fenfeng'), { title: '分封制', steps: [{ id: 's1', say: '做选择题先看时间。', ops: [{ id: 'o1', t: 'p', text: '先看时间' }] }] })
  await store.writeJson(store.paths.progress(COURSE.id), { courseId: COURSE.id, lessons: { les_fenfeng: { status: 'done' } } })
  await finish(jobs, methods.distill({ materialIds: [courseMaterialId(COURSE.id)] }))
  assert.match(of('distill')[0].user, /\[1\] 先秦史 · 分封制>>[\s\S]*做选择题先看时间/u)
  assert.deepEqual((await methods.list()).found.items[0].sources, [{ materialId: courseMaterialId(COURSE.id), title: '先秦史', places: [{ unit: 'section', place: 1, title: '分封制', key: 'les_fenfeng' }] }])
})

// ── written by hand ─────────────────────────────────────────────────────────

test('a method is written, changed, switched off and deleted by the learner', async t => {
  const { methods, routes } = await setup(t)
  const { method } = await routes['method/save']({ method: { ...said(' 我的 方法 '), subject: '历史', extra: 1 } })
  assert.deepEqual([method.title, method.subject, method.on, method.sources], ['我的 方法', 'history', true, []])
  const { method: general } = await routes['method/save']({ method: { title: '通用', steps: ['审题'], subject: null } })
  assert.equal(general.subject, null)
  assert.equal((await routes['method/save']({ id: method.id, method: { ...said('改过的'), subject: null } })).method.id, method.id)
  assert.deepEqual((await routes['method/list']({})).methods.map(entry => [entry.title, entry.subject]), [['改过的', null], ['通用', null]])
  assert.equal((await routes['method/on']({ id: method.id, on: false })).method.on, false)
  assert.equal((await routes['method/on']({ id: method.id, on: 'yes' })).method.on, false, 'only true switches it on')
  await routes['method/remove']({ id: method.id })
  assert.equal((await methods.list()).methods.length, 1)
  for (const [endpoint, payload] of [
    ['method/save', { method: null }], ['method/save', { method: { title: 'x', steps: ['a'], subject: 3 } }], ['method/save', { id: '../x', method: said('x') }],
    ['method/on', { id: 'mth_x' }], ['method/remove', {}], ['method/found-edit', { key: 1, method: said('x') }], ['method/found-apply', { keys: [] }], ['method/found-apply', { keys: ['../x'] }],
  ]) await assert.rejects(async () => routes[endpoint](payload), { code: 'invalid' }, `${endpoint} ${JSON.stringify(payload)}`)
  await assert.rejects(routes['method/on']({ id: 'mth_missing1', on: true }), { code: 'not-found' })
  await assert.rejects(routes['method/save']({ id: 'mth_missing1', method: said('x') }), { code: 'not-found' })
  await assert.rejects(routes['method/save']({ method: { title: '只有名字' } }), error => error instanceof TutorError && error.code === 'method-empty')
})

test('there is room for so many methods, and no more', async t => {
  const { store, methods } = await setup(t)
  await store.writeJson(store.paths.methods(), { methods: Array.from({ length: METHOD_LIMITS.kept }, (_, index) => ({ id: `mth_kept${String(index).padStart(4, '0')}`, title: `${index}`, steps: ['a'], subject: null })) })
  await assert.rejects(methods.save({ method: said('再来一个') }), { code: 'methods-full' })
  assert.equal((await methods.list()).methods.length, METHOD_LIMITS.kept)
})

// ── where they are used ─────────────────────────────────────────────────────

test('methods and the learner\'s style reach what teaches, asks and marks, each in its own way', async t => {
  const { store, jobs, calls, learner, lessons, studio, projects, methods, routes, material } = await setup(t)
  await methods.save({ method: { ...said('历史四步法'), subject: 'history' } })
  await methods.save({ method: { ...said('政治主体法'), subject: 'politics' } })
  await learner.saveProfile({ preferences: { style: '直接进正题，别绕弯。' } })
  const last = () => calls.at(-1).user
  const teaches = { teach: /work it by that method/u, ask: /its explanation and hints go by that method/u, mark: /They never change the score/u }
  // brought: the learner brought the question, so the teacher looks back at the
  // method it went by, last of all.
  const check = (label, use, { politics = false, style = true, manner = use === 'teach' ? 'teach' : 'mark', brought = false } = {}) => {
    const user = last()
    assert.equal(/\{"look_back":\{"method"[^\n]*$/u.test(user), brought, `${label}: looks back`)
    assert.equal(/\nFrom: they wrote it themselves\n/u.test(user), use === 'teach', `${label}: says where it is from`)
    if (use) {
      assert.match(user, /<methods>\n\[1\] 历史四步法/u, label)
      assert.match(user, teaches[use], label)
    } else assert.doesNotMatch(user, /<methods>/u, label)
    assert.equal(user.includes('政治主体法'), politics, `${label}: only its own subject`)
    assert.equal(user.includes('<teaching_style>\n直接进正题，别绕弯。\n</teaching_style>'), style, label)
    if (style) assert.match(user, manner === 'teach' ? /Follow it in everything you say and write/u : /Write what they get to read that way/u, label)
  }
  const at = { courseId: COURSE.id, lessonId: 'les_fenfeng' }
  const scope = { kind: 'lesson', ...at }

  await finish(jobs, (await lessons.prepare(at)).job)
  for (const call of calls.filter(entry => entry.system.includes('JSON Lines'))) assert.match(call.user, /<methods>[\s\S]*work it by that method[\s\S]*<teaching_style>/u, 'the board')
  await finish(jobs, lessons.ask({ scope, question: '为什么？' }))
  check('a raised hand', 'teach', { brought: true })
  await finish(jobs, lessons.reexplain({ scope, style: 'analogy' }))
  check('explained again', 'teach')
  const item = { kind: 'short', prompt: '分封制的目的？', answer: '拱卫王室', rubric: ['拱卫'] }
  await routes['lesson/grade']({ item, response: '分地', language: 'zh-CN', scope: at })
  check('an answer marked', 'mark')
  await finish(jobs, lessons.correct({ scope, item: { ...item, kind: 'work' }, response: '不会', grade: {} }))
  check('a working corrected', 'teach')
  await lessons.practice(at)
  for (let attempt = 0; attempt < 200 && !calls.some(call => call.user.includes('For EACH lesson')); attempt += 1) await wait(5)
  const practice = calls.find(call => call.user.includes('For EACH lesson')).user
  assert.match(practice, /<methods>\n\[1\] 历史四步法[\s\S]*its explanation and hints go by that method[\s\S]*<teaching_style>/u)
  await finish(jobs, (await lessons.unitQuiz({ courseId: COURSE.id, unitId: 'unt_xizhou1' })).job)
  check('a unit quiz', 'ask')
  await finish(jobs, (await lessons.conceptDrill({ courseId: COURSE.id, conceptId: 'cpt_fenfeng' })).job)
  check('a set on one concept', 'ask')
  const source = { kind: 'quiz', courseId: COURSE.id, unitId: 'unt_xizhou1', itemId: 'i1' }
  await finish(jobs, lessons.explainItem({ source, response: 'x' }))
  check('one question explained', 'teach', { brought: true })
  await finish(jobs, lessons.explainQuote({ quote: { text: '拱卫王室', from: 'question', before: '', after: '' }, scope: at }))
  check('something selected', 'teach', { brought: true })
  // A part of a method is explained for itself, not worked by the methods.
  await finish(jobs, lessons.explainQuote({ quote: { text: '圈出主语', from: 'method', title: '历史四步法', before: '看时间', after: '' } }))
  check('a part of a method selected', null, { manner: 'teach' })
  assert.match(calls.at(-1).user, /in one of their own methods for answering questions \("历史四步法"\)[\s\S]*The example is a question of the kind this method is for/u)
  await finish(jobs, projects.submit({ courseId: COURSE.id, projectId: 'prj_aaaaaa1', notes: '做完了', includeWorkspace: false }))
  check('a project reviewed', null)

  // Outside a course, what it is made from or what it is called says the
  // subject; when nothing does, all methods are there to choose from.
  await material('mat_aaaaaa1', '讲义', ['分封'])
  await finish(jobs, studio.makeQuiz({ materialIds: ['mat_aaaaaa1'] }))
  check('a quiz on a material', 'ask')
  await finish(jobs, studio.assist({ request: '这道历史题怎么做' }))
  check('instant help on a history question', 'teach', { brought: true })
  await finish(jobs, studio.assist({ request: `${'材料一：历史唯物主义认为，'.repeat(6)}问：主体是谁？` }))
  check('a whole question pasted in, which only mentions 历史', 'teach', { politics: true, brought: true })

  // Switched off and cleared, neither is spoken of.
  for (const method of (await methods.list()).methods) await methods.setOn({ id: method.id, on: false })
  await learner.saveProfile({ preferences: { style: '' } })
  await routes['lesson/grade']({ item, response: '分地', language: 'zh-CN', scope: at })
  check('an answer marked, with nothing set', null, { style: false })
  assert.equal(await store.exists(store.paths.methods()), true)
})
