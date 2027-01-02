import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'
import { examName, markFor, pointGroups, pointTags, whatFor } from '../src/ui/upgrade.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// 按新目标升级 on the screen (GitHub issue #11).

const root = fileURLToPath(new URL('..', import.meta.url))

let bundle
let outDir
before(async () => {
  // A question listens for keys.
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-upgrade-'))
  await build({
    config: false,
    entry: { upgrade: join(root, 'tests', 'fixtures', 'ui', 'upgrade.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^upgrade\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => {
  delete globalThis.window
  return rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const byClass = (scope, name) => scope.findAll(node => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(name))
const buttons = (scope, label) => scope.findAll(node => node.type === 'button' && textOf(node) === label)
const press = (scope, label) => act(async () => { await buttons(scope, label)[0].props.onClick({ stopPropagation() {}, preventDefault() {} }) })
// The same for what sets off work that does not end while the test looks on.
const begin = (scope, label) => act(async () => { void buttons(scope, label)[0].props.onClick({ stopPropagation() {}, preventDefault() {} }) })
const dialog = scope => scope.findAll(node => node.props.role === 'dialog')[0]

async function render(Screen, props, { answers = {}, words = zh } = {}) {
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
    async follow(value) { if (value?.job?.error) throw value.job.error; if (value?.job?.status === 'running') return new Promise(() => undefined); return value?.job?.result },
    cancel: async () => undefined,
  }
  const t = (key, values) => format(words[key] ?? key, values)
  const value = { api, t, language: words === zh ? 'zh' : 'en', navigate: (screen, params) => visited.push([screen, params]), toast: line => toasts.push(line) }
  let renderer
  // The form puts the cursor into its first field.
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle[Screen], props)), { createNodeMock: element => (element.type === 'textarea' ? { focus() {} } : null) }) })
  return { renderer, root: renderer.root, calls, visited, toasts, text: () => textOf(renderer.root), sent: name => calls.filter(([endpoint]) => endpoint === name).map(([, payload]) => payload) }
}

