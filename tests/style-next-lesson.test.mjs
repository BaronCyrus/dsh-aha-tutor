import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { exportCoursePack } from '../src/core/coursepack.js'
import { mergedCourse } from '../src/core/merge.js'
import { styleMark } from '../src/core/teaching-style.js'
import { createCourses } from '../src/host/courses.js'
import { TutorError } from '../src/host/generate.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// The lesson after a finished one is written in the background, so a learner
// who then changes how they want to be taught found the next lesson taught
// the old way (issue #9). A lesson they have not begun is written again when
// they open it; one they have begun, and one that came with an imported
// course, stay as they are.

const lesson = (name, n) => ({ id: `les_${name}${n}`, title: `第${n}讲`, summary: '', objectives: ['说清它'], concepts: [{ id: `cpt_${name}${n}`, name: `概念${n}` }], estMinutes: 15, kind: 'lesson' })
const course = (name, more = {}) => ({ id: `crs_${name}`, title: `${name}课`, summary: 's', level: 'beginner', language: 'zh-CN', goal: 'g', status: 'ready', units: [{ id: `unt_${name}`, title: '单元', summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: '章', summary: '', lessons: [1, 2, 3].map(n => lesson(name, n)) }] }], projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: null }, ...more })
const FIRST = { courseId: 'crs_aaaaaa', lessonId: 'les_aaaaaa1' }
const NEXT = { courseId: 'crs_aaaaaa', lessonId: 'les_aaaaaa2' }
const DIRECT = '直接进正题，不要铺垫。'

// A model that says in every step which style it was asked to teach in.
// asked: "lesson: style" for each board it was asked for. hold: a board waits
// for it after its first step, or until it is stopped, unless the model is
// deaf to that; fail: 'at once' or 'half way'.
function teacher() {
  const model = {
    asked: [],
    hold: null,
    deaf: false,
    fail: null,
    supportsImages: () => false,
    complete: async () => '{}',
    async stream({ user, onText, signal }) {
      if (!user.includes('Teach this lesson')) return '{}'
      const style = /<teaching_style>\n([\s\S]*?)\n<\/teaching_style>/u.exec(user)?.[1] ?? '平常'
      model.asked.push(`${/Lesson: (.+)/u.exec(user)[1]}: ${style}`)
      const failing = () => { throw new TutorError('llm-quota', 'The model quota is used up') }
      if (model.fail === 'at once') failing()
      const lines = ['开头', '中间', '结尾'].map(word => JSON.stringify({ say: `${word}（${style}）`, ops: [{ t: 'p', text: word }] }))
      onText(`${lines[0]}\n`)
      if (model.hold) await (model.deaf ? model.hold : Promise.race([model.hold, new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }) })]))
      if (model.fail === 'half way') failing()
      onText(lines.slice(1).join('\n'))
      return lines.join('\n')
    },
  }
  return model
}

