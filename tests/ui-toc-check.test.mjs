import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { contentsTree, entrySource } from '../src/core/contents.js'
import { normalizeBlueprint } from '../src/core/course-model.js'
import { format, zh } from '../src/ui/i18n.js'

// 对照教材 as the learner sees it: the list in the outline editor, the line
// on the course page and the chapters a skeleton has no unit on.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-toc-check-'))
  await build({
    config: false,
    entry: { toc: join(root, 'tests', 'fixtures', 'ui', 'toc-check.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^toc\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})

after(() => rm(outDir, { recursive: true, force: true }))

const BOOK = 'mat_book0001'
const COURSE = 'crs_stacks01'
const LINES = [
  [1, '第1章 绪论', 1, 6],
  [2, '1.1 基本概念', 1, 3],
  [2, '1.2 算法分析', 4, 5],
  [2, '习题', 6, 6],
  [1, '第2章 线性表', 7, 20],
  [2, '2.1 顺序表', 7, 11],
  [2, '2.2 链表', 12, 16],
  [2, '*2.3 静态链表', 17, 19],
  [2, '习题', 20, 20],
  [1, '第3章 栈和队列', 21, 40],
  [2, '3.1 栈', 21, 30],
  [2, '3.2 队列', 31, 39],
  [2, '习题', 40, 40],
]
const OUTLINE = { source: 'bookmarks', entries: LINES.map(([level, title, page, end]) => ({ level, title, page, end, first: page, last: end })) }
const MATERIAL = { id: BOOK, title: '数据结构', outline: OUTLINE }
const { nodes } = contentsTree(OUTLINE)
const entry = title => nodes.find(node => node.title === title)
const on = title => entrySource(entry(title), BOOK)
const at = title => ({ materialId: BOOK, n: entry(title).n })
const lesson = (title, ...sources) => ({ title, concepts: [title], estMinutes: 20, sources })

// 1.1 and 2.2 are taught; 1.2, 2.1 and all of chapter 3 are not, and 2.3 is optional.
const courseOf = (extra = {}) => ({
  id: COURSE,
  ...normalizeBlueprint({
    title: '数据结构',
    emoji: '🗂',
    units: [
      { title: '绪论', lectures: [{ title: '开篇', lessons: [lesson('什么是数据结构', on('1.1 基本概念'))] }] },
      { title: '线性表', lectures: [{ title: '链表', lessons: [lesson('链表的实现', on('2.2 链表'))] }] },
    ],
  }, { language: 'zh-CN' }),
  status: 'ready',
  materialIds: [BOOK],
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const hasClass = (node, name) => String(node.props?.className ?? '').split(/\s+/u).includes(name)
const elements = (renderer, name) => renderer.root.findAll(node => typeof node.type === 'string' && hasClass(node, name))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

async function render(element, answers = {}) {
  const calls = []
  const toasts = []
  const opened = []
  const api = {
    async call(endpoint, payload) {
      calls.push([endpoint, payload])
      return structuredClone(await answers[endpoint]?.(payload) ?? null)
    },
    follow: async first => first?.done ?? first,
    cancel() {},
  }
  const value = { api, t, language: 'zh', navigate: (screen, params) => opened.push([screen, params]), toast: message => toasts.push(message) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element)) })
  await settle()
  const buttons = () => renderer.root.findAll(node => node.type === 'button')
  const button = name => buttons().find(node => (node.props['aria-label'] ?? textOf(node)) === name)
  const press = async name => {
    const found = button(name)
    assert.ok(found, `no button ${name} among: ${buttons().map(node => node.props['aria-label'] ?? textOf(node)).join(' | ')}`)
    assert.ok(!found.props.disabled, `${name} is off`)
    await act(async () => { await found.props.onClick() })
    await settle()
  }
  const sent = endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload)
  // The rows of the list: the chapters' own in brackets.
  const rows = () => elements(renderer, 'aha-toc').flatMap(list => list.children).map(row => (row.props['data-chapter'] ? `[${textOf(row.children[0])}]` : textOf(row.children[0])))
  return { renderer, button, press, sent, rows, toasts, opened }
}

const editor = async ({ course = courseOf(), materials = [MATERIAL], params = {}, ...answers } = {}) => {
  let saved = course
  return render(h(bundle.CraftScreen, { courseId: COURSE, edit: true, ...params }), {
    'course/get': () => ({ course: saved, jobs: {}, ready: {}, proposal: null }),
    'course/toc': () => ({ materials }),
    'course/save-blueprint': ({ blueprint }) => { saved = { ...saved, title: blueprint.title, units: blueprint.units } },
    ...answers,
  })
}

test('a 系统课 opens the list of what it leaves out, by chapter', async () => {
  const { renderer, button, press, rows } = await editor({ course: courseOf({ scope: 'system' }) })
  const [head] = elements(renderer, 'aha-tocHead')
  assert.equal(textOf(head), '对照教材 6 节中 2 节已讲到')
  assert.equal(head.props['aria-expanded'], true)
  assert.equal(elements(renderer, 'aha-card').find(card => card.findAll(node => node === head).length).props['data-warn'], 'true')
  assert.deepEqual(rows(), [
    '[第1章 绪论]', '1.2 算法分析 第 4–5 页',
    '[第2章 线性表]', '2.1 顺序表 第 7–11 页', '*2.3 静态链表 第 17–19 页 选学',
    '[第3章 栈和队列]', '3.1 栈 第 21–30 页', '3.2 队列 第 31–39 页',
  ])
  // An optional section can be added or dismissed like any other; a chapter
  // nothing teaches is added or dismissed whole.
  assert.ok(button('补一讲 · *2.3 静态链表') && button('这节不讲 · *2.3 静态链表'))
  assert.ok(button('补这一章 · 第3章 栈和队列') && button('整章不讲 · 第3章 栈和队列'))
  assert.ok(!button('补这一章 · 第1章 绪论') && !button('补这一章 · 第2章 线性表'))
  await press('看完整清单')
  assert.deepEqual(rows().slice(0, 3), ['[第1章 绪论]', '✓ 1.1 基本概念 第 1–3 页什么是数据结构', '1.2 算法分析 第 4–5 页'])
  assert.equal(rows().length, 10, 'three chapters and their seven sections')
  await press('只看没讲到的')
  assert.equal(rows().length, 8)
})

test('other courses show how much is covered, and the list when it is opened', async () => {
  const closed = await editor()
  const [head] = elements(closed.renderer, 'aha-tocHead')
  assert.equal(textOf(head), '对照教材 6 节中 2 节已讲到')
  assert.equal(head.props['aria-expanded'], false)
  assert.deepEqual(closed.rows(), [])
  await act(async () => { head.props.onClick() })
  assert.equal(closed.rows().length, 8)
  // From the course page it is open at once.
  assert.equal((await editor({ params: { toc: true } })).rows().length, 8)
})

test('nothing to compare: no list, or why there is none', async () => {
  assert.equal(elements((await editor({ materials: [] })).renderer, 'aha-tocHead').length, 0)
  const unbound = courseOf()
  for (const unit of unbound.units) for (const lecture of unit.lectures) for (const item of lecture.lessons) delete item.sources
  const old = await editor({ course: unbound })
  assert.equal(elements(old.renderer, 'aha-tocHead').length, 0)
  assert.match(textOf(old.renderer.root), /对照教材《数据结构》没法对照：没有一讲标着它的页码。/u)
  assert.ok(!old.button('全部补上'))
})

test('everything taught: the count says so and the list is of what teaches it', async () => {
  const titles = ['1.1 基本概念', '1.2 算法分析', '2.1 顺序表', '2.2 链表', '*2.3 静态链表', '3.1 栈', '3.2 队列']
  const units = [{ title: '全书', objectives: [], lectures: [{ title: '全书', lessons: titles.map(title => lesson(`讲${title}`, on(title))) }] }]
  const { renderer, button, rows } = await editor({ course: courseOf({ scope: 'system', units }), params: { toc: true } })
  assert.equal(textOf(elements(renderer, 'aha-tocHead')[0]), '对照教材 6 节都讲到了')
  assert.equal(rows().filter(row => row.startsWith('✓')).length, 7)
  assert.ok(!button('全部补上') && !button('看完整清单') && !button('只看没讲到的'))
})

test('补一讲 puts the lesson into the outline being edited, in the book\'s order, to be saved', async () => {
  const written = title => ({ id: `les_${title.length}${entry(title).n}new0001`, title: `新：${title}`, summary: '', objectives: [], concepts: [], estMinutes: 20, sources: [on(title)] })
  const { renderer, press, sent, toasts, rows, button } = await editor({
    params: { toc: true },
    'course/toc-lesson': ({ n }) => ({ done: { lesson: written(nodes[n - 1].title) } }),
  })
  const lessons = () => elements(renderer, 'aha-lessonName').map(row => row.findByType('input').props.value)
  await press('补一讲 · 2.1 顺序表')
  await press('补一讲 · 3.1 栈')
  assert.deepEqual(lessons(), ['什么是数据结构', '新：2.1 顺序表', '链表的实现', '新：3.1 栈'])
  assert.deepEqual(sent('course/toc-lesson').map(({ courseId, materialId, n }) => ({ courseId, materialId, n })), [{ courseId: COURSE, ...at('2.1 顺序表') }, { courseId: COURSE, ...at('3.1 栈') }])
  assert.deepEqual(sent('course/toc-lesson')[1].units[1].lectures[0].lessons.map(item => item.title), ['新：2.1 顺序表', '链表的实现'], 'the teacher sees what was added so far')
  assert.deepEqual(toasts, ['「新：2.1 顺序表」已加到「线性表」，记得保存', '「新：3.1 栈」已加到「线性表」，记得保存'])
  assert.equal(textOf(elements(renderer, 'aha-tocHead')[0]), '对照教材 6 节中 4 节已讲到')
  assert.ok(!rows().some(row => row.startsWith('2.1') || row.startsWith('3.1')))
  assert.ok(!button('补这一章 · 第3章 栈和队列'), 'part of the chapter is taught now')
  assert.equal(sent('course/save-blueprint').length, 0)
  await press('保存修改')
  assert.equal(sent('course/save-blueprint').length, 1)
})

test('a unit with no room is said before the teacher writes', async () => {
  const course = courseOf()
  course.units[1].lectures = Array.from({ length: 8 }, (_, index) => ({ title: `第${index}章`, lessons: Array.from({ length: 8 }, () => lesson('链表的实现', on('2.2 链表'))) }))
  const { press, sent, toasts } = await editor({ course, params: { toc: true } })
  await press('补一讲 · 2.1 顺序表')
  assert.deepEqual(toasts, ['「线性表」已经排满了，先删掉或合并几讲再补'])
  assert.equal(sent('course/toc-lesson').length, 0)
})

test('这节不讲 takes a section off the list at once and keeps unsaved edits', async () => {
  let skips = []
  const { renderer, press, sent, rows, button } = await editor({
    params: { toc: true },
    'course/toc-skip': ({ sections, skipped }) => {
      skips = skipped ? [...skips, ...sections.map(item => ({ ...item, title: nodes[item.n - 1].title }))] : skips.filter(item => !sections.some(other => other.n === item.n))
      return { tocSkips: skips }
    },
  })
  const first = elements(renderer, 'aha-lessonName')[0].findByType('input')
  await act(async () => { first.props.onChange({ currentTarget: { value: '改过的标题' } }) })
  await press('这节不讲 · 1.2 算法分析')
  await press('整章不讲 · 第3章 栈和队列')
  assert.deepEqual(sent('course/toc-skip'), [
    { courseId: COURSE, sections: [at('1.2 算法分析')], skipped: true },
    { courseId: COURSE, sections: [at('3.1 栈'), at('3.2 队列')], skipped: true },
  ])
  assert.equal(textOf(elements(renderer, 'aha-tocHead')[0]), '对照教材 3 节中 2 节已讲到')
  assert.deepEqual(rows(), ['[第2章 线性表]', '2.1 顺序表 第 7–11 页', '*2.3 静态链表 第 17–19 页 选学', '1.2 算法分析', '3.1 栈', '3.2 队列'])
  assert.match(textOf(renderer.root), /不讲的 3 节/u)
  assert.equal(elements(renderer, 'aha-lessonName')[0].findByType('input').props.value, '改过的标题')
  await press('恢复 · 3.1 栈')
  assert.deepEqual(sent('course/toc-skip').at(-1), { courseId: COURSE, sections: [at('3.1 栈')], skipped: false })
  assert.ok(button('补一讲 · 3.1 栈'))
})

test('全部补上 and 补这一章 save the edits first and show what the teacher proposes', async () => {
  let proposal = null
  const course = courseOf({ scope: 'system' })
  let saved = course
  const page = await editor({
    course,
    'course/get': () => ({ course: saved, jobs: {}, ready: {}, proposal }),
    'course/save-blueprint': ({ blueprint }) => { saved = { ...saved, title: blueprint.title } },
    'course/toc-fill': () => {
      const units = [...saved.units, { id: 'unt_stacks001', title: '栈和队列', objectives: [], lectures: [{ id: 'lec_stacks001', title: '栈', lessons: [{ id: 'les_stacks001', ...lesson('栈的实现', on('3.1 栈')) }] }] }]
      proposal = { instruction: '', toc: { filled: 3, left: 1, error: 'bad-output' }, blueprint: { title: saved.title, units } }
      return { done: {} }
    },
  })
  await act(async () => { page.renderer.root.findAll(node => node.type === 'input' && hasClass(node, 'aha-title'))[0].props.onChange({ currentTarget: { value: '数据结构（上）' } }) })
  await page.press('全部补上')
  assert.equal(page.sent('course/save-blueprint')[0].blueprint.title, '数据结构（上）')
  assert.deepEqual(page.sent('course/toc-fill'), [{ courseId: COURSE, sections: undefined }])
  const text = textOf(page.renderer.root)
  assert.match(text, /老师的修改建议对照教材：补上没讲到的 3 节还有 1 节没补上，应用后可以再补一次。/u)
  assert.match(text, /新增单元「栈和队列」|单元「栈和队列」/u)
  assert.equal(elements(page.renderer, 'aha-tocHead').length, 0, 'not while a proposal waits')

  const some = await editor({ course, 'course/toc-fill': () => ({ done: {} }) })
  await some.press('补这一章 · 第3章 栈和队列')
  assert.deepEqual(some.sent('course/toc-fill'), [{ courseId: COURSE, sections: [at('3.1 栈'), at('3.2 队列')] }])
  assert.equal(some.sent('course/save-blueprint').length, 0)
  // Dismissed whole, a chapter goes with its optional sections; they are not
  // asked for when it is added.
  const start = courseOf({ scope: 'system' })
  start.units.pop()
  const chapter = await editor({ course: start, 'course/toc-fill': () => ({ done: {} }), 'course/toc-skip': () => ({ tocSkips: [] }) })
  await chapter.press('补这一章 · 第2章 线性表')
  await chapter.press('整章不讲 · 第2章 线性表')
  assert.deepEqual(chapter.sent('course/toc-fill')[0].sections, [at('2.1 顺序表'), at('2.2 链表')])
  assert.deepEqual(chapter.sent('course/toc-skip')[0].sections, [at('2.1 顺序表'), at('2.2 链表'), at('*2.3 静态链表')])
})

test('the course page says how much is covered and opens the list', async () => {
  const page = async (course, materials = [MATERIAL]) => render(h(bundle.CourseScreen, { courseId: COURSE }), {
    'course/get': () => ({ course, progress: {}, ready: {}, mistakes: [] }),
    'course/toc': () => ({ materials }),
  })
  const system = await page(courseOf({ scope: 'system', tocSkips: [{ ...at('1.2 算法分析'), title: '1.2 算法分析' }] }))
  const [line] = elements(system.renderer, 'aha-tocLine')
  assert.equal(textOf(line), '对照教材：5 节中 2 节已讲到 ›')
  assert.ok(hasClass(line, 'aha-tocWarn'))
  await act(async () => { line.props.onClick() })
  assert.deepEqual(system.opened, [['craft', { courseId: COURSE, edit: true, toc: true }]])
  assert.ok(!hasClass(elements((await page(courseOf())).renderer, 'aha-tocLine')[0], 'aha-tocWarn'))
  assert.equal(elements((await page(courseOf({ materialIds: [] }))).renderer, 'aha-tocLine').length, 0)
  assert.equal(elements((await page(courseOf(), [])).renderer, 'aha-tocLine').length, 0)
})

test('a lesson that could not be written says so where the learner sees it', async () => {
  const fail = code => () => { throw Object.assign(new Error('no'), { code }) }
  const quota = '模型额度不足或请求太频繁，稍后再试。'
  const { renderer, press, rows, toasts } = await editor({ course: courseOf({ scope: 'system' }), 'course/toc-lesson': fail('aha-tutor/llm-quota') })
  const before = rows()
  await press('补一讲 · 3.2 队列')
  assert.deepEqual(toasts, [quota], 'over the list, wherever it is scrolled to')
  // It stays above the list, which can be longer than the window.
  const placed = renderer.root.findAll(node => typeof node.type === 'string' && (hasClass(node, 'aha-error') || hasClass(node, 'aha-tocHead')))
  assert.deepEqual(placed.map(node => (hasClass(node, 'aha-error') ? textOf(node) : 'list')), [quota, 'list'])
  assert.deepEqual(rows(), before, 'the outline is as it was')
  // Leaving the page is not a failure.
  const left = await editor({ course: courseOf({ scope: 'system' }), 'course/toc-lesson': fail('cancelled') })
  await left.press('补一讲 · 3.2 队列')
  assert.deepEqual(left.toasts, [])
})

test('a lesson shows its pages, those of neighbouring sections as one stretch', async () => {
  const course = courseOf()
  course.units[1].lectures[0].lessons[0].sources = [on('2.1 顺序表'), on('2.2 链表'), on('3.1 栈')]
  const { renderer } = await editor({ course })
  const shown = elements(renderer, 'aha-lessonSource')
  assert.deepEqual(shown.map(textOf), ['📖 第 1–3 页', '📖 第 7–16 页、第 21–30 页'])
  assert.deepEqual(shown[1].props.title.split('\n'), ['这一讲对应的资料页：', '2.1 顺序表 · 第 7–11 页', '2.2 链表 · 第 12–16 页', '3.1 栈 · 第 21–30 页'], 'each section on hover')
})

test('a skeleton names the chapters of its units and offers those no unit is on', async () => {
  const unit = (title, ...entries) => ({ id: `unt_${title.length}skeleton`, title, summary: '', objectives: [], points: [], lessons: 4, sources: entries.map(on) })
  const course = { id: COURSE, status: 'skeleton', scope: 'system', title: '数据结构', emoji: '🗂', materialIds: [BOOK], assumed: [], skeleton: { units: [unit('绪论', '第1章 绪论'), unit('链式存储', '2.2 链表')] }, settings: {} }
  const { renderer, press, sent } = await render(h(bundle.CraftScreen, { courseId: COURSE }), {
    'course/get': () => ({ course, jobs: {}, proposal: null }),
    'course/toc': () => ({ materials: [MATERIAL] }),
  })
  const units = () => elements(renderer, 'aha-unit').map(row => [row.findAll(node => node.type === 'input')[0].props.value, textOf(row.findAll(node => typeof node.type === 'string' && hasClass(node, 'aha-lessonSource'))[0] ?? '')])
  assert.deepEqual(units(), [['绪论', '📖 第1章 绪论'], ['链式存储', '📖 2.2 链表']])
  assert.match(textOf(renderer.root), /对照教材：这些内容还没有对应的单元/u)
  await press('补进已有单元 · 第2章 线性表')
  await press('加一个单元 · 第3章 栈和队列')
  assert.deepEqual(units(), [['绪论', '📖 第1章 绪论'], ['链式存储', '📖 2.2 链表、2.1 顺序表'], ['栈和队列', '📖 第3章 栈和队列']])
  assert.doesNotMatch(textOf(renderer.root), /这些内容还没有对应的单元/u)
  await press('保存修改')
  assert.deepEqual(sent('course/skeleton-save')[0].skeleton.units.map(item => item.sources.length), [1, 2, 1])
})

test('a material\'s contents are listed once they are opened', async () => {
  const { renderer } = await render(h(bundle.OutlineList, { material: MATERIAL }))
  assert.match(textOf(renderer.root), /目录（13 条）/u)
  assert.equal(renderer.root.findAllByType('li').length, 0)
  await act(async () => { renderer.root.findByType('details').props.onToggle({ currentTarget: { open: true } }) })
  assert.equal(renderer.root.findAllByType('li').length, 13)
})
