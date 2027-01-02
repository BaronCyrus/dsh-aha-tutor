// 从卷子学 as the learner sees it: its pages over the real host of
// fixtures/papers/host.mjs, whose checks every call of theirs goes through.

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h, useState } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { TEST_PAPER } from '../src/core/test-paper.js'
import { paperMaterialId } from '../src/core/test-paper-material.js'
import { TutorError } from '../src/host/generate.js'
import { createRoutes, createRpcHandler } from '../src/host/rpc.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { backOutcomes, byIdea, bySection, gapLines, ideasToLearn, inPageOrder, keepLines, longFiles, nextFor, outlineCheck, pagesIn, paperFiles, paperStanding, questionNumbers, questionsGained, readingCalls, showGaps, STATE_TONES, standingWords } from '../src/ui/test-paper.js'
import { DAY, fixture, IDEAS, lessonOf, NOTES, PDF, PHOTO, refOf, setup } from './fixtures/papers/host.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const say = (key, values) => format(zh[key] ?? key, values)
const inEnglish = (key, values) => format(en[key] ?? key, values)

// ── what the pages say, without a page ──────────────────────────────────────

const q = (number, state, more = {}) => ({ id: `qst_${number}`, number: String(number), kind: 'choice', state, ...more })

test('questions are named by their numbers, and counted once there are many', () => {
  assert.deepEqual([[q(3)], [q(3), q(16)], ['3', '9']].map(list => questionNumbers(say, list)), ['第 3 题', '第 3、16 题', '第 3、9 题'])
  assert.equal(questionNumbers(say, [1, 2, 3, 4, 5, 6, 7, 8].map(n => q(n))), '第 1、2、3、4、5、6 题等 8 题')
  assert.deepEqual([[q(3)], [q(3), q(16)]].map(list => questionNumbers(inEnglish, list)), ['question 3', 'questions 3, 16'])
  for (const state of Object.keys(STATE_TONES)) assert.ok(zh[`tpState_${state}`] && en[`tpState_${state}`], state)
})

test('a paper says how many calls its reading takes: two pages to one, and one for the ideas', () => {
  assert.equal(readingCalls({ files: [{ kind: 'pdf', pages: 5 }] }), 4)
  assert.equal(readingCalls({ files: [{ kind: 'pdf', pages: 2 }, { kind: 'text', pages: 0 }] }), 3)
  assert.equal(readingCalls({}), 1)
})

test('what comes next follows from how the questions stand', () => {
  const next = (states, course = null) => nextFor(states.map((state, index) => q(index + 1, state, { kind: state === 'listed' ? 'essay' : 'choice' })), course).kind
  const [draft, ready] = [{ status: 'blueprint' }, { status: 'ready' }]
  for (const [want, ...given] of [
    ['which', ['open', 'open', 'listed']],
    ['more', ['open', 'can']],
    ['more', ['open', 'learn'], draft],
    ['nothing', ['can', 'can', 'listed']],
    ['course', ['can', 'learn']],
    ['course', ['back', 'learn']],
    ['draft', ['planned', 'can'], draft],
    ['learn', ['planned', 'can'], ready],
    ['learn', ['open', 'planned'], ready],
    ['learn', ['done', 'variant'], ready],
    ['finished', ['done', 'can', 'done'], ready],
    ['finished', ['done']],
  ]) assert.equal(next(...given), want, JSON.stringify(given))
  const standing = paperStanding([q(1, 'back'), q(2, 'wrong'), q(3, 'hinted'), q(4, 'learn'), q(5, 'open'), q(6, 'done'), q(7, 'can'), q(8, 'listed', { kind: 'listening' })])
  assert.deepEqual(Object.fromEntries(['back', 'left', 'todo', 'done', 'can'].map(name => [name, standing[name].map(question => question.number).join('')])), { back: '123', left: '45', todo: '123456', done: '6', can: '7' })
  assert.equal(standing.asked, 7, 'what is only listed is no question to do')
})

test('questions are shown by section, and by idea with the open ones first', () => {
  const paper = {
    sections: [{ id: 's1', title: '一' }, { id: 's2', title: '二' }],
    ideas: [{ id: 'k1', name: '集合' }, { id: 'k2', name: '导数' }, { id: 'k3', name: '没有题' }],
    questions: [q(1, 'can', { section: 's1', ideas: ['k1'] }), q(2, 'learn', { section: 's1', ideas: ['k2'] }), q(3, 'open', { ideas: [] }), q(4, 'done', { section: 's2', ideas: ['k1', 'k2'] }), q(5, 'listed', { kind: 'essay' })],
  }
  assert.deepEqual(bySection(paper).map(({ section, questions }) => [section?.title ?? null, questions.map(question => question.number).join('')]), [['一', '12'], [null, '3'], ['二', '4'], [null, '5']])
  const { rows, left } = byIdea(paper)
  assert.deepEqual([rows.map(({ idea, questions }) => [idea.name, questions.length]), left.map(question => question.number)], [[['导数', 2], ['集合', 2]], ['3']])
  assert.equal(ideasToLearn(paper.questions.filter(question => question.state !== 'can')), 2)
})

test('what the reading may have missed is said in words; points that do not add up only when nothing else explains it', () => {
  const gaps = more => ({ pages: [], missing: [], cut: [], count: null, points: null, ...more })
  assert.deepEqual(gapLines(say, null), [])
  assert.deepEqual(gapLines(say, gaps({ pages: [2, 3], missing: ['4'], cut: ['14'], points: { said: 100, read: 90 } })), ['第 2、3 页没读出来。', '可能漏了第 4 题。', '第 14 题可能没读全。'])
  assert.deepEqual(gapLines(say, gaps({ count: { said: 16, read: 15 }, points: { said: 100, read: 90 } })), ['卷子上写着 16 题，读出来 15 题。'])
  assert.deepEqual(gapLines(say, gaps({ points: { said: 100, read: 90 } })), ['卷子上写着 100 分，读出来的题加起来 90 分。'])
  assert.deepEqual(standingWords(say, { done: 2, back: 1, wrong: 1, hinted: 1, can: 9, listed: 3 }), ['会了 2', '可以回到原题 3', '会做 9'])
  assert.deepEqual(standingWords(say, undefined), [])
})

