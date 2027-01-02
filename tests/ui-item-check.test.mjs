import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'
import { answerText, checkDone, checkNotice, fixedLines, itemSource, quizReport, regradeResults, shownGrade, spelledAnswer } from '../src/ui/item-check.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)
const tEn = (key, values) => format(en[key] ?? key, values)

const PRIME = {
  id: 'i1',
  kind: 'choice',
  prompt: '下列哪个是质数？',
  explanation: '21 只有 1 和它本身两个因数。',
  hints: [],
  difficulty: 2,
  conceptIds: ['cpt_aaaaaaaa'],
  options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }, { id: 'c', text: '25' }],
  answer: 'a',
}
const FIXED = { ...PRIME, answer: 'b', explanation: '23 只有 1 和它本身两个因数；21 = 3 × 7。', fixed: { was: { answer: 'a', explanation: PRIME.explanation }, at: '2026-10-22T08:03:00.000Z' } }

test('a practice question names where it is kept, for the host to fix it there', () => {
  const ids = { courseId: 'crs_aaaaaaaa', lessonId: 'les_aaaaaaaa', unitId: 'unt_aaaaaaaa', deckId: 'dck_aaaaaaaa' }
  assert.deepEqual(itemSource({ courseId: ids.courseId, lessonId: ids.lessonId }, PRIME), { kind: 'practice', courseId: ids.courseId, lessonId: ids.lessonId, itemId: 'i1' })
  assert.deepEqual(itemSource({ courseId: ids.courseId, unitId: ids.unitId }, PRIME), { kind: 'quiz', courseId: ids.courseId, unitId: ids.unitId, itemId: 'i1' })
  assert.deepEqual(itemSource({ deckId: ids.deckId }, PRIME), { kind: 'deck', deckId: ids.deckId, itemId: 'i1' })
  const source = { kind: 'check', courseId: ids.courseId, lessonId: ids.lessonId, stepId: 's3' }
  assert.deepEqual(itemSource({ courseId: ids.courseId }, { ...PRIME, context: { source } }), source, 'a review question names its own place')
  assert.equal(itemSource({ courseId: ids.courseId }, { ...PRIME, context: {} }), null)
  assert.equal(itemSource({}, PRIME), null, 'a question kept nowhere cannot be fixed')
})

test('a fixed question says what it first said, part by part', () => {
  assert.deepEqual(fixedLines(t, FIXED), ['答案：A. 21', `解析：${PRIME.explanation}`])
  const reworded = { ...FIXED, options: [{ id: 'a', text: '21' }, { id: 'b', text: '29' }, { id: 'c', text: '25' }], fixed: { was: { prompt: '哪个是质数', options: { b: '23' }, answer: 'b', hints: null, figure: true }, at: '' } }
  assert.deepEqual(fixedLines(t, reworded), ['题目：哪个是质数', '选项 B：23', '答案：B. 23', '提示：—', '图也重画了'], 'the old key reads with the old options')
  assert.deepEqual(fixedLines(t, { kind: 'number', answer: 4, unit: 'N', fixed: { was: { answer: 40, tolerance: null } } }), ['答案：40 N', '允许误差：—'])
  assert.deepEqual(fixedLines(t, PRIME), [])
  assert.equal(answerText({ kind: 'multi', answer: ['a', 'c'] }), 'A, C')
  assert.equal(answerText({ kind: 'order', options: [{ id: 'a', text: '一' }, { id: 'b', text: '二' }], answer: ['b', 'a'] }), '二 → 一')
  assert.equal(answerText({ kind: 'blank', answer: ['0.5', '1/2'] }), '0.5 / 1/2')
  assert.equal(answerText({ kind: 'short', answer: '长'.repeat(200) }).length, 161)
})

