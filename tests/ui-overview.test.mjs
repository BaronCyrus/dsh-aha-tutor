import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { format, zh } from '../src/ui/i18n.js'
import { currentCourse, findNodes, folded, ideaIndex, isOpen, layoutOverview, leavesOf, lessonsLike, nodesOf, overviewTree, pickedOf, pickStates, shownTree, togglePick, wayTo } from '../src/ui/overview.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// 总导图: the courses as a tree that folds, what is found and picked on it, and
// the map and the list it is drawn as.

// ── a learner's courses ─────────────────────────────────────────────────────

const lesson = (id, title, { status = 'new', stage = 'none', due, taught = status !== 'new', ideas = [title] } = {}) => ({ id: `les_${id}`, title, chapter: '第一章', summary: `讲${title}。`, minutes: 15, status, stage, percent: { mastered: 95, proficient: 80, learning: 50, weak: 20, none: 0 }[stage], taught, ...(due ? { due } : {}), ideas: ideas.map(name => ({ name, stage })) })
const unit = (id, title, lessons, more = {}) => ({ id: `unt_${id}`, title, lessons, ...more })
const course = (id, title, subject, units, more = {}) => ({ id: `crs_${id}`, title, emoji: '📘', status: 'ready', archived: false, filing: subject ? { subject } : null, createdAt: '2026-12-01T00:00:00.000Z', lastAt: null, units, ...more })

const MATH = course('calculus1', '函数与导数', 'math', [
  unit('limits01', '导数的概念', [lesson('rate0001', '平均变化率', { status: 'done', stage: 'mastered' }), lesson('deriv001', '导数的定义', { status: 'done', stage: 'weak', due: 2, ideas: ['导数', '极限'] })]),
  unit('rules001', '求导法则', [lesson('chain001', '复合函数求导', { status: 'learning', ideas: ['链式法则'] }), lesson('sumrule1', '和差积商', {})], { due: 1 }),
], { lastAt: '2027-01-01T10:00:00.000Z' })
const MORE = course('advanced1', '微积分先修', 'math', [unit('more0001', '微分', [lesson('again001', '导数再认识', { ideas: ['导数', '链式法则'] }), lesson('limit001', '数列极限', { status: 'done', stage: 'learning', ideas: ['极限'] })])], { lastAt: '2026-12-20T10:00:00.000Z' })
const GEO = course('people001', '人口与城市', 'geography', [unit('people01', '人口', [lesson('spread01', '人口的分布', { status: 'done', stage: 'proficient' })])], { lastAt: '2027-01-02T10:00:00.000Z' })
const OLD = course('archive01', '旧课', 'math', [unit('old00001', '旧单元', [lesson('old00001', '旧的一讲', { status: 'done', ideas: ['导数'] })])], { archived: true })
const DRAFT = course('draft0001', '学电磁感应', null, [], { status: 'intake' })
const COURSES = [MATH, MORE, GEO, DRAFT]
const MATERIALS = [{ id: 'mat_book00001', title: '必修一', kind: 'pdf', filing: { subject: 'math' } }, { id: 'mat_notes0001', title: '随手记', kind: 'markdown' }]
const PAPERS = [{ id: 'epr_paper00001', title: '河南卷', read: true, states: { back: 3, done: 2 }, filing: { subject: 'history' } }]
const METHODS = [{ id: 'mth_three00001', title: '分类讨论三步法', subject: 'math', on: true }, { id: 'mth_plain00001', title: '先易后难', subject: null, on: false }]
const called = node => node.title ?? node.of ?? node.subject
const titles = nodes => nodes.map(called)
const everything = { courses: COURSES, materials: MATERIALS, papers: PAPERS, methods: METHODS }

test('everything goes by subject: courses first, then what else the library has on it', () => {
  const roots = overviewTree(everything)
  assert.deepEqual(roots.map(node => node.subject), ['math', 'history', 'geography', '-'], 'in the order subjects are listed, those without one last')
  const [math, history, geo, none] = roots
  assert.deepEqual(titles(math.children), ['函数与导数', '微积分先修', 'materials', 'methods'])
  assert.deepEqual([titles(history.children), titles(geo.children), titles(none.children)], [['papers'], ['人口与城市'], ['学电磁感应', 'materials', 'methods']])
  // How far, how well and what is due add up from the lessons.
  assert.deepEqual([math.courses, math.total, math.done, math.due], [2, 6, 3, 3])
  assert.deepEqual(math.stages, { mastered: 1, proficient: 0, learning: 1, weak: 1, none: 3 })
  assert.deepEqual(math.children[0].children.map(({ title, done, total, due }) => [title, done, total, due]), [['导数的概念', 2, 2, 2], ['求导法则', 0, 2, 1]], 'with what is due in the unit as a whole')
  // Only lessons and materials can be picked, and nothing of an archived course.
  assert.deepEqual(none.children.map(node => node.leaves), [[], ['mat_notes0001'], []])
  assert.deepEqual(history.leaves, [])
  assert.deepEqual(overviewTree({ courses: [OLD] })[0].leaves, [])
  // Copies of a course have the same lessons and are two courses all the same.
  const keys = [...nodesOf(overviewTree({ courses: [MATH, { ...MATH, id: 'crs_copy00001' }] }))].map(node => node.key)
  assert.equal(new Set(keys).size, keys.length)
  assert.deepEqual(wayTo(roots, 'crs_calculus1/les_chain001').map(node => node.title ?? node.subject), ['math', '函数与导数', '求导法则', '复合函数求导'])
  assert.deepEqual(wayTo(roots, 'crs_gone00001'), [])
})

