import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import JSZip from 'jszip'
import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'
import { parse } from 'yaml'

import { STYLE_CHARS } from '../src/core/teaching-style.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { skillArchive, skillName, skillText } from '../src/ui/skill-file.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const inEnglish = (key, values) => format(en[key] ?? key, values)

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-methods-'))
  await build({
    config: false,
    entry: { methods: join(root, 'tests', 'fixtures', 'ui', 'methods.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^methods\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const all = (scope, test) => scope.findAll(test)
const buttons = (scope, label) => all(scope, node => node.type === 'button' && textOf(node).includes(label))
// What the page asks the host for has come back by the end of each.
const flush = () => new Promise(resolve => { setImmediate(resolve) })
const press = (scope, label) => act(async () => { await buttons(scope, label)[0].props.onClick({ stopPropagation() {}, preventDefault() {} }); await flush() })
const tabs = scope => all(scope, node => node.props.role === 'tab')
const dialog = scope => all(scope, node => node.props.role === 'dialog')[0]
const field = (scope, label) => all(scope, node => ['input', 'textarea'].includes(node.type) && (node.props['aria-label'] === label || node.props.placeholder === label))[0]
const type = (node, value) => act(async () => { node.props.onChange({ currentTarget: { value } }) })
const tick = (node, checked) => act(async () => { await node.props.onChange({ currentTarget: { checked } }); await flush() })
const boxes = scope => all(scope, node => node.type === 'input' && node.props.type === 'checkbox')

// answers: what each endpoint returns (a value or a function of the payload);
// jobs: the jobs that endpoints start, by their id.
async function render(Screen, answers, props = {}) {
  const calls = []
  const visited = []
  const toasts = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, payload])
      const answer = answers[endpoint]
      const value = typeof answer === 'function' ? await answer(payload) : answer ?? null
      if (value instanceof Error) throw value
      return value
    },
    async follow(value) {
      const { job } = value
      if (job?.error) throw job.error
      return job?.wait ? job.wait : job?.result ?? value
    },
    cancel: async () => undefined,
  }
  const value = { api, t, language: 'zh', settings: {}, navigate: (screen, params) => visited.push([screen, params]), toast: line => toasts.push(line) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, h(bundle[Screen], props))); await flush() })
  return { renderer, home: renderer.root, calls, visited, toasts, sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload) }
}

const method = (id, title, more = {}) => ({ id: `mth_${id}`, title, when: `${title}的题`, steps: ['看时间', '圈关键词'], phrases: ['根本原因'], pitfalls: ['因果倒置'], subject: 'history', on: true, sources: [{ materialId: 'mat_skills01', title: '选择题技巧' }], createdAt: 'a', updatedAt: 'a', ...more })
const MATERIALS = [{ id: 'mat_skills01', title: '选择题技巧', kind: 'markdown', chars: 10, filing: { subject: 'history', genre: 'method' } }, { id: 'mat_photo001', title: '照片', kind: 'image', chars: 0, filing: { subject: null, genre: null } }]

// A host that keeps methods the way host/methods.js does, as far as the page
// can tell.
function host({ methods = [], found = null, more = {} } = {}) {
  const state = { methods, found, job: null }
  return { state, answers: {
    'material/list': () => MATERIALS, 'folder/list': { folders: [] }, 'library/courses': { courses: [] }, 'library/filing': { materials: 0, courses: 0, calls: 0, own: ['行测'], job: null },
    'method/list': () => ({ ...structuredClone({ methods: state.methods, found: state.found }), job: state.job }),
    'method/estimate': ({ materialIds }) => ({ calls: materialIds.filter(id => id !== 'mat_photo001').length, leftOut: materialIds.includes('mat_photo001') ? ['照片'] : [] }),
    'method/save': ({ id, method: said }) => { if (id) state.methods = state.methods.map(entry => (entry.id === id ? { ...entry, ...said } : entry)); else state.methods = [...state.methods, { ...method(`new${state.methods.length}`, said.title), ...said, sources: [] }]; return {} },
    'method/on': ({ id, on }) => { state.methods = state.methods.map(entry => (entry.id === id ? { ...entry, on } : entry)); return {} },
    'method/remove': ({ id }) => { state.methods = state.methods.filter(entry => entry.id !== id); return {} },
    'method/found-edit': ({ key, method: { subject, ...said } }) => { state.found = { ...state.found, items: state.found.items.map(item => (item.key === key ? { ...item, method: said, subject } : item)) }; return structuredClone({ methods: state.methods, found: state.found }) },
    'method/found-apply': ({ keys }) => { const items = state.found.items.filter(item => keys.includes(item.key)); state.found = null; state.methods = [...state.methods, ...items.map(item => ({ ...method(item.key, 'x'), ...item.method, subject: item.subject }))]; return { added: items.filter(item => !item.id).length, changed: items.filter(item => item.id).length } },
    'method/found-discard': () => { state.found = null; return { ok: true } },
    ...more,
  } }
}
const said = more => ({ title: '四步法', when: '单选题', steps: ['看时间', '圈词', '排除 $x$'], phrases: [], pitfalls: [], ...more })
const FOUND = { from: [{ id: 'mat_skills01', title: '选择题技巧' }], leftOut: [], missing: ['坏掉的'], at: 'now', items: [
  { key: 's1', id: null, before: null, method: said(), subject: 'history', sources: [], why: '' },
  { key: 's2', id: 'mth_kept001', before: said({ title: '材料三段式', phrases: ['小农经济'] }), method: said({ title: '材料三段式', steps: ['看时间', '圈词', '回扣'], phrases: ['小农经济', '根本原因'] }), subject: 'history', sources: [], why: '补了一个得分术语' },
] }