test('an outline is checked for the questions it leaves out, and a change for those it takes in', () => {
  const [material, other] = [paperMaterialId('epr_aaaaaaaa'), paperMaterialId('epr_bbbbbbbb')]
  const lesson = (id, sources) => ({ id, title: id, sources })
  const units = lessons => [{ lectures: [{ lessons }] }]
  const source = (key, materialId = material) => ({ materialId, key, title: `第${key.slice(4)}题 导数` })
  const paper = { questions: [q(1, 'planned'), q(2, 'planned'), q(3, 'can'), q(4, 'done'), q(5, 'listed'), q(6, 'learn')] }
  const { wanted, left } = outlineCheck(paper, units([lesson('a', [source('qst_1'), source('qst_2', other)])]), material)
  assert.deepEqual([wanted.map(question => question.number).join(''), left.map(question => question.number).join('')], ['1246', '26'], 'another paper with the same numbers is another paper')
  assert.equal(outlineCheck(paper, undefined, material).left.length, 3)
  const gained = questionsGained({ units: units([lesson('a', [source('qst_1')])]) }, { units: units([lesson('a', [source('qst_1'), source('qst_2')]), lesson('b', [{ materialId: 'mat_book00001', first: 1, last: 2, title: '第一章' }]), lesson('c', [source('qst_6')])]) })
  assert.deepEqual(gained.map(({ lesson: { id }, questions }) => [id, questions.map(entry => entry.key)]), [['a', ['qst_2']], ['c', ['qst_6']]])
})

test('a round of going back says of each question what it still needs', () => {
  const items = [1, 2, 3, 4, 5, 6].map(n => ({ context: { number: String(n), source: { questionId: `qst_${n}` } } }))
  const right = { correct: true, hintsUsed: 0, confidence: 'sure' }
  const results = [{ index: 0, ...right }, { index: 1, ...right, hintsUsed: 1 }, { index: 2, ...right, confidence: 'guess' }, { index: 3, correct: false }, { index: 4, ...right, takenBack: true }]
  assert.deepEqual(backOutcomes(items, results).map(entry => [entry.number, entry.outcome]), [['1', 'variant'], ['2', 'hinted'], ['3', 'hinted'], ['4', 'wrong']])
})

test('the files of a paper come in page order, without what a computer leaves among them', () => {
  const named = (...names) => names.map(name => ({ name }))
  assert.deepEqual(inPageOrder(named('IMG_10.jpg', 'IMG_9.jpg', 'IMG_1.jpg')).map(file => file.name), ['IMG_1.jpg', 'IMG_9.jpg', 'IMG_10.jpg'])
  assert.deepEqual(paperFiles(named('.DS_Store', '~$卷子.docx', '卷子.docx', '答案.PDF', '录音.mp3', '说明')).map(file => file.name), ['卷子.docx', '答案.PDF'])
  // A paper read at once is taken whole; of a longer file it may be a part.
  const photos = count => Array.from({ length: count }, () => ({ kind: 'image' }))
  assert.deepEqual([longFiles([{ kind: 'pdf', pages: 11 }, ...photos(1)]), longFiles(photos(20)), pagesIn([{ kind: 'pdf', pages: 11 }, { kind: 'text' }, ...photos(2)])], [[], [], 13])
  assert.deepEqual(longFiles([{ kind: 'pdf', pages: 30 }, { kind: 'pdf', pages: 1 }, ...photos(1)]), [{ kind: 'pdf', pages: 30 }])
})

test('the lines of a question stay lines, a table stays one, and gaps to fill in stay gaps', () => {
  assert.equal(keepLines('(1) 证明；\n(2) 求值.\n\n下一段'), '(1) 证明；  \n(2) 求值.\n\n下一段')
  assert.equal(keepLines('数据如下：\n| a | b |\n| - | - |\n| 1 | 2 |\n求平均数'), '数据如下：\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n求平均数')
  assert.equal(showGaps('只有一个 ____ 空'), '只有一个 ____ 空')
  assert.equal(showGaps('则 $a_n=$____，$S_n=$______。'), '则 $a_n=$＿＿＿，$S_n=$＿＿＿＿。')
  for (const same of ['x_1 和 __粗体__', '$a___b$ 与 $c___d$', '`___` 与 `___`', '上\n___\n下', '\\_\\_\\_ 与 \\_\\_\\_']) assert.equal(showGaps(same), same)
})

// ── on the page ─────────────────────────────────────────────────────────────

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-test-paper-'))
  const ui = name => join(root, 'tests', 'fixtures', 'ui', name)
  await build({
    config: false,
    entry: { pages: ui('test-paper.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': ui('primitives.js') },
    plugins: [{ name: 'no-pdf', resolveId: id => (id === './book.js' ? ui('book.js') : null) }],
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^pages\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
  const store = new Map()
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) }
  Object.assign(globalThis, {
    window: { localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {} },
    localStorage: storage,
    document: { baseURI: 'http://dsh.test/', addEventListener() {}, removeEventListener() {} },
    shelf: Object.assign([], { fail: null }),
  })
})
after(async () => {
  for (const name of ['window', 'localStorage', 'document', 'shelf']) delete globalThis[name]
  await rm(outDir, { recursive: true, force: true })
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))