test('it opens down to the courses, the one being learned one further, and what the learner folds is kept', () => {
  assert.equal(currentCourse([...COURSES, { ...MATH, id: 'crs_later0001', archived: true, lastAt: '2027-01-09' }]), 'crs_calculus1', 'the last one they were in that is not finished')
  assert.equal(currentCourse([GEO, DRAFT]), null)
  const roots = overviewTree(everything)
  const shown = (folds, current = 'crs_calculus1') => [...nodesOf(shownTree(roots, { folds, current }))].map(({ node }) => called(node))
  assert.deepEqual(shown({}), ['math', '函数与导数', '导数的概念', '求导法则', '微积分先修', 'materials', 'methods', 'history', 'papers', 'geography', '人口与城市', '-', '学电磁感应', 'materials', 'methods'])
  const [math] = roots
  const [calculus, more] = math.children
  let folds = folded({}, calculus, false, 'crs_calculus1')
  assert.deepEqual(folds, { crs_calculus1: false })
  folds = folded(folds, more, true, 'crs_calculus1')
  assert.ok(isOpen(more, folds, 'crs_calculus1') && !isOpen(calculus, folds, 'crs_calculus1'))
  folds = folded(folds, calculus, true, 'crs_calculus1')
  assert.deepEqual(folds, { crs_advanced1: true }, 'as it is anyway is nothing to keep, so that the next course opens by itself')
  assert.ok(!isOpen(calculus, folds, 'crs_people001'))
  assert.ok(!isOpen(overviewTree({ courses: [DRAFT] })[0].children[0], { crs_draft0001: true }, null), 'nothing to unfold')
})

test('words leave what they are in and the way there; a lesson is found by its ideas too', () => {
  const roots = overviewTree(everything)
  const shown = (query, folds = {}) => [...nodesOf(shownTree(roots, { folds, found: findNodes(roots, query) }))].map(({ node, open }) => `${called(node)}${open ? ' ▾' : ''}`)
  assert.deepEqual(shown('链式 法则'), ['math ▾', '函数与导数 ▾', '求导法则 ▾', '复合函数求导', '微积分先修 ▾', '微分 ▾', '导数再认识'])
  assert.deepEqual(shown('人口与'), ['geography ▾', '人口与城市'], 'what is in a hit stays folded')
  assert.deepEqual(shown('人口与', { crs_people001: true }), ['geography ▾', '人口与城市 ▾', '人口'])
  assert.deepEqual(shown('链式', { crs_calculus1: false }).slice(0, 3), ['math ▾', '函数与导数', '微积分先修 ▾'], 'and can be folded away')
  assert.deepEqual(shown('河南'), ['history ▾', 'papers ▾', '河南卷'])
  assert.deepEqual(shown('没有的'), [])
  assert.equal(findNodes(roots, '  '), null)
  assert.deepEqual([...findNodes(roots, 'DAO', node => (node.title === '导数的概念' ? 'Ｄａｏ shu' : '')).hits], ['crs_calculus1/unt_limits01'], 'whatever the case and the width')
})

