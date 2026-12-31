import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons } from '../src/core/course-model.js'
import { courseFor, courseSubjects } from '../src/core/course-parts.js'
import { exportCoursePack } from '../src/core/coursepack.js'
import { mergedCourse } from '../src/core/merge.js'
import { cleanProfile } from '../src/core/profile.js'
import { cleanStyle, openingFor, STYLE_CHARS, styleFor } from '../src/core/teaching-style.js'
import { readTeaching } from '../src/host/context.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { askPrompt, assistPrompt, gradePrompt, lessonPrompt, practicePrompt } from '../src/host/prompts.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

const lesson = (id, depth) => ({ id: `les_${id}`, title: id, summary: '', objectives: ['说清它'], concepts: [], estMinutes: 15, kind: 'lesson', ...(depth ? { depth } : {}) })
const course = (name, lessons, more = {}) => ({ id: `crs_${name}`, title: `${name}课`, summary: 's', level: 'beginner', language: 'zh-CN', goal: 'g', status: 'ready', units: [{ id: `unt_${name}`, title: '单元', summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: '章', summary: '', lessons }] }], projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: null }, ...more })
const openings = made => flattenLessons(made).map(({ lesson: { id } }) => openingFor(made, id))

// ── how a lesson opens ──────────────────────────────────────────────────────

test('no lesson opens like the one before it, and a course goes through all the ways', () => {
  const depths = ['intuition', 'definition', 'derivation', 'application', 'extension', undefined]
  const mixed = openings(course('aaaaaa', Array.from({ length: 60 }, (_, index) => lesson(`l${String(index).padStart(5, '0')}`, depths[index % 6]))))
  for (const [index, way] of mixed.entries()) if (index) assert.notEqual(way, mixed[index - 1], `lesson ${index + 1}`)
  assert.deepEqual([...new Set(mixed)].sort(), ['everyday', 'exercise', 'link', 'mistake', 'problem', 'question', 'result'])
  for (const depth of depths) {
    const same = openings(course('aaaaaa', Array.from({ length: 12 }, (_, index) => lesson(`l${String(index).padStart(5, '0')}`, depth))))
    assert.notEqual(same[0], 'link', 'the first lesson has nothing to link to')
    assert.notEqual(same[0], 'question', 'nor does a course begin with a riddle')
    for (let index = 1; index < same.length; index += 1) assert.notEqual(same[index], same[index - 1], `${depth} ${index + 1}`)
    assert.ok(new Set(same).size >= 4)
  }
  assert.equal(openingFor(course('aaaaaa', [lesson('l00001')]), 'les_missing'), 'problem')
  // The first lesson of a course that was joined to another starts afresh.
  const [a, b] = [course('aaaaaa', [lesson('l00001', 'extension'), lesson('l00002', 'extension')]), course('bbbbbb', [lesson('l00003', 'extension')])]
  assert.deepEqual(openings(mergedCourse([a, b], { id: 'crs_merged1', at: 'now' })), ['result', 'link', 'question'])
})

test('the board is told how to open, and that there is no riddle to begin with', () => {
  const made = course('aaaaaa', [lesson('l00001')])
  const base = { course: made, unit: made.units[0], lecture: made.units[0].lectures[0], lesson: made.units[0].lectures[0].lessons[0], language: 'zh-CN' }
  const plain = lessonPrompt({ ...base, opening: 'result' }).user
  assert.match(plain, /- Open with the result: say the main idea or formula in one sentence.*Go straight to it: no "have you ever wondered".*This is the first lesson of the course/u)
  assert.doesNotMatch(plain, /surprising fact|hook/u)
  assert.match(lessonPrompt({ ...base, opening: 'exercise', previous: '上一讲' }).user, /come back later in the lesson to solve it\..*Do not begin with what the last lesson was about/u)
  const linked = lessonPrompt({ ...base, opening: 'link', previous: '上一讲' }).user
  assert.match(linked, /Open where the previous lesson stopped/u)
  assert.doesNotMatch(linked, /Do not begin with what the last lesson/u)
  assert.match(lessonPrompt({ ...base, opening: 'result', directive: 'review', previous: '上一讲' }).user, /- Open with a question that has the learner recall the key idea/u)
  assert.match(lessonPrompt({ ...base, opening: 'nonsense' }).user, /- Open by saying plainly what this lesson is for/u)
  // Its ops still begin with the title, whatever the style says.
  assert.match(lessonPrompt({ ...base, learner: { style: '先给结论' } }).user, /<teaching_style>\n先给结论\n<\/teaching_style>[\s\S]*Start with a step whose ops begin with \{"t":"title","text":"l00001"\}\.$/u)
})

