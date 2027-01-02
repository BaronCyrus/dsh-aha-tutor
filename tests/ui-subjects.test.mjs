import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { cleanSubject, GENRES, SUBJECTS } from '../src/core/subjects.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { ANY, filingReport, genreGroups, inSubject, knownGroup, NONE, pendingText, sortSubjects, subjectGroups } from '../src/ui/subjects.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const inEnglish = (key, values) => format(en[key] ?? key, values)

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-library-'))
  await build({
    config: false,
    entry: { library: join(root, 'tests', 'fixtures', 'ui', 'library.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^library\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const buttons = (renderer, label) => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))
const press = (renderer, label) => act(async () => { await buttons(renderer, label)[0].props.onClick({ stopPropagation() {}, preventDefault() {} }) })
const bar = (renderer, label) => renderer.root.findAll(node => node.props.role === 'toolbar' && node.props['aria-label'] === label)[0]
const chips = (renderer, label) => (bar(renderer, label) ? bar(renderer, label).findAll(node => node.type === 'button').map(textOf) : null)
const chip = (renderer, label, name) => act(async () => { bar(renderer, label).findAll(node => node.type === 'button').find(node => textOf(node).startsWith(name)).props.onClick() })
const select = (renderer, label) => renderer.root.findAll(node => node.type === 'select' && node.props['aria-label'] === label)
const choose = (node, value) => act(async () => { await node.props.onChange({ currentTarget: { value } }) })
const titles = renderer => renderer.root.findAll(node => node.type === 'div' && node.props['data-material']).map(node => textOf(node.findByType('b')))

const material = (id, filing, extra = {}) => ({ id, title: id.slice(4), kind: 'markdown', chars: 10, ...(filing ? { filing } : {}), ...extra })
const course = (id, taught, filing, extra = {}) => ({ id: `mat_crs${id}`, courseId: `crs_${id}`, kind: 'course', title: id, emoji: '📘', taught, total: 40, filing: filing ?? null, brief: { summary: '', topics: [] }, ...extra })

// answers: what each endpoint returns (a value or a function of the payload).
async function render(Screen, answers, props = {}) {
  const calls = []
  const visited = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, payload])
      const answer = answers[endpoint]
      return typeof answer === 'function' ? answer(payload) : answer ?? null
    },
    follow: async value => value?.job?.result,
    cancel: async () => undefined,
  }
  const value = { api, t, language: 'zh', navigate: (screen, params) => visited.push([screen, params]), toast: line => toasts.push(line) }
  let renderer
  const element = () => h(bundle.AppContext.Provider, { value }, h(bundle[Screen], props))
  await act(async () => { renderer = TestRenderer.create(element()) })
  return { renderer, calls, visited, toasts, update: () => act(async () => { renderer.update(element()) }) }
}

test('subjects are listed in the app\'s order, then the learner\'s own, those without one last', () => {
  const items = [material('mat_a', { subject: '钢琴' }), material('mat_b', { subject: 'history' }), material('mat_c'), material('mat_d', { subject: 'chinese' }), material('mat_e', { subject: 'history' })]
  assert.deepEqual(subjectGroups(items), [{ key: 'chinese', count: 1 }, { key: 'history', count: 2 }, { key: '钢琴', count: 1 }, { key: NONE, count: 1 }])
  assert.deepEqual(inSubject(items, NONE).map(item => item.id), ['mat_c'])
  assert.equal(inSubject(items, ANY).length, 5)
  assert.equal(knownGroup('math', subjectGroups(items)), ANY, 'a subject nothing has any more is no filter')
  assert.deepEqual(genreGroups([material('mat_a', { genre: 'notes' }), material('mat_b', { genre: 'textbook' })]).map(({ key }) => key), ['textbook', 'notes'])
  assert.deepEqual(sortSubjects(['行测10', '行测2', 'math']), ['math', '行测2', '行测10'])
})

test('every subject and genre has a name in both languages, and typing that name means it', () => {
  for (const [texts, translate] of [[zh, t], [en, inEnglish]]) {
    for (const subject of SUBJECTS) {
      assert.ok(texts[`subject_${subject}`], subject)
      assert.equal(cleanSubject(translate(`subject_${subject}`)), subject)
    }
    for (const genre of GENRES) assert.ok(texts[`genre_${genre}`], genre)
  }
})