test('ticking a box ticks what is in it, and what was picked is told by course', () => {
  const roots = overviewTree(everything)
  const [math] = roots
  const [limits, rules] = math.children[0].children
  let picked = togglePick(new Set(), limits)
  picked = togglePick(picked, rules.children[0])
  const states = pickStates(roots, picked)
  assert.deepEqual([states.get(limits.key), states.get(rules.key), states.get('crs_calculus1'), states.get('s:math'), states.get('crs_advanced1')], ['all', 'some', 'some', 'some', undefined])
  assert.deepEqual(pickedOf(everything, picked), {
    picks: [{ courseId: 'crs_calculus1', keys: ['unt_limits01', 'les_chain001'] }],
    materialIds: [],
    count: { whole: 0, units: 1, single: 1, lessons: 3, ahead: 0, courses: 1 },
  })
  // The rest of it makes it the whole course; some of it ticked becomes all.
  picked = togglePick(picked, math)
  assert.equal(pickStates(roots, picked).get('s:math'), 'all')
  const all = pickedOf(everything, picked)
  assert.deepEqual(all.picks, [{ courseId: 'crs_calculus1', keys: null }, { courseId: 'crs_advanced1', keys: null }])
  assert.deepEqual([all.materialIds, all.count.whole, all.count.ahead], [['mat_book00001'], 2, 2])
  assert.equal(togglePick(picked, math).size, 0)
  // And back: the lessons a part of a course stands for.
  assert.deepEqual(leavesOf(MATH, ['unt_limits01', 'les_chain001']), ['crs_calculus1/les_rate0001', 'crs_calculus1/les_deriv001', 'crs_calculus1/les_chain001'])
  assert.equal(leavesOf(MATH, null).length, 4)
  // What is no longer there is no longer picked.
  assert.deepEqual(pickedOf({ courses: [GEO], materials: [] }, picked).picks, [])
})

test('the same idea in other courses is found by its name, the lessons that share most first', () => {
  const index = ideaIndex([...COURSES, OLD])
  const like = lessonsLike(index, MORE.id, MORE.units[0].lessons[0])
  assert.deepEqual(like.map(entry => [entry.course.title, entry.lesson.title, entry.ideas]), [['函数与导数', '导数的定义', ['导数']], ['函数与导数', '复合函数求导', ['链式法则']]], 'not in archived ones')
  assert.deepEqual(lessonsLike(index, MATH.id, MATH.units[0].lessons[1]).map(entry => [entry.lesson.title, entry.ideas]), [['导数再认识', ['导数']], ['数列极限', ['极限']]])
  assert.deepEqual(lessonsLike(index, GEO.id, GEO.units[0].lessons[0]), [])
})

// As many courses as a learner can well have, all unfolded.
const many = (courses, units, lessons) => Array.from({ length: courses }, (_, c) => course(`many${String(c).padStart(5, '0')}`, `第${c}门课：一个不短的名字`, ['math', 'physics', 'history'][c % 3], Array.from({ length: units }, (_u, u) => unit(`m${c}u${u}`.padEnd(8, '0'), `单元${u}`, Array.from({ length: lessons }, (_l, l) => lesson(`m${c}u${u}l${l}`.padEnd(8, '0'), `第${l}讲：讲一个知识点的来龙去脉`, l % 4 ? {} : { status: 'done', stage: 'weak', due: 1 })))), { lastAt: `2026-12-0${c % 9 + 1}` }))

test('on the map nothing lies over anything else, however much is unfolded', () => {
  const roots = overviewTree({ ...everything, courses: [...COURSES, ...many(14, 8, 8)] })
  const all = Object.fromEntries([...nodesOf(roots)].map(node => [node.key, true]))
  const map = layoutOverview(shownTree(roots, { folds: all }), node => called(node), node => (node.total ? `${node.done}/${node.total} 讲` : ''))
  assert.equal(map.nodes.length, [...nodesOf(roots)].length)
  const columns = Map.groupBy(map.nodes, node => node.x)
  assert.equal(columns.size, 4, 'subjects, courses, units, lessons')
  for (const column of columns.values()) {
    const sorted = [...column].sort((a, b) => a.y - b.y)
    for (const [index, box] of sorted.entries()) if (index) assert.ok(box.y >= sorted[index - 1].y + sorted[index - 1].h, box.key)
  }
  const edges = [...columns].sort((a, b) => a[0] - b[0])
  for (const [index, [x]] of edges.entries()) if (index) assert.ok(x > Math.max(...edges[index - 1][1].map(box => box.x + box.w)))
  assert.ok(Math.min(...map.nodes.map(node => node.y)) >= 0)
  // A box is wide enough for what stands under its name.
  const [short, long] = ['', '12/40 讲 · 有好多好多个该复习的知识点'].map(words => layoutOverview(shownTree(roots.slice(0, 1)), () => '数学', () => words).nodes[0])
  assert.ok(long.w > short.w && long.h > short.h)
})

