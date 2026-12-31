import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { exportCoursePack, importCoursePack } from '../src/core/coursepack.js'
import { createCourses } from '../src/host/courses.js'
import { createFiling, FILING_BATCH } from '../src/host/filing.js'
import { createJobs } from '../src/host/jobs.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })

async function settle(jobs, started) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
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

const OUTLINE = { title: '分封制与郡县制', emoji: '🏛️', summary: '先秦政治', units: [{ title: '西周', lectures: [{ title: '制度', lessons: [{ title: '分封制', concepts: ['分封制'], estMinutes: 15 }] }] }], projects: [] }

// answer(request, kind): what the model writes to a call: 'brief', 'filing',
// 'outline', 'skeleton' or 'questions'.
async function setup(t, answer = () => '{}') {
  const root = await mkdtemp(join(tmpdir(), 'aha-filing-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const reply = async request => {
    const { user } = request
    const kind = user.includes('For every numbered item above give') ? 'filing' : user.includes('Describe this material as a whole') ? 'brief' : user.includes('Design the course blueprint') ? 'outline' : user.includes('Design the skeleton') ? 'skeleton' : 'questions'
    calls.push({ kind, ...request })
    const said = await answer(request, kind)
    return typeof said === 'string' ? said : JSON.stringify(said)
  }
  const llm = { supportsImages: () => false, complete: reply, stream: async request => { const said = await reply(request); request.onText?.(said); return said } }
  const filing = createFiling({ store, llm, jobs })
  const studio = createStudio({ store, llm, jobs, filing })
  const courses = createCourses({ store, llm, jobs, filing })
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const material = (id, extra = {}) => store.writeJson(store.paths.material(id), { id, title: id, kind: 'markdown', chars: 10, createdAt: '2026-12-01T00:00:00.000Z', brief: { summary: `${id} 的简介`, topics: ['甲'] }, ...extra })
  const course = (id, extra = {}) => store.writeJson(store.paths.course(id), { id, title: id, status: 'ready', units: [{ id: 'unt_aaaaaa1', title: '西周', lectures: [] }], updatedAt: '2026-12-01T00:00:00.000Z', ...extra })
  const filed = async (kind, id) => (await store.readJson(store.paths[kind](id), null))?.filing
  return { store, jobs, calls, filing, studio, courses, material, course, filed }
}

const upload = (jobs, studio, name, text) => finish(jobs, studio.upload({ name, bytes: Buffer.from(text) }))

test('a new material is filed by the call that writes its brief', async t => {
  const { jobs, calls, studio, material } = await setup(t, () => ({ summary: '一份讲义', topics: ['分封制'], subject: 'history', genre: '讲义' }))
  await material('mat_own00001', { filing: { subject: '钢琴' } })
  const { material: made } = await upload(jobs, studio, '讲义.md', '西周的分封制。')
  assert.deepEqual(made.filing, { subject: 'history', genre: 'handout' })
  assert.equal(made.brief.summary, '一份讲义')
  assert.equal(calls.length, 1, 'no call of its own')
  assert.match(calls[0].user, /out of chinese, math, english, .*, or the learner's own "钢琴"\./u)
  assert.match(calls[0].user, /"genre":"…"/u)
})

test('a brief that names no subject, or none at all, leaves the title to name a school subject', async t => {
  let answer = { summary: '一份讲义', topics: [] }
  const { jobs, studio } = await setup(t, () => { if (answer instanceof Error) throw answer; return answer })
  assert.deepEqual((await upload(jobs, studio, '高三历史 选择题.md', '正文')).material.filing, { subject: 'history', genre: null })
  assert.equal((await upload(jobs, studio, '讲义.md', '正文')).material.filing, undefined, 'to be asked about later')
  answer = { summary: '一份讲义', topics: [], subject: null, genre: null }
  assert.deepEqual((await upload(jobs, studio, '高三历史 综合.md', '正文')).material.filing, { subject: null, genre: null }, 'what the model says goes')
  answer = new Error('offline')
  const { material } = await upload(jobs, studio, '高考地理.md', '正文')
  assert.deepEqual([material.brief, material.filing], [null, { subject: 'geography', genre: null }])
})

test('the page of a video is filed by its title, then by its transcript, never over the learner\'s choice', async t => {
  const { jobs, calls, store, filing } = await setup(t, () => ({ summary: '讲选择题', topics: [], subject: 'politics', genre: 'method' }))
  const readUrl = async url => ({ kind: 'url', title: url.endsWith('1') ? '高中历史选择题技巧' : '一分钟讲透', url, video: { seconds: 60 }, chars: 4, chunks: [{ id: 'c1', text: '一键三连' }] })
  const studio = createStudio({ store, jobs, filing, readUrl, llm: { supportsImages: () => false, complete: async request => { calls.push(request); return JSON.stringify({ summary: '讲选择题', topics: [], subject: 'politics', genre: 'method' }) } } })
  const first = (await finish(jobs, studio.addUrl({ url: 'https://video.example/1' }))).material
  const second = (await finish(jobs, studio.addUrl({ url: 'https://video.example/2' }))).material
  assert.deepEqual([first.filing, second.filing, calls.length], [{ subject: 'history', genre: null }, undefined, 0])
  await filing.setMaterial({ id: first.id, subject: 'history' })
  const told = async id => (await finish(jobs, studio.addTranscript({ id, text: '先看时间，再看题干。' }))).material.filing
  assert.deepEqual(await told(first.id), { subject: 'history', genre: 'method', own: ['subject'] })
  assert.deepEqual(await told(second.id), { subject: 'politics', genre: 'method' })
})

test('what nobody has filed is filed many at a time, materials and courses together', async t => {
  const { jobs, calls, filing, material, course, filed, store } = await setup(t, ({ user }) => {
    const numbers = [...user.matchAll(/^(\d+)\. (material|course) "([^"]+)"/gmu)]
    return { items: numbers.map(([, n, what, title]) => ({ n: Number(n), subject: title.includes('math') ? 'math' : title.includes('piano') ? 'PIANO' : title.includes('odd') ? null : 'history', ...(what === 'material' ? { genre: 'paper' } : {}) })) }
  })
  for (let n = 10; n < 52; n += 1) await material(`mat_hist00${n}`)
  await material('mat_math0001')
  await material('mat_piano001')
  await material('mat_odd00001')
  await material('mat_filed001', { filing: { subject: 'Piano', genre: 'notes' } })
  await material('mat_video001', { title: '一分钟讲透', kind: 'url', video: { seconds: 60 }, brief: { summary: '旧版本猜的简介', topics: [] } })
  await store.writeJson(store.paths.materialChunks('mat_video001'), [{ id: 'c1', text: '一键 三连' }])
  await course('crs_hist0001')
  await course('crs_draft001', { status: 'intake', units: undefined })
  await course('crs_skel0001', { status: 'skeleton', units: [], skeleton: { units: [{ title: 'math 基础' }] }, title: 'math' })
  const before = await filing.state()
  assert.deepEqual([before.materials, before.courses, before.calls, before.own, before.job], [46, 2, 2, ['Piano'], null], 'a draft without an outline waits for it')

  const result = await finish(jobs, filing.fileAll())
  assert.deepEqual(result, { filed: 47, unclear: 1, left: 0 })
  assert.equal(calls.length, 2)
  assert.deepEqual([calls[0].purpose, calls[0].effort], ['quick', 'lowest'])
  assert.equal([...calls[0].user.matchAll(/^\d+\. /gmu)].length, FILING_BATCH)
  const lines = calls.map(call => call.user).join('\n')
  assert.match(lines, /course "crs_hist0001": .*Units: 西周/u)
  assert.match(lines, /material "一分钟讲透" \(a video\): 一键 三连/u, 'the words about a video, not a guess at it')
  assert.doesNotMatch(lines, /旧版本猜的简介|mat_filed001|crs_draft001/u)

  assert.deepEqual(await filed('material', 'mat_hist0010'), { subject: 'history', genre: 'paper' })
  assert.deepEqual(await filed('material', 'mat_piano001'), { subject: 'Piano', genre: 'paper' }, 'the learner\'s own subject, spelled as it was')
  assert.deepEqual(await filed('material', 'mat_odd00001'), { subject: null, genre: 'paper' })
  assert.deepEqual(await filed('course', 'crs_hist0001'), { subject: 'history' })
  assert.equal((await store.readJson(store.paths.course('crs_hist0001'))).updatedAt, '2026-12-01T00:00:00.000Z', 'its place in the list stays')
  const after = await filing.state()
  assert.deepEqual([after.materials, after.courses, after.calls], [0, 0, 0], 'one that fits no subject is not asked about again')
})

test('filing leaves alone what changed meanwhile, and what a call did not say', async t => {
  const { jobs, calls, store, filing, material, filed } = await setup(t, async ({ user }) => {
    await filing.setMaterial({ id: 'mat_mine0001', subject: 'math' })
    await store.removeDir(store.paths.materialDir('mat_gone0001'))
    const titles = [...user.matchAll(/^(\d+)\. material "([^"]+)"/gmu)]
    return { items: titles.filter(([, , title]) => title !== 'mat_left0001').map(([, n]) => ({ n: Number(n), subject: 'history', genre: 'paper' })) }
  })
  for (const id of ['mat_mine0001', 'mat_gone0001', 'mat_left0001', 'mat_plain001']) await material(id)
  assert.deepEqual(await finish(jobs, filing.fileAll()), { filed: 2, unclear: 0, left: 2 })
  assert.deepEqual(await filed('material', 'mat_mine0001'), { subject: 'math', own: ['subject'] })
  assert.equal(await filed('material', 'mat_gone0001'), undefined)
  assert.equal(await store.exists(store.paths.material('mat_gone0001')), false, 'a deleted material is not written back')
  assert.deepEqual([(await filing.state()).materials, calls.length], [1, 1])
})

test('an answer that files too little is asked for again; a failed call costs only its own things', async t => {
  let round = 0
  const { jobs, calls, filing, material } = await setup(t, ({ user }) => {
    round += 1
    if (user.includes('mat_bad00')) throw Object.assign(new Error('no quota'), { name: 'TutorError', code: 'llm-quota' })
    if (round === 1) return { items: [{ n: 1, subject: 'history' }] }
    return { items: [...user.matchAll(/^(\d+)\. /gmu)].map(([, n]) => ({ n: Number(n), subject: 'history', genre: 'paper' })) }
  })
  for (let n = 10; n < 14; n += 1) await material(`mat_good00${n}`)
  await finish(jobs, filing.fileAll())
  assert.equal(calls.length, 2)
  assert.match(calls[1].user, /Only 1 of the 4 items were filed/u)
  for (let n = 100; n < 100 + FILING_BATCH + 3; n += 1) await material(`mat_bad00${n}`)
  const failed = await settle(jobs, filing.fileAll())
  assert.deepEqual([failed.status, failed.error.code], ['failed', 'llm-quota'], 'nothing filed at all: the reason is told')
  assert.equal((await filing.state()).materials, FILING_BATCH + 3)
})

test('the learner files a thing by hand, under the app\'s subjects or their own', async t => {
  const { filing, material, course, filed } = await setup(t)
  await material('mat_aaaa0001', { filing: { subject: 'math', genre: 'paper' } })
  await material('mat_bbbb0001', { filing: { subject: 'Piano' } })
  await course('crs_aaaa0001')
  await filing.setMaterial({ id: 'mat_aaaa0001', subject: ' 历史 ' })
  assert.deepEqual(await filed('material', 'mat_aaaa0001'), { subject: 'history', genre: 'paper', own: ['subject'] })
  await filing.setMaterial({ id: 'mat_aaaa0001', subject: 'piano', genre: null })
  assert.deepEqual(await filed('material', 'mat_aaaa0001'), { subject: 'Piano', genre: null, own: ['subject', 'genre'] })
  assert.deepEqual((await filing.setCourse({ courseId: 'crs_aaaa0001', subject: '考研英语' })).filing, { subject: '考研英语', own: ['subject'] })
  assert.deepEqual((await filing.state()).own.sort(), ['Piano', '考研英语'].sort())
  await filing.setCourse({ courseId: 'crs_aaaa0001', subject: null })
  assert.deepEqual(await filed('course', 'crs_aaaa0001'), { subject: null, own: ['subject'] })
  await assert.rejects(filing.setMaterial({ id: 'mat_aaaa0001', subject: ' - ' }), error => error.code === 'subject-name')
  await assert.rejects(filing.setMaterial({ id: 'mat_aaaa0001', genre: '小说' }), error => error.code === 'invalid')
  await assert.rejects(filing.setMaterial({ id: 'mat_missing1', subject: 'math' }), error => error.code === 'not-found')
})

test('a course is filed as it is designed, and stays where the learner puts it', async t => {
  let subject
  let during = async () => {}
  const { store, jobs, calls, filing, courses, material } = await setup(t, async (request, kind) => {
    if (kind === 'outline' || kind === 'skeleton') await during()
    if (kind === 'outline') return { ...OUTLINE, ...(subject === undefined ? {} : { subject }) }
    if (kind === 'skeleton') return { ...OUTLINE, subject, units: [{ title: '西周', summary: '', points: ['分封制'], lessons: 3 }] }
    return { questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] }
  })
  await material('mat_hist0001', { filing: { subject: 'history' } })
  const design = async ({ size = 'auto', materialIds = [] } = {}) => {
    const { courseId } = await finish(jobs, courses.startCraft({ goal: '先秦的制度', quick: true, materialIds }))
    return (await finish(jobs, courses.submitIntake({ courseId, size }))).course
  }
  subject = 'history'
  const made = await design()
  assert.deepEqual(made.filing, { subject: 'history' })
  assert.equal(made.subject, undefined)
  assert.match(calls.find(call => call.kind === 'outline').user, /"subject": the one subject it belongs to/u)
  assert.equal((await courses.list()).find(row => row.id === made.id).filing.subject, 'history')
  assert.deepEqual((await design({ size: 'system' })).filing, { subject: 'history' }, 'a 系统课 with its skeleton')
  subject = null
  assert.deepEqual((await design({ materialIds: ['mat_hist0001'] })).filing, { subject: 'history' }, 'else under what its materials share')
  assert.deepEqual((await design()).filing, { subject: null })
  subject = undefined
  assert.equal((await design()).filing, undefined, 'an answer without one leaves it to be asked for')

  // Set by the learner while the outline is being written.
  subject = 'politics'
  const { courseId } = await finish(jobs, courses.startCraft({ goal: '先秦', quick: true }))
  during = () => filing.setCourse({ courseId, subject: 'history' })
  await finish(jobs, courses.submitIntake({ courseId }))
  during = async () => {}
  assert.deepEqual((await store.readJson(store.paths.course(courseId))).filing, { subject: 'history', own: ['subject'] })
  // A change to the course keeps it.
  await courses.update({ courseId, title: '新名字' })
  assert.deepEqual((await courses.readCourse(courseId)).filing, { subject: 'history', own: ['subject'] })
})

test('a course pack carries its subject, taken as any stranger\'s word', () => {
  const course = { ...OUTLINE, id: 'crs_a', language: 'zh-CN', filing: { subject: 'history', own: ['subject'] } }
  const pack = exportCoursePack({ course })
  assert.equal(pack.course.subject, 'history')
  assert.deepEqual(importCoursePack(pack).course.filing, { subject: 'history' })
  assert.equal('subject' in exportCoursePack({ course: { ...course, filing: undefined } }).course, false)
  const odd = importCoursePack({ ...pack, course: { ...pack.course, subject: '<img src=x onerror=alert(1)>'.repeat(9) } }).course.filing.subject
  assert.equal([...odd].length <= 16, true)
  assert.equal(importCoursePack({ ...pack, course: { ...pack.course, subject: { a: 1 } } }).course.filing, undefined)
})

test('the text of the library is searched within a subject and a genre', async t => {
  const { store, studio, material } = await setup(t)
  for (const [id, filing] of [['mat_hist0001', { subject: 'history', genre: 'paper' }], ['mat_hist0002', { subject: 'history', genre: 'textbook' }], ['mat_math0001', { subject: 'math', genre: 'paper' }], ['mat_none0001', undefined]]) {
    await material(id, filing ? { filing } : {})
    await store.writeJson(store.paths.materialChunks(id), [{ id: 'c1', text: '分封制与宗法制互为表里。' }])
  }
  const found = async filter => (await studio.searchMaterials({ query: '分封制', ...filter })).results.map(hit => hit.materialId).sort()
  assert.equal((await found({})).length, 4)
  assert.deepEqual(await found({ subject: 'history' }), ['mat_hist0001', 'mat_hist0002'])
  assert.deepEqual(await found({ subject: 'history', genre: 'paper' }), ['mat_hist0001'])
  assert.deepEqual(await found({ genre: 'paper' }), ['mat_hist0001', 'mat_math0001'])
  assert.deepEqual(await found({ subject: null }), ['mat_none0001'])
})

test('the browser\'s calls take names and null, and nothing else', async t => {
  const { filing, studio, courses, material } = await setup(t)
  await material('mat_aaaa0001')
  const routes = createRoutes({ filing, studio, courses, folders: {}, jobs: {} })
  await routes['material/file']({ id: 'mat_aaaa0001', subject: 'history' })
  assert.deepEqual((await routes['library/filing']()).materials, 0)
  assert.equal((await routes['material/search']({ query: '分封制', subject: 'history' })).results.length, 0)
  for (const bad of [{ id: 'mat_aaaa0001' }, { id: 'mat_aaaa0001', subject: 7 }, { id: 'mat_aaaa0001', subject: 'x'.repeat(201) }, { id: '../x', subject: 'history' }]) {
    await assert.rejects(async () => routes['material/file'](bad), error => error.code === 'invalid', JSON.stringify(bad).slice(0, 60))
  }
  await assert.rejects(async () => routes['course/file']({ courseId: 'crs_aaaa0001', genre: 'paper' }), error => error.code === 'invalid', 'a course has no genre')
})
