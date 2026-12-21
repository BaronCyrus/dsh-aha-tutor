import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { cleanProfile, profileForCourse } from '../src/core/profile.js'
import { readLearner } from '../src/host/context.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// What the tutor notes about the learner after a lesson belongs to that
// lesson's course: a learner who studied a game's elemental reactions and
// then chemistry was reviewed on the game's damage multipliers in a
// chemistry lesson, because every course read one shared profile.

const blueprints = {
  game: {
    title: '原神元素反应',
    emoji: '🎮',
    summary: '元素反应的触发和倍率。',
    level: 'beginner',
    units: [{ title: '增幅反应', lectures: [{ title: '蒸发与融化', lessons: [{ title: '蒸发反应', concepts: ['蒸发'], estMinutes: 10 }, { title: '融化反应', concepts: ['融化'], estMinutes: 10 }] }] }],
    projects: [],
  },
  chemistry: {
    title: '物质结构',
    emoji: '🧪',
    summary: '化学反应速率与物质结构。',
    level: 'intermediate',
    units: [{ title: '反应速率', lectures: [{ title: '速率方程', lessons: [{ title: '反应级数', concepts: ['反应级数'], estMinutes: 10 }, { title: '速率常数', concepts: ['速率常数'], estMinutes: 10 }, { title: '巩固：间隔回检', concepts: ['速率常数单位'], estMinutes: 10 }] }] }],
    projects: [],
  },
}

// What the tutor notes after a lesson of each course.
const refreshes = {
  原神元素反应: { background: '高中生，爱玩原神', goals: ['弄懂增幅反应'], strengths: [], weaknesses: ['蒸发：水触发 ×1.5、火触发 ×2.0 易混'], preferences: { style: '多举例' }, newNote: '记反过蒸发和融化的倍率' },
  物质结构: { background: '高中生，爱玩原神', goals: ['化学考到 90 分'], strengths: ['会配平'], weaknesses: ['k 的单位随级数变化'], preferences: { style: '多举例' }, newNote: '默写依数性公式时漏项' },
}