// ── the methods page ────────────────────────────────────────────────────────

test('methods are distilled from picked materials, looked over, changed and kept', async () => {
  const { state, answers } = host()
  let done
  answers['method/distill'] = () => ({ job: { id: 'job_x', wait: new Promise(resolve => { done = () => { state.found = structuredClone(FOUND); resolve({ count: 2 }) } }) } })
  const { home, sent, toasts } = await render('MaterialsScreen', answers)
  assert.deepEqual(tabs(home).map(textOf), ['资料 2', '卷子 0', '解题方法 0'], 'there to be found before there is any')
  await act(async () => { tabs(home).at(-1).props.onClick() })
  assert.match(textOf(home), /还没有解题方法/u)
  await press(home, '提炼方法')
  assert.equal(buttons(home, '开始提炼')[0].props.disabled, true)
  await press(home, '选择资料')
  for (const at of [0, 1]) await act(async () => { boxes(dialog(home))[at].props.onChange() })
  await press(dialog(home), '确定')
  assert.match(textOf(home), /会跳过：「照片」/u)
  assert.match(textOf(home), /大约用 1 次模型/u)
  await press(home, '✕')
  await type(field(home, t('methodFocus')), ' 选择题 ')
  await press(home, '开始提炼')
  assert.deepEqual(sent('method/distill'), [{ materialIds: ['mat_photo001'], focus: '选择题' }])
  assert.match(textOf(home), /老师在读资料/u)
  assert.equal(buttons(home, '提炼方法')[0].props.disabled, true, 'one after the other')
  await act(async () => { done(); await flush() })

  // What was found: new ones whole, changes by what they add and take away.
  assert.match(textOf(home), /从「选择题技巧」里找到 2 条/u)
  assert.match(textOf(home), /有几份没读成：「坏掉的」/u)
  assert.match(textOf(home), /补了一个得分术语/u)
  const changes = all(home, node => node.type === 'li' && node.props['data-kind']).map(node => [node.props['data-kind'], textOf(node)])
  assert.deepEqual(changes, [['added', '新增步骤 回扣'], ['removed', '删除步骤 排除 $x$'], ['added', '新增得分术语 根本原因']])
  await press(home, '看改完的样子')
  assert.equal(buttons(home, '收起').length, 1)

  // Changed before it is kept, and only what is ticked is.
  await press(home, '改一下')
  await type(field(dialog(home), t('methodTitlePlaceholder')), '我的四步法')
  await type(field(dialog(home), t('methodStepsPlaceholder')), '看时间\n\n  圈词  ')
  await press(dialog(home), '保存')
  assert.equal(dialog(home), undefined)
  assert.deepEqual(sent('method/found-edit')[0], { key: 's1', method: { title: '我的四步法', when: '单选题', subject: 'history', steps: ['看时间', '圈词'], phrases: [], pitfalls: [] } })
  assert.match(textOf(home), /我的四步法/u)
  await act(async () => { boxes(home)[1].props.onChange() })
  await press(home, '存下选中的 1 条')
  assert.deepEqual(sent('method/found-apply'), [{ keys: ['s1'] }])
  assert.deepEqual(toasts, ['存好了：新增 1 条。'])
  assert.deepEqual(state.methods.map(entry => entry.title), ['我的四步法'])
  assert.deepEqual(tabs(home).map(textOf), ['资料 2', '卷子 0', '解题方法 1'])
})