// ── the learner's words ─────────────────────────────────────────────────────

test('a style is the course\'s own, that of the course a unit came from, or the learner\'s for everything', () => {
  const mine = cleanProfile({ version: 2, preferences: { style: '直白一点' }, own: { style: true } })
  const guessed = cleanProfile({ version: 2, preferences: { style: '喜欢例子' }, own: { style: false } })
  const own = course('aaaaaa', [lesson('l00001')], { settings: { style: '严格一点' }, filing: { subject: 'history' } })
  const other = course('bbbbbb', [lesson('l00002')], { filing: { subject: 'math' } })
  assert.equal(styleFor(own, mine), '严格一点')
  assert.equal(styleFor(other, mine), '直白一点')
  assert.equal(styleFor(null, mine), '直白一点')
  assert.equal(styleFor(other, guessed), '', 'what the tutor guesses is no wish of the learner')
  const merged = mergedCourse([own, other], { id: 'crs_merged1', at: 'now', filing: { subject: null } })
  assert.equal(merged.settings.style, undefined)
  const [first, second] = merged.units
  assert.deepEqual([styleFor(courseFor(merged, first), mine), styleFor(courseFor(merged, second), mine)], ['严格一点', '直白一点'])
  assert.equal(styleFor(courseFor({ ...merged, settings: { style: '合并后写的' } }, first), mine), '合并后写的')
  assert.deepEqual([courseSubjects(courseFor(merged, first)), courseSubjects(courseFor(merged, second)), courseSubjects(merged)], [['history'], ['math'], []])
  assert.deepEqual(courseSubjects(courseFor({ ...merged, filing: { subject: '文综' } }, first)), ['history', '文综'])
  assert.deepEqual(courseSubjects({ title: '高中化学入门' }), ['chemistry'], 'one nobody has filed goes by its title')
  assert.equal(cleanStyle(`  a\r\n\n\n\nb${'长'.repeat(900)}`).slice(0, 4), 'a\n\nb')
  assert.equal(cleanStyle('长'.repeat(900)).length, STYLE_CHARS)
  assert.equal(cleanStyle(7), '')
})

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'aha-style-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const llm = { supportsImages: () => false, complete: async () => '{}', stream: async () => '' }
  const learner = createLearner({ store, llm })
  const courses = createCourses({ store, llm, jobs, learner })
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  return { store, learner, courses, routes: createRoutes({ courses, learner, jobs }) }
}

