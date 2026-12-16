import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { format, zh } from '../src/ui/i18n.js'
import { STYLE } from '../src/ui/styles.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

let bundle
let outDir

// The components are JSX: bundle them for Node, with React shared with the
// renderer (the bundle sits under node_modules so it finds the same React).
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-course-card-'))
  await build({
    config: false,
    entry: { cards: join(root, 'tests', 'fixtures', 'ui', 'course-card.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^cards\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})

after(() => rm(outDir, { recursive: true, force: true }))

function textOf(node) {
  if (typeof node === 'string') return node
  return (node.children ?? []).map(textOf).join('')
}

const hasClass = (node, name) => typeof node !== 'string' && String(node.props?.className ?? '').split(/\s+/u).includes(name)
// The first element a component renders.
const host = node => (typeof node.type === 'string' ? node : host(node.children[0]))
const elements = (renderer, name) => renderer.root.findAll(node => typeof node.type === 'string' && hasClass(node, name))

async function render(element, api = { call: async () => null }) {
  const opened = []
  let renderer
  const value = { api, t, language: 'zh', navigate: (screen, params) => opened.push([screen, params]), toast() {} }
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element)) })
  // The pages load their lists after the first render.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  return { renderer, opened }
}

// Every card of every grid on show, each with the element its foot should be:
// the last one, which the styles hold to the card's bottom edge.
function gridCards(renderer) {
  const grids = elements(renderer, 'aha-grid')
  return grids.flatMap(grid => grid.children.map(host)).map(card => ({ card, last: host(card.children.at(-1)) }))
}

const GUITAR = {
  id: 'crs_guitar0001', status: 'ready', emoji: '🎸', archived: false,
  title: '古典吉他两年主线课：从第一个音到独奏舞台',
  subtitle: '以卡尔卡西 Op.59 五十首渐进练习曲为主线，五线谱视奏与乐理用到指板上并行推进，两年完成 3–5 首中级曲目的稳定背谱演奏。',
  progress: { done: 0, total: 36, percent: 0 },
  next: { lessonId: 'les_scales0001', title: '从音阶到第一首短曲' },
}
const ENGLISH = {
  id: 'crs_english001', status: 'ready', emoji: '🌍', archived: false,
  title: '三年英语长征：从 A1 到能读、能写、能聊',
  subtitle: '每周不到 3 小时的碎片时间里，把英语练成工作和生活里真能用的工具',
  progress: { done: 2, total: 45, percent: 4 },
  next: { lessonId: 'les_syllable01', title: '音节与重音：把单词读成节奏' },
}
const DRAFT = {
  id: 'crs_draft00001', status: 'intake', emoji: '📘', archived: false,
  title: '我想在三个月里看懂线性代数，能自己推导特征值和特征向量，期末考到 85 分以上',
  subtitle: '', progress: { done: 0, total: 0, percent: 0 }, next: null,
}

test('a course card puts its emoji beside a title of at most two lines and holds its foot to the bottom edge', async () => {
  const opened = []
  const { renderer } = await render(h(bundle.CourseCard, { emoji: '🎸', title: GUITAR.title, subtitle: GUITAR.subtitle, menu: h('span', { className: 'menu' }), onOpen: () => opened.push('course') }, h('button', { type: 'button' }, '继续学习')))
  const [card] = elements(renderer, 'aha-courseCard')
  assert.equal(card.props['data-click'], 'true')
  const [head, subtitle, foot] = card.children
  assert.ok(hasClass(head, 'aha-courseHead'), 'the emoji, the title and the menu share one row')
  assert.deepEqual(head.children.map(child => child.props.className), ['aha-courseEmoji', 'aha-cardTitle aha-courseTitle', 'menu'])
  assert.equal(textOf(head.children[0]), '🎸')
  assert.equal(head.children[1].props.title, GUITAR.title, 'the full title on hover')
  assert.ok(hasClass(subtitle, 'aha-courseSub'))
  assert.equal(subtitle.props.title, GUITAR.subtitle, 'the full subtitle on hover')
  assert.ok(hasClass(foot, 'aha-cardFoot') && hasClass(foot, 'aha-courseFoot'))
  assert.equal(textOf(foot), '继续学习')
  card.props.onClick()
  assert.deepEqual(opened, ['course'])

  const bare = await render(h(bundle.CourseCard, { emoji: '🧪', title: '示例' }))
  const [plain] = elements(bare.renderer, 'aha-courseCard')
  assert.equal(plain.props['data-click'], undefined, 'a card with nothing to open is not clickable')
  assert.equal(plain.children.length, 1, 'no subtitle and no foot when there are none')
})