// The app on one of its screens, over the host of `context`. Where it goes from
// there is shown when it is one of these, else noted in `went`. answers: of
// endpoints the host of the tests does not have.
async function open(context, screen, params = {}, { answers = {}, language = 'zh' } = {}) {
  const handler = createRpcHandler(createRoutes({ testPapers: context.papers, lessons: context.lessons, courses: context.courses, learner: context.learner, jobs: context.jobs }))
  const calls = []
  const toasts = []
  const went = []
  let busy = 0
  const counted = async work => { busy += 1; try { return await work() } finally { busy -= 1 } }
  const api = {
    call: (endpoint, payload = {}) => counted(async () => {
      calls.push([endpoint, structuredClone(payload)])
      if (answers[endpoint]) { const value = await answers[endpoint](payload); if (value instanceof Error) throw value; return structuredClone(value ?? null) }
      const reply = await handler(endpoint, payload)
      if (!reply.ok) throw Object.assign(new Error(reply.error.message), { code: reply.error.code })
      return structuredClone(reply.value)
    }),
    follow: first => counted(async () => {
      if (!first?.job) return first
      const ended = await context.jobs.wait(first.job.id)
      if (ended?.status !== 'done') throw Object.assign(new Error(ended?.error?.message ?? ended?.status), { code: ended?.error?.code ?? ended?.status })
      return structuredClone(ended.result)
    }),
    run: async (endpoint, payload) => api.follow(await api.call(endpoint, payload)),
    cancel: id => api.call('job/cancel', { id }),
  }
  const screens = { home: bundle.HomeScreen, testpaper: bundle.TestPaperScreen, practice: bundle.PracticeScreen }
  const extra = {}
  function App() {
    const [route, setRoute] = useState([screen, params])
    const navigate = (to, next = {}) => { went.push([to, next]); setRoute([to, next]) }
    const Screen = typeof route[0] === 'function' ? route[0] : screens[route[0]]
    return h(bundle.AppContext.Provider, { value: { api, t: language === 'zh' ? say : inEnglish, language, settings: {}, navigate, toast: line => toasts.push(line), ...extra } }, Screen ? h(Screen, { key: JSON.stringify(route), ...route[1] }) : `→ ${route[0]}`)
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(h(App)) })
  // Until nothing is asked of the host any more.
  const settle = async () => {
    for (let quiet = 0; quiet < 4; quiet += 1) {
      await act(async () => { await new Promise(resolve => setImmediate(resolve)) })
      if (busy) quiet = -1
    }
  }
  await settle()
  const dialog = () => renderer.root.findAll(node => node.props?.role === 'dialog' && typeof node.type === 'string').at(-1)
  const buttons = (label, scope = dialog() ?? renderer.root) => scope.findAll(node => node.type === 'button' && (textOf(node).includes(label) || node.props['aria-label'] === label))
  const page = {
    calls, toasts, went, settle,
    shows: () => textOf(renderer.root),
    find: test => renderer.root.findAll(test)[0],
    button: (label, scope) => buttons(label, scope)[0],
    dialog,
    async press(label, { nth = 0, scope } = {}) {
      const found = buttons(label, scope)[nth]
      assert.ok(found, `no button ${label} in: ${textOf(renderer.root).slice(0, 1500)}`)
      assert.ok(!found.props.disabled, `${label} is off`)
      await act(async () => { await found.props.onClick({ stopPropagation() {}, preventDefault() {} }) })
      await settle()
    },
    field: label => renderer.root.findAll(node => ['input', 'textarea', 'select'].includes(node.type) && (node.props['aria-label'] === label || node.parent?.type === 'label' && textOf(node.parent).startsWith(label)))[0],
    // A material of the library's list ticked.
    async pick(title) { await act(async () => { page.find(node => node.type === 'label' && textOf(node).includes(title)).findByType('input').props.onChange() }); await settle() },
    async type(label, value) { await act(async () => { page.field(label).props.onChange({ currentTarget: { value } }) }) },
    // A question of the list, opened up or not.
    question: number => renderer.root.findAll(node => node.props?.className === 'aha-tpQuestion').find(node => textOf(node.findAll(child => child.props?.className === 'aha-tpNumber' && typeof child.type === 'string')[0]) === String(number)),
    async openQuestion(number) { await page.press('', { scope: page.question(number).findAll(node => node.props?.className === 'aha-tpHead')[0].parent }); return page.question(number) },
    state: number => textOf(page.question(number).findAll(node => String(node.props?.className).includes('aha-tpState') && typeof node.type === 'string')[0]),
    // Answers the question on show: picks these options, says how sure, hands it in and goes on.
    async answer(letters, { sure = zh.confSure, hint = false, stay = false } = {}) {
      if (hint) await page.press(zh.hint)
      for (const letter of letters) await page.press(`${letter}.`)
      await page.press(sure)
      await page.press(zh.submit)
      if (!stay) await page.onward()
    },
    onward: () => page.press(buttons(zh.continue)[0] ? zh.continue : zh.confirm),
    sent: endpoint => calls.filter(([name]) => name === endpoint).map(([, payload]) => payload),
    images: () => renderer.root.findAll(node => node.type === 'img').map(node => node.props.src),
    leave: () => act(async () => renderer.unmount()),
  }
  return page
}

// The learner is done with these lessons of the paper's course, by their place.
async function learn(context, courseId, ...places) {
  const { units } = await context.courses.readCourse(courseId)
  const lessons = units.flatMap(unit => unit.lectures).flatMap(lecture => lecture.lessons)
  const ended = []
  for (const place of places) ended.push(await context.lessons.complete({ courseId, lessonId: lessons[place - 1].id }))
  return ended
}
const blueprint = request => ({ title: '单调性与恒成立', subject: 'math', units: [{ title: '导数', lectures: [{ title: '第一讲', lessons: [lessonOf('看导数的符号', '导数与函数的单调性', [refOf(request.user, 3)]), lessonOf('恒成立问题怎么转化', '恒成立问题', [refOf(request.user, 16)])] }] }] })

