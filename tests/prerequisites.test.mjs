import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { flattenLessons, normalizeBlueprint } from '../src/core/course-model.js'
import { itemSig } from '../src/core/mistakes.js'
import { lacksRequires, namedRequires, shakyIdeas, shakyLessons, WARM_UP } from '../src/core/prerequisites.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { lessonPrompt } from '../src/host/prompts.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// Before a lesson starts, the learner hears what it builds on that they have
// yet to get, can answer a few of the course's questions on it, and the board
// recaps it.

const DAY = 86_400_000
const on = (day, hour = 10, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()

// What the learner's answers to a concept have come to: one right one, or a
// wrong one.
const state = patch => ({ attempts: 1, correct: 1, pKnown: 0.6, fragile: 0, misconceptions: [], lastSeenAt: new Date(on(5)).toISOString(), ...patch })
const WEAK = state({ correct: 0, pKnown: 0.18 })

// ── which earlier concepts a name stands for ────────────────────────────────

// One unit of lessons: [title, concepts, requires].
const courseOf = (rows, extra = {}) => ({ id: 'crs_prereqs001', status: 'ready', ...extra, ...normalizeBlueprint({ title: '课', units: [{ title: '一', lectures: [{ title: '甲', lessons: rows.slice(0, 8).map(([title, concepts, requires = []]) => ({ title, concepts, requires })) }] }] }) })
const lessonsOf = course => flattenLessons(course).map(row => row.lesson)
// The concepts found for one name that the last of some lessons builds on.
function found(name, taught, own = ['新的']) {
  const course = courseOf([...taught.map((concepts, index) => [`第${index + 1}讲`, concepts]), ['这一讲', own, [name]]])
  return shakyIdeas(course, {}, lessonsOf(course).at(-1).id).map(idea => idea.name)
}

test('a name is found among the concepts of the lessons before', () => {
  assert.deepEqual(found('补码', [['原码', '补码'], ['溢出']]), ['补码'])
  assert.deepEqual(found('ＲＣ电路', [['RC 电路']]), ['RC 电路'], 'width and spaces aside')
  assert.deepEqual(found('大O记号', [['大 O 记号']]), ['大 O 记号'])
  assert.deepEqual(found('链式-前向星', [['链式前向星']]), ['链式前向星'], 'marks aside')
  // One of what a concept's name lists, or its other name in brackets.
  assert.deepEqual(found('引用语义', [['引用语义、可变对象与 None']]), ['引用语义、可变对象与 None'])
  assert.deepEqual(found('KVL', [['基尔霍夫电压定律（KVL）']]), ['基尔霍夫电压定律（KVL）'])
  // Several ideas in one name, all from the lesson with most of them.
  assert.deepEqual(found('动态数组扩容与均摊复杂度', [['数组'], ['动态数组', '扩容', '均摊复杂度'], ['动态数组']]), ['动态数组', '扩容', '均摊复杂度'])
  assert.deepEqual(found('动态数组扩容', [['数组', '动态数组', '扩容']]), ['动态数组', '扩容'], 'not 数组 as well')
  assert.deepEqual(found('Gradient descent and momentum', [['gradient descent', 'learning rate']]), ['gradient descent'])
})

test('a name is not taken for another idea', () => {
  assert.deepEqual(found('时间复杂度', [['图遍历的时间复杂度']]), [], 'a narrower one')
  assert.deepEqual(found('三种运算：与、或、非', [['与或非']]), [], 'one pieced together across marks')
  assert.deepEqual(found('MAC address', [['AC']]), [], 'part of a word')
  assert.deepEqual(found('AC circuits', [['AC']]), ['AC'])
  assert.deepEqual(found('B 树', [['B 树'], ['B+ 树']]), ['B 树'])
  assert.deepEqual(found('T 触发器', [['T′ 触发器', 'T 触发器']]), ['T 触发器'])
  assert.deepEqual(found('高中数学', [['数']]), [])
  assert.deepEqual(found('、', [['数列']]), [], 'no name at all')
  assert.deepEqual(found('新的', [['新的']], ['新的']), [], 'what the lesson teaches itself')
})

test('a lesson named by its title stands for all it teaches, and later lessons for nothing', () => {
  const course = courseOf([['逻辑代数的基本定律', ['交换律', '吸收律']], ['化简', ['化简'], ['逻辑代数的基本定律', '卡诺图']], ['卡诺图', ['卡诺图']]])
  const [, here] = lessonsOf(course)
  const [laws] = lessonsOf(course)
  const [swap, absorb] = laws.concepts.map(concept => concept.id)
  assert.deepEqual(shakyIdeas(course, {}, here.id), [{ ids: [swap, absorb], name: '逻辑代数的基本定律', kind: 'new', lessonId: laws.id, misconceptions: [] }], 'once, by its title')
  // What of it was answered goes by its own name.
  const some = concepts => shakyIdeas(course, { concepts }, here.id).map(idea => [idea.name, idea.kind, idea.ids])
  assert.deepEqual(some({ [swap]: WEAK }), [['交换律', 'weak', [swap]], ['逻辑代数的基本定律', 'new', [absorb]]])
  assert.deepEqual(some({ [swap]: state(), [absorb]: WEAK }), [['吸收律', 'weak', [absorb]]])
  // One of its concepts named beside it is not listed again.
  here.requires = ['吸收律', '逻辑代数的基本定律', '吸收律']
  assert.deepEqual(some({}), [['逻辑代数的基本定律', 'new', [swap, absorb]]])
  here.requires = ['吸收律', '交换律']
  assert.deepEqual(some({}), [['吸收律', 'new', [absorb]], ['交换律', 'new', [swap]]])
  assert.deepEqual(shakyIdeas(course, {}, 'les_nowhere00'), [])
  assert.deepEqual(shakyIdeas({ ...course, units: [] }, {}, here.id), [])
})

// ── what the learner has yet to get ─────────────────────────────────────────

test('what was never learned, answered wrongly or mixed up is shaky; one right answer is enough', () => {
  const course = courseOf([['甲', ['质数']], ['乙', ['合数']], ['丙', ['因数']], ['丁', ['倍数']], ['戊', ['公倍数'], ['倍数', '质数', '合数', '因数']]])
  const lessons = lessonsOf(course)
  const [a, b, c, d] = lessons.slice(0, 4).map(lesson => lesson.concepts[0].id)
  const ideas = shakyIdeas(course, { concepts: { [a]: state(), [b]: WEAK, [c]: state({ correct: 3, attempts: 4, pKnown: 0.8, misconceptions: ['混淆因数和倍数'] }) } }, lessons[4].id)
  assert.deepEqual(ideas.map(idea => [idea.ids[0], idea.kind, idea.lessonId, idea.misconceptions]), [
    [b, 'weak', lessons[1].id, []],
    [c, 'weak', lessons[2].id, ['混淆因数和倍数']],
    [d, 'new', lessons[3].id, []],
  ], 'in the order the course teaches them')
  // A lesson gone through whose checks did not ask about it is learned.
  assert.deepEqual(shakyIdeas(course, { concepts: { [a]: state(), [b]: state(), [c]: state() } }, lessons[4].id, { learned: new Set([lessons[3].id]) }), [])
  // A wrong answer counts wherever it was given, the lesson learned or not.
  assert.deepEqual(shakyIdeas(course, { concepts: { [d]: WEAK } }, lessons[4].id, { learned: new Set(lessons.map(lesson => lesson.id)) }).map(idea => idea.ids), [[d]])
})

test('an idea several lessons teach is as the latest answers to it say', () => {
  const course = courseOf([['甲', ['真值表']], ['乙', ['真值表']], ['丙', ['化简'], ['真值表']]])
  const [first, second, here] = lessonsOf(course)
  const [a, b] = [first, second].map(lesson => lesson.concepts[0].id)
  const later = { lastSeenAt: new Date(on(6)).toISOString() }
  assert.deepEqual(shakyIdeas(course, { concepts: { [a]: WEAK, [b]: state(later) } }, here.id), [])
  assert.deepEqual(shakyIdeas(course, { concepts: { [a]: state(), [b]: { ...WEAK, ...later } } }, here.id).map(idea => idea.lessonId), [second.id])
  assert.deepEqual(shakyIdeas(course, {}, here.id).map(idea => idea.lessonId), [first.id], 'never learned: where it is first taught')
  assert.deepEqual(shakyIdeas(course, {}, here.id, { learned: new Set([second.id]) }), [])
})

test('a remedial lesson still to take is the one to go to', () => {
  const course = courseOf([['甲', ['质数']], ['巩固', ['质数']], ['乙', ['分解'], ['质数']]])
  const [first, again, here] = lessonsOf(course)
  again.kind = 'remedial'
  again.concepts = structuredClone(first.concepts)
  const progress = { concepts: { [first.concepts[0].id]: WEAK }, lessons: { [first.id]: { status: 'done' } } }
  assert.deepEqual(shakyIdeas(course, progress, here.id, { learned: new Set([first.id]) }).map(idea => idea.lessonId), [again.id])
  assert.deepEqual(shakyIdeas(course, progress, here.id, { learned: new Set([first.id, again.id]) }).map(idea => idea.lessonId), [first.id])
})

test('what the learner knows already is not new, but still shaky once answered wrongly', () => {
  const course = courseOf([['甲', ['欧姆定律']], ['乙', ['电路'], ['欧姆定律']], ['丙', ['分压'], ['欧姆定律']]])
  const [first, second, third] = lessonsOf(course)
  const [{ id }] = first.concepts
  const kinds = (extra, progress, lesson = second, options) => shakyIdeas({ ...course, ...extra }, progress, lesson.id, options).map(idea => idea.kind)
  const ticked = { assumed: [{ id: 'asm_ohm0001', name: '欧姆定律', known: true }] }
  assert.deepEqual([kinds(ticked, {}), kinds({ assumed: [{ ...ticked.assumed[0], known: false }] }, {}), kinds(ticked, { concepts: { [id]: WEAK } })], [[], ['new'], ['weak']])
  // Passed over for one lesson: taken as known by the card, there and later;
  // that lesson's own board still says what it is.
  const passed = { takenAsKnown: { [id]: second.id } }
  assert.deepEqual([kinds({}, passed), kinds({}, passed, third), kinds({}, passed, third, { own: true }), kinds({}, passed, second, { own: true })], [[], [], [], ['new']])
  assert.deepEqual(kinds({}, { ...passed, concepts: { [id]: WEAK } }, third), ['weak'])
})

test('the card lists each lesson once, with how far the learner is with it', () => {
  const course = courseOf([['甲', ['质数', '合数']], ['乙', ['因数']], ['丙', ['分解'], ['质数', '合数', '因数']]])
  const [first, second, here] = lessonsOf(course)
  const progress = { concepts: { [first.concepts[0].id]: { ...WEAK, misconceptions: ['1 是质数'] } }, lessons: { [first.id]: { status: 'learning' } } }
  assert.deepEqual(shakyLessons(course, progress, shakyIdeas(course, progress, here.id)), [
    { lessonId: first.id, title: '甲', unit: 1, status: 'learning', ideas: [{ name: '质数', kind: 'weak', misconception: true }, { name: '合数', kind: 'new' }] },
    { lessonId: second.id, title: '乙', unit: 1, status: 'new', ideas: [{ name: '因数', kind: 'new' }] },
  ])
})

// ── courses designed before lessons said what they build on ─────────────────

test('a course is asked for what its lessons build on when most of them do not say', () => {
  const rows = (...requires) => courseOf(requires.map((names, index) => [`第${index + 1}讲`, [`概念${index + 1}`], names]))
  assert.equal(lacksRequires(rows([], [], [], [])), true)
  assert.equal(lacksRequires(rows([], ['概念1'], [], [], [])), true, 'only a lesson added since says')
  assert.equal(lacksRequires(rows([], ['概念1'], ['概念2'], [])), false)
  assert.equal(lacksRequires({ ...rows([], [], [], []), requiresAt: 'now' }), false, 'asked once')
  assert.equal(lacksRequires(rows([], [])), false, 'too short to matter')
  assert.equal(lacksRequires({ status: 'ready' }), false)

  // Each idea comes with the earlier lesson that teaches it.
  const course = rows([], [], [], [])
  const [first, second, third, fourth] = lessonsOf(course)
  const read = lessons => namedRequires(course, { lessons })
  assert.deepEqual(read({ '1.1.2': ['1.1.1 概念1', '1.1.1: 概念 1'], ' 1.1.3 ': ['1.1.2 概念2', '1.1.1 第1讲', '1.1.1'], '1.1.4': ['概念3'] }), { named: { [second.id]: ['概念1'], [third.id]: ['概念2', '第1讲'], [fourth.id]: ['概念3'] }, wrong: 0 })
  // An idea that lesson does not list stands for the lesson.
  assert.deepEqual(read({ '1.1.3': ['1.1.1 概念1 的另一种说法', '1.1.2 没列出来的'] }), { named: { [third.id]: ['概念1 的另一种说法', '第2讲'] }, wrong: 0 })
  // Its own ideas, a later lesson's, and names the course does not have.
  assert.deepEqual(read({ '1.1.1': ['概念1', '1.1.2 概念2'], '1.1.2': ['1.1.2 概念2', '高中数学', '1.1.3 概念3', '1.1.1 概念2', 7], '9.9.9': ['1.1.1 概念1'], '1.1.4': '1.1.1 概念1' }), { named: {}, wrong: 7 })
  assert.equal(first.id in read({ '1.1.1': ['1.1.1 概念1'] }).named, false)
  assert.deepEqual([namedRequires(course, null), namedRequires(course, { lessons: [] })], [{ named: {}, wrong: 0 }, { named: {}, wrong: 0 }])
})

test('what a lesson says itself comes before what the course was told since', () => {
  const course = courseOf([['甲', ['质数']], ['乙', ['合数']], ['丙', ['分解'], ['质数']], ['丁', ['约分']]])
  const [, , third, fourth] = lessonsOf(course)
  const told = { ...course, requires: { [third.id]: ['合数'], [fourth.id]: ['合数'], les_gone000001: ['质数'] } }
  assert.deepEqual([third, fourth].map(lesson => shakyIdeas(told, {}, lesson.id).map(idea => idea.name)), [['质数'], ['合数']])
})

test('the sample courses say what each lesson builds on', async () => {
  const dir = new URL('../samples/', import.meta.url)
  for (const name of (await readdir(dir)).filter(file => file.endsWith('.aha-course.json'))) {
    const { course } = JSON.parse(await readFile(new URL(name, dir), 'utf8'))
    assert.equal(lacksRequires(course), false, name)
    for (const { lesson } of flattenLessons(course)) {
      assert.deepEqual(shakyIdeas(course, {}, lesson.id).map(idea => idea.name).sort(), [...(lesson.requires ?? [])].sort(), `${name}: ${lesson.title}`)
    }
  }
})

// ── the host ────────────────────────────────────────────────────────────────

const choice = (n, concepts, extra = {}) => ({ id: `i${n}`, kind: 'choice', prompt: `第 ${n} 题？`, options: [{ id: 'a', text: '对' }, { id: 'b', text: '错' }], answer: 'a', hints: [], explanation: '', difficulty: 1, conceptIds: concepts, ...extra })
const BOARD = [
  { say: '我们开始。', ops: [{ t: 'title', text: '课' }] },
  { say: '先看一个例子。', ops: [{ t: 'p', text: '例子' }] },
  { say: '再看一个。', ops: [{ t: 'p', text: '例子' }] },
  { say: '总结一下。', ops: [{ t: 'note', tone: 'key', text: '要点' }] },
].map(line => JSON.stringify(line)).join('\n')

// A ready course of five lessons; the last one builds on the first three.
async function setup(t, { requires = ['质数', '合数', '因数'], json = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aha-prereqs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const clock = { at: on(10) }
  const store = createStore({ root })
  const jobs = createJobs({ now: () => clock.at })
  const prompts = []
  const answer = async ({ user }) => {
    prompts.push(user)
    if (user.includes('Teach this lesson')) return BOARD
    if (user.includes('For EACH lesson write')) return JSON.stringify({ lessons: {} })
    return JSON.stringify(typeof json === 'function' ? json(user) : json)
  }
  const llm = { supportsImages: () => false, complete: answer, stream: async request => { const full = await answer(request); request.onText(full); return full } }
  const options = { store, jobs, llm, now: () => new Date(clock.at) }
  const courses = createCourses(options)
  const learner = createLearner(options)
  const service = createLessons({ ...options, courses, learner })
  const routes = createRoutes({ lessons: service, learner, courses })
  const course = courseOf([['甲', ['质数']], ['乙', ['合数']], ['丙', ['因数']], ['丁', ['倍数'], ['因数']], ['戊', ['分解质因数'], requires]])
  await courses.saveCourse(course)
  const lessons = lessonsOf(course)
  const concept = lesson => lesson.concepts[0].id
  const here = lessons[4]
  const at = { courseId: course.id, lessonId: here.id }
  const progress = change => store.updateJson(store.paths.progress(course.id), null, value => ({ courseId: course.id, lessons: {}, concepts: {}, reviews: {}, events: [], ...value, ...change(value ?? {}) }))
  const finished = (...rows) => progress(value => ({ lessons: { ...value.lessons, ...Object.fromEntries(rows.map(lesson => [lesson.id, { status: 'done', stepIndex: 3 }])) } }))
  const practice = (lesson, items) => store.writeJson(store.paths.practice(course.id, lesson.id), { lessonId: lesson.id, items })
  // An answer to a question of a lesson's practice, a minute after the last.
  const record = (lesson, item, right) => {
    clock.at += 60_000
    return routes['lesson/record']({ courseId: course.id, lessonId: lesson.id, conceptIds: item.conceptIds, sig: itemSig(item), source: { kind: 'practice', courseId: course.id, lessonId: lesson.id, itemId: item.id }, response: right ? 'a' : 'b', evidence: { kind: 'practice', score: right ? 1 : 0, correct: right, itemKind: item.kind } })
  }
  const settle = async () => { for (let turn = 0; turn < 200 && ['board', 'requires', 'practice'].some(kind => flattenLessons(course).some(({ lesson, lecture }) => jobs.running(`${kind}:${course.id}${kind === 'board' ? `:${lesson.id}` : kind === 'practice' ? `:${lecture.id}` : ''}`))); turn += 1) await new Promise(resolve => setTimeout(resolve, 5)) }
  const boardPrompts = () => prompts.filter(user => user.includes('Teach this lesson'))
  return { store, clock, jobs, llm, routes, courses, learner, service, course, lessons, here, at, concept, progress, finished, practice, record, settle, prompts, boardPrompts, options }
}

test('a lesson not started yet says what it builds on that is shaky, and nothing once it has started', async t => {
  const { routes, lessons, at, concept, finished, practice, record, course, store } = await setup(t)
  const [first, second, third] = lessons
  await finished(first, second)
  const items = [1, 2, 3].map(n => choice(n, [concept(first)]))
  await practice(first, items)
  await record(first, items[0], false)
  assert.deepEqual((await routes['lesson/get'](at)).prerequisites, {
    lessons: [
      { lessonId: first.id, title: '甲', unit: 1, status: 'done', ideas: [{ name: '质数', kind: 'weak' }] },
      { lessonId: third.id, title: '丙', unit: 1, status: 'new', ideas: [{ name: '因数', kind: 'new' }] },
    ],
    questions: 2,
  })
  // Put right, and the other lesson learned: nothing is in the way.
  await record(first, items[1], true)
  await finished(third)
  assert.equal((await routes['lesson/get'](at)).prerequisites, null)
  await record(first, items[2], false)
  assert.equal((await routes['lesson/get'](at)).prerequisites.questions, 2)
  await routes['lesson/position']({ ...at, stepIndex: 0 })
  assert.equal((await routes['lesson/get'](at)).prerequisites, null, 'started')
  // A lesson that builds on nothing never says anything.
  assert.equal((await routes['lesson/get']({ courseId: course.id, lessonId: first.id })).prerequisites, null)
  assert.equal(await store.exists(store.paths.board(course.id, at.lessonId)), false)
})

test('a lesson ticked by hand, or left at its end without closing it, is learned', async t => {
  const { routes, lessons, at, progress, finished, store, course } = await setup(t)
  const [first, second, third] = lessons
  await finished(first)
  const open = async () => (await routes['lesson/get'](at)).prerequisites?.lessons.map(row => [row.title, row.status]) ?? null
  assert.deepEqual(await open(), [['乙', 'new'], ['丙', 'new']])
  await routes['plan/check']({ today: '2026-12-10', day: '2026-12-10', item: { kind: 'lesson', refId: second.id, courseId: course.id, title: '乙' } })
  assert.deepEqual(await open(), [['丙', 'new']])
  await store.writeJson(store.paths.board(course.id, third.id), { steps: Array.from({ length: 6 }, (_, index) => ({ id: `s${index + 1}`, say: '', ops: [] })) })
  const at3 = stepIndex => progress(value => ({ lessons: { ...value.lessons, [third.id]: { status: 'learning', stepIndex } } }))
  await at3(2)
  assert.deepEqual(await open(), [['丙', 'learning']])
  await at3(4)
  assert.equal(await open(), null, 'only its last step was not seen')
})

test('starting anyway takes what was never learned as known, but not what was answered wrongly', async t => {
  const { routes, course, lessons, at, concept, finished, practice, record, store } = await setup(t)
  const [first, second] = lessons
  await finished(first, second)
  const item = choice(1, [concept(first)])
  await practice(first, [item])
  await record(first, item, false)
  assert.deepEqual(await routes['lesson/start-anyway'](at), { ok: true })
  assert.deepEqual((await store.readJson(store.paths.progress(course.id))).takenAsKnown, { [concept(lessons[2])]: at.lessonId })
  assert.deepEqual((await routes['lesson/get'](at)).prerequisites.lessons.map(row => row.title), ['甲'])
  // The lesson before it builds on 因数 as well.
  assert.equal((await routes['lesson/get']({ courseId: course.id, lessonId: lessons[3].id })).prerequisites, null)
  await assert.rejects(routes['lesson/start-anyway']({ courseId: course.id, lessonId: 'les_nowhere00' }), { code: 'not-found' })
})

test('a learner who knows everything before a lesson hears no more of it, but still of what they got wrong and of lessons skipped later', async t => {
  const { routes, course, lessons, at, concept, practice, record, store, settle, boardPrompts, finished } = await setup(t)
  const [first, second, third, fourth, last] = lessons
  const item = choice(1, [concept(first)])
  await practice(first, [item])
  await record(first, item, false)
  const place = { courseId: course.id, lessonId: fourth.id }
  assert.deepEqual((await routes['lesson/get'](place)).prerequisites.lessons.map(row => row.title), ['丙'])
  assert.deepEqual(await routes['lesson/start-anyway']({ ...place, all: true }), { ok: true })
  assert.deepEqual((await store.readJson(store.paths.progress(course.id))).takenAsKnown, { [concept(second)]: true, [concept(third)]: true })
  assert.equal((await routes['lesson/get'](place)).prerequisites, null)
  await routes['lesson/prepare'](place)
  await settle()
  assert.doesNotMatch(boardPrompts()[0], /shaky_prerequisites/u, 'nor does the board say what they know')
  // The last lesson builds on all of it, and on the lesson they started from.
  last.requires = ['质数', '合数', '因数', '倍数']
  await store.writeJson(store.paths.course(course.id), course)
  const later = async () => (await routes['lesson/get'](at)).prerequisites.lessons.map(row => [row.title, row.ideas[0].kind])
  assert.deepEqual(await later(), [['甲', 'weak'], ['丁', 'new']])
  await finished(fourth)
  assert.deepEqual(await later(), [['甲', 'weak']])
})

test('the questions before a lesson are the course\'s own, two on each shaky concept and six at most', async t => {
  const { routes, clock, lessons, at, concept, finished, practice, record, learner, course } = await setup(t, { requires: ['质数', '合数', '因数', '倍数'] })
  const taught = lessons.slice(0, 4)
  await finished(...taught)
  const sets = new Map(taught.map(lesson => [lesson, [
    choice(1, [concept(lesson)]),
    { ...choice(2, [concept(lesson)]), kind: 'short', options: [], answer: '讲讲看' },
    choice(3, [concept(lesson)]),
    { ...choice(4, [concept(lesson)]), kind: 'blank', options: [], answer: ['对'] },
  ]]))
  for (const [lesson, items] of sets) {
    await practice(lesson, items)
    await record(lesson, items[0], false)
  }
  const session = async () => (await routes['review/session']({ courseId: course.id, before: at.lessonId }))
  const asked = async () => (await session()).items.map(entry => [entry.conceptName, entry.item.id, Boolean(entry.mistake)])
  // Today's mistake comes last, so it is not among them; nor is the one the
  // model would have to grade. The concepts take turns.
  assert.deepEqual(await asked(), [['质数', 'i4', false], ['合数', 'i4', false], ['因数', 'i4', false], ['倍数', 'i4', false], ['质数', 'i3', false], ['合数', 'i3', false]])
  assert.deepEqual([(await session()).items.length, (await routes['lesson/get'](at)).prerequisites.questions, WARM_UP], [6, 6, { each: 2, most: 6 }])
  assert.deepEqual((await session()).lesson, { id: at.lessonId, title: '戊' })
  const [{ courseId, lessonId, conceptId, source }] = (await session()).items
  assert.deepEqual([courseId, lessonId, conceptId, source], [course.id, lessons[0].id, concept(lessons[0]), { kind: 'practice', courseId: course.id, lessonId: lessons[0].id, itemId: 'i4' }])
  // A day later the mistakes are due again, and come first.
  clock.at += DAY
  assert.deepEqual((await asked()).slice(0, 5), [['质数', 'i1', true], ['合数', 'i1', true], ['因数', 'i1', true], ['倍数', 'i1', true], ['质数', 'i4', false]])
  // Put right, a concept is asked no more.
  await record(lessons[0], sets.get(lessons[0])[2], true)
  assert.ok(!(await asked()).some(([name]) => name === '质数'))
  assert.deepEqual(await learner.reviewSession({ courseId: 'crs_nowhere000', before: at.lessonId }), { items: [] })
})

test('a question on two shaky concepts counts for both, and a mistake made today is asked when there is no other', async t => {
  const { routes, lessons, at, concept, finished, practice, record, course } = await setup(t)
  const [first, second, third] = lessons
  await finished(first, second, third)
  const both = choice(1, [concept(first), concept(second)])
  const only = { ...choice(2, [concept(second)]), kind: 'number', options: [], answer: 4 }
  await practice(first, [both])
  await practice(second, [{ ...both, id: 'i5' }, only])
  await record(first, both, false)
  const asked = (await routes['review/session']({ courseId: course.id, before: at.lessonId })).items
  assert.deepEqual(asked.map(entry => [entry.conceptName, entry.item.id, Boolean(entry.mistake)]), [['质数', 'i1', true], ['合数', 'i2', false]])
})

test('the board recaps what is shaky when it is written, and says nothing otherwise', async t => {
  const { routes, lessons, at, concept, finished, practice, record, settle, boardPrompts, store, course } = await setup(t)
  const [first, second] = lessons
  await finished(first, second)
  const item = choice(1, [concept(first)])
  await practice(first, [item])
  await record(first, item, false)
  await routes['lesson/start-anyway'](at)
  await routes['lesson/prepare'](at)
  await settle()
  const [prompt] = boardPrompts()
  assert.match(prompt, /<shaky_prerequisites>\n- 质数: answered wrongly lately\n- 因数: not learned in this course yet\n<\/shaky_prerequisites>/u)
  assert.match(prompt, /recap it in one or two sentences/u)
  assert.ok(await store.exists(store.paths.board(course.id, at.lessonId)))
  // The lesson before it: 因数 is taken as known by now.
  await routes['lesson/prepare']({ courseId: course.id, lessonId: lessons[3].id })
  await settle()
  assert.doesNotMatch(boardPrompts()[1], /shaky_prerequisites/u)
  // A mistake the grader could name is named; one it could not is not.
  const [{ unit, lecture, lesson }] = flattenLessons(course)
  const named = lessonPrompt({ course, unit, lecture, lesson, language: 'zh-CN', shaky: [{ name: '补码', kind: 'weak', misconceptions: ['confident-error', '符号位漏取反'] }, { name: '原码', kind: 'weak', misconceptions: ['confident-error'] }] }).user
  assert.match(named, /- 补码: answered wrongly lately \(符号位漏取反\)\n- 原码: answered wrongly lately\n/u)
})

test('a lesson learned for a later one prepares that one, unless it has to be gone over again', async t => {
  const { routes, lessons, at, concept, practice, record, settle, boardPrompts, store, course } = await setup(t)
  const [, , third, fourth] = lessons
  const done = await routes['lesson/complete']({ courseId: course.id, lessonId: third.id, selfRating: 4, backTo: at.lessonId })
  await settle()
  assert.deepEqual([done.next.id, done.inserted, done.deeper], [fourth.id, null, false])
  assert.deepEqual([await store.exists(store.paths.board(course.id, at.lessonId)), await store.exists(store.paths.board(course.id, fourth.id))], [true, false])
  assert.match(boardPrompts()[0], /<shaky_prerequisites>\n- 质数: [^\n]+\n- 合数: [^\n]+\n<\/shaky_prerequisites>/u, '因数 was learned just now')

  const [first] = lessons
  const item = choice(1, [concept(first)])
  await practice(first, [item])
  await record(first, item, false)
  const again = await routes['lesson/complete']({ courseId: course.id, lessonId: first.id, backTo: at.lessonId })
  await settle()
  assert.deepEqual([again.next.id, again.inserted.kind], [again.inserted.id, 'remedial'])
  const written = store.paths.board(course.id, again.inserted.id)
  for (let turn = 0; turn < 200 && !(await store.exists(written)); turn += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(await store.exists(written), 'the remedial lesson comes first, so that one is prepared')
  assert.deepEqual((await routes['lesson/get'](at)).prerequisites.lessons.map(row => [row.lessonId, row.status, row.ideas[0].kind]), [[again.inserted.id, 'new', 'weak'], [lessons[1].id, 'new', 'new']])
})

test('a course that does not say is asked for once, when a lesson of it is opened', async t => {
  const names = { lessons: { '1.1.2': ['1.1.1 质数'], '1.1.5': ['1.1.1 质数', '1.1.2 合数', '没讲过的'] } }
  const { routes, options, courses, course, lessons, at, settle, prompts, store } = await setup(t, { requires: [], json: names })
  lessons[3].requires = ['因数']
  await courses.saveCourse(course)
  assert.equal((await routes['lesson/get'](at)).prerequisites, null, 'the lesson opened does not wait')
  await settle()
  const asked = () => prompts.filter(user => user.includes('name what it builds on'))
  assert.equal(asked().length, 1, 'one name in three was wrong: good enough')
  assert.match(asked()[0], /1\.1\.1 甲 \(质数\)/u)
  const saved = await courses.readCourse(course.id)
  assert.deepEqual([saved.requires, Boolean(saved.requiresAt)], [{ [lessons[1].id]: ['质数'], [lessons[4].id]: ['质数', '合数'] }, true])
  assert.deepEqual(saved.units, course.units, 'the outline is left as it is')
  assert.deepEqual((await routes['lesson/get'](at)).prerequisites.lessons.map(row => row.title), ['甲', '乙'])
  // An outline that has never seen it is saved, from the editor and from a
  // proposal: it is not lost, nor asked for again, by another DSH process either.
  const outline = { title: '课', units: course.units }
  await routes['course/save-blueprint']({ courseId: course.id, blueprint: outline })
  await store.writeJson(store.paths.proposal(course.id), { blueprint: normalizeBlueprint(outline) })
  await routes['course/proposal-apply']({ courseId: course.id })
  assert.deepEqual((await routes['lesson/get'](at)).prerequisites.lessons.map(row => row.title), ['甲', '乙'])
  assert.equal(createCourses(options).nameRequires(await courses.readCourse(course.id)), null)
  await settle()
  assert.equal(asked().length, 1)
  assert.equal(await store.exists(store.paths.proposal(course.id)), false)
})

test('a call that names nothing usable changes nothing and is not made again until DSH restarts', async t => {
  const { routes, options, courses, course, at, settle, prompts, jobs } = await setup(t, { requires: [], json: { lessons: { '1.1.2': ['1.1.2 合数', '没讲过的'] } } })
  for (let turn = 0; turn < 3; turn += 1) {
    await routes['lesson/get'](at)
    await settle()
  }
  const asked = () => prompts.filter(user => user.includes('name what it builds on')).length
  assert.equal(asked(), 2, 'the model got one more chance to get it right')
  assert.equal((await courses.readCourse(course.id)).requiresAt, undefined)
  const { id } = createCourses(options).nameRequires(await courses.readCourse(course.id))
  assert.equal((await jobs.wait(id)).status, 'failed')
  assert.equal(asked(), 4)
  // A draft, or a course that is gone by then, is left alone.
  assert.equal(createCourses(options).nameRequires({ ...course, status: 'blueprint' }), null)
})

test('an answer that mostly names what the lessons teach themselves is asked for again, once', async t => {
  let turn = 0
  const answers = [
    { '1.1.1': ['1.1.1 质数'], '1.1.2': ['1.1.2 合数', '1.1.1 质数'], '1.1.3': ['1.1.3 因数'] },
    { '1.1.2': ['1.1.1 质数'], '1.1.3': ['1.1.2 合数', '1.1.3 因数'] },
  ]
  const { courses, course, lessons, jobs, prompts } = await setup(t, { requires: [], json: () => ({ lessons: answers[(turn += 1) - 1] }) })
  const { id } = courses.nameRequires(await courses.readCourse(course.id))
  assert.equal((await jobs.wait(id)).status, 'done')
  assert.match(prompts.at(-1), /Most of these are not ideas of an earlier lesson/u)
  assert.deepEqual((await courses.readCourse(course.id)).requires, { [lessons[1].id]: ['质数'], [lessons[2].id]: ['合数'] })
})

test('a second answer no better is taken for what it is worth', async t => {
  const { courses, course, lessons, jobs, prompts } = await setup(t, { requires: [], json: { lessons: { '1.1.1': ['1.1.1 质数'], '1.1.2': ['1.1.2 合数', '1.1.1 质数'], '1.1.3': ['1.1.3 因数'] } } })
  const { id } = courses.nameRequires(await courses.readCourse(course.id))
  assert.deepEqual([(await jobs.wait(id)).status, prompts.length], ['done', 2])
  assert.deepEqual((await courses.readCourse(course.id)).requires, { [lessons[1].id]: ['质数'] })
})

test('a course removed while it is asked about stays removed', async t => {
  const { courses, course, jobs, store } = await setup(t, { requires: [], json: { lessons: { '1.1.2': ['1.1.1 质数'] } } })
  const { id } = courses.nameRequires(await courses.readCourse(course.id))
  await courses.remove({ courseId: course.id })
  assert.equal((await jobs.wait(id)).status, 'cancelled')
  assert.equal(await store.exists(store.paths.course(course.id)), false)
})

test('the design of a regular course says what each lesson builds on, and so do the lessons changed later', async t => {
  const blueprint = { title: '数', units: [{ title: '整数', lectures: [{ title: '质数', lessons: [{ title: '质数', concepts: ['质数'], requires: [] }, { title: '分解', concepts: ['分解质因数'], requires: ['质数'] }] }] }], projects: [] }
  const { courses, jobs, prompts } = await setup(t, { json: user => (user.includes('Split this lesson') ? { lessons: [{ title: '试除', concepts: ['试除法'], requires: ['质数'] }, { title: '写成乘积', concepts: ['质因数分解式'], requires: ['试除法'] }] } : blueprint) })
  const run = async job => { const { result, status } = await jobs.wait(job.id); assert.equal(status, 'done'); return result }
  const { courseId } = await run(courses.startCraft({ goal: '学会分解质因数', quick: true }))
  const { course } = await run(courses.submitIntake({ courseId }))
  assert.deepEqual(flattenLessons(course).map(row => row.lesson.requires), [undefined, ['质数']])
  const { lessons } = await run(courses.reworkLesson({ courseId, lesson: flattenLessons(course)[1].lesson, mode: 'split' }))
  assert.deepEqual(lessons.map(lesson => lesson.requires), [['质数'], ['试除法']])
  await run(courses.revise({ courseId, instruction: '加一讲公因数' }))
  for (const marker of ['Design the course blueprint', 'Split this lesson', 'Apply the change request']) {
    const prompt = prompts.find(user => user.includes(marker))
    assert.match(prompt, /"requires"[^\n]*the ideas earlier lessons of this course teach/u, marker)
  }
})

test('the browser can ask only about lessons of a course', () => {
  const seen = []
  const routes = createRoutes({ lessons: { startAnyway: request => seen.push(request), complete: request => seen.push(request) }, learner: { reviewSession: request => seen.push(request) } })
  const place = { courseId: 'crs_aaaaaaaa', lessonId: 'les_aaaaaaaa' }
  routes['lesson/start-anyway']({ ...place, all: 'yes', more: 1 })
  routes['lesson/complete']({ ...place, backTo: 'les_bbbbbbbb' })
  routes['review/session']({ courseId: place.courseId, before: place.lessonId })
  assert.deepEqual([seen[0], seen[1].backTo, seen[2].before], [{ ...place, all: false }, 'les_bbbbbbbb', place.lessonId])
  assert.throws(() => routes['lesson/start-anyway']({ courseId: place.courseId }), { code: 'invalid' })
  assert.throws(() => routes['lesson/complete']({ ...place, backTo: '../x' }), { code: 'invalid' })
  assert.throws(() => routes['review/session']({ courseId: place.courseId, before: 7 }), { code: 'invalid' })
})
