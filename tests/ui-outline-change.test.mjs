import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-outline-'))
  await build({
    config: false,
    entry: { outline: join(root, 'tests', 'fixtures', 'ui', 'outline-change.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^outline\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const byClass = (scope, name) => scope.findAll(node => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(name))
const button = (scope, label) => scope.findAll(node => node.type === 'button' && textOf(node) === label)[0]

async function render(Screen, props, { answers = {}, words = zh } = {}) {
  const calls = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, payload])
      const answer = answers[endpoint]
      const value = typeof answer === 'function' ? await answer(payload) : answer
      if (value instanceof Error) throw value
      return value ?? null
    },
    async follow(value) { return value?.job?.result },
    cancel: async () => undefined,
  }
  const t = (key, values) => format(words[key] ?? key, values)
  const value = { api, t, language: words === zh ? 'zh' : 'en', navigate: () => undefined, toast: line => toasts.push(line) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle[Screen], props))) })
  return { renderer, root: renderer.root, calls, toasts, text: () => textOf(renderer.root) }
}

const lesson = (name, title, more = {}) => ({ id: `les_${name}`, title, summary: '', objectives: [`会${title}`], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 30, kind: 'lesson', ...more })
const unit = (name, title, ...lessons) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${title}章`, summary: '', lessons }] })
const [JIXIAN, DAOSHU, WEIFEN, JIFEN, XIANGLIANG] = [lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('weifen', '微分'), lesson('jifen1', '积分'), lesson('xiangl', '向量')]
const COURSE = { id: 'crs_gaoshu', title: '高数', emoji: '📐', language: 'zh-CN', status: 'ready', projects: [], materialIds: [], settings: { weeklyMinutes: 60, deadline: null }, units: [unit('weifen', '微分学', JIXIAN, DAOSHU, WEIFEN), unit('jifenx', '积分学', JIFEN), unit('jihexx', '几何', XIANGLIANG)] }
const PROGRESS = { lessons: { les_jixian: { status: 'done' }, les_daoshu: { status: 'done' }, les_xiangl: { status: 'done' } }, concepts: {} }
const PROPOSAL = {
  instruction: '我要考研，数学一 120+',
  removed: ['les_xiangl'],
  deeper: { les_zhengm: 'les_daoshu' },
  learned: { lessons: ['les_jixian', 'les_daoshu', 'les_xiangl'], weak: ['导数'] },
  blueprint: { title: '高数（考研）', summary: '给考研数学一的同学。', units: [
    unit('weifen', '微分学', JIXIAN, DAOSHU, lesson('zhengm', '导数的证明题'), { ...WEIFEN, objectives: ['会用微分证明'] }),
    unit('jifenx', '一元积分学', { ...JIFEN, title: '定积分' }),
    unit('zhongz', '中值定理', lesson('lagela', '拉格朗日中值定理'), lesson('luoer1', '罗尔定理')),
  ] },
}
const change = (proposal = PROPOSAL, more = {}) => ({ course: COURSE, proposal, progress: PROGRESS, boards: ['les_jixian', 'les_daoshu', 'les_weifen'], onApply: () => undefined, onDiscard: () => undefined, ...more })

test('a change says first what stays, then what goes deeper, what is new, what changes and what goes', async () => {
  const { root: shown, text } = await render('OutlineChange', change())
  assert.deepEqual(byClass(shown, 'aha-proposalNotes').flatMap(list => list.findAllByType('li')).map(textOf), ['学过的 2 讲原样保留，进度、掌握度和错题都照旧。', '还没学稳：导数。建议先复习，再往下学。'], 'the one that goes is not among those that stay')
  const groups = byClass(shown, 'aha-diffGroup').map(group => [textOf(group.findByType('b')), group.findAllByType('li').map(textOf)])
  assert.deepEqual(groups, [
    ['课程和单元', ['改名高数 → 高数（考研）', '调整课程简介：给考研数学一的同学。', '改名单元「积分学」 → 一元积分学', '新增单元「中值定理」', '删除单元「几何」']],
    ['接着学过的往深里讲 · 1 讲', ['导数的证明题接着《导数》 · 第 1 单元 · 微分学']],
    ['新增 · 2 讲', ['拉格朗日中值定理第 3 单元 · 中值定理', '罗尔定理第 3 单元 · 中值定理']],
    ['调整 · 2 讲', ['积分 → 定积分第 2 单元 · 一元积分学', '微分第 1 单元 · 微分学']],
    ['删除 · 1 讲', ['向量学过第 3 单元 · 几何删掉后，这一讲的掌握度和错题不再显示。']],
  ])
  // 7 lessons, two of them learned: five of half an hour at an hour a week.
  assert.match(text(), /应用后还要学 5 讲，约 2\.5 小时，按每周 60 分钟约 3 周学完/u)
  assert.match(text(), /调整的讲里有 1 讲已经提前备好，打开时会照新大纲重新备一遍/u)
})

test('of the lessons that go, those learned come first', async () => {
  const { root: shown } = await render('OutlineChange', change({ ...PROPOSAL, blueprint: { title: '高数', units: [unit('weifen', '微分学', JIXIAN, DAOSHU), COURSE.units[1]] } }))
  const gone = byClass(shown, 'aha-diffGroup').at(-1).findAllByType('li').map(textOf)
  assert.deepEqual(gone, ['向量学过第 3 单元 · 几何删掉后，这一讲的掌握度和错题不再显示。', '微分第 1 单元 · 微分学'])
})

test('a change is applied or dropped from there', async () => {
  const pressed = []
  const { root: shown } = await render('OutlineChange', change(PROPOSAL, { onApply: () => pressed.push('apply'), onDiscard: () => pressed.push('discard') }))
  await act(async () => { button(shown, '应用修改').props.onClick() })
  await act(async () => { button(shown, '放弃').props.onClick() })
  assert.deepEqual(pressed, ['apply', 'discard'])
})

test('a small change to a course nothing was learned in stays short', async () => {
  const blueprint = { title: '高数', units: [...COURSE.units.slice(0, 2), { ...COURSE.units[2], lectures: [{ ...COURSE.units[2].lectures[0], lessons: [XIANGLIANG, lesson('pingmi', '平面')] }] }] }
  const { root: shown, text } = await render('OutlineChange', change({ instruction: '加一讲平面', blueprint, learned: { lessons: [], weak: [] } }, { progress: { lessons: {} }, boards: [] }))
  assert.equal(byClass(shown, 'aha-proposalNotes').length, 0)
  assert.deepEqual(byClass(shown, 'aha-diffGroup').map(group => textOf(group.findByType('b'))), ['新增 · 1 讲'])
  assert.doesNotMatch(text(), /重新备一遍/u)
  const none = await render('OutlineChange', change({ instruction: 'x', blueprint: { title: '高数', units: COURSE.units } }))
  assert.match(none.text(), /这次修改没有改动任何一讲。/u)
  assert.equal(byClass(none.root, 'aha-diffGroup').length, 0)
})

test('a lesson that only moves says where to, and many shaky ideas are counted', async () => {
  const units = [unit('weifen', '微分学', JIXIAN, DAOSHU), unit('jifenx', '积分学', JIFEN, WEIFEN), COURSE.units[2]]
  const { root: shown, text } = await render('OutlineChange', change({ instruction: 'x', blueprint: { title: '高数', units }, learned: { lessons: ['les_jixian', 'les_daoshu', 'les_xiangl'], weak: ['甲', '乙', '丙', '丁', '戊', '己', '庚'] } }))
  assert.deepEqual(byClass(shown, 'aha-diffGroup').map(group => group.findAllByType('li').map(textOf)), [['微分移到第 2 单元 · 积分学']])
  assert.match(text(), /还没学稳：甲、乙、丙、丁、戊等 7 个知识点。建议先复习/u)
  assert.doesNotMatch(text(), /重新备一遍/u, 'a move alone changes nothing that was prepared')
})

test('the same reads well in English', async () => {
  const { text } = await render('OutlineChange', change(), { words: en })
  assert.match(text(), /Lessons already learned: 2\. They stay exactly as they are, with your progress, mastery and mistakes\./u)
  assert.match(text(), /Deeper into what you have learned · 1/u)
  assert.match(text(), /导数的证明题goes on from “导数” · /u)
  assert.match(text(), /Your mastery and mistakes from this lesson will no longer show\./u)
})

// ── the time a course takes ─────────────────────────────────────────────────

test('what is left is counted, and the deadline and the pace can be changed', async () => {
  const { root: shown, calls, toasts, text } = await render('CourseTime', { course: COURSE, progress: PROGRESS }, { answers: { 'course/update': {} } })
  assert.match(text(), /^约 1 小时，按每周 60 分钟约 1 周学完改时间$/u, 'two lessons of five are left')
  await act(async () => { button(shown, '改时间').props.onClick() })
  const [weekly] = shown.findAllByType('select')
  const [deadline] = shown.findAll(node => node.type === 'input' && node.props.type === 'date')
  assert.deepEqual([weekly.props.value, deadline.props.value], [60, ''])
  assert.match(text(), /学习计划会先排截止日期近的课/u)
  await act(async () => { weekly.props.onChange({ currentTarget: { value: '120' } }) })
  await act(async () => { deadline.props.onChange({ currentTarget: { value: '2099-06-30' } }) })
  await act(async () => { await shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(calls, [['course/update', { courseId: 'crs_gaoshu', settings: { weeklyMinutes: 120, deadline: '2099-06-30' } }]])
  assert.deepEqual(toasts, ['已保存'])
  assert.match(text(), /^约 1 小时，按每周 120 分钟约 1 周学完 · 截止日期 2099-06-30改时间$/u, 'shown at once, and the form is gone')
})

test('a deadline can be taken away, and a save that fails keeps the form', async () => {
  let fails = true
  const course = { ...COURSE, settings: { weeklyMinutes: 200, deadline: '2020-01-01' } }
  const { root: shown, calls, text } = await render('CourseTime', { course, progress: PROGRESS }, { answers: { 'course/update': () => (fails ? Object.assign(new Error('x'), { code: 'failed' }) : {}) } })
  assert.match(text(), /截止日期 2020-01-01 已经过了/u)
  await act(async () => { button(shown, '改时间').props.onClick() })
  assert.ok(shown.findAllByType('option').some(option => option.props.value === 200), 'a pace that is not on the list is kept')
  await act(async () => { shown.findAll(node => node.type === 'input')[0].props.onChange({ currentTarget: { value: '' } }) })
  const submit = () => act(async () => { await shown.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await submit()
  assert.equal(shown.findAllByType('form').length, 1)
  assert.equal(byClass(shown, 'aha-error').length > 0, true)
  fails = false
  await submit()
  assert.deepEqual(calls.at(-1)[1].settings, { weeklyMinutes: 200, deadline: null })
  assert.equal(shown.findAllByType('form').length, 0)
  assert.doesNotMatch(text(), /已经过了/u)
})

test('a course that is learned to the end has no time left to plan', async () => {
  const done = { lessons: Object.fromEntries([JIXIAN, DAOSHU, WEIFEN, JIFEN, XIANGLIANG].map(({ id }) => [id, { status: 'done' }])) }
  const { text } = await render('CourseTime', { course: COURSE, progress: done })
  assert.equal(text(), '')
})

// ── the outline page ────────────────────────────────────────────────────────

const detail = (more = {}) => ({ course: COURSE, progress: PROGRESS, mistakes: [], intake: null, proposal: null, jobs: {}, ready: { boards: [], practice: [], sheets: [] }, ...more })

test('the outline page shows how far the learner is, and that what was learned stays', async () => {
  const { root: shown, text } = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': detail() } })
  assert.match(text(), /3\/5 讲 · 还剩约 60 分钟/u)
  assert.match(text(), /也可以用一句话让我改。学过的讲会原样保留；想学得更深，直接写出新的目标/u)
  assert.deepEqual(byClass(shown, 'aha-dot').map(dot => dot.props['data-state']), ['done', 'done', 'new', 'new', 'done'])
})

test('taking a unit out by hand says how much of it was learned', async () => {
  const { root: shown, text } = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': detail() } })
  const row = byClass(shown, 'aha-unit')[0]
  const tools = byClass(row, 'aha-lesson')[0].findAllByType('button')
  await act(async () => { tools.at(-1).props.onClick() })
  assert.match(text(), /删除单元「微分学」和其中所有的课？其中 2 讲已经开始学了，删除后它们的板书和进度都不再显示。/u)
})

test('a proposal waiting is shown on the page, which cannot be edited until it is settled', async () => {
  let proposal = PROPOSAL
  const { root: shown, calls, text } = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': () => detail({ proposal }), 'course/proposal-apply': () => { proposal = null; return {} } } })
  assert.equal(shown.findByType('fieldset').props.disabled, true)
  assert.match(text(), /接着学过的往深里讲 · 1 讲/u)
  await act(async () => { await button(shown, '应用修改').props.onClick() })
  assert.ok(calls.some(([endpoint]) => endpoint === 'course/proposal-apply'))
  assert.equal(byClass(shown, 'aha-proposal').length, 0)
  assert.equal(shown.findByType('fieldset').props.disabled, false)
})

test('nothing is said of learned lessons before there are any', async () => {
  const { text } = await render('CraftScreen', { courseId: 'crs_gaoshu', edit: true }, { answers: { 'course/get': detail({ progress: { lessons: {} } }) } })
  assert.doesNotMatch(text(), /学过的讲会原样保留/u)
})