const lesson = (name, title) => ({ id: `les_${name}`, title, summary: '', objectives: [], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 30, kind: 'lesson' })
const unit = (name, title, ...lessons) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${title}章`, summary: '', lessons }] })
const [JIXIAN, DAOSHU, JIFEN] = [lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('jifen1', '定积分')]
const COURSE = { id: 'crs_gaoshu', title: '高数', emoji: '📐', language: 'zh-CN', goal: '期末及格', status: 'ready', projects: [], materialIds: [], settings: { weeklyMinutes: 180, deadline: '2099-01-20' }, units: [unit('weifen', '微分学', JIXIAN, DAOSHU), unit('jifenx', '积分学', JIFEN)] }
const PROGRESS = { lessons: { les_jixian: { status: 'done' }, les_daoshu: { status: 'done' } }, concepts: {} }
const point = (id, title, state, more = {}) => ({ id, title, needs: `会${title}`, weight: 2, lessons: [], reach: 'enough', web: [], sources: [], mark: null, result: null, state, deeper: false, ...more })
const QUESTION = { id: 'q1', point: 'pt4', kind: 'choice', prompt: '哪个对？', options: [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }], answer: 'a', hints: [], explanation: '因为。' }
const UPGRADE = {
  goal: '考研数学一，120 分以上', deadline: '2027-12-25', weeklyMinutes: 300, exam: { title: '考研' }, beyond: '线性代数', materials: [], answered: 0,
  research: { sources: [{ url: 'https://chsi.cn/a', title: '大纲', snippet: '', read: true }, { url: 'javascript:alert(1)', title: '坏链接', snippet: '' }] },
  points: [
    point('pt1', '极限', 'known', { lessons: ['les_jixian'], web: [1] }),
    point('pt2', '导数的证明', 'shaky', { lessons: ['les_daoshu'], deeper: true, weight: 3, web: [1, 2] }),
    point('pt3', '定积分', 'ahead', { lessons: ['les_jifen1'] }),
    point('pt4', '级数', 'new', { weight: 1 }),
  ],
  questions: [QUESTION],
}
const PLAN = {
  at: 'T', deeper: { les_zhengm: 'les_daoshu' }, learned: { lessons: ['les_jixian', 'les_daoshu'], weak: ['导数'] },
  blueprint: { title: '高数（考研）', summary: '给考研的人', units: [unit('weifen', '微分学', JIXIAN, DAOSHU, lesson('zhengm', '导数的证明题')), unit('jishux', '级数', lesson('jishu1', '正项级数'))] },
  upgrade: { goal: UPGRADE.goal, deadline: '2099-12-25', weeklyMinutes: 300, exam: UPGRADE.exam, beyond: UPGRADE.beyond, sources: UPGRADE.research.sources, points: [
    { ...UPGRADE.points[0], seen: [] },
    { ...UPGRADE.points[1], seen: ['les_zhengm'] },
    { ...UPGRADE.points[2], seen: [] },
    { ...UPGRADE.points[3], seen: ['les_jishu1'] },
  ] },
}
const detail = (more = {}) => ({ course: COURSE, progress: PROGRESS, mistakes: [], intake: null, proposal: null, jobs: {}, ready: { boards: [], practice: [], sheets: [], cards: { units: {}, old: 0, review: 0, decks: 0 } }, ...more })
const input = (scope, type) => scope.findAll(node => node.type === 'input' && node.props.type === type)[0]
const change = (node, value) => act(async () => { node.props.onChange({ currentTarget: value }) })

// ── without a page ──────────────────────────────────────────────────────────

const t = (key, values) => format(zh[key] ?? key, values)

test('a press changes what the record says, or takes the learner\'s own word back', () => {
  assert.equal(markFor({ state: 'new' }, 'known'), 'known')
  assert.equal(markFor({ state: 'new' }, 'learn'), null, 'it says so already')
  assert.equal(markFor({ state: 'known', mark: 'known' }, 'learn'), null)
  assert.equal(markFor({ state: 'known' }, 'learn'), 'learn')
  assert.equal(markFor({ state: 'deeper', mark: 'learn' }, 'known'), null)
  assert.equal(markFor({ state: 'known', mark: 'known' }, 'known'), 'known')
})

test('a point is tagged with how it stands, what it lacks besides and how much it weighs', () => {
  const tags = entry => pointTags(t, entry).map(tag => tag.text)
  assert.deepEqual(tags(point('a', 'x', 'shaky', { deeper: true, weight: 3 })), ['没学稳', '不够深', '重点'])
  assert.deepEqual(tags(point('a', 'x', 'deeper', { deeper: true })), ['不够深'])
  assert.deepEqual(tags(point('a', 'x', 'known', { by: 'test' })), ['摸底题答对了'])
  assert.deepEqual(tags(point('a', 'x', 'deeper', { deeper: true, by: 'learner' })), ['不够深'])
  assert.deepEqual(pointGroups(UPGRADE.points).map(({ group, points }) => [group, points.length]), [['short', 1], ['open', 2], ['known', 1]])
})

test('what is done about a point: a lesson, a review, nothing, or nothing yet', () => {
  const said = (entry, left) => { const { text, lessons, missing } = whatFor(t, entry, { course: COURSE, outline: PLAN.blueprint, left }); return [text, lessons, missing] }
  assert.deepEqual(said({ ...UPGRADE.points[0], seen: [] }), ['不用重学', [], false])
  assert.deepEqual(said({ ...UPGRADE.points[1], seen: ['les_zhengm'] }), ['《导数》讲过，还没学稳：先复习', ['导数的证明题'], false])
  assert.deepEqual(said(point('a', '导数', 'shaky', { lessons: ['les_daoshu'], seen: [] })), ['《导数》讲过，还没学稳：先复习', [], false])
  assert.deepEqual(said(point('a', '极限', 'unsure', { lessons: ['les_jixian'], seen: [] })), ['《极限》讲过，还没考过你：先做几道练习', [], false])
  assert.deepEqual(said({ ...UPGRADE.points[3], seen: [] }), ['', [], true])
  assert.deepEqual(said({ ...UPGRADE.points[3], seen: ['les_jishu1'] }, ['pt4']), ['时间不够，这一版没排', [], true])
})

test('an exam is called after the goal', () => {
  assert.equal(examName('考研数学一，目标 120 分以上'), '考研数学一')
  assert.equal(examName('  IELTS 7.5 in May. Writing first'), 'IELTS 7.5 in May. Writin')
  assert.equal(examName(''), '')
})

// ── the goal ────────────────────────────────────────────────────────────────

test('the goal is written down with its day, and sets the comparison off', async () => {
  let state = detail()
  const { root: shown, sent, text, calls } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': () => state, 'course/upgrade': () => { state = detail({ upgrade: UPGRADE }); return { job: { id: 'job_a', status: 'done', result: {} } } } } })
  assert.match(text(), /目标变高了，不用从头再学/u)
  assert.match(text(), /这门课原来的目标：期末及格/u)
  const field = shown.findByType('textarea')
  const go = () => buttons(shown, '开始对照')[0]
  assert.equal(go().props.disabled, true)
  assert.equal(input(shown, 'date').props.value, '2099-01-20', 'the course\'s own day to begin with')
  await change(field, { value: '考研数学一，120 分以上' })
  assert.equal(go().props.disabled, false)
  await change(input(shown, 'date'), { value: '2027-12-25' })
  await change(shown.findByType('select'), { value: '300' })
  await change(input(shown, 'checkbox'), { checked: true })
  const exam = byClass(shown, 'aha-upExam')[0]
  assert.equal(exam.props.value, '考研数学一')
  await change(exam, { value: '考研' })
  await act(async () => { await shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(sent('course/upgrade'), [{ courseId: 'crs_gaoshu', goal: '考研数学一，120 分以上', deadline: '2027-12-25', weeklyMinutes: 300, exam: { title: '考研' }, materialIds: [], web: true }])
  assert.match(text(), /新目标有 4 条要求/u, 'and the comparison is what shows next')
  assert.equal(calls.filter(([endpoint]) => endpoint === 'course/get').length, 2)
})

test('without a day there is no exam to add, and the search can be switched off', async () => {
  const { root: shown, sent } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: { ...COURSE, settings: {} } }), 'course/upgrade': { job: { status: 'running' } } } })
  assert.equal(input(shown, 'checkbox'), undefined)
  await press(shown, '🌐 联网查资料')
  await change(shown.findByType('textarea'), { value: '考研' })
  await act(async () => { shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(sent('course/upgrade'), [{ courseId: 'crs_gaoshu', goal: '考研', deadline: null, weeklyMinutes: 180, materialIds: [], web: false }])
  const over = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: { ...COURSE, settings: { deadline: '2020-01-20' } } }) } })
  assert.equal(input(over.root, 'date').props.value, '', 'a day that is over is no day to be done by')
  // Nor is there one when the day is taken out again.
  const cleared = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail(), 'course/upgrade': { job: { status: 'running' } } } })
  await change(cleared.root.findByType('textarea'), { value: '考研' })
  await change(input(cleared.root, 'checkbox'), { checked: true })
  await change(input(cleared.root, 'date'), { value: '' })
  await act(async () => { cleared.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual([cleared.sent('course/upgrade')[0].deadline, 'exam' in cleared.sent('course/upgrade')[0]], [null, false])
})

test('work that is done shows once what came of it is there, and not what was there before', async () => {
  let asked = 0
  const { root: shown, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': () => { asked += 1; return asked === 1 ? detail() : new Promise(() => undefined) }, 'course/upgrade': { job: { id: 'job_a', status: 'done', result: {} } } } })
  await change(shown.findByType('textarea'), { value: '考研' })
  await act(async () => { shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.equal(asked, 2)
  assert.equal(shown.findAllByType('form').length, 0)
  assert.match(text(), new RegExp(zh.loading, 'u'))
})

test('a comparison that fails leaves what was written down', async () => {
  const { root: shown, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail(), 'course/upgrade': { job: { status: 'failed', error: Object.assign(new Error('x'), { code: 'llm-quota' }) } } } })
  await change(shown.findByType('textarea'), { value: '考研' })
  await change(input(shown, 'date'), { value: '2027-12-25' })
  await act(async () => { await shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.equal(shown.findByType('textarea').props.value, '考研')
  assert.equal(input(shown, 'date').props.value, '2027-12-25')
  assert.match(text(), new RegExp(zh['err_llm-quota'].slice(0, 6), 'u'))
})

// ── the comparison ──────────────────────────────────────────────────────────

const rows = scope => byClass(scope, 'aha-upPoint').map(textOf)

test('the comparison shows what there is to do first, where each thing is from, and what it is judged by', async () => {
  const { root: shown, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }) } })
  assert.match(text(), /新的目标：考研数学一，120 分以上/u)
  assert.match(text(), /已经掌握 1 · 学过还不够 1 · 还没学 2/u)
  assert.match(text(), /新目标还要求：线性代数。这门课不含这些/u)
  assert.match(text(), /参考了 2 个网上来源/u)
  assert.deepEqual(byClass(shown, 'aha-upGroup').map(group => [group.props['data-group'], group.type]), [['short', 'section'], ['open', 'section'], ['known', 'details']], 'what is known is folded away')
  assert.deepEqual(rows(shown), [
    '导数的证明没学稳不够深重点会导数的证明《导数》来源 [1]会了要学',
    '定积分课里还没讲到会定积分《定积分》老师的了解会了要学',
    '级数课里没有会级数老师的了解会了要学',
    '极限掌握了会极限《极限》来源 [1]会了要学',
  ])
  const links = byClass(shown, 'aha-upTable')[0].findAllByType('a')
  assert.deepEqual(links.map(link => [link.props.href, link.props.rel]), [['https://chsi.cn/a', 'noopener noreferrer'], ['https://chsi.cn/a', 'noopener noreferrer']], 'only web pages are links')
})

test('formulas in what a goal demands are typeset', async () => {
  const points = UPGRADE.points.map(entry => (entry.id === 'pt4' ? { ...entry, needs: '会求 $0/0$ 型极限' } : entry))
  const { root: shown } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: { ...UPGRADE, points } }) } })
  const row = byClass(shown, 'aha-upPoint').find(entry => textOf(entry).startsWith('级数'))
  assert.doesNotMatch(textOf(row), /\$/u)
  assert.equal(row.findAll(node => /katex/u.test(node.props.dangerouslySetInnerHTML?.__html ?? '')).length, 1)
})

test('the learner corrects a row at once', async () => {
  const known = { ...UPGRADE, points: UPGRADE.points.map(entry => (entry.id === 'pt4' ? { ...entry, state: 'known', by: 'learner', mark: 'known' } : entry)), questions: [] }
  const { root: shown, sent, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }), 'course/upgrade-mark': { upgrade: known } } })
  const row = byClass(shown, 'aha-upPoint').find(entry => textOf(entry).startsWith('级数'))
  const [know, learn] = row.findAllByType('button')
  assert.deepEqual([know.props['aria-pressed'], learn.props['aria-pressed']], [false, true])
  await act(async () => { await know.props.onClick() })
  assert.deepEqual(sent('course/upgrade-mark'), [{ courseId: 'crs_gaoshu', marks: { pt4: 'known' } }])
  assert.match(text(), /已经掌握 2 · 学过还不够 1 · 还没学 1/u)
  assert.match(text(), /级数你说会了/u)
})

test('the questions are answered one after another, and passing one over says that it cannot be done', async () => {
  const two = { ...UPGRADE, questions: [QUESTION, { ...QUESTION, id: 'q2', point: 'pt3', prompt: '第二题？' }] }
  const rest = { ...UPGRADE, questions: [], answered: 2 }
  const { root: shown, sent, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: two }), 'course/upgrade-answer': { upgrade: rest } } })
  assert.match(text(), /有 2 处，从学习记录里看不准做几道题就知道了。答案只用来定方案，不算掌握度，也不进错题本/u)
  await press(shown, '做 2 道摸底题')
  assert.match(text(), /摸底题 1\/2 · 级数/u)
  await act(async () => { byClass(shown, 'aha-option')[1].props.onClick() })
  await press(shown, '有点犹豫')
  await press(shown, '提交')
  assert.deepEqual(sent('course/upgrade-answer'), [{ courseId: 'crs_gaoshu', questionId: 'q1', response: 'b', guessed: false }])
  assert.match(text(), /因为。/u, 'what is right is told')
  await press(shown, '继续')
  assert.match(text(), /摸底题 2\/2 · 定积分/u)
  await press(shown, '不会')
  assert.deepEqual(sent('course/upgrade-answer')[1], { courseId: 'crs_gaoshu', questionId: 'q2', passed: true })
  assert.match(text(), /新目标有 4 条要求/u, 'back at the comparison')
  assert.equal(buttons(shown, '做 2 道摸底题').length, 0)
})

test('an answer that could not be kept is kept before going on', async () => {
  let fails = true
  const { root: shown, sent, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }), 'course/upgrade-answer': () => (fails ? Object.assign(new Error('x'), { code: 'connection' }) : { upgrade: { ...UPGRADE, questions: [] } }) } })
  await press(shown, '做 1 道摸底题')
  await act(async () => { byClass(shown, 'aha-option')[0].props.onClick() })
  await press(shown, '猜的')
  await press(shown, '提交')
  assert.match(text(), /连不上 DSH/u)
  await press(shown, '看结果')
  assert.match(text(), /摸底题 1\/1/u, 'not gone on with the answer lost')
  fails = false
  await press(shown, '看结果')
  assert.ok(sent('course/upgrade-answer').every(payload => payload.response === 'a' && payload.guessed === true && !payload.passed))
  assert.match(text(), /新目标有 4 条要求/u)
})

test('the questions can be skipped, and where all is known there is nothing to plan', async () => {
  const { root: shown } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }) } })
  assert.equal(buttons(shown, '出升级方案')[0].props['data-kind'], undefined)
  await press(shown, '跳过')
  assert.equal(byClass(shown, 'aha-upAsk').length, 0)
  assert.equal(buttons(shown, '出升级方案')[0].props['data-kind'], 'primary')
  const known = { ...UPGRADE, questions: [], points: UPGRADE.points.map(entry => ({ ...entry, state: 'known', deeper: false })) }
  const all = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: known }) } })
  assert.match(all.text(), /新目标要求的你都会了，没有要补的/u)
  assert.equal(buttons(all.root, '出升级方案')[0].props.disabled, true)
})

test('the goal can be changed from there, and the upgrade given up', async () => {
  const { root: shown, sent, visited } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: { ...UPGRADE, materials: [{ id: 'mat_dagang1', title: '大纲' }] } }), 'course/upgrade-drop': { ok: true }, 'course/upgrade': { job: { status: 'running' } } } })
  await press(shown, '改目标')
  assert.equal(shown.findByType('textarea').props.value, UPGRADE.goal)
  await act(async () => { shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(sent('course/upgrade')[0], { courseId: 'crs_gaoshu', goal: UPGRADE.goal, deadline: '2027-12-25', weeklyMinutes: 300, exam: { title: '考研' }, materialIds: ['mat_dagang1'], web: true })
  const other = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }), 'course/upgrade-drop': { ok: true } } })
  await press(other.root, '改目标')
  await press(other.root, '取消')
  await press(other.root, '放弃升级')
  assert.match(textOf(dialog(other.root)), /课程不受影响/u)
  await press(dialog(other.root), '确定')
  assert.equal(other.sent('course/upgrade-drop').length, 1)
  assert.deepEqual(other.visited, [['course', { courseId: 'crs_gaoshu' }]])
  assert.deepEqual(visited, [])
})

// ── the plan ────────────────────────────────────────────────────────────────

test('the plan says what is done about each demand, then what changes in the outline', async () => {
  const { root: shown, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }) } })
  assert.deepEqual(rows(shown), [
    '导数的证明没学稳不够深重点来源 [1]《导数》讲过，还没学稳：先复习→ 《导数的证明题》',
    '定积分课里还没讲到老师的了解这一版还没安排到。可以再出一版，或者升级后在大纲里自己加。',
    '级数课里没有老师的了解→ 《正项级数》',
    '极限掌握了来源 [1]不用重学',
  ])
  assert.deepEqual(byClass(shown, 'aha-diffGroup').map(group => textOf(group.findByType('b'))), ['课程和单元', '接着学过的往深里讲 · 1 讲', '新增 · 1 讲', '新目标用不上，去掉 · 1 讲'])
  assert.match(text(), /学过的 2 讲原样保留/u)
  assert.match(text(), /应用后还要学 2 讲，约 1 小时，按每周 300 分钟约 1 周学完 · 截止日期 2099-12-25/u)
  assert.match(text(), /升级后，2099-12-25 的「考研」会加进学习计划/u)
  assert.equal(buttons(shown, '应用修改').length, 0)
  assert.equal(buttons(shown, '只留最要紧的').length, 0, 'there is time enough')
})

test('applied to the course it leads back there', async () => {
  const { root: shown, sent, visited, toasts } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }), 'course/proposal-apply': { course: COURSE } } })
  await press(shown, '在原课上升级')
  assert.deepEqual(sent('course/proposal-apply'), [{ courseId: 'crs_gaoshu' }])
  assert.deepEqual(visited, [['course', { courseId: 'crs_gaoshu' }]])
  assert.deepEqual(toasts, ['已经升级。学过的讲和学习记录都留着。'])
  const failing = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ proposal: PLAN }), 'course/proposal-apply': Object.assign(new Error('x'), { code: 'no-proposal' }) } })
  await press(failing.root, '在原课上升级')
  assert.deepEqual(failing.visited, [])
  assert.match(failing.text(), /没有待确认的修改/u)
  assert.equal(buttons(failing.root, '改对照表').length, 0, 'there is no comparison to go back to')
})

test('a 进阶版 gets a name, and the old course is archived unless the learner keeps it', async () => {
  const answers = { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }), 'course/derive': { job: { status: 'done', result: { courseId: 'crs_newone', title: '考研高数' } } } }
  const { root: shown, sent, visited, toasts } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers })
  await press(shown, '另开一门进阶版')
  const name = () => dialog(shown).findAll(node => node.type === 'input' && node.props.type !== 'checkbox')[0]
  assert.equal(name().props.value, '高数（考研）')
  assert.match(textOf(dialog(shown)), /原课的内容和记录不动，以后两门各记各的/u)
  assert.match(textOf(dialog(shown)), /考试会改成关联进阶版/u)
  await change(dialog(shown).findAll(node => node.props.type === 'checkbox')[0], { checked: false })
  assert.match(textOf(dialog(shown)), /复习和学习计划只排进阶版，同一个知识点不会复习两遍/u)
  await change(name(), { value: ' 考研高数 ' })
  await press(dialog(shown), '建进阶版')
  assert.deepEqual(sent('course/derive'), [{ courseId: 'crs_gaoshu', title: '考研高数', archive: false }])
  assert.deepEqual(visited, [['course', { courseId: 'crs_newone' }]])
  assert.deepEqual(toasts, ['《考研高数》建好了，接着学吧。'])
  const same = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { ...answers, 'course/get': detail({ proposal: { ...PLAN, blueprint: { ...PLAN.blueprint, title: '高数' } } }) } })
  await press(same.root, '另开一门进阶版')
  assert.equal(dialog(same.root).findAll(node => node.type === 'input')[0].props.value, '高数（进阶版）', 'two courses are not called the same')
})

test('with too little time a shorter plan is offered, and what that leaves out is said', async () => {
  const late = { ...PLAN, upgrade: { ...PLAN.upgrade, deadline: '2099-12-25', weeklyMinutes: 30 }, blueprint: { ...PLAN.blueprint, units: [...PLAN.blueprint.units, unit('xuduox', '许多', ...Array.from({ length: 8 }, (_, index) => lesson(`xuduo${index}`, `许多${index}`)))] } }
  const soon = new Date(Date.now() + 2 * 86_400_000)
  late.upgrade.deadline = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`
  const { root: shown, sent, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: late }), 'course/upgrade-plan': { job: { status: 'running' } } } })
  assert.match(text(), /会晚于截止日期/u)
  await begin(shown, '只留最要紧的')
  assert.deepEqual(sent('course/upgrade-plan'), [{ courseId: 'crs_gaoshu', fit: true }])
  assert.match(text(), /正在安排要补的内容/u)
  const fitted = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: { ...PLAN, upgrade: { ...PLAN.upgrade, fit: true, left: ['pt4'] } } }), 'course/upgrade-plan': { job: { status: 'running' } } } })
  assert.match(fitted.text(), /时间不够，这一版没排：级数。/u)
  await begin(fitted.root, '还是全排进去')
  assert.deepEqual(fitted.sent('course/upgrade-plan'), [{ courseId: 'crs_gaoshu' }])
})

