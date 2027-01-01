import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { mergedCourse } from '../src/core/merge.js'
import { format, zh } from '../src/ui/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-merge-'))
  await build({
    config: false,
    entry: { merge: join(root, 'tests', 'fixtures', 'ui', 'merge.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^merge\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const buttons = (scope, label) => scope.findAll(node => node.type === 'button' && textOf(node) === label)
const press = (scope, label, at = 0) => act(async () => { await buttons(scope, label)[at].props.onClick({ stopPropagation() {}, preventDefault() {} }) })
const dialog = renderer => renderer.root.findAll(node => node.props.role === 'dialog')[0]

async function render(Screen, answers, props = {}) {
  const calls = []
  const visited = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, payload])
      const answer = answers[endpoint]
      const value = typeof answer === 'function' ? await answer(payload) : answer
      if (value instanceof Error) throw value
      return value ?? null
    },
    async follow(value) { if (value?.job?.error) throw value.job.error; return value?.job?.result },
    cancel: async () => undefined,
  }
  const value = { api, t, language: 'zh', navigate: (screen, params) => visited.push([screen, params]), toast: line => toasts.push(line) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle[Screen], props))) })
  return { renderer, calls, visited, toasts, sent: name => calls.filter(([endpoint]) => endpoint === name).map(([, payload]) => payload) }
}

const row = (id, title, subject, total, units, extra = {}) => ({ id, title, subtitle: '', emoji: '📘', status: 'ready', progress: { done: 1, total, percent: 5 }, units, next: null, archived: false, filing: subject ? { subject } : null, ...extra })
const ROWS = [row('crs_method', '历史选择题技巧：错在哪', 'history', 12, 3), row('crs_qinhan', '分封制与郡县制', 'history', 6, 2), row('crs_algebra', '线性代数', 'math', 390, 10), row('crs_draft', '唐宋变革', 'history', 0, 0, { status: 'intake' }), row('crs_old', '旧课', 'history', 4, 1, { archived: true, mergedInto: { id: 'crs_new', title: '历史' } })]
const FILING = { materials: 0, courses: 0, calls: 0, own: [], job: null }

test('courses are picked, put in order, named and joined', async () => {
  const { renderer, sent, visited, toasts } = await render('CoursesScreen', { 'course/list': ROWS, 'library/filing': FILING, 'course/merge': { job: { id: 'job_x', status: 'done', result: { courseId: 'crs_new', title: '历史', courses: 2, exams: 0 } } } })
  await press(renderer.root, '合并课程')
  const boxes = () => dialog(renderer).findAll(node => node.type === 'input' && node.props.type === 'checkbox')
  const run = () => buttons(dialog(renderer), '合并成一门课')[0]
  const names = () => dialog(renderer).findAll(node => node.props.className === 'aha-mergeName').map(textOf)
  assert.match(textOf(dialog(renderer)), /随时可以拆回来。不用模型/u)
  assert.equal(boxes().length, 3, 'neither the draft nor the archived one')
  assert.equal(run().props.disabled, true)
  await act(async () => { boxes()[0].props.onChange() })
  assert.match(textOf(dialog(renderer)), /再选一门就可以合并了。/u)
  await act(async () => { boxes()[1].props.onChange() })
  assert.match(textOf(dialog(renderer)), /合起来共 18 讲，5 个单元。/u)
  const field = () => dialog(renderer).findAll(node => node.type === 'input' && node.props.maxLength === 120)[0]
  assert.equal(field().props.value, '历史', 'named by the subject they share')
  assert.deepEqual(names(), ['1. 历史选择题技巧：错在哪', '2. 分封制与郡县制'])
  await act(async () => { dialog(renderer).findAll(node => node.type === 'button' && node.props['aria-label'] === '下移')[0].props.onClick() })
  assert.deepEqual(names(), ['1. 分封制与郡县制', '2. 历史选择题技巧：错在哪'])
  await act(async () => { dialog(renderer).findAll(node => node.type === 'button' && node.props['aria-label'] === '上移')[0].props.onClick() })
  assert.deepEqual(names(), ['1. 分封制与郡县制', '2. 历史选择题技巧：错在哪'], 'the first stays first')

  // One more is too much for one course.
  await act(async () => { boxes()[2].props.onChange() })
  assert.match(textOf(dialog(renderer)), /合起来有 408 讲、15 个单元，超出了一门课的上限（最多 400 讲、60 个单元）/u)
  assert.equal(field().props.value, '分封制与郡县制等 3 门课')
  assert.equal(run().props.disabled, true)
  await act(async () => { boxes()[2].props.onChange() })
  await act(async () => { field().props.onChange({ currentTarget: { value: ' ' } }) })
  assert.equal(run().props.disabled, true, 'it needs a name')
  await act(async () => { field().props.onChange({ currentTarget: { value: ' 先秦史 ' } }) })
  await act(async () => { await run().props.onClick() })
  assert.deepEqual(sent('course/merge'), [{ courseIds: ['crs_qinhan', 'crs_method'], title: '先秦史' }])
  assert.deepEqual(visited, [['course', { courseId: 'crs_new' }]])
  assert.deepEqual(toasts, ['已经把 2 门课合成《历史》。'])
})

