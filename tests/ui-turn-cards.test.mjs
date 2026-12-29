import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, afterEach, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { en, format, zh } from '../src/ui/i18n.js'
import { isBegun } from '../src/ui/item-check.js'

// What the teacher made in a DSH chat, below the answer. DSH folds an answer's
// tool calls away once it is done: a quiz among them could not be seen, nor
// the buttons that open a board, a course or a cheat sheet.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

const PRIME = { id: 'i1', kind: 'choice', prompt: '下列哪个是质数？', options: [{ id: 'a', text: '21' }, { id: 'b', text: '23' }], answer: 'b', explanation: '', hints: [], conceptIds: [] }
const EVEN = { id: 'i2', kind: 'blank', prompt: '最小的正偶数是 ____。', answer: ['2'], options: [], explanation: '', hints: [], conceptIds: [] }

const settled = (callId, name, meta, more = {}) => ({ root: { kind: 'tool-result', callId, name, meta, isError: false, content: [], time: 0, args: { text: () => undefined }, ...more } })
const quiz = (callId = 'call_quiz', items = [PRIME, EVEN]) => settled(callId, 'aha_quiz', { kind: 'aha-tutor/quiz', topic: '质数', items })

let bundle
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-turn-cards-'))
  await build({
    config: false,
    entry: { pages: join(root, 'tests', 'fixtures', 'ui', 'turn-cards.js') },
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
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
})

after(async () => {
  delete globalThis.window
  await rm(outDir, { recursive: true, force: true })
})

// A card left on the page keeps its channel to the other views open, and with
// it the test process: what a failed test drew is taken away too.
const drawn = new Set()

async function draw(element) {
  let renderer
  await act(async () => { renderer = TestRenderer.create(element) })
  drawn.add(renderer)
  await settle()
  return renderer
}

async function remove(renderer) {
  if (drawn.delete(renderer)) await act(async () => renderer.unmount())
}

afterEach(async () => { for (const renderer of [...drawn]) await remove(renderer) })

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })

// DSH's chat as its cards read it: the turn's tool results from a source they
// subscribe to, and the order of the turns loaded so far.
function chat(calls) {
  const listeners = new Set()
  const none = { getSnapshot: () => none.list, list: [], subscribe: () => () => undefined }
  const state = { calls, turns: [6, 7] }
  const source = { getSnapshot: () => state.calls, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) } }
  const snapshot = { nodes: { turnDataSource: (turn, kind) => (turn === 7 && kind === 'tool-call' ? source : none) }, timeline: { get turnOrder() { return state.turns } } }
  return { useChat: select => select(snapshot), state, publish: next => act(async () => { state.calls = next; listeners.forEach(listener => listener()) }) }
}

async function answerOf(calls, { session = 'session_1', turns } = {}) {
  const conversation = chat(calls)
  if (turns) conversation.state.turns = turns
  const opened = []
  const drafts = []
  const props = () => ({
    turn: { turn: 7 }, seq: 1, sessionId: session, useChat: conversation.useChat, inputActions: { setDraft: value => drafts.push(value) },
    rpc: { call: async () => ({ ok: true, value: null }) }, t, language: 'zh',
    dsh: { openBoardTab: value => { opened.push(['board', value]); return true }, selectPanel: () => { opened.push(['page']); return true } },
  })
  const renderer = await draw(h(bundle.TurnCards, props()))
  const button = label => renderer.root.findAll(node => node.type === 'button' && textOf(node).includes(label))[0]
  return {
    renderer, opened, drafts, button,
    shows: () => (renderer.toJSON() === null ? null : textOf(renderer.root)),
    publish: conversation.publish,
    async turnStarts(turn) { conversation.state.turns = [...conversation.state.turns, turn]; await act(async () => renderer.update(h(bundle.TurnCards, props()))) },
    async press(label) {
      const found = button(label)
      assert.ok(found, `no button ${label} in: ${textOf(renderer.root)}`)
      await act(async () => { await found.props.onClick() })
      await settle()
    },
    leave: () => remove(renderer),
  }
}