test('from the plan one can go back to the comparison and forth again', async () => {
  const { root: shown, text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }) } })
  await press(shown, '改对照表')
  assert.match(text(), /老师按你的学习记录判断的/u)
  await press(shown, '回到方案')
  assert.match(text(), /^.*升级方案/u)
  assert.equal(buttons(shown, '在原课上升级').length, 1)
})

test('work that was under way when the page was left is followed', async () => {
  const { text } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ jobs: { blueprint: { id: 'job_a', kind: 'upgrade/plan', status: 'running', progress: { done: 3, total: 0, label: 'blueprint' } } } }) } })
  assert.match(text(), /正在安排要补的内容/u)
})

test('another change that waits, an archived course and a draft are not upgraded', async () => {
  const waiting = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ proposal: { instruction: 'x', blueprint: PLAN.blueprint } }) } })
  assert.match(waiting.text(), /大纲里还有一份修改建议在等你决定/u)
  await press(waiting.root, '编辑课程大纲')
  assert.deepEqual(waiting.visited, [['craft', { courseId: 'crs_gaoshu', edit: true }]])
  const archived = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: { ...COURSE, archived: true } }) } })
  assert.match(archived.text(), /只有已经开课、没有归档的课才能升级/u)
  assert.equal(archived.root.findAllByType('form').length, 0)
})