// ── on the page ─────────────────────────────────────────────────────────────

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
let ui
let outDir
let storage
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-overview-'))
  await build({
    config: false,
    entry: { overview: join(root, 'tests', 'fixtures', 'ui', 'overview.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^overview\.m?js$/u.test(name))
  storage = new Map()
  globalThis.window = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }, addEventListener() {}, removeEventListener() {} }
  ui = await import(pathToFileURL(join(outDir, file)).href)
})
after(async () => {
  delete globalThis.window
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const row = ({ units, ...rest }) => ({ ...rest, subtitle: '', units: units.length, next: null, progress: { total: units.flatMap(entry => entry.lessons).length, done: 0, percent: 0, minutesLeft: 0 } })

// width, height: of the page; answers: what endpoints return, in place of the
// usual.
async function open(Screen, props, { width = 900, height = 600, answers = {}, courses = COURSES } = {}) {
  storage.clear()
  const calls = []
  const went = []
  const opened = []
  const usual = {
    'course/list': courses.map(row), 'course/map': { courses }, 'material/list': MATERIALS, 'testpaper/list': { papers: PAPERS }, 'method/list': { methods: METHODS }, 'library/filing': { materials: 0, courses: 0, calls: 0, own: [], job: null },
    'library/cut': ({ picks }) => ({ materials: picks.map(pick => ({ id: pick.keys ? `mat_cut${pick.courseId.slice(4)}` : `mat_crs${pick.courseId.slice(4)}`, title: pick.courseId })) }),
  }
  const api = { call: async (endpoint, payload) => { calls.push([endpoint, payload]); const answer = { ...usual, ...answers }[endpoint]; return typeof answer === 'function' ? answer(payload) : answer ?? null }, run: async () => null, follow: async value => value, cancel: async () => undefined }
  const value = { api, t, language: 'zh', navigate: (...to) => went.push(to), toast() {}, settings: {} }
  const view = { clientWidth: width, clientHeight: height, style: {}, offsetWidth: 0, addEventListener() {}, removeEventListener() {}, setPointerCapture() {}, querySelector: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) }
  const around = child => h(ui.AppContext.Provider, { value }, h(ui.MethodsContext.Provider, { value: { open: what => opened.push(['method', what]) } }, h(ui.PagesContext.Provider, { value: { open: what => opened.push(['page', what]), scope: null } }, child)))
  let renderer
  const draw = next => around(h(ui[Screen], next))
  await act(async () => { renderer = TestRenderer.create(draw(props), { createNodeMock: () => view }) })
  const all = test => renderer.root.findAll(test)
  const nodes = () => all(node => node.type === 'div' && /aha-overNode|aha-overRow/u.test(node.props.className ?? ''))
  const nameOf = node => textOf(node.find(part => part.props.className === 'aha-overName'))
  const node = name => nodes().find(entry => nameOf(entry) === name)
  const buttons = label => all(entry => entry.type === 'button' && textOf(entry) === label)
  return {
    renderer, calls, went, opened, all, nodes, node, nameOf, buttons, view,
    names: () => nodes().map(nameOf),
    text: () => textOf(renderer.root),
    asked: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    click: async target => act(async () => { await target.props.onClick({ stopPropagation() {}, preventDefault() {} }) }),
    press: async label => { const [button] = buttons(label); assert.ok(button, `no 「${label}」`); assert.ok(!button.props.disabled, `「${label}」 is off`); await act(async () => { await button.props.onClick({ stopPropagation() {}, preventDefault() {} }) }) },
    tick: async name => act(async () => { node(name).find(part => part.type === 'input').props.onChange() }),
    update: async next => act(async () => { renderer.update(draw(next)) }),
    close: () => act(async () => renderer.unmount()),
  }
}
const ids = new Set(COURSES.map(({ id }) => id))
const overview = (props, options) => open('Overview', { list: COURSES, ids, whole: true, subject: '', query: '', onWiden() {}, ...props }, options)

test('a click unfolds what has something in it, shows a lesson\'s card, and opens anything else', async () => {
  const map = await overview()
  assert.deepEqual(map.names(), ['数学', '函数与导数', '导数的概念', '求导法则', '微积分先修', '资料', '解题方法', '历史', '卷子', '地理', '人口与城市', '未分学科', '学电磁感应', '资料', '通用方法'])
  assert.match(textOf(map.node('数学')), /2 门课 · 3\/6 讲 · 3 个该复习/u)
  assert.match(textOf(map.node('学电磁感应')), /待回答问题/u)
  await map.click(map.node('求导法则'))
  assert.ok(map.node('复合函数求导') && map.node('和差积商'))
  await map.click(map.node('复合函数求导'))
  assert.match(map.text(), /函数与导数 · 第 2 单元 求导法则 · 第一章讲复合函数求导。正在学 · 15 分钟/u)
  assert.match(map.text(), /别的课也讲到「微积分先修」 导数再认识/u)
  await map.press('学这一讲')
  await map.press('练习')
  assert.deepEqual(map.went.splice(0), [['lesson', { courseId: MATH.id, lessonId: 'les_chain001' }], ['practice', { courseId: MATH.id, lessonId: 'les_chain001' }]])
  await map.click(map.node('求导法则'))
  assert.equal(map.node('复合函数求导'), undefined, 'folded again')
  await map.click(map.node('卷子'))
  await map.click(map.node('河南卷'))
  await map.click(map.all(entry => entry.props.className === 'aha-overGo')[0])
  await map.click(map.node('学电磁感应'))
  assert.deepEqual(map.went, [['testpaper', { paperId: 'epr_paper00001' }], ['course', { courseId: MATH.id }], ['craft', { courseId: DRAFT.id }]])
  await map.click(map.node('解题方法'))
  await map.click(map.node('分类讨论三步法'))
  await map.click(map.node('资料'))
  await map.click(map.node('必修一'))
  assert.deepEqual(map.opened, [['method', { id: 'mth_three00001', view: 'method' }], ['page', { materialId: 'mat_book00001', place: 1 }]])
  assert.deepEqual(JSON.parse(storage.get('aha-tutor:overview-folds')), { 's:history/papers': true, 's:math/methods': true, 's:math/materials': true })
  await map.press('收起')
  assert.deepEqual(JSON.parse(storage.get('aha-tutor:overview-folds')), {})
  await map.close()
})

test('the same idea in another course is gone to, whatever hides it', async () => {
  const widened = []
  const only = new Set([MORE.id])
  const map = await overview({ ids: only, whole: false, query: '导数', onWiden: () => widened.push(true) })
  assert.deepEqual(map.names(), ['数学', '微积分先修', '微分', '导数再认识'])
  await map.click(map.node('导数再认识'))
  await map.press('「函数与导数」 复合函数求导')
  assert.deepEqual(widened, [true], 'once')
  await map.update({ list: COURSES, ids, whole: true, subject: '', query: '', onWiden: () => widened.push(true) })
  assert.equal(map.node('复合函数求导').props['data-active'], true)
  assert.match(map.text(), /第 2 单元 求导法则/u)
  assert.equal(widened.length, 1)
  await map.close()
})

test('what is picked goes along to a new course or a question, or is gone over', async () => {
  const map = await overview()
  assert.match(map.text(), /勾选单元、讲或资料/u)
  await map.tick('求导法则')
  assert.match(map.text(), /已选 1 个单元其中 1 讲还没讲过，只带标题和要点/u)
  assert.equal(map.node('函数与导数').props['data-pick'], 'some')
  await map.tick('人口与城市')
  await map.click(map.node('资料'))
  await map.tick('必修一')
  assert.match(map.text(), /已选 1 门整课、1 个单元、1 份资料/u)
  await map.press('建新课')
  const picks = [{ courseId: MATH.id, keys: ['unt_rules001'] }, { courseId: GEO.id, keys: null }]
  assert.deepEqual(map.asked('library/cut'), [{ picks }])
  assert.deepEqual(map.went.pop(), ['home', { draftMaterials: ['mat_cutcalculus1', 'mat_crspeople001', 'mat_book00001'] }])
  await map.close()
  // Materials alone are ready as they are; there is nothing in them to review.
  const other = await overview()
  await other.click(other.node('资料'))
  await other.tick('必修一')
  assert.equal(other.buttons('复习这一块')[0].props.disabled, true)
  await other.press('提问')
  assert.deepEqual([other.asked('library/cut'), other.went.pop()], [[], ['assist', { draftMaterials: ['mat_book00001'] }]])
  await other.press('清空')
  await other.tick('导数的概念')
  await other.press('复习这一块')
  assert.deepEqual(other.went.pop(), ['practice', { picks: [{ courseId: MATH.id, keys: ['unt_limits01'] }] }])
  await other.close()
})

test('back on the map, what was picked and the lesson that was open are still there', async () => {
  const map = await overview()
  await map.tick('求导法则')
  await map.click(map.node('导数的概念'))
  await map.click(map.node('导数的定义'))
  const card = () => map.all(entry => entry.type === 'section' && entry.props.className === 'aha-overCard').map(entry => entry.props['aria-label'])
  assert.deepEqual(card(), ['导数的定义'])
  await map.update({ key: 'later', list: COURSES, ids, whole: true, subject: '', query: '', onWiden() {} })
  assert.equal(map.asked('course/map').length, 2, 'the page was opened anew')
  assert.equal(map.node('求导法则').props['data-pick'], 'all')
  assert.match(map.text(), /已选 1 个单元/u)
  assert.deepEqual(card(), ['导数的定义'])
  await map.close()
})

test('more than can be used at once is said, and a part that could not be taken as well', async () => {
  const courses = many(31, 1, 1)
  const map = await overview({ list: courses, ids: new Set(courses.map(({ id }) => id)) }, { courses, height: 5000 })
  for (const name of ['数学', '物理', '历史']) await map.tick(name)
  assert.match(map.text(), /一次最多用 30 份，现在有 32 份/u, 'the courses, and the material on math')
  assert.ok(map.buttons('建新课')[0].props.disabled && map.buttons('提问')[0].props.disabled && !map.buttons('复习这一块')[0].props.disabled)
  await map.close()
  const failing = await overview({}, { answers: { 'library/cut': () => { throw Object.assign(new Error('gone'), { code: 'aha-tutor/not-found' }) } } })
  await failing.tick('求导法则')
  await failing.press('建新课')
  assert.deepEqual(failing.went, [])
  assert.equal(failing.all(entry => entry.props.role === 'alert').length, 1)
  await failing.close()
})

test('a narrow page has the same as a list, with the card under its lesson', async () => {
  const list = await overview({}, { width: 300 })
  assert.equal(list.all(entry => entry.props.role === 'tree').length, 1)
  assert.equal(list.all(entry => entry.props.className === 'aha-mapView').length, 0)
  await list.click(list.node('求导法则'))
  const rows = list.nodes().map(entry => [list.nameOf(entry), entry.props['aria-level'], entry.props['aria-expanded']])
  assert.deepEqual(rows.slice(0, 6), [['数学', 1, true], ['函数与导数', 2, true], ['导数的概念', 3, false], ['求导法则', 3, true], ['复合函数求导', 4, undefined], ['和差积商', 4, undefined]])
  await list.click(list.node('复合函数求导'))
  const tree = textOf(list.all(entry => entry.props.role === 'tree')[0])
  assert.ok(tree.indexOf('讲复合函数求导。') > tree.indexOf('复合函数求导') && tree.indexOf('讲复合函数求导。') < tree.indexOf('和差积商'))
  await list.tick('复合函数求导')
  assert.match(list.text(), /已选 1 讲/u)
  await list.close()
})

test('words on the map leave what they are in; without any hit it says so', async () => {
  const map = await overview({ query: '极限' })
  assert.deepEqual(map.names(), ['数学', '函数与导数', '导数的概念', '导数的定义', '微积分先修', '微分', '数列极限'])
  assert.equal(map.node('导数的定义').props['data-hit'], true)
  await map.update({ list: COURSES, ids, whole: true, subject: '', query: '量子', onWiden() {} })
  assert.match(map.text(), /没有找到「量子」。/u)
  await map.close()
})

test('of a thousand boxes only those near the view are drawn, and a drag is no click', async () => {
  const courses = many(20, 8, 8)
  const map = await overview({ list: courses, ids: new Set(courses.map(({ id }) => id)) }, { courses })
  storage.set('aha-tutor:overview-folds', JSON.stringify(Object.fromEntries([...nodesOf(overviewTree({ courses }))].map(node => [node.key, true]))))
  await map.close()
  const folds = storage.get('aha-tutor:overview-folds')
  const clear = storage.clear
  storage.clear = () => { clear.call(storage); storage.set('aha-tutor:overview-folds', folds) }
  const all = await overview({ list: courses, ids: new Set(courses.map(({ id }) => id)) }, { courses })
  storage.clear = clear
  const drawn = all.nodes().length
  assert.ok(drawn > 5 && drawn < 80, `${drawn} of ${[...nodesOf(overviewTree({ courses }))].length}`)
  const view = all.all(entry => entry.props.className === 'aha-mapView')[0]
  const before = all.names().join()
  const kept = []
  await act(async () => {
    view.props.onPointerDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 500, clientY: 500 })
    for (let y = 480; y > -3000; y -= 40) view.props.onPointerMove({ pointerId: 1, clientX: 500, clientY: y })
    view.props.onPointerUp({ pointerId: 1 })
    view.props.onClickCapture({ stopPropagation: () => kept.push('stop'), preventDefault: () => kept.push('prevent') })
  })
  assert.notEqual(all.names().join(), before, 'others come as it moves')
  assert.deepEqual(kept, ['stop', 'prevent'])
  await new Promise(resolve => { setTimeout(resolve, 5) })
  view.props.onClickCapture({ stopPropagation: () => kept.push('again'), preventDefault() {} })
  assert.equal(kept.length, 2, 'the next click counts')
  // Seen from afar there is nothing to read in a box.
  await act(async () => { all.all(entry => entry.type === 'button' && textOf(entry) === '全貌')[0].props.onClick() })
  const far = all.all(entry => entry.type === 'div' && /aha-overNode/u.test(entry.props.className ?? ''))
  assert.ok(far.every(entry => entry.props['data-far'] && !entry.findAll(part => part.type === 'button').length))
  assert.ok(far.some(entry => entry.props['data-stage'] === 'weak') && far.some(entry => entry.props.title === '物理'))
  await all.close()
})