test('a quiz is answered below the teacher\'s answer, and its report goes into the message box', async () => {
  const page = await answerOf([settled('call_read', 'read', { path: 'notes.md' }), quiz('call_answered')])
  assert.ok(page.shows().includes(PRIME.prompt), 'the first question is there to answer')
  assert.ok(!page.shows().includes('notes.md'), 'other tools stay among the steps')
  await page.press('23')
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.continue)
  assert.ok(page.shows().includes(EVEN.prompt))
  await act(async () => { page.renderer.root.findAllByType('input').find(node => node.props.type !== 'file').props.onChange({ currentTarget: { value: '2' } }) })
  await page.press(zh.confSure)
  await page.press(zh.submit)
  await page.press(zh.continue)
  assert.ok(page.shows().includes(t('practiceDone', { correct: 2, total: 2 })))
  await page.press(zh.submit)
  assert.equal(page.drafts.length, 1)
  assert.match(page.drafts[0], /下列哪个是质数？[\s\S]*B\. 23/u)
  await page.leave()
})

test('a board, a course and a cheat sheet open from below the answer', async () => {
  const page = await answerOf([
    settled('call_board', 'aha_whiteboard', { kind: 'aha-tutor/board', threadId: 'thd_1', jobId: 'job_1', title: '勾股定理', mode: 'explain' }),
    settled('call_course', 'aha_course', { kind: 'aha-tutor/course', courseId: 'crs_1', goal: '学会几何' }),
    settled('call_sheet', 'aha_cheatsheet', { kind: 'aha-tutor/sheet', sheetId: 'sht_1', title: '几何公式' }),
    settled('call_learner', 'aha_learner', undefined),
  ])
  for (const shown of ['勾股定理', '学会几何', '几何公式']) assert.ok(page.shows().includes(shown), shown)
  assert.ok(!page.shows().includes(zh.navProfile), 'what the teacher only read is not shown')
  assert.deepEqual(page.opened, [], 'nothing opens by itself: the card among the steps does that, once')
  await page.press(zh.openBoard)
  assert.deepEqual(page.opened, [['board', { threadId: 'thd_1', jobId: 'job_1' }]])
  await page.leave()
})

test('an answer that made nothing, or failed to, has no cards', async () => {
  assert.equal((await answerOf([])).shows(), null)
  assert.equal((await answerOf([settled('call_glob', 'glob', undefined)])).shows(), null)
  const failed = settled('call_failed', 'aha_quiz', undefined, { isError: true, content: [{ type: 'text', text: 'no questions' }] })
  const running = { root: { callId: 'call_running', name: 'aha_quiz', args: { text: () => undefined } } }
  const page = await answerOf([failed, running])
  assert.equal(page.shows(), null)
  // The result may arrive after the cards were first drawn.
  await page.publish([failed, quiz('call_running')])
  assert.ok(page.shows().includes(PRIME.prompt))
  await page.leave()
})

test('a quiz keeps its place while the learner looks at another page', async () => {
  const calls = [quiz('call_kept')]
  const first = await answerOf(calls)
  await first.press('21')
  await first.press(zh.confSure)
  await first.press(zh.submit)
  await first.press(zh.continue)
  await first.leave()
  const back = await answerOf(calls)
  assert.ok(back.shows().includes(EVEN.prompt), 'at the question they had come to')
  await back.leave()
  // The same call id in another conversation is another quiz.
  const other = await answerOf(calls, { session: 'session_2' })
  assert.ok(other.shows().includes(PRIME.prompt))
  await other.leave()
})