// ── where it begins and where it leads back ─────────────────────────────────

const more = async scope => press(scope, '⋯')

test('a course offers the upgrade in its menu, and says when one is under way', async () => {
  const { root: shown, visited } = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail(), 'exam/for-course': { exams: [] } } })
  await more(shown)
  await press(shown, '按新目标升级')
  assert.deepEqual(visited, [['upgrade', { courseId: 'crs_gaoshu' }]])
  const going = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }), 'exam/for-course': { exams: [] } } })
  assert.match(going.text(), /正在按新目标升级：考研数学一，120 分以上对照结果出来了/u)
  await press(going.root, '接着看')
  assert.deepEqual(going.visited, [['upgrade', { courseId: 'crs_gaoshu' }]])
  const planned = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }), 'exam/for-course': { exams: [] } } })
  assert.match(planned.text(), /方案出好了，等你决定/u)
  const archived = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: { ...COURSE, archived: true } }), 'exam/for-course': { exams: [] } } })
  await more(archived.root)
  assert.equal(buttons(archived.root, '按新目标升级').length, 0)
})

test('once all of it is learned the next step is a new goal as well', async () => {
  const done = { lessons: { ...PROGRESS.lessons, les_jifen1: { status: 'done' } }, concepts: {} }
  const { root: shown, text, visited } = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ progress: done }), 'exam/for-course': { exams: [] } } })
  assert.match(text(), /这门课都学完了，做一次单元测验检验一下吧想学得更深，或者目标变了？/u)
  await press(shown, '按新目标升级')
  assert.deepEqual(visited, [['upgrade', { courseId: 'crs_gaoshu' }]])
  const learning = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail(), 'exam/for-course': { exams: [] } } })
  assert.doesNotMatch(learning.text(), /想学得更深，或者目标变了/u)
})

