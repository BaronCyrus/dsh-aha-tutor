import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { applyEvidence, createConceptState, MASTERED_ANSWERS, masteryNeeds, masteryPercent } from '../src/core/mastery.js'
import { itemSig } from '../src/core/mistakes.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { lessonStage, needsText } from '../src/ui/practice.js'

// The pages that show how well a concept is known: what a concept close to
// 掌握 still needs is written under it (see core/mastery.js masteryNeeds).

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const tEn = (key, values) => format(en[key] ?? key, values)

const on = (day, hour = 10, minute = 0) => new Date(2026, 10, day, hour, minute).getTime()
const RIGHT = { kind: 'practice', score: 1, correct: true, confidence: 'sure', hintsUsed: 0 }
const known = (id, name, ...times) => times.reduce((state, at) => applyEvidence(state, RIGHT, at), createConceptState(id, name))

test('what is missing is said in both languages', () => {
  const said = (words, needs) => needsText(words, needs)
  assert.equal(said(t, null), '')
  assert.equal(said(t, { answers: 1, laterDay: true }), '明天再答对 1 次就算掌握')
  assert.equal(said(t, { answers: 1, laterDay: true, other: true }), '明天再答对 1 次就算掌握', 'tomorrow any question will do')
  assert.equal(said(t, { answers: 1, laterDay: false }), '再答对 1 次就算掌握')
  assert.equal(said(t, { answers: 1, laterDay: false, other: true }), '换一道题再答对 1 次就算掌握')
  assert.equal(said(t, { answers: 2, laterDay: false, other: true }), '再连续答对 2 次就算掌握：同一道题一天只算一次')
  assert.equal(said(t, { answers: 3, laterDay: true }), '再连续答对 3 次就算掌握：至少 1 次在明天或以后，同一道题一天只算一次')
  assert.equal(said(t, { answers: 2, laterDay: true, written: true }), '再连续答对 2 次就算掌握：至少 1 次在明天或以后，至少 1 道是填空、计算或简答题，同一道题一天只算一次')
  assert.equal(said(t, { answers: 1, laterDay: false, written: true, other: true }), '再答对 1 道填空、计算或简答题就算掌握')
  assert.equal(said(t, { answers: 1, laterDay: true, written: true }), '明天再答对 1 道填空、计算或简答题就算掌握')
  assert.equal(said(tEn, { answers: 1, laterDay: true }), 'One more right answer tomorrow and it is mastered')
  assert.equal(said(tEn, { answers: 1, laterDay: false }), 'One more right answer and it is mastered')
  assert.equal(said(tEn, { answers: 1, laterDay: false, other: true }), 'One more right answer, to another question, and it is mastered')
  assert.equal(said(tEn, { answers: 2, laterDay: false }), '2 more right answers in a row and it is mastered: a question counts once a day')
  assert.equal(said(tEn, { answers: 2, laterDay: true, written: true }), '2 more right answers in a row and it is mastered: at least one of them tomorrow or later, at least one to a fill-in, number or written question, a question counts once a day')
  assert.equal(said(tEn, { answers: 1, laterDay: true, written: true }), 'One fill-in, number or written question right tomorrow and it is mastered')
  for (const words of [t, tEn]) assert.match(words('masteryRule', { count: MASTERED_ANSWERS }), /3/u)
})

test('a lesson is mastered once every concept in it is', () => {
  const lesson = { concepts: [{ id: 'cpt_a' }, { id: 'cpt_b' }] }
  const mastered = id => known(id, id, on(3), on(3, 11), on(3, 12), on(4))
  const today = known('cpt_b', 'cpt_b', on(4), on(4, 11), on(4, 12), on(4, 13))
  assert.equal(lessonStage(lesson, { concepts: { cpt_a: mastered('cpt_a'), cpt_b: mastered('cpt_b') } }).stage, 'mastered')
  assert.ok((masteryPercent(mastered('cpt_a')) + masteryPercent(today)) / 2 >= 90, 'the mean alone would do')
  assert.deepEqual(lessonStage(lesson, { concepts: { cpt_a: mastered('cpt_a'), cpt_b: today } }), { stage: 'proficient', percent: 89 })
})

// ── on the pages ────────────────────────────────────────────────────────────

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-mastery-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'mastery.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^pages\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})

after(() => rm(outDir, { recursive: true, force: true }))

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const elements = (renderer, name) => renderer.root.findAll(node => typeof node.type === 'string' && String(node.props?.className ?? '').split(/\s+/u).includes(name))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