test('a chat quiz reports each answer with the key and the grading, so the teacher can correct it', () => {
  const items = [
    PRIME,
    { id: 'i2', kind: 'multi', prompt: '哪些是偶数？', options: [{ id: 'a', text: '2' }, { id: 'b', text: '3' }, { id: 'c', text: '4' }], answer: ['a', 'c'] },
    { id: 'i3', kind: 'number', prompt: '1 m 等于多少 cm？', answer: 100, unit: 'cm' },
    { id: 'i4', kind: 'short', prompt: '为什么 1 不是质数？', answer: '质数要有恰好两个不同的因数，1 只有一个。' },
    { id: 'i5', kind: 'blank', prompt: '最小的质数是 __', answer: ['2'] },
  ]
  // The learner skipped the fifth question and answered the others out of order.
  const results = [
    { index: 1, correct: true, given: ['a', 'c'] },
    { index: 0, correct: false, given: 'b' },
    { index: 2, correct: false, given: '10' },
    { index: 3, correct: false, partial: true, given: '因为它太小', feedback: '没说到因数的个数。' },
  ]
  assert.equal(quizReport(t, { topic: '质数', items, results }), [
    '质数 本组练习完成：答对 1/5',
    '1. 下列哪个是质数？',
    '   ✘ 我的答案：B. 23',
    '   正确答案：A. 21',
    '2. 哪些是偶数？',
    '   ✔ 我的答案：A. 2 / C. 4',
    '3. 1 m 等于多少 cm？',
    '   ✘ 我的答案：10',
    '   正确答案：100 cm',
    '4. 为什么 1 不是质数？',
    '   ◐ 我的答案：因为它太小',
    '   参考答案：质数要有恰好两个不同的因数，1 只有一个。',
    '   批改：没说到因数的个数。',
    '5. 最小的质数是 __',
    '   （跳过了）',
  ].join('\n'))
  assert.match(quizReport(tEn, { items: [PRIME], results: [{ index: 0, correct: false, given: '' }] }), /My answer: —\n {3}Correct answer: A\. 21$/u)
  assert.match(quizReport(t, { topic: '条件概率：从定义与缩小样本空间出发，包含一个二步题和一个把条件搞反的陷阱题，数值便于手算', items: [PRIME], results: [] }), /^条件概率：从定义与缩小样本空间出发，包含一个二步题和一个把条件搞反的陷阱题，数值… 本组练习完成：答对 0\/1\n/u, 'a long brief is cut short')
  assert.equal(spelledAnswer({ kind: 'order', options: [{ id: 'a', text: '一' }, { id: 'b', text: '二' }] }, ['b', 'a'], true), '二 → 一')
})

test('a check keeps what earlier checks found, and its outcome changes the round', () => {
  const answered = { score: 0, correct: false, partial: false, given: 'b', response: 'b', confidence: 'sure', timeMs: 9000, index: 2 }
  assert.deepEqual(shownGrade(answered), { score: 0, correct: false, partial: false, feedback: '', wrongStep: '', fix: '' })
  const first = checkDone({ status: 'checking', note: '23 才是质数吧？' }, { verdict: 'wrong', summary: '对，已更正。', explanation: '…', item: FIXED, result: { score: 1, correct: true, partial: false } }, answered)
  assert.deepEqual([first.status, first.note, first.verdict, first.item], ['done', '23 才是质数吧？', 'wrong', FIXED])
  assert.deepEqual(first.result, { ...answered, score: 1, correct: true, partial: false, regraded: true })
  // Asked again, the teacher finds it right: the fix and the new grade stay.
  const second = checkDone({ ...first, status: 'checking' }, { verdict: 'right', summary: '没错。', item: null, result: null }, first.result)
  assert.deepEqual([second.verdict, second.item, second.result], ['right', FIXED, first.result])
  // Earlier answers it graded again add up over checks of the question.
  assert.equal(checkDone({ ...second, status: 'checking' }, { verdict: 'unclear', item: FIXED, earlier: 2 }, first.result).earlier, 2)
  assert.equal(checkDone({ status: 'checking', earlier: 1 }, { verdict: 'wrong', item: FIXED, earlier: 2 }, answered).earlier, 3)
  assert.equal(first.earlier, 0)
  const results = [{ score: 1, correct: true, index: 0 }, answered, { score: 1, correct: true, index: 3 }]
  const regraded = regradeResults(results, 2, { score: 1, correct: true, partial: false })
  assert.deepEqual(regraded.map(entry => [entry.index, entry.correct, entry.regraded ?? false]), [[0, true, false], [2, true, true], [3, true, false]])
  assert.equal(regraded[1].confidence, 'sure', 'how the learner answered stays')
  assert.equal(checkNotice(t, { index: 2, verdict: 'wrong', regraded: true }), '第 3 题核对完了：确实有错，已更正。已按核对结果重新判分。')
  assert.equal(checkNotice(t, { index: 0, verdict: 'right' }), '第 1 题核对完了：核对过，没有错。')
  assert.equal(checkNotice(t, { index: 4, message: '模型响应超时，请重试。' }), '第 5 题没核对成功：模型响应超时，请重试。')
  assert.equal(checkNotice(tEn, { index: 2, verdict: 'misgraded', regraded: true }), 'Question 3 checked: It was graded wrongly, now regraded. Your answer was graded again.')
  assert.equal(checkNotice(t, { index: 1, verdict: 'wrong', regraded: true, earlier: 2 }), '第 2 题核对完了：确实有错，已更正。已按核对结果重新判分。这道题你之前还答过 2 次，也按改好的题重新判了。')
  assert.equal(checkNotice(tEn, { index: 1, verdict: 'unclear', earlier: 1 }), 'Question 2 checked: It was unclear, now spelled out. Earlier answers to this question graded again too: 1.')
  assert.equal(checkNotice(t, { n: '16', index: 2, verdict: 'right' }), '第 16 题核对完了：核对过，没有错。', 'a printed question by its own number')
  for (const key of ['itemChallenge', 'itemChallengeTitle', 'itemChecking', 'itemCheck_wrong', 'itemCheck_unclear', 'itemCheck_misgraded', 'itemCheck_right', 'itemCheckEarlier', 'regraded', 'fixedWasItem', 'fixedPart_answer']) {
    assert.ok(zh[key] && en[key], `${key} in both languages`)
  }
})