test('a ready course shows its bar and the next lesson on one line; a course being made says what it waits for', async () => {
  const meta = async course => {
    const { renderer } = await render(h(bundle.CourseStatus, { course }))
    const [line] = elements(renderer, 'aha-courseMeta')
    return { renderer, line }
  }
  const ready = await meta(GUITAR)
  assert.equal(elements(ready.renderer, 'aha-progress').length, 1)
  assert.equal(textOf(ready.line), '0/36 讲 · 下一讲：从音阶到第一首短曲')
  assert.equal(ready.line.props.title, '0/36 讲 · 下一讲：从音阶到第一首短曲', 'the whole line on hover, since a long one is cut short')
  const finished = await meta({ ...GUITAR, progress: { done: 36, total: 36, percent: 100 }, next: null })
  assert.equal(textOf(finished.line), '36/36 讲')
  for (const [status, label] of [['intake', '待回答问题'], ['blueprint', '待确认蓝图']]) {
    const { renderer } = await render(h(bundle.CourseStatus, { course: { ...DRAFT, status } }))
    assert.equal(textOf(renderer.root), label)
    assert.equal(elements(renderer, 'aha-progress').length, 0)
  }
})

test('我的课程 lays every course out alike, with a draft\'s ⋯ beside its title', async () => {
  const api = { call: async endpoint => (endpoint === 'course/list' ? [GUITAR, ENGLISH, DRAFT] : null) }
  const { renderer, opened } = await render(h(bundle.CoursesScreen), api)
  const cards = elements(renderer, 'aha-courseCard')
  assert.equal(cards.length, 3)
  assert.deepEqual(cards.map(card => card.findAll(node => hasClass(node, 'aha-courseSub')).length), [1, 1, 0], 'a draft has no subtitle yet')
  for (const { card, last } of gridCards(renderer)) assert.ok(hasClass(last, 'aha-cardFoot'), `${textOf(card)} ends with its foot`)
  assert.match(textOf(cards[1]), /2\/45 讲 · 下一讲：音节与重音：把单词读成节奏/u)
  const [head] = cards[2].children
  assert.equal(head.findAll(node => hasClass(node, 'aha-menuAnchor')).length, 1, 'the draft\'s ⋯ sits in the title row')
  assert.equal(cards[0].findAll(node => hasClass(node, 'aha-menuAnchor')).length, 0, 'a ready course is deleted from its own page')
  cards[0].props.onClick()
  cards[2].props.onClick()
  assert.deepEqual(opened, [['course', { courseId: GUITAR.id }], ['craft', { courseId: DRAFT.id }]])
})

test('首页 keeps 继续学习 and 加入我的课程 in the cards\' feet', async () => {
  const SAMPLE = { id: 'bayes-thinking', emoji: '🎲', title: '贝叶斯思维：用证据更新你的判断', subtitle: '从医学检测悖论出发' }
  const answers = { 'course/list': [GUITAR, ENGLISH, DRAFT], 'plan/get': { today: [] }, 'samples/list': [SAMPLE] }
  const api = { call: async endpoint => answers[endpoint] ?? null }
  const { renderer, opened } = await render(h(bundle.HomeScreen), api)
  const cards = elements(renderer, 'aha-courseCard')
  assert.deepEqual(cards.map(card => card.findByProps({ className: 'aha-cardTitle aha-courseTitle' }).props.title), [DRAFT.title, GUITAR.title, ENGLISH.title, SAMPLE.title], 'drafts first, then the courses under way, then the samples')
  const feet = gridCards(renderer)
  assert.equal(feet.length, 4)
  for (const { card, last } of feet) assert.ok(hasClass(last, 'aha-cardFoot'), `${textOf(card)} ends with its foot`)
  const [draftFoot, guitarFoot, , sampleFoot] = feet.map(({ last }) => last)
  assert.equal(textOf(draftFoot), '待回答问题')
  assert.match(textOf(guitarFoot), /^0\/36 讲 · 下一讲：从音阶到第一首短曲继续学习$/u, 'one line, then the button')
  assert.equal(textOf(sampleFoot), '加入我的课程')
  const button = guitarFoot.find(node => node.type === 'button')
  const stopped = []
  await act(async () => { button.props.onClick({ stopPropagation: () => stopped.push(true) }) })
  assert.deepEqual(opened, [['lesson', { courseId: GUITAR.id, lessonId: 'les_scales0001' }]])
  assert.deepEqual(stopped, [true], 'the button opens the lesson, not the course')
})