test('from a file to the last variant: read, done once, learned, done again', async t => {
  const context = await setup(t, { blueprint })
  const { papers, store, shelf, idle } = context
  const { paperId } = await papers.create({ materialIds: [PDF] })
  const page = await open(context, 'testpaper', { paperId })
  // Its pages are drawn here, then it is read without being asked.
  assert.deepEqual(globalThis.shelf.splice(0).map(([what, value]) => [what, value]), [['open', PDF], ['sheet', 1], ['sheet', 2], ['sheet', 3], ['close', PDF]])
  assert.deepEqual([page.sent('testpaper/page').length, page.sent('testpaper/read')], [3, [{ paperId }]])
  assert.match(page.shows(), /高三数学周测（五）.*数学 · 16 题 · 100 分 · 80 分钟 · 3 页/u)
  assert.ok(page.shows().includes(zh.tpWhich) && page.button(zh.tpDoOnce) && page.button(zh.tpTick) && page.button(zh.tpAll))
  assert.equal(page.state(3), zh.tpState_open)

  // Done once, six at a time: right, wrong, by a guess, with a hint, passed over, right.
  await page.press(zh.tpDoOnce)
  assert.ok(page.shows().includes(zh.tpFirstHint) && page.shows().includes('第 1 题'))
  await page.answer('B')
  await page.answer('A', { stay: true })
  assert.ok(page.shows().includes(zh.incorrect) && page.shows().includes(zh.tpKeyTeacher))
  await page.onward()
  assert.match(page.shows(), /第 2 题没答对。点错了？/u)
  await page.answer('B', { sure: zh.confGuess })
  await page.answer('B', { hint: true })
  await page.press(zh.skip)
  await page.answer('C')
  assert.match(page.shows(), /这一轮：会做 2 题，要学 4 题.*要学的：第 2、3、4、5 题/u)
  assert.ok(page.button(say('tpNextRound', { count: 10 })))
  await idle()
  const { questions, tries } = await shelf.read(paperId)
  assert.deepEqual(questions.slice(0, 6).map(question => question.mark), ['can', 'learn', 'learn', 'learn', 'learn', 'can'])
  assert.deepEqual(Object.values(tries).flat().map(entry => entry.run), Array(6).fill('first'))
  await page.press(zh.tpToPaper)
  assert.match(page.shows(), /说了 6 题：会做 2，要学 4。还有 10 题没说。/u)
  assert.deepEqual([page.state(1), page.state(2), page.state(7)], ['会做', '要学', '还没说'])

  // The learner puts some of it right by hand, and takes the rest as it is.
  for (const number of [2, 4, 5]) { const row = await page.openQuestion(number); await page.press(zh.tpMarkCan, { scope: row }) }
  await page.press(zh.tpTick)
  for (const number of [7, 8, 9, 10, 11, 12, 13, 14, 15]) await page.press(zh.tpCan, { scope: page.question(number) })
  assert.match(page.shows(), /会做 14 题，要学 2 题。没点的都算要学。/u)
  await page.press(zh.tpTicked)
  assert.match(page.shows(), /要学 2 题，考 2 个知识点/u)

  // A course for the two: its outline is looked over there, and here it is waited for.
  await page.press(zh.tpMakeCourse)
  const [, { courseId }] = page.went.at(-1)
  assert.equal(page.went.at(-1)[0], 'craft')
  await idle()
  await store.updateJson(store.paths.course(courseId), null, course => ({ ...course, status: 'ready' }))
  await page.leave()

  const second = await open(context, 'testpaper', { paperId })
  assert.match(second.shows(), /2 题要学还在课里 2/u)
  assert.ok(second.button(say('tpLearnOn', { title: '看导数的符号' })) && !second.shows().includes('回到原题（'))
  await learn(context, courseId, 1)
  await second.leave()
  const third = await open(context, 'testpaper', { paperId })
  await third.press(say('tpBack', { questions: '第 3 题' }))
  assert.deepEqual(third.sent('testpaper/round').at(-1), { paperId, run: 'back', questionIds: [questions[2].id], skip: [] })
  await third.answer('A')
  assert.match(third.shows(), /做对 0 \/ 1 题第 3 题还没做对。.*明天它会回到错题本里。.*导数与函数的单调性/u)
  await third.press(zh.tpToPaper)
  assert.equal(third.state(3), zh.tpState_wrong)
  await third.press(zh.tpDoBack, { scope: await third.openQuestion(3) })
  await third.answer('B', { hint: true })
  assert.match(third.shows(), /做对 1 \/ 1 题第 3 题做对了，但看了提示或是蒙的/u)
  await third.press(zh.tpToPaper)
  assert.equal(third.state(3), zh.tpState_hinted)
  await third.press(say('tpBack', { questions: '第 3 题' }))
  await third.answer('B')
  assert.match(third.shows(), /第 3 题做对了。再做对一道变式，就算会了。/u)
  await third.press(say('tpVariant', { questions: '第 3 题' }))
  assert.ok(third.shows().includes('第 3 题的变式') && third.shows().includes('变式1'))
  // A round of variants nobody gets right asks for more of them.
  for (let n = 1; n <= 3; n += 1) { await third.press(third.button('错一') ? '错一' : '错二'); await third.press(zh.confSure); await third.press(zh.submit); await third.onward() }
  assert.match(third.shows(), /第 3 题还差一道自己做对的变式/u)
  await third.press(zh.tpVariantMore)
  assert.equal(third.sent('testpaper/variants').at(-1).fresh, true)
  await third.press('对的'); await third.press(zh.confSure); await third.press(zh.submit); await third.onward()
  await third.press(zh.skip); await third.press(zh.skip)
  assert.match(third.shows(), /✓ 第 3 题会了/u)
  await third.press(zh.tpToPaper)
  assert.deepEqual([third.state(3), third.state(16)], [zh.tpState_done, zh.tpState_planned])
  assert.match(third.shows(), /2 题要学会了 1 · 还在课里 1/u)
  await third.leave()
  // The next day the one that was wrong is among the course's mistakes, still of the paper.
  context.pass(DAY)
  const due = await open(context, 'practice', { courseId, mistakes: true })
  assert.match(due.shows(), /函数 .*单调递减区间/u)
  await due.answer('B')
  assert.deepEqual(due.sent('lesson/record').at(-1).source, { kind: 'original', paperId, questionId: questions[2].id, courseId })
  await due.leave()
})

test('an answer given by mistake is taken back, before learning and after', async t => {
  const context = await setup(t, { blueprint })
  const { shelf, papers, ids } = context
  const paperId = await context.readPaper()
  const [one, three] = await ids(paperId, '1', '3')
  const page = await open(context, 'practice', { paperId, run: 'first', questionIds: [one, three] })
  await page.answer('A', { stay: true })
  await page.press(zh.takeBack)
  assert.deepEqual(page.sent('testpaper/take-back').map(({ source }) => source), [{ kind: 'original', paperId, questionId: one }])
  assert.ok(page.shows().includes(zh.takenBackHintPlain) && !page.shows().includes(zh.takenBackHint), 'it comes back in no round of mistakes')
  assert.equal((await shelf.read(paperId)).questions[0].mark, undefined)
  await page.press(zh.continue)
  await page.answer('B')
  assert.match(page.shows(), /这一轮：会做 1 题，要学 0 题/u, 'the one taken back says nothing')
  await page.leave()

  await papers.mark({ paperId, marks: {}, all: true })
  await papers.mark({ paperId, marks: { [three]: 'learn' } })
  const { courseId, job } = await papers.startCourse({ paperId })
  await context.wait(job)
  await learn(context, courseId, 1, 2)
  const back = await open(context, 'practice', { paperId, run: 'back', questionIds: [three] })
  await back.answer('A', { stay: true })
  await back.press(zh.takeBack)
  assert.deepEqual(back.sent('item/take-back').map(({ courseId: from, source }) => [from, source.questionId]), [[courseId, three]])
  assert.deepEqual([(await shelf.read(paperId)).tries[three].map(entry => entry.run), back.shows().includes(zh.takenBackHint)], [['first'], true])
  await back.leave()
})

test('a round goes on where the last one stopped, and a slip is named by the number on the paper', async t => {
  const context = await setup(t, { blueprint })
  const { papers, ids, shelf } = context
  const paperId = await context.readPaper()
  const page = await open(context, 'practice', { paperId, run: 'first' })
  for (let n = 1; n <= 6; n += 1) await page.press(zh.skip)
  const asked = (await shelf.read(paperId)).questions.slice(0, 6).map(question => question.id)
  await page.press(say('tpNextRound', { count: 10 }))
  assert.deepEqual(page.sent('testpaper/round').map(({ skip }) => skip), [[], asked])
  assert.match(page.shows(), /1\/6.*第 7 题/u)
  await page.leave()
  // Without a course what was done wrong can be gone back to all the same, and that alone.
  const [three, sixteen] = await ids(paperId, '3', '16')
  const back = await open(context, 'practice', { paperId, run: 'back', questionIds: [three, sixteen] })
  await back.answer('A')
  assert.ok(back.shows().includes(say('takeBackAsk', { n: 3 })), back.shows())
  await back.press(zh.skip)
  await back.press(zh.tpToPaper)
  await papers.mark({ paperId, marks: {}, all: true })
  await back.leave()
  const paper = await open(context, 'testpaper', { paperId })
  assert.ok(paper.button(zh.tpMakeCourse))
  await paper.press(say('tpBack', { questions: '第 3 题' }))
  assert.deepEqual(paper.sent('testpaper/round').at(-1).questionIds, [three])
  await paper.leave()
})