// seen: the store as the lessons read it, to have things happen in between.
async function setup(t, courses = [course('aaaaaa')], seen = store => store) {
  const root = await mkdtemp(join(tmpdir(), 'aha-restyle-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const llm = teacher()
  const learner = createLearner({ store, llm })
  const made = createCourses({ store, llm, jobs, learner })
  const lessons = createLessons({ store: seen(store), llm, jobs, courses: made, learner })
  const routes = createRoutes({ courses: made, learner, lessons, jobs })
  for (const item of courses) await store.writeJson(store.paths.course(item.id), item)
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const ended = async job => {
    const last = await jobs.wait(job.id)
    if (last.status !== 'done') throw Object.assign(new Error(last.error?.message ?? last.status), { code: last.error?.code })
    return last.result
  }
  const running = ({ courseId, lessonId }) => jobs.running(`board:${courseId}:${lessonId}`)
  const saved = ({ courseId, lessonId }) => store.readJson(store.paths.board(courseId, lessonId), null)
  const opens = board => board?.steps[0].say ?? null
  return {
    store, jobs, llm, routes, ended, running, saved, opens,
    style: words => routes['profile/save']({ preferences: { style: words } }),
    // Finishes the lesson and waits until the next one is prepared.
    async finish(at, next) {
      await routes['lesson/complete']({ ...at, selfRating: 3 })
      const job = running(next)
      if (job) await ended(job)
      return saved(next)
    },
    // Opens a lesson as its page does: the board it comes with, or the one
    // that is then written (ready: it was there).
    async open(at) {
      const { board } = await routes['lesson/get'](at)
      if (board) return { ready: true, opens: opens(board) }
      const prepared = await routes['lesson/prepare']({ ...at, force: false })
      const result = prepared.job ? await ended(prepared.job) : prepared
      return { ready: false, opens: opens(result.board), ...(result.failed ? { failed: result.failed } : {}) }
    },
  }
}

const inStyle = words => `开头（${words}）`

test('a style changed between two lessons reaches the next one, which was prepared before', async t => {
  const { llm, finish, open, style, saved } = await setup(t)
  assert.equal((await finish(FIRST, NEXT)).steps[0].say, inStyle('平常'))
  await style(DIRECT)
  // Opened twice at once, it is written once.
  const twice = await Promise.all([open(NEXT), open(NEXT)])
  assert.deepEqual(twice, Array(2).fill({ ready: false, opens: inStyle(DIRECT) }))
  assert.deepEqual(llm.asked, ['第2讲: 平常', `第2讲: ${DIRECT}`])
  // It is kept, and written once only.
  assert.equal((await saved(NEXT)).steps[0].say, inStyle(DIRECT))
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle(DIRECT) })
  assert.equal(llm.asked.length, 2)
})

test('nothing is written again for a style that is the same when the lesson is opened', async t => {
  const { store, llm, finish, open, style } = await setup(t)
  await finish(FIRST, NEXT)
  // What the tutor notes of how they like things explained is no wish of theirs.
  await store.updateJson(store.paths.profile(), {}, profile => ({ ...profile, version: 2, preferences: { style: '喜欢例子' }, own: { style: false } }))
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle('平常') })
  await style(DIRECT)
  await open(NEXT)
  await style('凶一点。')
  await style(`${DIRECT}\n\n`)
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle(DIRECT) })
  assert.equal(llm.asked.length, 2)
})

test('a style taken back is one that changed', async t => {
  const { finish, open, style } = await setup(t)
  await style(DIRECT)
  await finish(FIRST, NEXT)
  await style('')
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle('平常') })
})

test('a lesson the learner has begun keeps its board', async t => {
  const { store, routes, finish, open, style } = await setup(t)
  await finish(FIRST, NEXT)
  await routes['lesson/position']({ ...NEXT, stepIndex: 1 })
  await style(DIRECT)
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle('平常') })
  // So does one that is done, and one they asked something in at its first step.
  await finish(NEXT, { ...NEXT, lessonId: 'les_aaaaaa3' })
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle('平常') })
  const third = { ...NEXT, lessonId: 'les_aaaaaa3' }
  await store.writeJson(store.paths.asides(third.courseId, third.lessonId), { items: [{ id: 'asd_aaaaaa', kind: 'question', label: '为什么？', anchorStepId: 's1', steps: [] }] })
  await style('')
  assert.deepEqual(await open(third), { ready: true, opens: inStyle(DIRECT) })
})

test('a style of one course reaches its own next lesson and no other course\'s', async t => {
  const { routes, finish, open } = await setup(t, [course('aaaaaa'), course('bbbbbb')])
  const other = { courseId: 'crs_bbbbbb', lessonId: 'les_bbbbbb2' }
  await finish(FIRST, NEXT)
  await finish({ ...other, lessonId: 'les_bbbbbb1' }, other)
  await routes['course/update']({ courseId: 'crs_aaaaaa', settings: { style: '多举真题。' } })
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle('多举真题。') })
  assert.deepEqual(await open(other), { ready: true, opens: inStyle('平常') })
})