test('the style is kept with the profile, longer than the tutor\'s guess, and outlives a cleared profile', async t => {
  const { store, learner, routes } = await setup(t)
  await store.writeJson(store.paths.profile(), { version: 2, preferences: { style: '喜欢例子', pace: 'normal' }, own: { style: false } })
  assert.deepEqual([(await readTeaching(store)).style, (await learner.getProfile()).preferences.style], ['', '喜欢例子'])
  // The learner takes over the tutor's words as they are: they are theirs now.
  assert.equal((await routes['profile/save']({ preferences: { style: '喜欢例子' } })).own.style, true)
  assert.equal((await readTeaching(store)).style, '喜欢例子')
  const long = `先给结论。\n${'别绕弯。'.repeat(120)}`
  const saved = await routes['profile/save']({ preferences: { style: long } })
  assert.equal(saved.preferences.style, long)
  assert.equal((await routes['profile/save']({ background: '高三' })).preferences.style, long, 'saving the profile page leaves it')
  const cleared = await learner.clearProfile()
  assert.deepEqual([cleared.background, cleared.preferences.style, cleared.own], ['', long, { background: false, style: true }])
  assert.equal((await routes['profile/save']({ preferences: { style: '' } })).own.style, false)
  assert.equal((await learner.clearProfile()).preferences.style, '')
})

test('a course keeps a style of its own, and gives it up when it is emptied', async t => {
  const { store, courses, routes } = await setup(t)
  await store.writeJson(store.paths.course('crs_aaaaaa'), course('aaaaaa', [lesson('l00001')]))
  await routes['course/update']({ courseId: 'crs_aaaaaa', settings: { style: '多举真题\r\n慢一点' } })
  assert.deepEqual((await courses.readCourse('crs_aaaaaa')).settings, { weeklyMinutes: 180, deadline: null, style: '多举真题\n慢一点' })
  assert.equal((await readTeaching(store, { course: await courses.readCourse('crs_aaaaaa') })).style, '多举真题\n慢一点')
  await routes['course/update']({ courseId: 'crs_aaaaaa', settings: { weeklyMinutes: 60 } })
  assert.equal((await courses.readCourse('crs_aaaaaa')).settings.style, '多举真题\n慢一点')
  await routes['course/update']({ courseId: 'crs_aaaaaa', settings: { style: { evil: true } } })
  assert.equal((await courses.readCourse('crs_aaaaaa')).settings.style, '')
})

test('a course pack for others does not tell how its owner wants to be taught', () => {
  const [a, b] = ['aaaaaa', 'bbbbbb'].map(name => ({ ...course(name, [lesson(`l_${name}`)]), settings: { style: '凶一点' } }))
  for (const shared of [a, mergedCourse([a, b], { id: 'crs_merged1', at: 'now' })]) assert.doesNotMatch(JSON.stringify(exportCoursePack({ course: shared, progress: { lessons: {} } }, { includeProgress: true })), /凶一点/u)
})

test('a style wins over how a prompt says to teach, and never over scores or facts', () => {
  const learner = { profile: { preferences: { style: '老师猜的' } }, style: '凶一点，直接指出我的错误', methods: '' }
  const board = askPrompt({ lesson: { title: 'x' }, language: 'zh-CN', question: '为什么？', learner }).user
  assert.match(board, /<teaching_style>\n凶一点，直接指出我的错误\n<\/teaching_style>\n\n.*it wins; only what the learner asks for in this very request wins over it\. It changes how you teach, never what is true.*never insulting/u)
  assert.doesNotMatch(board, /老师猜的/u, 'the tutor\'s guess gives way')
  assert.match(askPrompt({ lesson: { title: 'x' }, language: 'zh-CN', question: '为什么？', learner: { ...learner, style: '' } }).user, /Prefers explanations that are: 老师猜的/u)
  assert.match(gradePrompt({ item: { kind: 'short', prompt: 'Q', answer: 'A' }, response: 'R', language: 'zh-CN', learner }).user, /It never changes a score or what counts as right/u)
  for (const user of [
    assistPrompt({ mode: 'solve', request: 'x', language: 'zh-CN' }).user,
    gradePrompt({ item: { kind: 'short', prompt: 'Q', answer: 'A' }, response: 'R', language: 'zh-CN' }).user,
    practicePrompt({ course: { title: 'c' }, lecture: { title: 'l' }, lessons: [], language: 'zh-CN' }).user,
  ]) assert.doesNotMatch(user, /teaching_style|<methods>/u, 'nothing is said of what is not set')
})