test('a long paper waits to be read, one that stopped can go on, and what was not read is named', async t => {
  let fail = true
  const context = await setup(t, { read: ({ user }, usual) => { if (fail && /page 3/u.test(user)) return '读不出来'; return usual() }, ideas: () => ({ ideas: [{ name: '集合的运算', questions: [1, 2, 3] }] }) })
  const { papers, store } = context
  await store.updateJson(store.paths.material(PDF), null, meta => ({ ...meta, pages: 14 }))
  const { paperId } = await papers.create({ materialIds: [PDF] })
  const page = await open(context, 'testpaper', { paperId })
  assert.deepEqual([page.sent('testpaper/page').length, page.sent('testpaper/read').length], [0, 0])
  assert.ok(page.shows().includes(say('tpReadLong', { pages: 14, calls: 8 })))
  context.llm.stream = async () => { throw new TutorError('llm-auth', 'Signed out') }
  await page.press(zh.tpReadStart)
  assert.ok(page.shows().includes(zh.tpStopped) && page.shows().includes(zh['err_llm-auth']) && page.button(zh.retry))
  await page.leave()

  const again = await setup(t, { read: ({ user }, usual) => (fail && /page 3/u.test(user) ? '读不出来' : usual()), ideas: () => ({ ideas: [{ name: '集合的运算', questions: [1, 2, 3] }] }) })
  const { paperId: short } = await again.papers.create({ materialIds: [PDF] })
  const partly = await open(again, 'testpaper', { paperId: short })
  assert.match(partly.shows(), /读得对不对，看一眼第 3 页没读出来。.*第 14 题可能没读全。/u)
  assert.match(partly.shows(), /还有 11 题没列出知识点。/u)
  fail = false
  again.said({})
  await partly.press(zh.tpReadRest)
  assert.equal(partly.shows().includes(zh.tpGapsTitle), false)
  assert.ok(partly.question(16))
  await partly.leave()
})

test('photos and text are papers too, answers can be added, and a model without eyes says so', async t => {
  const context = await setup(t, { read: ({ user }) => (/答案/u.test(user) ? [{ a: '1', answer: 'A' }, { a: '2', answer: 'B' }].map(row => JSON.stringify(row)).join('\n') : fixture('math-1-2')) })
  const { papers, shelf } = context
  const { paperId } = await papers.create({ materialIds: [PHOTO] })
  await papers.savePage({ paperId, n: 1, image: '/9j/4AECAw==', width: 800, height: 1000, lines: [] })
  const page = await open(context, 'testpaper', { paperId })
  assert.ok(page.question(14) && page.button(zh.tpSeePages))
  const first = await page.openQuestion(1)
  await page.press(zh.tpSeeAnswer, { scope: first })
  assert.ok(page.shows().includes(zh.tpFrom_teacher))
  // Nothing of the figure is lost though nothing lies on a photo to find it by.
  await page.openQuestion(4)
  assert.deepEqual(page.images(), [`sheet:${paperId}:1`])
  await page.press(say('tpOnPage', { page: 1 }), { scope: page.question(4), nth: 1 })
  assert.equal(page.images().length, 2)
  await page.press('close')
  // The answers arrived apart from it.
  await page.press(zh.moreActions)
  await page.press(zh.tpAddFiles)
  assert.ok(textOf(page.dialog()).includes(zh.tpAddFilesHint) && textOf(page.dialog()).includes(zh.tpDropMore))
  assert.ok(!page.shows().includes('题有原卷答案'))
  await page.leave()
  await papers.addFiles({ paperId, materialIds: [NOTES] })
  await context.wait(papers.read({ paperId }))
  const after = await open(context, 'testpaper', { paperId })
  assert.match(after.shows(), /2 题有原卷答案/u)
  await after.openQuestion(1)
  await after.press(zh.tpSeeAnswer)
  assert.match(after.shows(), /A\. .*原卷的答案.*老师算出来的和原卷不一样/u)
  assert.equal((await shelf.read(paperId)).keys[(await context.ids(paperId, '1'))[0]].from, 'paper')
  await after.press(zh.tpAgain)
  assert.ok(after.shows().includes(zh.tpAgainSame))
  await after.leave()

  context.llm.sees = false
  const { paperId: text } = await papers.create({ materialIds: [PDF, NOTES] })
  await context.draw(text, [1, 2, 3], [{ text: '1. 已知集合 A', left: 0.1, top: 0.1, right: 0.5, bottom: 0.12 }])
  context.said({ read: () => fixture('math-1-2') })
  const blind = await open(context, 'testpaper', { paperId: text })
  assert.ok(blind.shows().includes(zh.tpBlind))
  await blind.leave()
})

test('a question is mended, added and deleted where it stands, and the paper renamed and removed', async t => {
  const context = await setup(t)
  const { shelf, papers } = context
  const paperId = await context.readPaper()
  context.said({ ideas: () => ({ ideas: [{ name: '集合的运算', questions: [1] }] }) })
  const page = await open(context, 'testpaper', { paperId })
  await page.openQuestion(2)
  await page.press(zh.moreActions, { scope: page.question(2) })
  await page.press(zh.tpEdit, { scope: page.question(2) })
  assert.match(page.field(zh.tpFieldPrompt).props.value, /复数/u)
  await page.type(zh.tpFieldPrompt, '改过的题 $x^2$')
  await page.type(zh.tpFieldOptions, '甲\n\n 乙 \n丙')
  await page.type(zh.tpFieldAnswer, 'C')
  await page.press(zh.save)
  assert.deepEqual(page.toasts, [zh.saved])
  let paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions[1].prompt, paper.questions[1].options, paper.printed[paper.questions[1].id].answer], ['改过的题 $x^2$', ['甲', '乙', '丙'], 'C'])
  assert.ok(page.question(2).findAll(node => node.props?.className === 'markdown').length, 'still open')
  await page.press(zh.tpSeeAnswer, { scope: page.question(2) })
  assert.match(page.shows(), /C\. 丙原卷的答案/u)

  // Mended once more, its answer stays as long as nobody touches it.
  assert.ok(!page.shows().includes(zh.tpEditAnew))
  await page.press(zh.moreActions, { scope: page.question(2) })
  await page.press(zh.tpEdit, { scope: page.question(2) })
  assert.equal(page.field(zh.tpFieldAnswer).props.placeholder, zh.tpFieldAnswerKept)
  await page.type(zh.tpFieldPoints, '6')
  await page.press(zh.save)
  paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions[1].points, paper.printed[paper.questions[1].id].answer], [6, 'C'])

  await page.press(zh.moreActions, { scope: page.question(2) })
  await page.press(zh.tpAddAfter, { scope: page.question(2) })
  assert.ok(page.button(zh.save).props.disabled, 'a question needs its number and words')
  await page.type(zh.tpFieldNumber, '2-1')
  await page.type(zh.tpFieldKind, 'short')
  await page.type(zh.tpFieldPrompt, '补上的题')
  await page.press(zh.save)
  paper = await shelf.read(paperId)
  assert.deepEqual(paper.questions.slice(1, 4).map(question => question.number), ['2', '2-1', '3'])
  await page.openQuestion('2-1')
  await page.press(zh.moreActions, { scope: page.question('2-1') })
  await page.press(zh.tpDelete, { scope: page.question('2-1') })
  assert.ok(page.shows().includes(say('tpDeleteConfirm', { number: '2-1' })))
  await page.press(zh.confirm)
  assert.equal(page.question('2-1'), undefined)

  await page.press(zh.moreActions)
  await page.press(zh.tpRename)
  await page.type(zh.tpRename, '第五次周测')
  await page.press(zh.save)
  assert.ok(page.shows().includes('📝 第五次周测'))
  await page.press(zh.moreActions)
  await page.press(zh.tpRemove)
  assert.ok(page.shows().includes(zh.tpRemoveDetail))
  await page.press(zh.confirm)
  assert.deepEqual([page.went.at(-1), (await papers.list()).papers], [['materials', { page: 'papers' }], []])
  await page.leave()
})