test('the courses page switches between cards and the map, which its filters go for too', async () => {
  const page = await open('CoursesScreen', {}, { courses: [...COURSES, OLD] })
  assert.equal(page.nodes().length, 0)
  await page.press('导图')
  assert.ok(page.node('函数与导数') && !page.node('旧课'))
  assert.equal(storage.get('aha-tutor:courses-view'), '"map"')
  await page.press('已归档')
  assert.deepEqual(page.names(), ['数学', '旧课'], 'and nothing of the library')
  assert.equal(page.node('旧课').findAll(part => part.type === 'input').length, 0, 'an archived course is only looked at')
  await page.press('全部')
  await act(async () => { page.all(entry => entry.type === 'button' && textOf(entry) === '地理1')[0].props.onClick() })
  assert.deepEqual(page.names(), ['地理', '人口与城市'])
  await page.press('列表')
  assert.equal(page.nodes().length, 0)
  await page.close()
})

// ── where it is picked up ───────────────────────────────────────────────────

const LISTED = COURSES.filter(({ status }) => status === 'ready').map(entry => ({ id: `mat_crs${entry.id.slice(4)}`, courseId: entry.id, kind: 'course', title: entry.title, emoji: entry.emoji, taught: entry.units.flatMap(({ lessons }) => lessons).filter(({ taught }) => taught).length, total: entry.units.flatMap(({ lessons }) => lessons).length, filing: entry.filing, brief: { topics: [] } }))