test('courses that were joined go on in the style each unit is taught in', async t => {
  const [a, b] = [course('aaaaaa', { settings: { style: '慢一点。' } }), course('bbbbbb')]
  const joined = mergedCourse([a, b], { id: 'crs_merged1', at: 'now' })
  const { store, routes, open } = await setup(t, [joined])
  const board = words => ({ steps: ['开头', '中间', '结尾'].map((word, index) => ({ id: `s${index + 1}`, say: `${word}（${words}）`, ops: [] })), pagesChecked: true, styleMark: styleMark(words === '平常' ? '' : words) })
  const [mine, theirs] = ['les_aaaaaa2', 'les_bbbbbb2'].map(lessonId => ({ courseId: joined.id, lessonId }))
  await store.writeJson(store.paths.board(joined.id, mine.lessonId), board('慢一点。'))
  await store.writeJson(store.paths.board(joined.id, theirs.lessonId), board('平常'))
  assert.deepEqual([(await open(mine)).ready, (await open(theirs)).ready], [true, true])
  await routes['course/update']({ courseId: joined.id, settings: { style: '全部快一点。' } })
  assert.deepEqual([await open(mine), await open(theirs)], Array(2).fill({ ready: false, opens: inStyle('全部快一点。') }))
})

test('a board from before boards kept their style was written in none; one that was imported stays', async t => {
  const imported = course('bbbbbb', { origin: { kind: 'pack', importedAt: 'now', app: 'dsh-aha-tutor' } })
  const joined = mergedCourse([imported, course('cccccc')], { id: 'crs_merged1', at: 'now' })
  const { store, llm, open, style } = await setup(t, [course('aaaaaa'), imported, joined])
  const old = { steps: [{ id: 's1', say: '你有没有想过一个怪问题？', ops: [] }], pagesChecked: true }
  const at = (courseId, lessonId) => ({ courseId, lessonId })
  const places = [NEXT, at('crs_bbbbbb', 'les_bbbbbb2'), at(joined.id, 'les_bbbbbb2'), at(joined.id, 'les_cccccc2')]
  for (const place of places) await store.writeJson(store.paths.board(place.courseId, place.lessonId), old)
  for (const place of places) assert.equal((await open(place)).ready, true)
  await style(DIRECT)
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle(DIRECT) })
  assert.deepEqual((await open(places[1])).ready, true)
  assert.deepEqual((await open(places[2])).ready, true)
  assert.deepEqual((await open(places[3])).ready, false)
  assert.equal(llm.asked.length, 2)
})

test('a lesson still being prepared in the old style is begun again', async t => {
  const { llm, routes, ended, running, saved, style } = await setup(t)
  let release
  llm.hold = new Promise(resolve => { release = resolve })
  await routes['lesson/complete']({ ...FIRST, selfRating: 3 })
  const before = running(NEXT)
  assert.equal(before.meta.prefetch, true)
  while (!running(NEXT).partialCount) await new Promise(resolve => setTimeout(resolve, 2))
  await style(DIRECT)
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: false })
  assert.notEqual(job.id, before.id)
  // The page asks again when the learner comes back to it.
  assert.equal((await routes['lesson/prepare']({ ...NEXT, force: false })).job.id, job.id)
  release()
  await ended(job)
  assert.deepEqual(llm.asked, ['第2讲: 平常', `第2讲: ${DIRECT}`])
  assert.equal((await saved(NEXT)).steps[0].say, inStyle(DIRECT))
})

test('what makes way is not saved over the new one, even when its model writes on', async t => {
  const { jobs, llm, routes, running, saved, opens, open, style } = await setup(t)
  let release
  Object.assign(llm, { deaf: true, hold: new Promise(resolve => { release = resolve }) })
  await routes['lesson/complete']({ ...FIRST, selfRating: 3 })
  while (!running(NEXT).partialCount) await new Promise(resolve => setTimeout(resolve, 2))
  llm.hold = null
  await style(DIRECT)
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle(DIRECT) })
  release()
  await jobs.cancelWhere(meta => meta.lessonId === NEXT.lessonId)
  assert.equal(opens(await saved(NEXT)), inStyle(DIRECT))
})