test('「讲这题」 on the page of a paper works the question out first, and its title ends outside a formula', async t => {
  const context = await setup(t, { keys: ({ user }) => ({ keys: [...user.matchAll(/^id (q\d+)/gmu)].map(([, id]) => ({ id, answer: 'B', explanation: '讲解' })) }) })
  const paperId = await context.readPaper()
  const [four] = await context.ids(paperId, '4')
  const STEP = JSON.stringify({ say: '先看图。', ops: [{ t: 'title', text: '向量' }] })
  const page = await open(context, 'testpaper', { paperId }, { answers: { 'material/books': () => ({ books: [], start: null }), 'item/explain': payload => { asked.push(payload); return new Error('later') } } })
  const asked = []
  context.said({ other: () => `${STEP}\n${STEP}`, keys: ({ user }) => ({ keys: [...user.matchAll(/^id (q\d+)/gmu)].map(([, id]) => ({ id, answer: 'B', explanation: '讲解' })) }) })
  const row = await page.openQuestion(4)
  await page.press(zh.explainThis, { scope: row })
  assert.deepEqual([asked[0].source, asked[0].shown.unanswered], [{ kind: 'original', paperId, questionId: four }, true])
  const layer = page.shows()
  assert.ok(/如图，在 \$\\triangle ABC\$ 中/u.test(layer) && !/\$[^$]*…/u.test(layer.slice(layer.lastIndexOf('如图，在'))), layer.slice(-400))
  await page.leave()
})

test('by idea, each says its questions and the lessons it is taught in', async t => {
  const context = await setup(t, { blueprint })
  const paperId = await context.readPaper()
  const [three, sixteen] = await context.ids(paperId, '3', '16')
  const paper = await context.shelf.read(paperId)
  await context.papers.mark({ paperId, marks: Object.fromEntries(paper.questions.filter(question => ![three, sixteen].includes(question.id)).map(question => [question.id, 'can'])), all: true })
  const { courseId, job } = await context.papers.startCourse({ paperId })
  await context.wait(job)
  const page = await open(context, 'testpaper', { paperId })
  assert.ok(page.shows().includes(zh.tpDraftReady), 'its outline waits to be looked over')
  await page.press(zh.tpByIdea)
  assert.match(page.shows(), /导数与函数的单调性 · 导数第 3 题 课里会讲第 16 题 课里会讲在课里讲：看导数的符号/u)
  await page.press('第 16 题')
  assert.ok(page.question(16).props['data-open'])
  await page.press('看导数的符号', { scope: page.question(16) })
  const [screen, { courseId: of }] = page.went.at(-1)
  assert.deepEqual([screen, of], ['lesson', courseId])
  await page.leave()
})