async function picker(selected, { cuts = [], answers = {}, ...props } = {}) {
  const state = { selected, closed: 0 }
  const given = () => ({ selected: state.selected, onChange: value => { state.selected = value }, onClose: () => { state.closed += 1 }, ...props })
  const box = await open('MaterialPicker', given(), { answers: { 'library/courses': { courses: LISTED, cuts }, 'folder/list': { folders: [] }, ...answers } })
  const draw = () => box.update(given())
  await box.click(box.all(entry => entry.props.role === 'tab')[1])
  await draw()
  const card = name => box.all(entry => entry.type === 'div' && /aha-pickCourse/u.test(entry.props.className ?? '')).find(entry => textOf(entry).includes(name))
  const ticks = name => card(name).findAll(part => part.type === 'input')
  return {
    ...box, state, card, ticks, draw,
    unfold: async name => { await box.click(card(name).find(part => part.type === 'button' && textOf(part) === '选单元')) },
    tickBox: async (name, label) => { await act(async () => { ticks(name).find(part => (part.props['aria-label'] ?? '') === label).props.onChange() }); await draw() },
    finish: async () => { await box.press('确定'); await draw() },
  }
}

test('the box for materials takes single units and lessons of a course', async () => {
  const box = await picker(['mat_book00001'])
  await box.unfold('函数与导数')
  await box.tickBox('函数与导数', '选上 导数的概念')
  await box.click(box.card('函数与导数').findAll(part => part.props.className === 'aha-pickName')[1])
  await box.tickBox('函数与导数', '复合函数求导')
  assert.match(textOf(box.card('函数与导数')), /已讲 3 \/ 4 讲 · 选了 3 讲/u)
  assert.match(box.text(), /已选 2 \/ 30 份/u, 'a course is one, however much of it')
  assert.deepEqual(box.state.selected, ['mat_book00001'], 'made a material once the learner is done')
  await box.finish()
  assert.deepEqual(box.asked('library/cut'), [{ picks: [{ courseId: MATH.id, keys: ['unt_limits01', 'les_chain001'] }] }])
  assert.deepEqual([box.state.selected, box.state.closed], [['mat_book00001', 'mat_cutcalculus1'], 1])
  await box.close()
})