// ── the card itself ─────────────────────────────────────────────────────────

let bundle
let outDir

// ItemCard is JSX: bundle it for Node, with React shared with the renderer
// (the bundle sits under node_modules so it finds the same React).
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-item-card-'))
  await build({
    config: false,
    entry: { card: join(root, 'tests', 'fixtures', 'ui', 'item-card.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^card\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})

after(() => rm(outDir, { recursive: true, force: true }))

function textOf(node) {
  if (typeof node === 'string') return node
  return (node.children ?? []).map(textOf).join('')
}

function renderCard(props) {
  const calls = []
  const api = { call: async (endpoint, payload) => { calls.push([endpoint, payload]); return endpoint === 'speech/status' ? { state: 'off' } : null } }
  const element = extra => h(bundle.AppContext.Provider, { value: { api, t, language: 'zh' } }, h(bundle.ItemCard, { ...props, ...extra }))
  let renderer
  act(() => { renderer = TestRenderer.create(element()) })
  return { renderer, calls, update: extra => act(() => renderer.update(element(extra))) }
}

const buttons = (renderer, label) => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))
const press = (renderer, label) => act(async () => { buttons(renderer, label)[0].props.onClick() })

async function answerB(renderer) {
  await press(renderer, '23')
  await press(renderer, zh.confSure)
  await act(async () => { buttons(renderer, zh.submit)[0].props.onClick() })
}

test('a graded question offers a check, sends the note and shows what the teacher found', async () => {
  const results = []
  const notes = []
  const { renderer, update } = renderCard({ item: PRIME, language: 'zh-CN', onResult: result => results.push(result), onContinue: () => undefined, onChallenge: note => notes.push(note) })
  assert.equal(buttons(renderer, zh.itemChallenge).length, 0, 'nothing to challenge before the answer is graded')
  await answerB(renderer)
  assert.deepEqual([results.length, results[0].given, results[0].correct], [1, 'b', false])
  assert.match(textOf(renderer.root), /✔ A\. 21/u)

  // The box: an optional note, the microphone, then 请老师核对.
  await press(renderer, zh.itemChallenge)
  assert.equal(buttons(renderer, zh.itemChallenge).length, 0)
  const box = renderer.root.findByType('form')
  assert.match(textOf(box), /这题哪里不对？（可以不填）/u)
  assert.ok(box.findAll(node => node.type === 'button' && /voice|mic/iu.test(String(node.props.className ?? '') + String(node.props['aria-label'] ?? ''))).length, 'the box has the microphone')
  act(() => renderer.root.findByType('textarea').props.onChange({ currentTarget: { value: '  23 才是质数吧？ ' } }))
  act(() => box.props.onSubmit({ preventDefault() {} }))
  assert.deepEqual(notes, ['23 才是质数吧？'])
  assert.equal(renderer.root.findAllByType('form').length, 0, 'the box closes once sent')

  update({ check: { status: 'checking', note: '23 才是质数吧？' } })
  assert.match(textOf(renderer.root), new RegExp(zh.itemChecking, 'u'))
  assert.equal(buttons(renderer, zh.itemChallenge).length, 0, 'one check at a time')
  assert.ok(buttons(renderer, zh.continue).length, 'the learner may go on meanwhile')

  // The question fixed and the answer graded again, on the same card.
  update({ check: { status: 'done', verdict: 'wrong', summary: '21 = 3 × 7，不是质数。', explanation: '23 只有两个因数。', item: FIXED, result: { ...results[0], score: 1, correct: true, partial: false, regraded: true }, earlier: 2, note: '' } })
  const shown = textOf(renderer.root)
  assert.match(shown, /答对了（重新判过）/u)
  assert.match(shown, /老师核对确实有错，已更正21 = 3 × 7，不是质数。23 只有两个因数。这道题你之前还答过 2 次，也按改好的题重新判了。/u)
  assert.match(shown, /23 只有 1 和它本身两个因数；21 = 3 × 7。/u, 'the fixed explanation')
  assert.doesNotMatch(shown, /✔ A\. 21/u, 'a right answer shows no key')
  const badge = renderer.root.find(node => node.props?.className === 'aha-itemFixed')
  assert.equal(textOf(badge), '✎ 已更正')
  assert.equal(badge.props.title, `原来写的：\n答案：A. 21\n解析：${PRIME.explanation}`)
  assert.equal(buttons(renderer, '23')[0].props.style.borderColor, 'var(--aha-ok)', 'B is the right option now')
  assert.equal(results.length, 1, 'the answer is not graded twice')
  assert.equal(buttons(renderer, zh.itemChallenge).length, 1, 'it can be challenged again')

  // A check that failed can be sent again with the same note.
  update({ check: { status: 'failed', note: '23 才是质数吧？', error: { code: 'aha-tutor/llm-timeout', message: 'timeout' } } })
  assert.match(textOf(renderer.root), new RegExp(zh['err_llm-timeout'], 'u'))
  await press(renderer, zh.retry)
  assert.deepEqual(notes, ['23 才是质数吧？', '23 才是质数吧？'])
})

test('a graded question offers 「讲这题」, stronger when the answer was not right', async () => {
  let asked = 0
  const { renderer } = renderCard({ item: PRIME, language: 'zh-CN', onContinue: () => undefined, onExplain: () => { asked += 1 } })
  assert.equal(buttons(renderer, zh.explainThis).length, 0, 'nothing to explain before the answer is graded')
  await answerB(renderer)
  const [wrong] = buttons(renderer, zh.explainThis)
  assert.equal(wrong.props['data-strong'], 'true')
  await press(renderer, zh.explainThis)
  assert.equal(asked, 1)
  // Answered right: still there, quieter.
  const { renderer: right } = renderCard({ item: FIXED, language: 'zh-CN', onContinue: () => undefined, onExplain: () => undefined })
  await answerB(right)
  assert.equal(buttons(right, zh.explainThis)[0].props['data-strong'], undefined)
  // Without onExplain (the classroom, the conversation quiz) there is none.
  const { renderer: none } = renderCard({ item: PRIME, language: 'zh-CN', onContinue: () => undefined })
  await answerB(none)
  assert.equal(buttons(none, zh.explainThis).length, 0)
})

test('a card without checks offers none, and a question fixed earlier shows its badge', async () => {
  const { renderer } = renderCard({ item: FIXED, language: 'zh-CN', onContinue: () => undefined })
  assert.equal(textOf(renderer.root.find(node => node.props?.className === 'aha-itemFixed')), '✎ 已更正')
  await answerB(renderer)
  assert.match(textOf(renderer.root), /答对了/u)
  assert.equal(buttons(renderer, zh.itemChallenge).length, 0, 'the classroom and the conversation quiz pass no onChallenge')
  // The box can be closed without sending.
  const { renderer: other } = renderCard({ item: PRIME, language: 'zh-CN', onChallenge: () => assert.fail('nothing is sent') })
  await answerB(other)
  await press(other, zh.itemChallenge)
  await press(other, zh.cancel)
  assert.equal(other.root.findAllByType('form').length, 0)
  assert.equal(buttons(other, zh.itemChallenge).length, 1)
})

test('a question\'s prompt is set in the prompt type; its options take the text around them', () => {
  const { renderer } = renderCard({ item: PRIME, language: 'zh-CN' })
  const markdown = renderer.root.findAll(node => node.type === 'div' && /\baha-markdown\b/u.test(node.props.className ?? ''))
  assert.deepEqual(markdown.map(node => [node.props.className, textOf(node)]), [
    ['aha-markdown aha-itemPrompt', PRIME.prompt],
    ...PRIME.options.map(option => ['aha-markdown', option.text]),
  ])
})

test('a hint is Markdown, so its formulas are typeset like the question\'s', async () => {
  const item = { ...PRIME, kind: 'number', prompt: '周期 $T = 0.5$ s，角频率 $\\omega$ 是多少？', options: [], answer: 12.57, tolerance: 0.1, hints: ['$\\omega = 2\\pi / T$', '代入 $T$'] }
  const { renderer } = renderCard({ item, language: 'zh-CN', onResult: () => undefined })
  await press(renderer, zh.hint)
  const hint = renderer.root.find(node => node.props?.className === 'aha-hint aha-itemHint')
  const markdown = hint.find(node => node.props?.className === 'markdown')
  assert.equal(textOf(markdown), '$\\omega = 2\\pi / T$', 'DSH\'s Markdown renderer gets the formula')
  assert.match(textOf(hint), /^💡/u)
})