test('a merged course starts out with the name of the subject, of the first course, or of the whole it already was', () => {
  const [history, math] = [{ title: '分封制与郡县制：从头讲起', filing: { subject: 'history' } }, { title: '导数', filing: { subject: 'math' } }]
  const merged = { title: '文科三门', filing: { subject: null }, mergedFrom: 3 }
  assert.deepEqual([[history, history], [history, math], [merged, math], [math, merged], []].map(list => bundle.mergedName(t, list)), ['历史', '分封制与郡县制等 2 门课', '文科三门', '导数等 2 门课', ''])
})

test('a merge that fails says why and keeps what was picked', async () => {
  const { renderer, visited } = await render('CoursesScreen', { 'course/list': ROWS, 'library/filing': FILING, 'course/merge': { job: { id: 'job_x', error: Object.assign(new Error('x'), { code: 'merge-overlap' }) } } })
  await press(renderer.root, '合并课程')
  for (const at of [0, 1]) await act(async () => { dialog(renderer).findAll(node => node.type === 'input' && node.props.type === 'checkbox')[at].props.onChange() })
  await press(dialog(renderer), '合并成一门课')
  assert.match(textOf(dialog(renderer)), /一门是另一门的副本，或者已经合并在另一门里/u)
  assert.equal(dialog(renderer).findAll(node => node.props.className === 'aha-mergeName').length, 2)
  assert.deepEqual(visited, [])
  // Until the learner picks others.
  await act(async () => { dialog(renderer).findAll(node => node.type === 'input' && node.props.type === 'checkbox')[1].props.onChange() })
  assert.doesNotMatch(textOf(dialog(renderer)), /一门是另一门的副本/u)
})

test('with one course there is nothing to join; a course joined to another says to which', async () => {
  const { renderer } = await render('CoursesScreen', { 'course/list': [ROWS[0], ROWS[4]], 'library/filing': FILING })
  assert.equal(buttons(renderer.root, '合并课程').length, 0)
  await press(renderer.root, '已归档')
  assert.match(textOf(renderer.root), /已合并到《历史》/u)
})