test('an upgrade is taken back from the menu, after a word on what that means', async () => {
  const upgraded = { ...COURSE, upgraded: { goal: 'x', was: 'y', undo: true } }
  const { root: shown, sent, toasts } = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: upgraded }), 'exam/for-course': { exams: [] }, 'course/upgrade-undo': { course: COURSE } } })
  await more(shown)
  await press(shown, '退回升级前')
  assert.match(textOf(dialog(shown)), /升级后已经开始学的讲会留下，学习记录都不变/u)
  await press(dialog(shown), '确定')
  assert.deepEqual(sent('course/upgrade-undo'), [{ courseId: 'crs_gaoshu' }])
  assert.deepEqual(toasts, ['已经退回升级前的大纲。'])
  const plain = await render('CourseScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail(), 'exam/for-course': { exams: [] } } })
  await more(plain.root)
  assert.deepEqual([buttons(plain.root, '退回升级前').length, buttons(plain.root, '回到原课').length], [0, 0])
})

test('a 进阶版 names the course it is from and leads back to it', async () => {
  const advanced = { ...COURSE, id: 'crs_newone', title: '考研高数', origin: { kind: 'advanced', from: { id: 'crs_gaoshu', title: '高数' }, exams: [] } }
  const { root: shown, sent, visited, toasts } = await render('CourseScreen', { courseId: 'crs_newone' }, { answers: { 'course/get': detail({ course: advanced }), 'exam/for-course': { exams: [] }, 'course/go-back': { courseId: 'crs_gaoshu', title: '高数' }, 'material/usage': { courses: [] } } })
  await press(shown, '《高数》的进阶版')
  assert.deepEqual(visited.pop(), ['course', { courseId: 'crs_gaoshu' }])
  await more(shown)
  await press(shown, '删除课程')
  assert.match(textOf(dialog(shown)), /它是《高数》的进阶版，删掉后原课还在/u)
  await press(dialog(shown), '取消')
  await more(shown)
  await press(shown, '回到原课')
  assert.match(textOf(dialog(shown)), /回到原课《高数》吗？原课回到列表里，接着上次的进度学/u)
  await press(dialog(shown), '确定')
  assert.deepEqual(sent('course/go-back'), [{ courseId: 'crs_newone' }])
  assert.deepEqual(visited, [['course', { courseId: 'crs_gaoshu' }]])
  assert.deepEqual(toasts, ['已经回到《高数》。'])
  const archived = await render('CourseScreen', { courseId: 'crs_newone' }, { answers: { 'course/get': detail({ course: { ...advanced, archived: true } }), 'exam/for-course': { exams: [] } } })
  await more(archived.root)
  assert.equal(buttons(archived.root, '回到原课').length, 0, 'gone back from already')
})