test('what is left to file and how it went, in a sentence', () => {
  assert.equal(t('filingPending', { what: pendingText(t, { materials: 23, courses: 5 }) }), '还有 23 份资料和 5 门课程没分学科。')
  assert.equal(t('filingPending', { what: pendingText(t, { courses: 1 }) }), '还有 1 门课程没分学科。')
  assert.equal(filingReport(t, { filed: 20, unclear: 2, left: 0 }), '分好了 20 项。2 项看不出学科，可以自己选。')
  assert.equal(filingReport(inEnglish, { filed: 1, unclear: 0, left: 3 }), 'Subjects assigned: 1. Not done: 3; press it again.')
})

const LIBRARY = [
  material('mat_选择题技巧', { subject: 'history', genre: 'method' }),
  material('mat_必修上册', { subject: 'history', genre: 'textbook' }),
  material('mat_导数', { subject: 'math', genre: 'textbook' }),
  material('mat_随手记', undefined, { folderId: 'fld_math0001' }),
]
const library = (list = LIBRARY, extra = {}) => ({ 'material/list': () => list, 'folder/list': { folders: [{ id: 'fld_math0001', name: '高三' }] }, 'library/courses': { courses: [] }, 'library/filing': { materials: 0, courses: 0, calls: 0, own: ['钢琴'], job: null }, ...extra })