test('a part picked before shows there, can be changed, made the whole course or taken off', async () => {
  const cut = { id: 'mat_cutbefore01', courseId: MATH.id, keys: ['unt_limits01'], title: '函数与导数 · 导数的概念' }
  const same = await picker([cut.id], { cuts: [cut] })
  assert.match(textOf(same.card('函数与导数')), /选了 2 讲/u)
  await same.finish()
  assert.deepEqual([same.asked('library/cut'), same.state.selected, same.state.closed], [[], [cut.id], 1], 'nothing was changed')
  await same.close()

  const more = await picker([cut.id], { cuts: [cut] })
  await more.unfold('函数与导数')
  await more.tickBox('函数与导数', '选上 求导法则')
  assert.deepEqual(more.state.selected, [cut.id, 'mat_crscalculus1'], 'all of it is the course')
  assert.match(more.text(), /已选 1 \/ 30 份/u)
  await more.finish()
  assert.deepEqual([more.asked('library/cut'), more.state.selected], [[], ['mat_crscalculus1']])
  await more.close()

  const less = await picker(['mat_crscalculus1'])
  await less.unfold('函数与导数')
  await less.tickBox('函数与导数', '选上 求导法则')
  assert.deepEqual(less.state.selected, [], 'no longer the whole course')
  await less.finish()
  assert.deepEqual([less.asked('library/cut'), less.state.selected], [[{ picks: [{ courseId: MATH.id, keys: ['unt_limits01'] }] }], ['mat_cutcalculus1']])
  await less.close()

  const none = await picker([cut.id], { cuts: [cut] })
  await none.unfold('函数与导数')
  await none.tickBox('函数与导数', '选上 导数的概念')
  await none.finish()
  assert.deepEqual([none.asked('library/cut'), none.state.selected], [[], []])
  await none.close()
})