test('nothing found, all of it known, and a failure are each said; a running one is followed', async () => {
  for (const [job, words] of [[{ result: { count: 0, covered: 0 } }, /没找到解题方法/u], [{ result: { count: 0, covered: 3 } }, /找到了 3 条，你都已经有了/u], [{ error: Object.assign(new Error('x'), { code: 'material-no-text' }) }, /./u]]) {
    const { answers } = host({ more: { 'method/distill': { job: { id: 'job_x', ...job } } } })
    const { home } = await render('MaterialsScreen', answers, { page: 'methods', distill: ['mat_skills01'] })
    assert.match(textOf(home), /「?选择题技巧/u)
    await press(home, '开始提炼')
    assert.match(textOf(home), words)
    if (job.error) assert.equal(all(home, node => node.props.role === 'alert').length > 0, true)
  }
  const { state, answers } = host()
  state.job = { id: 'job_running', wait: new Promise(() => {}) }
  const { home } = await render('MaterialsScreen', answers, { page: 'methods' })
  assert.match(textOf(home), /老师在读资料/u)
  assert.equal(buttons(home, '取消').length, 1)
})

test('a method is written, changed, filed, switched off and deleted', async () => {
  const { state, answers } = host({ methods: [method('kept001', '材料三段式'), method('kept002', '审题法', { subject: null, on: false, sources: [] })] })
  const { home, sent } = await render('MaterialsScreen', answers, { page: 'methods' })
  assert.deepEqual(all(home, node => node.props.role === 'toolbar').flatMap(bar => all(bar, node => node.type === 'button').map(textOf)), ['全部学科2', '历史1', '通用1'])
  assert.match(textOf(home), /出自「选择题技巧」/u)
  assert.match(textOf(home), /自己写的/u)
  assert.match(textOf(home), /得分术语根本原因/u)
  await tick(boxes(home)[0], false)
  assert.deepEqual(sent('method/on'), [{ id: 'mth_kept001', on: false }])
  assert.equal(boxes(home)[0].props.checked, false)
  assert.equal(buttons(home, '导出 Skill').length, 0, 'nothing in use, nothing to take along')
  // A subject the learner named is offered, and a name that is refused is said.
  await press(home, '自己写一条')
  assert.equal(buttons(dialog(home), '保存')[0].props.disabled, true)
  const subject = all(dialog(home), node => node.type === 'select')[0]
  assert.deepEqual([textOf(subject.findAllByType('option')[0]), subject.props.value], ['所有学科通用', ''])
  assert.ok(subject.findAllByType('option').some(option => textOf(option) === '行测'))
  await act(async () => { subject.props.onChange({ currentTarget: { value: '行测' } }) })
  await type(field(dialog(home), t('methodTitlePlaceholder')), '资料分析速算')
  await type(field(dialog(home), t('methodPhrasesPlaceholder')), '截位直除')
  const save = answers['method/save']
  answers['method/save'] = Object.assign(new Error('x'), { code: 'methods-full' })
  await press(dialog(home), '保存')
  assert.match(textOf(dialog(home)), /解题方法满了/u)
  answers['method/save'] = save
  await press(dialog(home), '保存')
  assert.deepEqual(sent('method/save').at(-1), { method: { title: '资料分析速算', when: '', subject: '行测', steps: [], phrases: ['截位直除'], pitfalls: [] } })
  assert.equal(state.methods.length, 3)
  await press(home, '删除')
  await press(dialog(home), '确定')
  assert.deepEqual(sent('method/remove'), [{ id: 'mth_kept001' }])
  assert.equal(all(home, node => node.type === 'div' && node.props.className === 'aha-card').length, 2)
})