test('a style changed and changed back leaves the lesson as it was, whatever was begun meanwhile', async t => {
  const { jobs, llm, routes, finish, saved, opens, open, style } = await setup(t)
  await finish(FIRST, NEXT)
  let release
  Object.assign(llm, { deaf: true, hold: new Promise(resolve => { release = resolve }) })
  // They try another style, do not wait for the lesson, and take it back.
  const stream = llm.stream
  llm.stream = async request => { await llm.hold; return stream(request) }
  await style(DIRECT)
  await routes['lesson/prepare']({ ...NEXT, force: false })
  await style('')
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle('平常') })
  await routes['lesson/position']({ ...NEXT, stepIndex: 1 })
  // What was being written, though its model writes on, touches nothing now.
  release()
  await jobs.cancelWhere(meta => meta.lessonId === NEXT.lessonId)
  assert.equal(opens(await saved(NEXT)), inStyle('平常'))
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle('平常') })
})

test('what the learner is given is what is kept, even while the old board is being removed', async t => {
  const { store, jobs, llm, routes, finish, saved, opens, open, style } = await setup(t)
  await finish(FIRST, NEXT)
  await style(DIRECT)
  let begin
  const [first, stream] = [new Promise(resolve => { begin = resolve }), llm.stream]
  llm.stream = async request => { await first; return stream(request) }
  llm.hold = new Promise(() => undefined)
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: false })
  // Its first step is there, and the file cannot go just yet.
  let letGo
  const busy = store.updateJson(store.paths.board(NEXT.courseId, NEXT.lessonId), null, board => new Promise(resolve => { letGo = () => resolve(board) }))
  begin()
  while (!(await routes['job/get']({ id: job.id })).partial.length) await new Promise(resolve => setTimeout(resolve, 2))
  llm.hold = null
  await style('')
  const opening = open(NEXT)
  setTimeout(letGo, 20)
  const given = await opening
  await busy
  await jobs.cancelWhere(meta => meta.lessonId === NEXT.lessonId)
  assert.equal(given.opens, inStyle('平常'))
  assert.equal(opens(await saved(NEXT)), given.opens)
})

test('a lesson is written in the style it was opened in, and marked with it', async t => {
  // The style changes just as the writing begins, which reads the progress
  // once more.
  let [reads, change] = [0, null]
  const { routes, ended, opens, open, style } = await setup(t, undefined, store => ({
    ...store,
    async readJson(path, fallback) {
      if (change && path === store.paths.progress(NEXT.courseId) && (reads += 1) === 2) await change()
      return store.readJson(path, fallback)
    },
  }))
  await style(DIRECT)
  change = () => style('凶一点。')
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: false })
  assert.equal(opens((await ended(job)).board), inStyle(DIRECT))
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle('凶一点。') })
})

test('a learner who leaves while it is written again comes back to the new one', async t => {
  const { llm, routes, ended, finish, saved, opens, style } = await setup(t)
  await finish(FIRST, NEXT)
  await style(DIRECT)
  let release
  llm.hold = new Promise(resolve => { release = resolve })
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: false })
  assert.equal((await routes['lesson/get'](NEXT)).board, null, 'before its first step')
  while (!(await routes['job/get']({ id: job.id })).partial.length) await new Promise(resolve => setTimeout(resolve, 2))
  // Its first steps are heard: the lesson has begun, on this board.
  await routes['lesson/position']({ ...NEXT, stepIndex: 1 })
  assert.equal((await routes['lesson/get'](NEXT)).board, null)
  assert.equal((await routes['lesson/prepare']({ ...NEXT, force: false })).job.id, job.id)
  release()
  await ended(job)
  assert.equal(opens(await saved(NEXT)), inStyle(DIRECT))
  assert.equal(opens((await routes['lesson/get'](NEXT)).board), inStyle(DIRECT))
})