test('the library shows one subject and one genre at a time, within the folder', async () => {
  const { renderer, calls } = await render('MaterialsScreen', library(LIBRARY, { 'material/search': { results: [] } }))
  assert.deepEqual(chips(renderer, '学科'), ['全部学科4', '数学1', '历史2', '未分学科1'])
  await chip(renderer, '学科', '历史')
  assert.deepEqual(titles(renderer), ['选择题技巧', '必修上册'])
  const [genres] = select(renderer, '资料类型')
  assert.deepEqual(genres.findAllByType('option').map(textOf), ['全部类型', '教材（1）', '方法技巧（1）'])
  await choose(genres, 'method')
  assert.deepEqual(titles(renderer), ['选择题技巧'])
  // The text search keeps to what is shown.
  const field = renderer.root.find(node => node.type === 'input' && node.props.type === 'search')
  await act(async () => { field.props.onChange({ currentTarget: { value: '时间' } }) })
  await act(async () => { await renderer.root.find(node => node.type === 'form' && node.props.role === 'search').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(calls.find(([endpoint]) => endpoint === 'material/search')[1], { query: '时间', subject: 'history', genre: 'method' })
  // Another folder has no history: its materials show, unfiltered.
  await act(async () => { field.props.onChange({ currentTarget: { value: '' } }) })
  await chip(renderer, '资料文件夹', '高三')
  assert.deepEqual(titles(renderer), ['随手记'])
})

test('with a subject chosen, a folder\'s course and 全部删除 take only what is shown', async () => {
  const list = [material('mat_历史一', { subject: 'history' }, { folderId: 'fld_math0001' }), material('mat_数学一', { subject: 'math' }, { folderId: 'fld_math0001' }), material('mat_散历史', { subject: 'history' }), material('mat_散数学', { subject: 'math' })]
  const removed = []
  const { renderer, calls } = await render('MaterialsScreen', library(list, { 'course/start': { job: { id: 'job_x' } }, 'material/usage': { courses: [] }, 'material/remove-many': ({ ids }) => { removed.push(...ids); return { removed: ids } } }))
  await chip(renderer, '资料文件夹', '高三')
  await chip(renderer, '学科', '历史')
  await press(renderer, '用筛出的 1 份建课')
  assert.deepEqual(calls.find(([endpoint]) => endpoint === 'course/start')[1], { goal: '用「高三 · 历史」里的资料学习', materialIds: ['mat_历史一'] })
  await chip(renderer, '资料文件夹', '未分类')
  assert.equal(buttons(renderer, '全部删除').length, 0, 'the button says what it takes')
  await press(renderer, '删除这 1 份')
  assert.match(textOf(renderer.root.find(node => node.props.role === 'dialog')), /筛出的这 1 份/u)
  await press(renderer, '确定')
  assert.deepEqual(removed, ['mat_散历史'])
})

test('a subject is changed on the material, to one of the app\'s or a new one', async () => {
  const { renderer, calls } = await render('MaterialsScreen', library())
  const [first] = select(renderer, '改学科')
  assert.equal(first.props.value, 'history')
  assert.deepEqual(first.findAllByType('option').map(textOf).slice(-2), ['钢琴', '＋ 新学科…'])
  await choose(first, 'politics')
  await choose(select(renderer, '改学科')[0], '')
  await choose(select(renderer, '改类型')[0], 'paper')
  assert.deepEqual(calls.filter(([endpoint]) => endpoint === 'material/file').map(([, payload]) => payload), [{ id: 'mat_选择题技巧', subject: 'politics' }, { id: 'mat_选择题技巧', subject: null }, { id: 'mat_选择题技巧', genre: 'paper' }])
  await choose(select(renderer, '改学科')[0], '+')
  const dialog = () => renderer.root.findAll(node => node.props.role === 'dialog')[0]
  const confirm = () => dialog().findAll(node => node.type === 'button' && textOf(node) === '确定')[0]
  assert.equal(confirm().props.disabled, true)
  await act(async () => { dialog().findByType('input').props.onChange({ currentTarget: { value: ' 行测 ' } }) })
  await act(async () => { await confirm().props.onClick() })
  assert.deepEqual(calls.filter(([endpoint]) => endpoint === 'material/file').at(-1)[1], { id: 'mat_选择题技巧', subject: ' 行测 ' })
  assert.equal(dialog(), undefined)
})

test('what nobody has filed is filed at a press, after saying what it costs', async () => {
  let state = { materials: 41, courses: 2, calls: 2, own: [], job: null }
  const { renderer, calls, toasts } = await render('MaterialsScreen', library(LIBRARY, {
    'library/filing': () => state,
    'library/file-all': () => { state = { materials: 0, courses: 0, calls: 0, own: [], job: null }; return { job: { id: 'job_x', status: 'done', result: { filed: 42, unclear: 1, left: 0 } } } },
  }))
  assert.match(textOf(renderer.root), /还有 41 份资料和 2 门课程没分学科。自动分学科大约用 2 次模型/u)
  assert.equal(calls.some(([endpoint]) => endpoint === 'library/file-all'), false, 'nothing before the press')
  await press(renderer, '自动分学科')
  await act(async () => {})
  assert.deepEqual(toasts, ['分好了 42 项。1 项看不出学科，可以自己选。'])
  assert.doesNotMatch(textOf(renderer.root), /没分学科/u)
  assert.equal(calls.filter(([endpoint]) => endpoint === 'material/list').length, 2, 'the list is read again')
})

test('one subject for everything needs no row of subjects', async () => {
  const { renderer } = await render('MaterialsScreen', library([material('mat_a', { subject: 'history', genre: 'notes' }), material('mat_b', { subject: 'history', genre: 'notes' })]))
  assert.equal(chips(renderer, '学科'), null)
})

test('the library\'s second page lists the learner\'s courses, to build on once begun', async () => {
  const { renderer, calls, visited } = await render('MaterialsScreen', library(LIBRARY, { 'library/courses': { courses: [course('methods001', 12, { subject: 'history' }), course('fresh00001', 0)] }, 'course/start': { job: { id: 'job_x' } } }))
  assert.deepEqual(renderer.root.findAll(node => node.props.role === 'tab').map(textOf), ['资料 4', '卷子 0', '我的课程 2', '解题方法 0'])
  await act(async () => { renderer.root.findAll(node => node.props.role === 'tab')[2].props.onClick() })
  assert.match(textOf(renderer.root), /已讲 12 \/ 40 讲/u)
  assert.match(textOf(renderer.root), /还没开讲，共 40 讲/u)
  assert.deepEqual(titles(renderer), [], 'the materials are on their own page')
  assert.deepEqual(['用它建课', '打开课程'].map(label => buttons(renderer, label).length), [1, 2], 'one not begun is only opened')
  await press(renderer, '用它建课')
  assert.deepEqual(calls.find(([endpoint]) => endpoint === 'course/start')[1], { goal: '接着《methods001》往下学，用上里面学过的内容', materialIds: ['mat_crsmethods001'] })
  assert.deepEqual(visited, [['craft', { jobId: 'job_x' }]])
  await choose(select(renderer, '改学科')[1], 'math')
  assert.deepEqual(calls.find(([endpoint]) => endpoint === 'course/file')[1], { courseId: 'crs_fresh00001', subject: 'math' })
})

test('the picker offers courses beside materials, counted together', async () => {
  const state = { selected: ['mat_导数'] }
  const props = { selected: state.selected, max: 2, exclude: ['mat_crsself000001'], onClose() {}, onChange: value => { props.selected = value } }
  const { renderer, update } = await render('MaterialPicker', library(LIBRARY, { 'library/courses': { courses: [course('methods001', 12, { subject: 'history' }), course('algebra001', 3, { subject: 'math' }), course('fresh00001', 0, { subject: 'math' }), course('self000001', 9)] } }), props)
  const tabs = () => renderer.root.findAll(node => node.props.role === 'tab')
  assert.deepEqual(tabs().map(textOf), ['资料 4', '我的课程 3'], 'not the course the materials are for')
  await act(async () => { tabs()[1].props.onClick() })
  const boxes = () => renderer.root.findAll(node => node.type === 'input' && node.props.type === 'checkbox')
  assert.deepEqual(boxes().map(box => Boolean(box.props.disabled)), [false, false, false], 'one not begun gives its outline')
  assert.match(textOf(renderer.root), /还没开讲，共 40 讲/u)
  await act(async () => { boxes()[0].props.onChange() })
  assert.deepEqual(props.selected, ['mat_导数', 'mat_crsmethods001'])
  await update()
  assert.match(textOf(renderer.root), /已选 2 \/ 2 份/u)
  assert.deepEqual(boxes().map(box => Boolean(box.props.disabled)), [false, true, true])
  await chip(renderer, '学科', '数学')
  assert.equal(boxes().length, 2)
})

test('where only what was taught is of use, a course not begun cannot be picked', async () => {
  const { renderer } = await render('MaterialPicker', library(LIBRARY, { 'library/courses': { courses: [course('methods001', 12), course('fresh00001', 0)] } }), { selected: [], taughtOnly: true, onChange() {}, onClose() {} })
  await act(async () => { renderer.root.findAll(node => node.props.role === 'tab')[1].props.onClick() })
  assert.deepEqual(renderer.root.findAll(node => node.type === 'input' && node.props.type === 'checkbox').map(box => Boolean(box.props.disabled)), [false, true])
  assert.match(textOf(renderer.root), /还没开讲，先学一讲才能当资料/u)
})

test('where a course makes no sense the picker offers none', async () => {
  const { renderer, calls } = await render('MaterialPicker', library(LIBRARY, { 'library/courses': { courses: [course('methods001', 12)] } }), { selected: [], onChange() {}, onClose() {}, courses: false })
  assert.equal(renderer.root.findAll(node => node.props.role === 'tab').length, 0)
  assert.equal(calls.some(([endpoint]) => endpoint === 'library/courses'), false)
})

test('the picker takes all that a subject shows', async () => {
  const props = { selected: [], onClose() {}, onChange: value => { props.selected = value } }
  const { renderer, update } = await render('MaterialPicker', library(), props)
  await chip(renderer, '学科', '历史')
  await press(renderer, '全选这 2 份')
  assert.deepEqual(props.selected, ['mat_选择题技巧', 'mat_必修上册'])
  await update()
  await press(renderer, '取消全选这些')
  assert.deepEqual(props.selected, [])
})

test('the course list goes by subject, and a subject is changed on the card without opening it', async () => {
  const row = (id, subject, extra = {}) => ({ id, title: id, subtitle: '', emoji: '📘', status: 'ready', progress: { done: 1, total: 4, percent: 25 }, next: null, archived: false, filing: subject ? { subject } : null, ...extra })
  const { renderer, calls, visited } = await render('CoursesScreen', { 'course/list': [row('crs_a', 'history'), row('crs_b', 'math'), row('crs_c'), row('crs_d', 'history', { archived: true })], 'library/filing': { materials: 0, courses: 1, calls: 1, own: [], job: null } })
  assert.deepEqual(chips(renderer, '学科'), ['全部学科3', '数学1', '历史1', '未分学科1'], 'archived ones aside')
  assert.match(textOf(renderer.root), /还有 1 门课程没分学科。/u)
  await chip(renderer, '学科', '历史')
  assert.equal(renderer.root.findAll(node => node.props.className === 'aha-card aha-courseCard').length, 1)
  const [tag] = select(renderer, '改学科')
  const stopped = []
  tag.parent.props.onClick({ stopPropagation: () => stopped.push(true) })
  assert.deepEqual([stopped, visited], [[true], []])
  await choose(tag, 'politics')
  assert.deepEqual(calls.find(([endpoint]) => endpoint === 'course/file')[1], { courseId: 'crs_a', subject: 'politics' })
})