test('a material and a course lead to distilling from them', async () => {
  const { answers } = host()
  const { home } = await render('MaterialsScreen', answers)
  await press(home, '提炼方法')
  assert.equal(tabs(home).at(-1).props['aria-selected'], true)
  assert.equal(buttons(home, '开始提炼')[0].props.disabled, false)

  const lesson = { id: 'les_a00001', title: '分封制', summary: '', objectives: [], concepts: [], estMinutes: 10, kind: 'lesson' }
  const course = { id: 'crs_a00001', title: '先秦史', emoji: '🏛️', status: 'ready', settings: {}, projects: [], materialIds: [], units: [{ id: 'unt_a00001', title: '西周', summary: '', objectives: [], lectures: [{ id: 'lec_a00001', title: '制度', lessons: [lesson] }] }] }
  const detail = lessons => ({ course, progress: { lessons, concepts: {} }, ready: { boards: ['les_a00001'], practice: [], sheets: [], cards: { units: {}, old: 0, review: 0, decks: 0 } }, mistakes: [], jobs: {} })
  for (const [lessons, there] of [[{}, false], [{ les_a00001: { status: 'done' } }, true]]) {
    const page = await render('CourseScreen', { 'course/get': detail(lessons), 'exam/for-course': { exams: [] }, 'library/filing': { own: [] }, 'profile/get': { own: { style: false }, preferences: { style: '' } } }, { courseId: 'crs_a00001' })
    await press(page.home, '⋯')
    assert.equal(buttons(page.home, '提炼解题方法').length > 0, there, 'only once something was taught')
    if (!there) continue
    await press(page.home, '提炼解题方法')
    assert.deepEqual(page.visited, [['materials', { page: 'methods', distill: ['mat_crsa00001'] }]])
  }
})

// ── Skill files ─────────────────────────────────────────────────────────────