async function render(element, answers) {
  const calls = []
  const api = {
    async call(endpoint, payload) { calls.push([endpoint, payload]); return structuredClone(await answers[endpoint]?.(payload) ?? null) },
    follow: async first => first,
    cancel() {},
  }
  const value = { api, t, language: 'zh', navigate() {}, toast() {} }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(bundle.AppContext.Provider, { value }, element)) })
  await settle()
  const press = async label => {
    const found = renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
    assert.ok(found, `no button ${label}`)
    await act(async () => { await found.props.onClick() })
    await settle()
  }
  return { renderer, press, sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload) }
}

const COURSE = 'crs_mastered1'
const LESSON = { id: 'les_primes001', title: '认识质数', summary: '', objectives: [], concepts: [{ id: 'cpt_primes01', name: '质数' }, { id: 'cpt_compos01', name: '合数' }, { id: 'cpt_factor01', name: '因数' }], estMinutes: 12 }
const course = { id: COURSE, status: 'ready', title: '数的性质', emoji: '🔢', language: 'zh-CN', materialIds: [], units: [{ id: 'unt_integers1', title: '整数', lectures: [{ id: 'lec_primes001', title: '质数', lessons: [LESSON] }] }], projects: [] }

test('the course page says what a concept close to 掌握 still needs', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: on(3, 12) })
  const progress = { lessons: {}, reviews: {}, concepts: {
    cpt_primes01: known('cpt_primes01', '质数', on(3), on(3, 11)),
    cpt_compos01: known('cpt_compos01', '合数', on(1), on(1, 11), on(2)),
    cpt_factor01: known('cpt_factor01', '因数', on(3)),
  } }
  const { renderer } = await render(h(bundle.CourseScreen, { courseId: COURSE, tab: 'progress' }), {
    'course/get': () => ({ course, progress, ready: { sheets: [], practice: [] }, mistakes: [] }),
  })
  const rows = elements(renderer, 'aha-conceptName').map(textOf)
  assert.deepEqual(rows, ['质数 · 认识质数明天再答对 1 次就算掌握', '合数 · 认识质数', '因数 · 认识质数'])
  assert.deepEqual(elements(renderer, 'aha-level').map(textOf), ['熟练', '掌握', '学习中'])
  assert.match(textOf(renderer.root), /质数 · 认识质数明天再答对 1 次就算掌握熟练89%/u)
  const [line] = elements(renderer, 'aha-needs')
  assert.equal(line.props.title, '掌握：不看提示、不靠猜，连续答对 3 次，其中至少 1 次在之后的另一天，至少 1 道是填空、计算或简答题。同一道题一天只算一次，答错一次重新数。')
})

test('the end of a round says it too, from what the recorded answer brought', async context => {
  // A round listens for keys on the window.
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  context.after(() => { delete globalThis.window })
  const item = { id: 'i1', kind: 'choice', prompt: '下列哪个是质数？', options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }], answer: 'b', explanation: '', hints: [], conceptIds: ['cpt_primes01'] }
  const state = known('cpt_primes01', '质数', on(3), on(3, 11))
  const { renderer, press, sent } = await render(h(bundle.PracticeScreen, { courseId: COURSE, lessonId: LESSON.id }), {
    'course/get': () => ({ course, progress: { lessons: {}, concepts: {}, reviews: {} }, ready: {}, mistakes: [] }),
    'lesson/practice': () => ({ practice: { items: [item] } }),
    'lesson/get': () => ({ lesson: LESSON, language: 'zh-CN' }),
    'lesson/record': () => ({ mastery: { cpt_primes01: masteryPercent(state) }, needs: { cpt_primes01: masteryNeeds(state, on(3, 12)) }, recommendation: { action: 'challenge', conceptIds: ['cpt_primes01'] }, evidenceId: 'evd_aaaaaa01' }),
  })
  await press('23')
  await press(zh.confSure)
  await press(zh.submit)
  assert.equal(sent('lesson/record')[0].evidence.correct, true)
  assert.equal(sent('lesson/record')[0].sig, itemSig(item), 'with which question it was')
  assert.equal(sent('lesson/record')[0].evidence.itemKind, 'choice', 'and its kind')
  await press(zh.confirm)
  const [row] = elements(renderer, 'aha-conceptMove')
  assert.equal(textOf(row), '质数明天再答对 1 次就算掌握未开始→熟练89%练这个知识点')
  assert.match(textOf(renderer.root), /这部分答得很扎实，可以挑战单元测验了。/u)
  await act(async () => renderer.unmount())
})