const lesson = name => ({ id: `les_${name}`, title: `${name}讲`, summary: '', objectives: [], concepts: [], estMinutes: 15, kind: 'lesson' })
const unit = (name, ...lessons) => ({ id: `unt_${name}`, title: `${name}单元`, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${name}章`, summary: '', lessons }] })
const made = (name, units) => ({ id: `crs_${name}`, title: `${name}课`, emoji: '📘', language: 'zh-CN', status: 'ready', units, projects: [], materialIds: [] })
const MERGED = mergedCourse([made('aaaaaa', [unit('aone01', lesson('aone01')), unit('atwo02', lesson('atwo01'))]), made('bbbbbb', [unit('bone01', lesson('bone01'))])], { id: 'crs_merged1', title: '先秦史', at: '2027-01-01T00:00:00.000Z' })
const detail = (course = MERGED, more = {}) => ({ course, progress: { lessons: {} }, mistakes: [], intake: null, proposal: null, jobs: {}, ready: { boards: [], practice: [], sheets: [], cards: { units: {}, old: 0, review: 0, decks: 0 } }, ...more })

test('a merged course says what it was made of, where each unit came from, and can be split again', async () => {
  const { renderer, sent, visited, toasts } = await render('CourseScreen', { 'course/get': detail(), 'exam/for-course': { exams: [] }, 'library/filing': FILING, 'course/split': { courses: [{ id: 'crs_aaaaaa' }, { id: 'crs_bbbbbb' }] } }, { courseId: 'crs_merged1' })
  assert.match(textOf(renderer.root), /这门课由 2 门课合成：「aaaaaa课」、「bbbbbb课」。/u)
  assert.deepEqual(renderer.root.findAll(node => node.props.className === 'aha-unitPart').map(textOf), ['📘 来自《aaaaaa课》', '📘 来自《bbbbbb课》'], 'once above the units of a course')
  await press(renderer.root, '让老师整理')
  assert.deepEqual([visited[0][0], visited[0][1].courseId, visited[0][1].edit, visited[0][1].tidy], ['craft', 'crs_merged1', true, true])
  await press(renderer.root, '拆回原来的课')
  assert.match(textOf(dialog(renderer)), /拆回原来的 2 门课吗？.*合并以后新学的进度不会带回去/u)
  await press(dialog(renderer), '确定')
  assert.deepEqual(sent('course/split'), [{ courseId: 'crs_merged1' }])
  assert.deepEqual([toasts, visited.at(-1)[0]], [['已经拆回 2 门课。'], 'courses'])
})

test('once split, or joined with others itself, a merged course offers neither', async () => {
  const { renderer, calls } = await render('CourseScreen', { 'course/get': detail({ ...MERGED, archived: true }), 'exam/for-course': { exams: [] }, 'library/filing': FILING, 'material/usage': { courses: [] } }, { courseId: 'crs_merged1' })
  await press(renderer.root, '⋯')
  assert.equal(buttons(renderer.root, '拆回原来的课').length, 0)
  await press(renderer.root, '删除课程')
  assert.ok(calls.some(([endpoint]) => endpoint === 'material/usage'))
  assert.doesNotMatch(textOf(dialog(renderer)), /它是合并来的/u)
})

test('an ordinary course has none of that', async () => {
  const { renderer } = await render('CourseScreen', { 'course/get': detail(made('aaaaaa', [unit('aone01', lesson('aone01'))])), 'exam/for-course': { exams: [] }, 'library/filing': FILING }, { courseId: 'crs_aaaaaa' })
  assert.equal(renderer.root.findAll(node => node.props.className === 'aha-unitPart').length, 0)
  assert.equal(buttons(renderer.root, '让老师整理').length, 0)
})

test('让老师整理 runs at once when asked for, and shows the new order and why a lesson goes', async () => {
  let proposal = null
  const tidied = { instruction: '', tidy: { dropped: [{ title: 'aone01讲', unit: 'aone01单元', same: 'bone01讲', sameUnit: 'bone01单元' }], why: '先讲郡县制，再讲分封制。' }, blueprint: { title: MERGED.title, units: [MERGED.units[2], { ...MERGED.units[1], title: '宗法制' }] } }
  const { renderer, sent } = await render('CraftScreen', { 'course/get': () => detail(MERGED, { proposal }), 'course/toc': { materials: [] }, 'course/tidy': () => { proposal = tidied; return { job: { id: 'job_x', status: 'done', result: {} } } } }, { courseId: 'crs_merged1', edit: true, tidy: true, token: 'once1' })
  assert.deepEqual(sent('course/tidy'), [{ courseId: 'crs_merged1' }])
  const shown = textOf(renderer.root.find(node => node.props.className === 'aha-card aha-proposal'))
  assert.match(shown, /先讲郡县制，再讲分封制。/u)
  assert.match(shown, /调整单元的新顺序：1\. bone01单元、2\. 宗法制/u)
  assert.match(shown, /单元「atwo02单元」 → 宗法制/u)
  assert.match(shown, /删除 · 1 讲aone01讲第 1 单元 · aone01单元 · 和《bone01讲》讲的是同一个内容/u)
  assert.deepEqual(renderer.root.findAll(node => node.props.className === 'aha-unitPart').map(textOf), ['📘 来自《aaaaaa课》', '📘 来自《bbbbbb课》'])
})

test('a change still waiting for the learner is not written over by another look', async () => {
  const waiting = { instruction: '加一讲', blueprint: { title: MERGED.title, units: MERGED.units } }
  const { sent } = await render('CraftScreen', { 'course/get': detail(MERGED, { proposal: waiting }), 'course/toc': { materials: [] } }, { courseId: 'crs_merged1', edit: true, tidy: true, token: 'once2' })
  assert.deepEqual(sent('course/tidy'), [])
})