test('the methods in use go along as Skill files, a folder for each subject', async () => {
  const methods = [method('a', '四步法'), method('b', '主体法', { subject: 'politics' }), method('c', '审题法', { subject: null, when: '', phrases: [], pitfalls: [] }), method('d', '速算', { subject: '行测' })]
  const { name, data, count } = skillArchive(t, methods, new Date(2026, 11, 31))
  assert.deepEqual([name, count], ['开窍 解题方法.zip', 4])
  const zip = await JSZip.loadAsync(data)
  const files = Object.keys(zip.files).filter(path => !zip.files[path].dir).sort()
  assert.deepEqual(files, [`${skillName('行测')}/SKILL.md`, 'aha-methods-general/SKILL.md', 'aha-methods-history/SKILL.md', 'aha-methods-politics/SKILL.md'].sort())
  for (const path of files) {
    const body = await zip.file(path).async('string')
    const [, head] = /^---\n([\s\S]*?)\n---\n\n# /u.exec(body)
    const front = parse(head)
    assert.equal(front.name, path.split('/')[0], 'a skill is called what its folder is')
    assert.match(front.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
    assert.ok(front.name.length <= 64 && front.description.length <= 1024)
  }
  assert.equal(await zip.file('aha-methods-history/SKILL.md').async('string'), `---
name: aha-methods-history
description: "历史的解题方法：四步法。讲解、解答或批改这些题时使用。"
---

# 历史解题方法

${zh.skillUse}

## 四步法

**什么题用** 四步法的题

**步骤**

1. 看时间
2. 圈关键词

**得分术语**

- 根本原因

**易错点**

- 因果倒置

**出处** 「选择题技巧」
`)
  assert.equal(skillArchive(inEnglish, methods.slice(0, 1)).name, 'Aha methods History.zip')
})

test('a skill\'s name and description hold whatever the learner wrote', () => {
  assert.equal(skillName('行测'), skillName('行测'), 'the same every time, to replace the earlier export')
  assert.notEqual(skillName('行测'), skillName('钢琴'))
  assert.match(skillName('IELTS 写作'), /^aha-methods-ielts-[a-z0-9]+$/u)
  const evil = skillText(t, 'history', Array.from({ length: 60 }, (_, index) => method(`${index}`, `"引号": <b>${'长'.repeat(40)}</b> --- ${index}`)))
  const front = parse(/^---\n([\s\S]*?)\n---\n/u.exec(evil)[1])
  assert.deepEqual(Object.keys(front), ['name', 'description'])
  assert.ok(front.description.length <= 1000 && !/[<>]/u.test(front.description))
})

// ── the teaching style ──────────────────────────────────────────────────────

const profileOf = (style, own) => ({ name: '', background: '', goals: [], strengths: [], weaknesses: [], notes: [], courses: {}, earlier: {}, preferences: { style, pace: 'normal' }, own: { background: false, style: own } })

test('the style is written in the settings, from ideas or from what the tutor noted', async () => {
  let kept = profileOf('喜欢例子', false)
  const { home, sent, toasts } = await render('TeachingStyle', { 'profile/get': () => kept, 'profile/save': ({ preferences }) => (kept = profileOf(preferences.style, Boolean(preferences.style))) })
  const box = () => home.findByType('textarea')
  assert.equal(box().props.value, '')
  assert.match(textOf(home), /老师现在的印象：喜欢例子/u)
  assert.equal(buttons(home, '保存')[0].props.disabled, true)
  await press(home, '写进上面')
  await press(home, zh.styleIdea1)
  assert.equal(box().props.value, `喜欢例子\n${zh.styleIdea1}`)
  assert.equal(buttons(home, zh.styleIdea1).length, 0, 'an idea is there once')
  await press(home, '保存')
  assert.deepEqual(sent('profile/save'), [{ preferences: { style: `喜欢例子\n${zh.styleIdea1}` } }])
  assert.deepEqual(toasts, [zh.styleSaved])
  assert.doesNotMatch(textOf(home), /老师现在的印象/u)
  // Near the limit it says how long it is; what is over it is neither cut
  // off nor saved.
  await type(box(), '短'.repeat(STYLE_CHARS / 2))
  assert.doesNotMatch(textOf(home), /\/ 600 字/u)
  await type(box(), ` ${'长'.repeat(STYLE_CHARS)}\n`)
  assert.match(textOf(home), /600 \/ 600 字/u)
  assert.equal(buttons(home, '保存')[0].props.disabled, false)
  await press(home, zh.styleIdea2)
  assert.ok(box().props.value.endsWith(`长\n${zh.styleIdea2}`))
  assert.ok(textOf(home).includes(t('styleTooLong', { count: STYLE_CHARS + 1 + zh.styleIdea2.length, max: STYLE_CHARS })))
  assert.deepEqual([box().props['aria-invalid'], buttons(home, '保存')[0].props.disabled], [true, true])
  await type(box(), ' ')
  await press(home, '保存')
  assert.deepEqual([sent('profile/save').at(-1), box().props.value], [{ preferences: { style: '' } }, ''])

  kept = profileOf('猜错了', false)
  const again = await render('TeachingStyle', { 'profile/get': () => kept, 'profile/save': ({ preferences }) => (kept = profileOf(preferences.style, false)) })
  await press(again.home, '不对，删掉')
  assert.deepEqual(again.sent('profile/save'), [{ preferences: { style: '' } }])
  assert.doesNotMatch(textOf(again.home), /猜错了/u)
})

test('the profile page points to it, and saving that page leaves it alone', async () => {
  const { home, sent, visited } = await render('ProfileScreen', { 'profile/get': profileOf('先给结论', true), 'profile/save': profileOf('先给结论', true) })
  assert.match(textOf(home), /授课风格先给结论/u)
  await press(home, '保存')
  assert.equal('preferences' in sent('profile/save')[0], false)
  await press(home, '在设置里改')
  assert.deepEqual(visited, [['settings', undefined]])
  assert.match(textOf((await render('ProfileScreen', { 'profile/get': profileOf('老师猜的', false) })).home), /授课风格还没写/u)
})

test('a course can have a style of its own', async () => {
  const course = style => ({ id: 'crs_a00001', title: '先秦史', emoji: '🏛️', status: 'ready', settings: { style }, projects: [], materialIds: [], units: [{ id: 'unt_a00001', title: '西周', summary: '', objectives: [], lectures: [] }], parts: [{ courseId: 'crs_old0001', title: '旧课', units: ['unt_a00001'], materialIds: [], style: '慢一点' }] })
  const { home, sent, toasts } = await render('CourseScreen', { 'course/get': { course: course(''), progress: { lessons: {}, concepts: {} }, ready: { boards: [], practice: [], sheets: [], cards: { units: {}, old: 0, review: 0, decks: 0 } }, mistakes: [], jobs: {} }, 'exam/for-course': { exams: [] }, 'library/filing': { own: [] }, 'profile/get': profileOf('先给结论', true), 'course/update': {} }, { courseId: 'crs_a00001' })
  await press(home, '⋯')
  await press(home, '这门课的授课风格')
  assert.match(textOf(dialog(home)), /留空就用设置里的：先给结论/u)
  assert.match(textOf(dialog(home)), /合并前给原来的课单独写过的，那些单元照旧/u)
  await type(dialog(home).findByType('textarea'), '长'.repeat(STYLE_CHARS + 1))
  assert.equal(buttons(dialog(home), '保存')[0].props.disabled, true)
  await type(dialog(home).findByType('textarea'), '讲慢一点')
  await press(dialog(home), '保存')
  assert.deepEqual(sent('course/update'), [{ courseId: 'crs_a00001', settings: { style: '讲慢一点' } }])
  assert.equal(dialog(home), undefined)
  assert.deepEqual(toasts, [zh.styleSaved])
})