function courseLlm() {
  const prompts = []
  const answer = ({ user }) => {
    prompts.push(user)
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the course blueprint')) return JSON.stringify(user.includes('原神') ? blueprints.game : blueprints.chemistry)
    if (user.includes('For EACH lesson write')) return JSON.stringify({ lessons: {} })
    if (user.includes('Update the profile')) return JSON.stringify(refreshes[/<course>\n(.+)\n<\/course>/u.exec(user)?.[1]] ?? {})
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

async function until(check) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('timed out')
}

async function withHome(run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-memory-'))
  const jobs = createJobs()
  try {
    await run({ store: createStore({ root: join(root, 'data') }), jobs })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('what the tutor noted in one course never reaches another course\'s lessons', () => withHome(async ({ store, jobs }) => {
  const llm = courseLlm()
  const learner = createLearner({ store, llm })
  const courses = createCourses({ store, llm, jobs, learner })
  const lessons = createLessons({ store, llm, jobs, courses, learner })
  const craft = async goal => {
    const { courseId } = await finish(jobs, courses.startCraft({ goal }))
    await finish(jobs, courses.submitIntake({ courseId, answers: {} }))
    return (await finish(jobs, courses.confirm({ courseId }))).course
  }
  const game = await craft('学原神的元素反应')
  const chemistry = await craft('学化学：反应速率')
  const noted = courseId => async () => Boolean((await learner.getProfile()).courses[courseId])

  // A lesson of each course, and the tutor notes what it saw in each.
  await lessons.complete({ courseId: game.id, lessonId: game.units[0].lectures[0].lessons[0].id })
  await until(noted(game.id))
  const [first, , review] = chemistry.units[0].lectures[0].lessons
  await lessons.complete({ courseId: chemistry.id, lessonId: first.id })
  await until(noted(chemistry.id))

  const profile = await learner.getProfile()
  assert.deepEqual(profile.courses[game.id].weaknesses, ['蒸发：水触发 ×1.5、火触发 ×2.0 易混'])
  assert.deepEqual(profile.courses[game.id].notes, ['记反过蒸发和融化的倍率'])
  assert.deepEqual(profile.courses[chemistry.id].weaknesses, ['k 的单位随级数变化'])
  assert.deepEqual([profile.courses[chemistry.id].title, profile.courses[chemistry.id].emoji], ['物质结构', '🧪'])
  assert.deepEqual([profile.goals, profile.weaknesses, profile.notes], [[], [], []], 'the tutor writes nothing into the learner\'s own lists')
  assert.equal(profile.background, '高中生，爱玩原神', 'the background is shared by all courses')

  // The chemistry refresh saw only what was noted in chemistry.
  const chemistryRefresh = llm.prompts.filter(user => user.includes('Update the profile')).find(user => user.includes('<course>\n物质结构'))
  assert.doesNotMatch(chemistryRefresh, /水触发|倍率/u)
  assert.match(chemistryRefresh, /only its lessons see them/u)

  // The review lesson in chemistry is told about chemistry only.
  const before = llm.prompts.length
  await finish(jobs, (await lessons.prepare({ courseId: chemistry.id, lessonId: review.id, force: true })).job)
  const board = llm.prompts.slice(before).find(user => user.includes('Teach this lesson'))
  assert.match(board, /Known weak spots: k 的单位随级数变化/u)
  assert.match(board, /Note: 默写依数性公式时漏项/u)
  assert.doesNotMatch(board, /水触发|倍率|弄懂增幅反应/u)
  assert.match(board, /Background: 高中生，爱玩原神/u)
  assert.match(board, /You may draw an analogy from an interest if you say it is an analogy, but never review, quiz or put in key points anything outside the subject at hand\./u)

  // Outside any course (即时答疑, a new course's design) no course's notes are shown.
  const outside = await readLearner(store)
  assert.deepEqual([outside.weaknesses, outside.notes, outside.goals], [[], [], []])
  assert.equal(outside.background, '高中生，爱玩原神')

  // Deleting a course deletes what the tutor noted in it.
  await courses.remove({ courseId: game.id })
  assert.deepEqual(Object.keys((await learner.getProfile()).courses), [chemistry.id])
  assert.equal((await store.readJson(store.paths.profile(), null)).courses[game.id], undefined)
}))

test('an older profile keeps the learner\'s entries and sets the tutor\'s apart, unused', () => withHome(async ({ store }) => {
  const older = {
    name: '小明',
    background: '高二',
    goals: ['考试拿高分', '期末考到 120 分'],
    strengths: ['计算快'],
    weaknesses: ['链式法则', '蒸发倍率易混', '应用题读不懂'],
    preferences: { style: '先讲直觉', pace: 'normal' },
    notes: [{ id: 'nte_aaaaaaaa', text: '喜欢游戏类比', source: 'auto', at: '2026-12-01T08:00:00Z' }, { id: 'nte_bbbbbbbb', text: '色弱，图别只靠颜色区分', source: 'user', at: null }],
    own: { background: false, style: true, goals: ['期末考到 120 分'], strengths: [], weaknesses: ['应用题读不懂'] },
    removed: { goals: [], strengths: [], weaknesses: ['符号粗心'] },
    updatedAt: '2026-12-01T08:00:00Z',
  }
  await store.writeJson(store.paths.profile(), older)
  const learner = createLearner({ store, llm: {} })
  let profile = await learner.getProfile()
  assert.equal(profile.version, 2)
  assert.deepEqual([profile.goals, profile.strengths, profile.weaknesses, profile.notes], [['期末考到 120 分'], [], ['应用题读不懂'], ['色弱，图别只靠颜色区分']])
  assert.deepEqual(profile.earlier, { goals: ['考试拿高分'], strengths: ['计算快'], weaknesses: ['链式法则', '蒸发倍率易混'], notes: ['喜欢游戏类比'] })
  assert.deepEqual(profile.own, { background: false, style: true })
  assert.deepEqual(profile.removed.weaknesses, ['符号粗心'])
  assert.deepEqual(cleanProfile(cleanProfile(older)), cleanProfile(older), 'reading it again changes nothing')

  // No prompt is told the earlier entries, in a course or outside one.
  for (const courseId of ['crs_chemistry1', null]) {
    const told = JSON.stringify(await readLearner(store, courseId))
    assert.doesNotMatch(told, /考试拿高分|计算快|链式法则|蒸发倍率易混|喜欢游戏类比/u)
    assert.match(told, /应用题读不懂/u)
  }

  // The learner keeps one as theirs, which every course then uses, and deletes another.
  profile = await learner.keep({ field: 'weaknesses', entry: '链式法则' })
  assert.deepEqual([profile.weaknesses, profile.earlier.weaknesses], [['应用题读不懂', '链式法则'], ['蒸发倍率易混']])
  assert.match(JSON.stringify(await readLearner(store, 'crs_chemistry1')), /链式法则/u)
  profile = await learner.forget({ field: 'notes', entry: '喜欢游戏类比' })
  assert.deepEqual([profile.earlier.notes, profile.removed.notes], [[], ['喜欢游戏类比']])
  // An entry that is not there changes nothing.
  assert.deepEqual((await learner.forget({ field: 'goals', entry: '没有这条' })).earlier, profile.earlier)

  // A full list keeps nothing more, and loses nothing.
  await learner.saveProfile({ strengths: ['一', '二', '三', '四', '五', '六', '七', '八'] })
  await assert.rejects(learner.keep({ field: 'strengths', entry: '计算快' }), error => error.code === 'profile-list-full')
  profile = await learner.getProfile()
  assert.deepEqual([profile.strengths.length, profile.earlier.strengths], [8, ['计算快']])

  // Clearing the profile clears all of it.
  profile = await learner.clearProfile()
  assert.deepEqual([profile.goals, profile.earlier.weaknesses, profile.removed.weaknesses, profile.courses], [[], [], [], {}])
}))

test('the learner\'s notes are theirs, and a course\'s prompt shows its latest notes only', () => withHome(async ({ store }) => {
  const learner = createLearner({ store, llm: {} })
  let profile = await learner.saveProfile({ notes: ['色弱，图别只靠颜色区分', '  ', '色弱，图别只靠颜色区分', 42] })
  assert.deepEqual(profile.notes, ['色弱，图别只靠颜色区分'], 'blank, repeated and non-text lines are dropped')
  profile = cleanProfile({ ...profile, courses: { crs_chemistry1: { title: '物质结构', notes: Array.from({ length: 9 }, (_, index) => `第 ${index + 1} 条`), at: '2026-12-20T08:00:00Z' }, bad: { title: 'x', notes: ['y'] } } })
  assert.deepEqual(Object.keys(profile.courses), ['crs_chemistry1'], 'only course ids are kept')
  const told = profileForCourse(profile, 'crs_chemistry1')
  assert.deepEqual(told.notes, ['色弱，图别只靠颜色区分', '第 4 条', '第 5 条', '第 6 条', '第 7 条', '第 8 条', '第 9 条'])
  assert.deepEqual(profileForCourse(profile, 'crs_another01').notes, ['色弱，图别只靠颜色区分'])
}))

test('the profile endpoints take only an entry kind, its words and a course id', async () => {
  const calls = []
  const routes = createRoutes({ learner: { forget: request => { calls.push(['forget', request]); return {} }, keep: request => { calls.push(['keep', request]); return {} }, saveProfile: patch => { calls.push(['save', patch]); return {} } } })
  await routes['profile/forget']({ courseId: 'crs_chemistry1', field: 'weaknesses', entry: 'k 的单位' })
  await routes['profile/forget']({ field: 'notes', entry: '旧备忘' })
  await routes['profile/keep']({ field: 'goals', entry: '考试' })
  assert.deepEqual(calls.splice(0), [
    ['forget', { courseId: 'crs_chemistry1', field: 'weaknesses', entry: 'k 的单位' }],
    ['forget', { courseId: null, field: 'notes', entry: '旧备忘' }],
    ['keep', { field: 'goals', entry: '考试' }],
  ])
  for (const payload of [{ field: 'background', entry: 'x' }, { field: 'goals', entry: '' }, { field: 'goals', entry: 7 }, { field: 'notes', entry: 'x'.repeat(201) }, { courseId: '../x', field: 'goals', entry: 'x' }]) {
    assert.throws(() => routes['profile/forget'](payload), error => error.code === 'invalid')
  }
  assert.throws(() => routes['profile/keep']({ field: 'own', entry: 'x' }), error => error.code === 'invalid')
  await routes['profile/save']({ name: '小明', background: 3, goals: ['a'], notes: 'not a list', preferences: { style: '多举例', extra: 1 } })
  assert.deepEqual(calls.at(-1), ['save', { name: '小明', background: undefined, goals: ['a'], strengths: undefined, weaknesses: undefined, notes: undefined, preferences: { style: '多举例' } }])
})

test('a course deleted while the tutor is noting a lesson keeps nothing', () => withHome(async ({ store }) => {
  let reply
  const llm = { complete: () => new Promise(resolve => { reply = resolve }) }
  const learner = createLearner({ store, llm })
  const course = { id: 'crs_chemistry1', title: '物质结构', language: 'zh-CN' }
  await store.writeJson(store.paths.course(course.id), course)
  const noting = learner.noteLesson({ course, lesson: { title: '反应级数' }, states: [] })
  await until(() => Boolean(reply))
  await store.removeDir(store.paths.courseDir(course.id))
  await learner.forgetCourse(course.id)
  reply(JSON.stringify({ weaknesses: ['k 的单位'], background: '高二' }))
  await noting
  const profile = await learner.getProfile()
  assert.deepEqual([profile.courses, profile.background], [{}, ''])
}))