test('a part the course has already is not added twice, and one that fails keeps the box open', async () => {
  const box = await picker([], { exclude: ['mat_cutcalculus1'] })
  await box.unfold('函数与导数')
  await box.tickBox('函数与导数', '选上 导数的概念')
  await box.finish()
  assert.deepEqual([box.state.selected, box.state.closed], [[], 1])
  await box.close()
  const failing = await picker([], { answers: { 'library/cut': () => { throw Object.assign(new Error('gone'), { code: 'aha-tutor/not-found' }) } } })
  await failing.unfold('函数与导数')
  await failing.tickBox('函数与导数', '选上 导数的概念')
  await failing.finish()
  assert.deepEqual([failing.state.selected, failing.state.closed, failing.all(entry => entry.props.role === 'alert').length], [[], 0, 1])
  assert.ok(!failing.buttons('确定')[0].props.disabled, 'to try again, or to pick something else')
  await failing.close()
  const room = await picker(['mat_book00001', 'mat_notes0001'], { max: 2 })
  assert.ok(room.ticks('函数与导数')[0].props.disabled)
  assert.equal(room.buttons('选单元').length, 0, 'there is no room for any of it')
  await room.close()
  const taught = await picker([], { taughtOnly: true })
  await taught.unfold('函数与导数')
  await taught.click(taught.card('函数与导数').findAll(part => part.props.className === 'aha-pickName')[1])
  assert.deepEqual(taught.ticks('函数与导数').map(part => Boolean(part.props.disabled)), [false, false, false, false, true], 'the lesson that is still to come')
  await taught.close()
})

test('the home page begins with what was picked, by name, and starts a course from it', async () => {
  const cut = { id: 'mat_cutbefore01', courseId: MATH.id, keys: ['unt_limits01'], title: '函数与导数 · 导数的概念' }
  let listed = 0
  const home = await open('HomeScreen', { draftMaterials: [cut.id, 'mat_book00001'] }, { answers: { 'library/courses': () => ({ courses: LISTED, cuts: listed++ ? [cut] : [] }), 'plan/get': { today: [] }, 'samples/list': [], 'course/start': { job: { id: 'job_started01' } } } })
  await act(async () => {})
  const chips = () => home.all(entry => entry.props.className === 'aha-tag' && 'data-clip' in entry.props).map(textOf)
  assert.deepEqual(chips(), ['函数与导数 · 导数的概念 ✕', '必修一 ✕'], 'the list is read again for one it did not know')
  assert.match(home.text(), /已附 2 份资料/u)
  await home.click(home.all(entry => entry.props['aria-label'] === '删除 必修一')[0])
  assert.deepEqual(chips(), ['函数与导数 · 导数的概念 ✕'])
  await home.press('开始')
  assert.deepEqual(home.asked('course/start'), [{ goal: '', materialIds: [cut.id], quick: false, web: false }])
  await home.close()
})

test('a round on what was picked goes on with the next questions, and back to the map', async () => {
  const picks = [{ courseId: MATH.id, keys: ['unt_limits01'] }]
  const question = { id: 'i1', kind: 'number', prompt: '1+1', answer: 2, conceptIds: ['cpt_rate00010'] }
  const entry = { courseId: MATH.id, courseTitle: MATH.title, lessonId: 'les_rate0001', lessonTitle: '平均变化率', conceptId: 'cpt_rate00010', conceptName: '平均变化率', item: question, source: { kind: 'practice', courseId: MATH.id, lessonId: 'les_rate0001', itemId: 'i1' } }
  const round = await open('PracticeScreen', { picks }, { answers: { 'review/session': { items: [entry], more: 3 }, 'material/books': { books: [] } } })
  assert.deepEqual(round.asked('review/session').map(({ picks: asked }) => asked), [picks])
  assert.match(round.text(), /复习这一块/u)
  assert.match(round.text(), /函数与导数 · 平均变化率/u)
  await round.press('跳过')
  assert.match(round.text(), /回到我的课程/u)
  await round.press('再来一轮（还有 3 个知识点）')
  assert.equal(round.asked('review/session').length, 2)
  await round.press('跳过')
  await round.press('回到我的课程')
  assert.deepEqual(round.went, [['courses']])
  await round.close()
  const empty = await open('PracticeScreen', { picks }, { answers: { 'review/session': { items: [], more: 0 } } })
  assert.match(empty.text(), /选中的内容里还没有能复习的题/u)
  await empty.close()
})