test('a question whose answer was shown is not asked again when the learner comes back', async () => {
  const calls = [quiz('call_seen')]
  const first = await answerOf(calls)
  await first.press('21')
  await first.press(zh.confSure)
  await first.press(zh.submit)
  assert.ok(first.shows().includes(zh.incorrect))
  // Off to another page without pressing 「继续」.
  await first.leave()
  const back = await answerOf(calls)
  assert.ok(back.shows().includes(EVEN.prompt) && !back.shows().includes(PRIME.options[1].text), 'on to the next one')
  // A slip can still be taken back, and then the question is open again.
  await back.press(zh.takeBackDo)
  assert.ok(back.shows().includes(PRIME.prompt))
  await back.leave()
  const again = await answerOf(calls)
  assert.ok(again.shows().includes(PRIME.prompt), 'and stays open')
  await again.leave()
})

test('an earlier quiz nobody answered is one line that opens it; one begun stays open', async () => {
  const skipped = await answerOf([quiz('call_skipped')])
  assert.ok(skipped.shows().includes(PRIME.prompt))
  await skipped.turnStarts(8)
  assert.ok(!skipped.shows().includes(PRIME.prompt), 'the learner has moved on')
  assert.ok(skipped.shows().includes('质数') && skipped.shows().includes(t('examQuestions', { count: 2 })))
  await skipped.press(zh.open)
  assert.ok(skipped.shows().includes(PRIME.prompt))
  await skipped.leave()

  const begun = await answerOf([quiz('call_begun')])
  await begun.press('23')
  await begun.press(zh.confSure)
  await begun.press(zh.submit)
  await begun.press(zh.continue)
  await begun.turnStarts(8)
  assert.ok(begun.shows().includes(EVEN.prompt), 'asking the teacher something does not close it')
  await begun.leave()

  const half = await answerOf([quiz('call_half')])
  await half.press('23')
  await half.turnStarts(8)
  assert.ok(half.shows().includes(PRIME.prompt), 'nor one with an answer picked but not submitted')
  await half.leave()

  const passed = await answerOf([quiz('call_passed')])
  await passed.press(zh.skip)
  await passed.press(zh.skip)
  await passed.turnStarts(8)
  assert.ok(passed.shows().includes(t('practiceDone', { correct: 0, total: 2 })), 'one gone through without an answer is done, not new')
  await passed.leave()
})

test('a question is begun once anything is put into it, a hint taken included', () => {
  const ORDER = { kind: 'order', options: [{ id: 'a' }, { id: 'b' }] }
  const draft = more => ({ response: '', confidence: null, hints: 0, pictures: [], ...more })
  for (const [item, untouched, touched] of [
    [PRIME, draft({}), draft({ response: 'b' })],
    [EVEN, draft({}), draft({ hints: 1 })],
    [EVEN, undefined, draft({ confidence: 'sure' })],
    [{ kind: 'multi' }, draft({ response: [] }), draft({ response: ['a'] })],
    [ORDER, draft({ response: ['a', 'b'] }), draft({ response: ['b', 'a'] })],
    [{ kind: 'work' }, {}, draft({ pictures: [{ id: 'p1' }] })],
  ]) {
    assert.equal(isBegun(item, untouched), false, `${item.kind}: untouched`)
    assert.equal(isBegun(item, touched), true, `${item.kind}: touched`)
  }
})

test('among the steps a quiz only says where its questions are', async () => {
  const { root: block } = quiz('call_step')
  const card = more => h(bundle.ToolCard, { toolName: 'aha_quiz', callId: 'call_step', phase: 'result', block, rpc: { call: async () => ({ ok: true, value: null }) }, t, language: 'zh', dsh: {}, ...more })
  const renderer = await draw(card({}))
  const text = textOf(renderer.root)
  assert.ok(text.includes(zh.quizBelow) && text.includes('质数'))
  assert.ok(!text.includes(PRIME.prompt), 'answering it in two places would split the answers')
  await act(async () => renderer.update(card({ phase: 'running', block: { args: { text: () => undefined } } })))
  assert.ok(textOf(renderer.root).includes(zh.makingPractice))
  assert.ok(en.quizBelow, 'in both languages')
})