test('a lesson prepared again at the learner\'s wish is the one they come back to', async t => {
  const { llm, routes, ended, finish, open, saved, opens, style } = await setup(t)
  await finish(FIRST, NEXT)
  await routes['lesson/position']({ ...NEXT, stepIndex: 1 })
  await style(DIRECT)
  let release
  llm.hold = new Promise(resolve => { release = resolve })
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: true })
  assert.equal((await routes['lesson/get'](NEXT)).board, null)
  assert.equal((await routes['lesson/prepare']({ ...NEXT, force: false })).job.id, job.id)
  // Theirs until the new one is whole.
  assert.equal(opens(await saved(NEXT)), inStyle('平常'))
  release()
  await ended(job)
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle(DIRECT) })
  llm.fail = 'half way'
  await assert.rejects(ended((await routes['lesson/prepare']({ ...NEXT, force: true })).job), { code: 'llm-quota' })
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle(DIRECT) })
})

test('when it cannot be written again, the one prepared before is shown, with the reason', async t => {
  const { llm, routes, ended, finish, open, style, saved, opens } = await setup(t)
  await finish(FIRST, NEXT)
  await style(DIRECT)
  llm.fail = 'at once'
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle('平常'), failed: { code: 'llm-quota', message: 'The model quota is used up' } })
  // The class goes on with it: its questions are asked about these steps.
  const { job } = await routes['lesson/prepare']({ ...NEXT, force: false })
  while ((await routes['job/get']({ id: job.id })).status === 'running') await new Promise(resolve => setTimeout(resolve, 2))
  assert.equal((await routes['job/get']({ id: job.id })).partial.length, 3)
  // So it does when the learner asks for it again from there.
  const again = await ended((await routes['lesson/prepare']({ ...NEXT, force: true })).job)
  assert.deepEqual([opens(again.board), again.failed.code, opens(await saved(NEXT))], [inStyle('平常'), 'llm-quota', inStyle('平常')])
  // Not begun yet, it is tried again when it is opened.
  llm.fail = null
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle(DIRECT) })
})

test('half written, it is no longer the one prepared before', async t => {
  const { llm, routes, finish, open, style, saved } = await setup(t)
  await finish(FIRST, NEXT)
  await style(DIRECT)
  llm.fail = 'half way'
  await assert.rejects(open(NEXT), { code: 'llm-quota' })
  assert.equal(await saved(NEXT), null)
  await routes['lesson/position']({ ...NEXT, stepIndex: 1 })
  llm.fail = null
  assert.deepEqual(await open(NEXT), { ready: false, opens: inStyle(DIRECT) })
})

test('the lesson before it finished once more prepares it in the new style', async t => {
  const { llm, finish, open, style } = await setup(t)
  await finish(FIRST, NEXT)
  await style(DIRECT)
  assert.equal((await finish(FIRST, NEXT)).steps[0].say, inStyle(DIRECT))
  assert.deepEqual(await open(NEXT), { ready: true, opens: inStyle(DIRECT) })
  await finish(FIRST, NEXT)
  assert.equal(llm.asked.length, 2)
})

test('a board says in no words how its learner wants to be taught', async t => {
  const { store, finish, style, saved } = await setup(t)
  const words = '凶一点，直接指出我的错误。'
  await style(words)
  await finish(FIRST, NEXT)
  const board = await saved(NEXT)
  assert.match(board.styleMark, /^[a-z0-9]{1,8}$/u)
  assert.notEqual(board.styleMark, styleMark(`${words}！`))
  const pack = exportCoursePack({ course: await store.readJson(store.paths.course('crs_aaaaaa')), boards: { [NEXT.lessonId]: { ...board, steps: [] } } })
  assert.doesNotMatch(JSON.stringify(pack), /凶一点/u)
  assert.equal(styleMark(''), '')
})