test('the paper joins a course there is: those of its subject first, and only what is taught counts', async t => {
  const context = await setup(t, { blueprint })
  const { store, courses } = context
  const paperId = await context.readPaper()
  await context.papers.mark({ paperId, marks: {}, all: true })
  const course = (id, title, subject, more = {}) => ({ id, title, goal: title, emoji: '📘', status: 'ready', filing: { subject }, units: [{ id: `unt_${id.slice(4)}`, title: '一', objectives: [], lectures: [{ id: `lec_${id.slice(4)}`, title: '一', lessons: [{ id: `les_${id.slice(4)}`, title: '第一讲', objectives: [], concepts: [{ id: `cpt_${id.slice(4)}`, name: '集合的运算' }], estMinutes: 20, depth: 'application', requires: [] }] }] }], projects: [], materialIds: [], createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', ...more })
  for (const made of [course('crs_maths00001', '高三数学', 'math'), course('crs_history001', '高三历史', 'history'), course('crs_drafted001', '还没写好', 'math', { status: 'blueprint' }), course('crs_archived01', '收起来的', 'math', { archived: true })]) await store.writeJson(store.paths.course(made.id), made)
  const page = await open(context, 'testpaper', { paperId })
  await page.press(zh.tpJoinCourse)
  assert.match(textOf(page.dialog()), /同是数学的课📘 高三数学0\/1 讲别的课📘 高三历史/u)
  assert.ok(!page.shows().includes('还没写好') && !page.shows().includes('收起来的'))
  context.said({ other: request => { const current = JSON.parse(/<current_blueprint>\n([\s\S]*?)\n<\/current_blueprint>/u.exec(request.user)[1]); current.units[0].lectures[0].lessons.push(lessonOf('看导数的符号', '导数与函数的单调性', [refOf(request.user, 3)])); return current } })
  await page.press('高三数学')
  assert.deepEqual(page.sent('course/add-materials'), [{ courseId: 'crs_maths00001', materialIds: [paperMaterialId(paperId)] }])
  assert.deepEqual(page.went.at(-1), ['craft', { courseId: 'crs_maths00001', edit: true }])
  await context.idle()
  await page.leave()

  // While the change is looked over: which questions lessons are for now, and what is left.
  const detail = await courses.get({ courseId: 'crs_maths00001' })
  const shown = await open(context, bundle.OutlineChange, { course: detail.course, proposal: detail.proposal, progress: detail.progress, onApply() {}, onDiscard() {} })
  assert.match(shown.shows(), /卷子上的题在哪一讲讲.*第1题 → 第一讲/u)
  assert.match(shown.shows(), /第3题、第16题 → 看导数的符号|第3题 → 看导数的符号/u)
  await shown.leave()
  const check = await open(context, bundle.PaperCheck, { course: { ...detail.course, materialIds: [paperMaterialId(paperId)] }, units: detail.proposal.blueprint.units, onAdd: (...args) => asked.push(args) })
  const asked = []
  assert.match(check.shows(), /卷子查漏题 · 高三数学周测（五） 第 2、4、5、6、7、8 题等 13 题还没排进任何一讲/u)
  await check.press(zh.tpPlanRest)
  assert.deepEqual([asked[0][0].paperId, asked[0][1].length], [paperId, 13])
  await check.leave()
})

test('the course page and the end of a lesson lead back to the questions', async t => {
  const context = await setup(t, { blueprint })
  const paperId = await context.readPaper()
  const [three, sixteen] = await context.ids(paperId, '3', '16')
  const paper = await context.shelf.read(paperId)
  await context.papers.mark({ paperId, marks: Object.fromEntries(paper.questions.filter(question => ![three, sixteen].includes(question.id)).map(question => [question.id, 'can'])), all: true })
  const { courseId, job } = await context.papers.startCourse({ paperId })
  await context.wait(job)
  const [ended] = await learn(context, courseId, 1)
  assert.equal(ended.questions[0].questions.length, 1)
  const course = await context.courses.readCourse(courseId)
  const page = await open(context, bundle.CoursePapers, { course })
  assert.match(page.shows(), /📝 高三数学周测（五）可以回到原题 1 · 还在课里 1/u)
  await page.press(say('tpBack', { questions: '第 3 题' }))
  assert.deepEqual(page.went, [['practice', { paperId, run: 'back', questionIds: [three] }]])
  await page.leave()
  // One that waits to join with a change to the outline is not listed yet.
  const waiting = await open(context, bundle.CoursePapers, { course }, { answers: { 'testpaper/for-course': async () => ({ papers: [...(await context.papers.forCourse({ courseId })).papers, { paperId: 'epr_waiting001', title: '还没加进来', questions: [{ id: 'qst_waiting001', number: '1', state: 'learn' }] }] }) } })
  assert.ok(waiting.shows().includes('高三数学周测（五）') && !waiting.shows().includes('还没加进来'))
  await waiting.leave()
  // A course without a paper asks nobody for any.
  const plain = await open(context, bundle.CoursePapers, { course: { ...course, materialIds: [PDF] } })
  assert.deepEqual([plain.calls, plain.shows()], [[], ''])
  await plain.leave()
  // A lesson says which questions it is for, each a way to it, beside the pages it teaches from.
  const [first] = course.units[0].lectures[0].lessons
  const sources = await open(context, bundle.LessonSources, { sources: [...first.sources, { materialId: 'mat_book00001', first: 1, last: 2, title: '第三章', page: 12 }] })
  assert.match(sources.shows(), /^📖 第 12 页 📝 第3题、第16题$/u)
  await sources.press('第16题')
  assert.deepEqual(sources.went, [['testpaper', { paperId, open: sixteen }]])
  await sources.leave()
  const many = await open(context, bundle.LessonSources, { sources: [1, 2, 3, 4, 5].map(n => ({ materialId: paperMaterialId(paperId), first: n, last: n, title: `第${n}题 集合`, key: `qst_many00000${n}` })) })
  assert.equal(many.shows(), '📝 第1题、第2题、第3题、第4题等 5 题')
  await many.leave()
})

test('the library lists papers by how far they are, in either language', async t => {
  const context = await setup(t)
  const paperId = await context.readPaper()
  await context.papers.create({ materialIds: [PHOTO] })
  const [one, two] = await context.ids(paperId, '1', '2')
  await context.papers.mark({ paperId, marks: { [one]: 'can', [two]: 'learn' } })
  for (const [language, words] of [['zh', /高三数学周测（五）数学 · 16 题 · 3 页要学 1会做 1还没说 14/u], ['en', /高三数学周测（五）Maths? · 16 questions · 3 pages1 to learn1 you can do14 not said yet/u]]) {
    const state = { value: await context.papers.list(), loading: false, error: null }
    const page = await open(context, bundle.LibraryPapers, { state }, { language })
    assert.match(page.shows(), words)
    assert.match(page.shows(), language === 'zh' ? /卷子照片.*还没读/u : /卷子照片.*Not read yet/u)
    await page.leave()
  }
  const empty = await open(context, bundle.LibraryPapers, { state: { value: { papers: [] }, loading: false } })
  assert.ok(empty.shows().includes(zh.tpLibraryEmpty))
  await empty.leave()
})

// ── putting one up ──────────────────────────────────────────────────────────

const LIBRARY = [{ id: PDF, title: '高三数学周测（五）.pdf', kind: 'pdf', pages: 3, chars: 10 }, { id: 'mat_longbook01', title: '十年真题.pdf', kind: 'pdf', pages: 320, chars: 10 }]
const beside = { 'material/list': () => LIBRARY, 'plan/today': () => null, 'folder/list': () => ({ folders: [] }), 'library/courses': () => ({ courses: [] }) }

test('files dropped on the home page become a paper at once, and are no materials of the library', async t => {
  const context = await setup(t)
  const sent = []
  const made = []
  const fetched = globalThis.fetch
  globalThis.fetch = async (address, init) => {
    if (init.body.name === '坏的.pdf') return new Response(JSON.stringify({ ok: false, error: { code: 'aha-tutor/unsupported', message: 'x' } }), { status: 400 })
    sent.push([new URL(address).searchParams.get('for'), new URL(address).searchParams.get('folder'), new URL(address).searchParams.get('name')])
    return new Response(JSON.stringify({ ok: true, value: { material: LIBRARY[0] } }), { status: 200 })
  }
  t.after(() => { globalThis.fetch = fetched })
  const page = await open(context, 'home', {}, { answers: { ...beside, 'testpaper/create': payload => { made.push(payload); return { paperId: 'epr_aaaaaaaa1', ...(made.length > 1 ? { known: true } : {}) } }, 'testpaper/get': () => new Error('later') } })
  await page.press(zh.modePaper)
  assert.ok(page.shows().includes(zh.tpDrop) && !page.shows().includes(zh.heroPlaceholder))
  const drop = async files => { await act(async () => {
    const box = page.find(node => node.props?.className === 'aha-tpDrop')
    box.props.onDrop({ preventDefault() {}, currentTarget: {}, dataTransfer: { types: ['Files'], files, items: [] } })
  }); await page.settle() }
  await drop([{ name: 'IMG_10.jpg' }, { name: '.DS_Store' }, { name: 'IMG_2.jpg' }])
  assert.deepEqual(sent, [['paper', null, 'IMG_2.jpg'], ['paper', null, 'IMG_10.jpg']])
  assert.deepEqual([made, page.went.at(-1), page.toasts], [[{ materialIds: [PDF, PDF] }], ['testpaper', { paperId: 'epr_aaaaaaaa1' }], []])
  await page.leave()
  // No paper is made with a page missing.
  const broken = await open(context, 'home', {}, { answers: beside })
  await broken.press(zh.modePaper)
  await act(async () => { broken.find(node => node.props?.className === 'aha-tpDrop').props.onDrop({ preventDefault() {}, currentTarget: {}, dataTransfer: { types: ['Files'], files: [{ name: '好的.pdf' }, { name: '坏的.pdf' }], items: [] } }) })
  await broken.settle()
  assert.deepEqual([broken.sent('testpaper/create'), broken.went, broken.find(node => node.props?.className === 'aha-error') !== undefined], [[], [], true])
  await broken.leave()
})

test('a file longer than a paper is asked which pages it is on', async t => {
  const context = await setup(t)
  const made = []
  const page = await open(context, 'home', {}, { answers: { ...beside, 'testpaper/create': payload => { made.push(payload); return { paperId: 'epr_aaaaaaaa1', known: true } }, 'testpaper/get': () => new Error('later') } })
  await page.press(zh.modePaper)
  await page.press(zh.tpFromLibrary)
  await page.pick('十年真题')
  await page.press(zh.confirm)
  assert.ok(page.shows().includes(zh.tpRangeTitle) && page.shows().includes(say('tpRangeHint', { max: TEST_PAPER.pages })))
  assert.equal(page.field(zh.tpRangeTo).props.value, '40')
  await page.type(zh.tpRangeFrom, '101')
  assert.ok(page.button(zh.confirm).props.disabled, 'it ends before it begins')
  await page.type(zh.tpRangeTo, '150')
  assert.ok(page.button(zh.confirm).props.disabled && page.shows().includes(say('tpRangeOver', { count: 50, max: 40 })))
  await page.type(zh.tpRangeTo, '104')
  await page.press(zh.confirm)
  assert.deepEqual(made, [{ materialIds: ['mat_longbook01'], ranges: { mat_longbook01: { from: 101, to: 104 } } }])
  assert.deepEqual(page.toasts, [zh.tpKnown], 'one that was read before is opened as it is')
  await page.leave()
})

test('the answers at the end of the same file are added by their pages, with room for what the paper has', async t => {
  const context = await setup(t, { read: ({ user }) => (/page 4/u.test(user) ? '{"a":"1","answer":"A"}' : fixture('math-1-2')) })
  const { papers, store, shelf } = context
  await store.updateJson(store.paths.material(PDF), null, meta => ({ ...meta, pages: 60 }))
  const { paperId } = await papers.create({ materialIds: [PDF], ranges: { [PDF]: { from: 41, to: 43 } } })
  const page = await open(context, 'testpaper', { paperId }, { answers: { ...beside, 'material/list': () => [{ ...LIBRARY[0], pages: 60 }] } })
  globalThis.shelf.splice(0)
  await page.press(zh.moreActions)
  await page.press(zh.tpAddFiles)
  await page.press(zh.tpFromLibrary)
  await page.pick('高三数学周测')
  await page.press(zh.confirm)
  assert.ok(page.shows().includes(zh.tpRangeMoreTitle) && page.shows().includes(say('tpRangeMoreHint', { max: 40 })))
  assert.ok(page.button(zh.confirm).props.disabled && !page.shows().includes('现在一共'), 'nothing is chosen for the learner')
  await page.type(zh.tpRangeFrom, '1')
  await page.type(zh.tpRangeTo, '40')
  assert.ok(page.button(zh.confirm).props.disabled && page.shows().includes(say('tpRangeOver', { count: 43, max: 40 })), 'the three there are count')
  await page.type(zh.tpRangeFrom, '58')
  await page.type(zh.tpRangeTo, '58')
  await page.press(zh.confirm)
  assert.deepEqual(page.sent('testpaper/add-files'), [{ paperId, materialIds: [PDF], ranges: { [PDF]: { from: 58, to: 58 } } }])
  assert.deepEqual((await shelf.read(paperId)).pages.map(({ n, page: at }) => [n, at]), [[1, 41], [2, 42], [3, 43], [4, 58]])
  assert.deepEqual(globalThis.shelf.splice(0).filter(([what]) => what === 'sheet'), [['sheet', 58]], 'only the new page is drawn')
  assert.match(page.shows(), /4 页 · 1 题有原卷答案/u)
  await page.leave()
})

// ── its pages ───────────────────────────────────────────────────────────────

test('pages are drawn once each, in the order of the files, and the rest after a break', async () => {
  const { drawPages, fitted, pagesToDraw, scanPicture } = bundle
  const paper = { id: 'epr_pages00001', files: [{ materialId: 'mat_pdf', kind: 'pdf', bytes: 9 }, { materialId: 'mat_photo', kind: 'image' }, { materialId: 'mat_text', kind: 'text' }], pages: [{ n: 1, materialId: 'mat_pdf', page: 4, width: 10 }, { n: 2, materialId: 'mat_pdf', page: 5 }, { n: 3, materialId: 'mat_photo', page: 1 }] }
  assert.deepEqual(pagesToDraw(paper).map(({ file, pages }) => [file.materialId, pages.map(page => page.n)]), [['mat_pdf', [2]], ['mat_photo', [3]]])
  assert.deepEqual([pagesToDraw(null), pagesToDraw({ files: [], pages: [] })], [[], []])
  const [calls, seen] = [[], []]
  const api = { call: async (endpoint, payload) => { calls.push([endpoint, payload.n, payload.image]) } }
  const closed = []
  const openBook = async () => ({ sheet: async page => ({ image: `pdf${page}` }), close: () => closed.push(1) })
  const photo = async id => ({ image: id })
  assert.equal(await drawPages(api, paper, { open: openBook, photo, onPage: (...at) => seen.push(at) }), true)
  assert.deepEqual([calls, seen, closed.length], [[['testpaper/page', 2, 'pdf5'], ['testpaper/page', 3, 'mat_photo']], [[0, 2], [1, 2], [2, 2]], 1])
  const leaving = new AbortController()
  calls.length = 0
  assert.equal(await drawPages(api, paper, { open: openBook, photo, signal: leaving.signal, onPage: done => { if (done === 1) leaving.abort() } }), false)
  assert.deepEqual([calls.length, closed.length], [1, 2], 'what is handed over stays, and the book is closed')
  assert.deepEqual([fitted({ width: 4000, height: 3000 }, 2000), fitted({ width: 300, height: 200 }, 2000), fitted({ width: 0, height: 0 })], [{ width: 2000, height: 1500 }, { width: 300, height: 200 }, { width: 1, height: 1 }])
  // A figure for another app: its stretches one under the other.
  const { blob, width } = await scanPicture({ paperId: 'epr_pages00001', areas: [{ page: 1, left: 0.1, top: 0.2, right: 0.6, bottom: 0.3 }, { page: 2, left: 0, top: 0, right: 1, bottom: 0.1 }] }, { load: async url => ({ url, naturalWidth: 1000, naturalHeight: 1400 }) })
  assert.deepEqual([width, blob.width, blob.height], [450, 900, 252 + 126])
  assert.deepEqual(blob.drawn.map(([image, ...at]) => [image.url, ...at.map(Math.round)]), [['sheet:epr_pages00001:1', 100, 280, 500, 140, 0, 0, 900, 252], ['sheet:epr_pages00001:2', 0, 0, 1000, 140, 0, 252, 900, 126]])
})