test('the outline page leads to the upgrade, and waits while its plan does', async () => {
  const { root: shown, visited } = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': detail() } })
  await press(shown, '按新目标升级')
  assert.deepEqual(visited, [['upgrade', { courseId: 'crs_gaoshu' }]])
  const waiting = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }) } })
  assert.match(waiting.text(), /升级方案在等你决定/u)
  assert.equal(waiting.root.findByType('fieldset').props.disabled, true)
  assert.equal(byClass(waiting.root, 'aha-proposal').length, 0)
  await press(waiting.root, '去看升级方案')
  assert.deepEqual(waiting.visited, [['upgrade', { courseId: 'crs_gaoshu' }]])
  const back = buttons(waiting.root, '回到课程')[0]
  assert.equal(back.props.disabled, false, 'there is nothing here that could be lost')
  await act(async () => { await back.props.onClick() })
  assert.deepEqual(waiting.visited.pop(), ['course', { courseId: 'crs_gaoshu' }])
  const draft = await render('CraftScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ course: { ...COURSE, status: 'blueprint' } }) } })
  assert.equal(buttons(draft.root, '按新目标升级').length, 0, 'a course not begun is simply changed')
})

test('the list says which course goes on in which', async () => {
  const row = (id, title, more = {}) => ({ id, title, subtitle: '', emoji: '📘', status: 'ready', progress: { done: 1, total: 2, percent: 50 }, units: 1, next: null, archived: false, filing: null, ...more })
  const { text } = await render('CoursesScreen', {}, { answers: { 'course/list': [row('crs_newone', '考研高数', { advancedFrom: { id: 'crs_gaoshu', title: '高数' } }), row('crs_gaoshu', '高数', { continuedIn: { id: 'crs_newone', title: '考研高数' } })], 'library/filing': { materials: 0, courses: 0, calls: 0, own: [], job: null } } })
  assert.match(text(), /《高数》的进阶版/u)
  assert.match(text(), /已有进阶版《考研高数》/u)
})

test('the same reads well in English', async () => {
  const { text, root: shown } = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE }) }, words: en })
  assert.match(text(), /The new goal has 4 requirements/u)
  assert.match(text(), /Known 1 · learned, not enough 1 · still to learn 2/u)
  assert.match(rows(shown)[0], /^导数的证明Not solidNot deep enoughWeighs a lot会导数的证明“导数”Source \[1\]I know itTo learn$/u)
  const plan = await render('UpgradeScreen', { courseId: 'crs_gaoshu' }, { answers: { 'course/get': detail({ upgrade: UPGRADE, proposal: PLAN }) }, words: en })
  assert.match(plan.text(), /Taught in “导数” and not solid yet: review it first→ “导数的证明题”/u)
  assert.match(plan.text(), /No use for the new goal, left out · 1/u)
})