test('学习工具 and the course page\'s 速查表 and 项目 cards keep their last line at the bottom edge too', async () => {
  const items = { sheets: [{ id: 'sht_a', kind: 'cheatsheet', title: '一份标题很长很长的速查表，长到要折成两行', updatedAt: '2026-12-15T08:00:00Z' }, { id: 'nts_b', kind: 'notes', title: '短笔记', updatedAt: '2026-12-15T09:00:00Z' }], decks: [{ id: 'dck_c', kind: 'cards', title: '闪卡', updatedAt: '2026-12-15T10:00:00Z' }] }
  const studio = await render(h(bundle.StudioScreen), { call: async (endpoint, payload) => (endpoint === 'items/list' ? items[payload.kind] : null) })
  const studioCards = gridCards(studio.renderer)
  assert.equal(studioCards.length, 3)
  for (const { card, last } of studioCards) assert.ok(hasClass(last, 'aha-cardFoot') && hasClass(last, 'aha-spread'), `${textOf(card)}: the date and 删除 at the foot`)

  const pack = JSON.parse(await readFile(join(root, 'samples', 'bayes-thinking.aha-course.json'), 'utf8'))
  const course = { ...pack.course, id: 'crs_bayes00001', status: 'ready' }
  const detail = { course, progress: {}, ready: { sheets: [course.units[0].id], cards: {} }, mistakes: [] }
  for (const [tab, count] of [['sheets', course.units.length], ['projects', course.projects.length]]) {
    const page = await render(h(bundle.CourseScreen, { courseId: course.id, tab }), { call: async endpoint => (endpoint === 'course/get' ? detail : null) })
    const cards = gridCards(page.renderer)
    assert.equal(cards.length, count, tab)
    for (const { card, last } of cards) assert.ok(hasClass(last, 'aha-cardFoot') && hasClass(last, 'aha-tag'), `${tab}: ${textOf(card)} ends with its tag`)
  }
})

test('the styles hold a card\'s foot to its bottom edge and keep a course card\'s text to its lines', () => {
  assert.match(STYLE, /^\.aha-grid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(250px,100%\),1fr\)\);gap:12px\}$/mu, 'the cards of a row stretch to one height')
  assert.match(STYLE, /^\.aha-card\{[^}\n]*display:flex;flex-direction:column;gap:8px\}$/mu)
  assert.match(STYLE, /^\.aha-cardFoot\{margin-top:auto\}$/mu, 'the foot takes the room left over above it')
  assert.match(STYLE, /^\.aha-courseHead\{display:flex;align-items:flex-start;gap:10px\}$/mu, 'the title never drops below the emoji')
  assert.match(STYLE, /^\.aha-courseEmoji\{flex:none;/mu)
  assert.match(STYLE, /^\.aha-courseTitle,\.aha-courseSub\{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere\}$/mu)
  assert.match(STYLE, /^\.aha-courseTitle\{flex:1 1 auto;min-width:0;-webkit-line-clamp:2\}$/mu)
  assert.match(STYLE, /^\.aha-courseSub\{-webkit-line-clamp:3\}$/mu)
  assert.match(STYLE, /^\.aha-courseFoot\{display:flex;flex-direction:column;gap:8px\}$/mu)
  assert.match(STYLE, /^\.aha-courseMeta\{overflow:hidden;white-space:nowrap;text-overflow:ellipsis\}$/mu)
})
