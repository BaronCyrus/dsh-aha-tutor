// A paper to learn from, from its files to its last variant, with a model that
// answers by what it is asked (host/test-papers.js, test-paper-shelf.js). The
// readings are the real ones of fixtures/papers.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { courseMaterialId } from '../src/core/course-material.js'
import { exportCoursePack, importCoursePack } from '../src/core/coursepack.js'
import { flattenLessons } from '../src/core/course-model.js'
import { itemSig } from '../src/core/mistakes.js'
import { paperMaterialId, paperOfMaterial } from '../src/core/test-paper-material.js'
import { materialsSummary, passageText, questionIdeas, readMaterials, sourcing } from '../src/host/context.js'
import { createFiling } from '../src/host/filing.js'
import { TutorError } from '../src/host/generate.js'
import { materialRoute, uploadRoute } from '../src/host/http.js'
import { createMerger } from '../src/host/merge.js'
import { createOriginals } from '../src/host/originals.js'
import { createPictures } from '../src/host/pictures.js'
import { createRoutes, createRpcHandler } from '../src/host/rpc.js'
import { createStudio } from '../src/host/studio.js'
import { DAY, JPEG, NOTES, PDF, PHOTO, askedIn, fixture, keyFor, lessonOf, refOf, setup, withCourse } from './fixtures/papers/host.mjs'
import { buildPdf } from './pdf-builder.mjs'

const rejects = (work, code) => assert.rejects(work, error => error.code === code, code)

test('a paper is made of a PDF, photos and text, its pages counted through', async t => {
  const { papers, shelf, store } = await setup(t)
  const { paperId, known } = await papers.create({ materialIds: [PDF, PHOTO, NOTES, PDF] })
  assert.match(paperId, /^epr_/u)
  assert.equal(known, undefined)
  const paper = await shelf.read(paperId)
  assert.deepEqual(paper.files.map(file => [file.kind, file.pages]), [['pdf', 3], ['image', 1], ['text', 0]])
  assert.deepEqual(paper.pages.map(page => [page.n, page.materialId, page.page]), [[1, PDF, 1], [2, PDF, 2], [3, PDF, 3], [4, PHOTO, 1]])
  assert.deepEqual(await papers.create({ materialIds: [NOTES, PDF, PHOTO] }), { paperId, known: true }, 'the same files are the paper there is')
  const part = await papers.create({ materialIds: [PDF], ranges: { [PDF]: { from: 2, to: 9 } } })
  assert.deepEqual((await shelf.read(part.paperId)).pages.map(page => [page.n, page.page]), [[1, 2], [2, 3]])
  await store.removeFile(store.paths.materialBlob(PDF))
  assert.equal((await shelf.read((await papers.create({ materialIds: [PDF, NOTES] })).paperId)).files[0].kind, 'text', 'a PDF whose file is gone still has its text')
})

test('the same pages of the same files are the paper there is, whatever was added to it', async t => {
  const { papers, shelf, store } = await setup(t)
  await store.updateJson(store.paths.material(PDF), null, meta => ({ ...meta, pages: 60 }))
  const pages = (from, to) => ({ materialIds: [PDF], ranges: { [PDF]: { from, to } } })
  const first = await papers.create(pages(1, 3))
  assert.deepEqual(await papers.create(pages(1, 3)), { paperId: first.paperId, known: true })
  const second = await papers.create(pages(4, 6))
  assert.notEqual(second.paperId, first.paperId, 'other pages of a book of papers are another one')
  // Its answers, further back in the same book.
  await papers.addFiles({ paperId: first.paperId, ...pages(57, 58) })
  const paper = await shelf.read(first.paperId)
  assert.deepEqual([paper.files.map(file => [file.materialId, file.pages]), paper.pages.map(({ n, page }) => [n, page])], [[[PDF, 5]], [[1, 1], [2, 2], [3, 3], [4, 57], [5, 58]]])
  assert.deepEqual(await papers.create(pages(1, 3)), { paperId: first.paperId, known: true })
  await papers.addFiles({ paperId: first.paperId, ...pages(58, 59) })
  assert.deepEqual((await shelf.read(first.paperId)).pages.at(-1), { n: 6, materialId: PDF, page: 59, added: true }, 'a page once')
  await rejects(papers.addFiles({ paperId: first.paperId, ...pages(57, 59) }), 'paper-has-files')
  await rejects(papers.addFiles({ paperId: first.paperId, ...pages(10, 50) }), 'paper-too-long')
  await papers.addFiles({ paperId: first.paperId, materialIds: [NOTES] })
  assert.deepEqual(await papers.create(pages(1, 3)), { paperId: first.paperId, known: true })
  await rejects(papers.addFiles({ paperId: first.paperId, materialIds: [] }), 'no-materials')
})

test('what is no paper, or too much of one, is refused', async t => {
  const { papers, store } = await setup(t)
  await rejects(papers.create({ materialIds: [] }), 'no-materials')
  await rejects(papers.create({ materialIds: ['mat_missing001'] }), 'not-found')
  await rejects(papers.create({ materialIds: [courseMaterialId('crs_course0001')] }), 'not-found')
  await store.writeJson(store.paths.material('mat_video00001'), { id: 'mat_video00001', title: '视频', kind: 'url', video: { seconds: 60 } })
  await rejects(papers.create({ materialIds: ['mat_video00001'] }), 'paper-unreadable')
  await store.writeJson(store.paths.material(PDF), { id: PDF, title: '题集', kind: 'pdf', pages: 300 })
  await rejects(papers.create({ materialIds: [PDF] }), 'paper-too-long')
  await papers.create({ materialIds: [PDF], ranges: { [PDF]: { from: 100, to: 139 } } })
})

test('a paper is read two pages a call, with their pictures and their text, and its questions sorted by idea', async t => {
  const { papers, shelf, store, calls, draw, wait } = await setup(t)
  const { paperId } = await papers.create({ materialIds: [PDF] })
  await rejects(wait(papers.read({ paperId })), 'paper-page-missing')
  calls.length = 0
  await draw(paperId, [1, 2, 3], [{ text: '1. 已知集合 A = {x}', left: 0.1, top: 0.2, right: 0.8, bottom: 0.22 }, { text: '2. 若复数 z 满足', left: 0.1, top: 0.3, right: 0.8, bottom: 0.32 }])
  await wait(papers.read({ paperId }))
  const reading = calls.filter(call => /transcribe/u.test(call.system))
  assert.deepEqual(reading.map(call => call.images.length).sort(), [1, 2])
  assert.equal(reading.every(call => call.requireImages && call.effort === 'lowest' && call.user.includes('<page_text>')), true)
  assert.equal(calls.length, 3, 'two parts, and the ideas')
  const paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions.length, paper.title, paper.filing.subject, paper.language, paper.unread], [16, '高三数学周测（五）', 'math', 'zh-CN', []])
  assert.deepEqual(paper.questions[0].areas, [{ page: 1, left: 0.075, right: 0.825, top: 0.194, bottom: 0.28 }])
  assert.deepEqual(paper.ideas.slice(0, 3).map(idea => idea.name), ['集合的运算', '复数的运算与模', '导数与函数的单调性'])
  assert.equal(paper.questions.every(question => question.ideas.length), true)
  const material = await store.readJson(store.paths.material(PDF))
  assert.deepEqual(material.filing, { subject: 'math', genre: 'paper' }, 'the file it came from is filed with it')
  const { paper: shown, gaps, course } = await papers.get({ paperId })
  assert.deepEqual([gaps, course, shown.questions[0].state, shown.questions[0].answer, shown.keys, shown.printed, shown.tries], [null, null, 'open', null, undefined, undefined, undefined])
  const { papers: [row] } = await papers.list()
  assert.deepEqual([row.id, row.questions, row.read, row.states, row.course], [paperId, 16, true, { open: 16 }, null])
})

test('a part nobody could read is named, and only that is read again', async t => {
  let fail = true
  const { papers, shelf, calls, draw, wait } = await setup(t, { read: (request, usual) => { if (fail && /page 3/u.test(request.user)) throw new TutorError('llm-failed', 'x'); return usual() } })
  const { paperId } = await papers.create({ materialIds: [PDF] })
  await draw(paperId)
  await wait(papers.read({ paperId }))
  const { gaps } = await papers.get({ paperId })
  assert.deepEqual([gaps.pages, gaps.cut, gaps.count], [[3], ['14'], { said: 16, read: 14 }])
  const before = await shelf.read(paperId)
  await papers.mark({ paperId, marks: { [before.questions[0].id]: 'can' } })
  fail = false
  calls.length = 0
  await wait(papers.read({ paperId }))
  assert.equal(calls.filter(call => /transcribe/u.test(call.system)).length, 1)
  const after = await shelf.read(paperId)
  assert.deepEqual([after.questions.length, after.unread, after.questions[0].id, after.questions[0].mark], [16, [], before.questions[0].id, 'can'])
  assert.equal(after.questions[13].cut, undefined)
  assert.equal((await papers.get({ paperId })).gaps, null)
  assert.equal(after.questions.at(-1).ideas.length > 0, true, 'the new ones are sorted as well')
})

test('a question a check has mended is the same one when its answers are added, and a mended printed answer stands', async t => {
  let printed = ''
  const { papers, shelf, lessons, readPaper, wait, round, ids, said, store } = await setup(t)
  const paperId = await readPaper()
  const [one, two] = await ids(paperId, '1', '2')
  await papers.mark({ paperId, marks: {}, all: true })
  const verdict = (item, answer) => ({ verdict: 'wrong', summary: '题目抄错了', explanation: '', item: { kind: 'choice', prompt: '改过的题目，和原来完全不一样了', options: item.options.map(option => option.text), answer, explanation: '改好了' } })
  const check = async (item, answer) => {
    const { evidenceId } = await papers.answer({ source: item.context.source, correct: false, score: 0 })
    said({ other: () => verdict(item, answer) })
    await wait(lessons.challengeItem({ source: item.context.source, response: 'd', shown: { correct: false, score: 0 }, evidenceId, sig: itemSig(item) }))
  }
  await check((await round({ paperId, run: 'back', questionIds: [one] })).round.items[0], 'a')
  const answers = { read: ({ user }, usual) => (/答案/u.test(user) ? printed : usual()) }
  printed = [{ a: '1', answer: 'B' }, { a: '2', answer: 'C' }].map(row => JSON.stringify(row)).join('\n')
  said(answers)
  await papers.addFiles({ paperId, materialIds: [NOTES] })
  await wait(papers.read({ paperId }))
  let paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions.length, paper.questions[0].id, paper.questions[0].prompt, paper.questions[0].mark, paper.tries[one].length], [16, one, '改过的题目，和原来完全不一样了', 'learn', 1])
  assert.deepEqual([paper.keys[one], paper.printed[one].answer], [undefined, 'B'], 'the paper\'s own answer comes before what the teacher worked out')
  // One the paper printed wrongly, and a check put right.
  await check((await round({ paperId, run: 'back', questionIds: [two] })).round.items[0], 'd')
  said(answers)
  await wait(papers.read({ paperId, again: true }))
  paper = await shelf.read(paperId)
  assert.deepEqual([paper.keys[two].answer, paper.keys[two].from, paper.printed[two].answer], ['d', 'teacher', 'C'])
  // A question that is not on the paper any more leaves nothing behind.
  await papers.answer({ source: { kind: 'original', paperId, questionId: paper.questions.at(-1).id }, correct: true, score: 1 })
  said({ read: ({ user }) => (/page 3/u.test(user) ? '[]' : /答案/u.test(user) ? printed : fixture('math-1-2')) })
  await wait(papers.read({ paperId, again: true }))
  paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions.length, Object.keys(paper.tries).sort(), await store.exists(store.paths.testPaper(paperId))], [14, [one, two].sort(), true])
})

test('the parts behind one nobody could read are read all the same', async t => {
  const { papers, shelf, store, draw, wait } = await setup(t, { read: request => { const at = Number(/page (\d+)/u.exec(request.user)?.[1]); return at === 1 ? '读不出来' : JSON.stringify({ q: String(at), kind: 'short', text: `第${at}页的题`, page: at }) }, ideas: () => ({ ideas: [{ name: '阅读', questions: [1, 2, 3, 4, 5, 6, 7] }] }) })
  await store.updateJson(store.paths.material(PDF), null, meta => ({ ...meta, pages: 14 }))
  const { paperId } = await papers.create({ materialIds: [PDF] })
  const pages = Array.from({ length: 14 }, (_, index) => index + 1)
  await draw(paperId, pages)
  await wait(papers.read({ paperId }))
  const paper = await shelf.read(paperId)
  assert.deepEqual([paper.unread, paper.questions.length], [[1, 2], 6])
})

test('a paper read again drops the answer to a question that reads otherwise now', async t => {
  let options = ['$\\{1\\}$', '$\\{2\\}$']
  const { papers, shelf, draw, wait, round, ids } = await setup(t, { read: ({ user }) => (/page 3/u.test(user) ? '[]' : [{ q: '1', kind: 'choice', text: '已知集合', options, page: 1 }, { q: '2', kind: 'choice', text: '若复数', options: ['甲', '乙'], page: 1 }].map(row => JSON.stringify(row)).join('\n')), ideas: () => ({ ideas: [{ name: '集合', questions: [1, 2] }] }), keys: ({ user }) => ({ keys: askedIn(user).map(({ id }) => ({ id, kind: 'choice', answer: 'A', explanation: '讲解' })) }) })
  const { paperId } = await papers.create({ materialIds: [PDF] })
  await draw(paperId)
  await wait(papers.read({ paperId }))
  const [one, two] = await ids(paperId, '1', '2')
  await round({ paperId, run: 'back', questionIds: [one, two] })
  options = ['$\\{1\\}$', '$\\{3\\}$']
  await wait(papers.read({ paperId, again: true }))
  const { keys, questions } = await shelf.read(paperId)
  assert.deepEqual([questions.map(question => question.id), keys[one], Boolean(keys[two])], [[one, two], undefined, true])
})

test('a failure every part would meet stops the reading; an answer cut short is read page by page', async t => {
  const auth = await setup(t, { read: () => { throw new TutorError('llm-auth', 'sign in') } })
  const one = await auth.papers.create({ materialIds: [PDF] })
  await auth.draw(one.paperId)
  await rejects(auth.wait(auth.papers.read(one)), 'llm-auth')
  const long = await setup(t, { read: request => { if (request.images.length > 1) throw new TutorError('llm-cut-off', 'x'); return /page 1,/u.test(request.user) ? '{"q":"1","kind":"choice","text":"甲","options":["一","二"],"page":1}' : /page 2,/u.test(request.user) ? '{"q":"2","kind":"choice","text":"乙","options":["一","二"],"page":2}' : '{"q":"3","kind":"choice","text":"丙","options":["一","二"],"page":3}' } })
  const two = await long.papers.create({ materialIds: [PDF] })
  await long.draw(two.paperId)
  await long.wait(long.papers.read(two))
  assert.deepEqual((await long.shelf.read(two.paperId)).questions.map(question => [question.number, question.page]), [['1', 1], ['2', 2], ['3', 3]])
  const none = await setup(t, { read: () => '{"paper":{"title":"封面"}}' })
  const three = await none.papers.create({ materialIds: [PDF] })
  await none.draw(three.paperId)
  await rejects(none.wait(none.papers.read(three)), 'paper-empty')
})

test('a model that sees no pictures reads the text, and says so; without text there is nothing to read', async t => {
  const { papers, shelf, llm, calls, draw, wait } = await setup(t)
  llm.sees = false
  const { paperId } = await papers.create({ materialIds: [PDF] })
  await draw(paperId)
  await rejects(wait(papers.read({ paperId })), 'llm-no-vision')
  await draw(paperId, [1, 2, 3], [{ text: '1. 已知集合', left: 0.1, top: 0.1, right: 0.9, bottom: 0.12 }])
  await wait(papers.read({ paperId }))
  assert.equal(calls.filter(call => /transcribe/u.test(call.system)).every(call => !call.images.length && call.user.includes('<paper>')), true)
  assert.equal((await shelf.read(paperId)).blind, true)
})

test('answers that came apart from the paper replace what the teacher worked out', async t => {
  const { papers, shelf, calls, readPaper, round, ids, wait, said } = await setup(t)
  const paperId = await readPaper()
  const [first, third] = await ids(paperId, '1', '3')
  await round({ paperId, run: 'back', questionIds: [first, third] })
  assert.deepEqual([(await shelf.read(paperId)).keys[first].from, (await papers.get({ paperId })).paper.questions[0].answer], ['teacher', 'teacher'])
  said({ read: () => '{"a":"1","answer":"A"}' })
  await papers.addFiles({ paperId, materialIds: [NOTES] })
  calls.length = 0
  await wait(papers.read({ paperId }))
  assert.equal(calls.length, 1, 'only the new file')
  const paper = await shelf.read(paperId)
  assert.deepEqual([paper.printed[first].answer, paper.keys[first], paper.keys[third].from], ['A', undefined, 'teacher'])
  said({ keys: request => ({ keys: askedIn(request.user).map(keyFor) }) })
  const { round: again } = await round({ paperId, run: 'back', questionIds: [first] })
  assert.match(calls.at(-1).user, /printed_answer: A/u)
  assert.deepEqual([again.items[0].answer, again.items[0].key], ['a', { from: 'paper', differs: 'B. $(1,4)$' }], 'the printed one stands, and what the teacher got is told')
})

test('questions are worked out when a round needs them, a few to a call with their figures, and the next round ahead', async t => {
  const { papers, calls, readPaper, round, jobs, idle } = await setup(t)
  const paperId = await readPaper()
  const { round: first, left } = await round({ paperId, run: 'first' })
  assert.deepEqual([first.items.map(item => item.context.number), left, first.lacking], [['1', '2', '3', '4', '5', '6'], 10, []])
  const own = calls.slice(0, 2)
  assert.deepEqual(own.map(call => askedIn(call.user).length), [3, 3])
  assert.deepEqual(own.map(call => call.images?.length ?? 0), [0, 1], 'the page of the figures, once')
  assert.match(own[1].user, /picture 1 is page 1/u)
  assert.equal(first.items[0].answer, 'b')
  assert.deepEqual(first.items[0].context.source, { kind: 'original', paperId, questionId: first.items[0].id })
  assert.equal(first.items[0].options[0].text, '$(-1,1)$', 'in the order they are printed')
  // The six after them are worked out meanwhile.
  await idle()
  const made = calls.length
  const next = await papers.round({ paperId, run: 'first', skip: first.items.map(item => item.id) })
  assert.equal(next.job, undefined)
  assert.deepEqual(next.round.items.map(item => item.context.number), ['7', '8', '9', '10', '11', '12'])
  await idle()
  assert.deepEqual(calls.slice(made).flatMap(call => askedIn(call.user).map(({ number }) => number)).sort(), ['13', '14', '15', '16'], 'nothing is worked out twice')
  assert.equal(jobs.running(`testpaper:${paperId}`), null)
})

test('two that need the same question wait for one call, and one nobody could work out is named', async t => {
  let open
  const gate = new Promise(resolve => { open = resolve })
  const { papers, calls, readPaper, ids, wait } = await setup(t, { keys: async request => { await gate; return { keys: askedIn(request.user).filter(({ number }) => number !== '2').map(keyFor) } } })
  const paperId = await readPaper()
  const [one, two] = await ids(paperId, '1', '2')
  const both = await Promise.all([papers.round({ paperId, run: 'back', questionIds: [one] }), papers.answerOf({ paperId, questionId: one })])
  await new Promise(resolve => { setTimeout(resolve, 20) })
  assert.equal(calls.length, 1)
  open()
  assert.equal((await wait(both[0].job)).round.items[0].answer, 'b')
  assert.deepEqual(await wait(both[1]), { questionId: one, answer: 'B. $(1,4)$', explanation: '第1题的讲解', from: 'teacher', differs: '', again: false, was: '' })
  const { round } = await wait((await papers.round({ paperId, run: 'back', questionIds: [one, two] })).job)
  assert.deepEqual([round.items.map(item => item.context.number), round.lacking], [['1'], ['2']])
  await rejects(wait((await papers.round({ paperId, run: 'back', questionIds: [two] })).job), 'paper-no-key')
})

test('an answer worked out again says what it was before', async t => {
  const { papers, readPaper, ids, wait, said } = await setup(t)
  const paperId = await readPaper()
  const [one] = await ids(paperId, '1')
  await wait(papers.answerOf({ paperId, questionId: one }))
  const same = await wait(papers.answerOf({ paperId, questionId: one, again: true }))
  assert.deepEqual([same.again, same.was], [true, ''])
  said({ keys: request => ({ keys: askedIn(request.user).map(asked => ({ ...keyFor(asked), answer: 'D' })) }) })
  const other = await wait(papers.answerOf({ paperId, questionId: one, again: true }))
  assert.deepEqual([other.answer, other.was], ['D. $(4,+\\infty)$', 'B. $(1,4)$'])
  said({ keys: () => ({ keys: [] }) })
  await rejects(wait(papers.answerOf({ paperId, questionId: one, again: true })), 'bad-output')
  assert.equal((await wait(papers.answerOf({ paperId, questionId: one }))).answer, 'D. $(4,+\\infty)$', 'the last one stays')
})

test('doing it once says what there is to learn, and counts for nothing', async t => {
  const { papers, shelf, lessons, readPaper, round, ids, states, wait, said } = await setup(t)
  const paperId = await readPaper()
  const { round: first } = await round({ paperId, run: 'first' })
  const source = index => first.items[index].context.source
  const right = await papers.answer({ source: source(0), first: true, correct: true, score: 1 })
  await papers.answer({ source: source(1), first: true, correct: false, score: 0 })
  await papers.answer({ source: source(2), first: true, correct: true, score: 1, guessed: true })
  await papers.answer({ source: source(3), first: true, skipped: true, correct: false, score: 0 })
  assert.deepEqual(await states(paperId, '1', '2', '3', '4', '5'), ['can', 'learn', 'learn', 'learn', 'open'])
  assert.deepEqual((await shelf.read(paperId)).questions.slice(0, 5).map(question => question.mark ?? null), ['can', 'learn', 'learn', 'learn', null])
  assert.equal(right.evidenceId.startsWith('evd_'), true)
  // Given by mistake: the question is open again.
  await papers.takeBack({ source: source(0), evidenceId: right.evidenceId })
  assert.equal((await shelf.read(paperId)).questions[0].mark, undefined)
  const [one] = await ids(paperId, '1')
  const wrong = await papers.answer({ source: source(0), first: true, correct: false, score: 0 })
  // The key was wrong, as a check of it finds: the answer, and what it said, follow.
  said({ other: () => ({ verdict: 'wrong', summary: '答案应为 A', explanation: '', item: { kind: 'choice', prompt: first.items[0].prompt, options: first.items[0].options.map(option => option.text), answer: 'a', explanation: '改好了' } }) })
  const checked = await wait(lessons.challengeItem({ source: source(0), response: 'a', shown: { correct: false, score: 0 }, evidenceId: wrong.evidenceId, sig: itemSig(first.items[0]) }))
  assert.deepEqual([checked.verdict, checked.result.correct, checked.item.answer, checked.mastery], ['wrong', true, 'a', null])
  const paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions[0].mark, paper.keys[one].answer, paper.tries[one].at(-1).correct], ['can', 'a', true])
})

test('a course is made for what there is to learn, each question in every lesson it takes', async t => {
  const { papers, readPaper, ids, said, wait, courses, calls, store } = await setup(t)
  const paperId = await readPaper()
  await papers.mark({ paperId, marks: Object.fromEntries((await ids(paperId, '1', '2', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15')).map(id => [id, 'can'])) })
  said({ blueprint: request => ({ title: '单调性与恒成立', subject: 'math', units: [{ title: '导数', lectures: [{ title: '第一讲', lessons: [lessonOf('看导数的符号', '导数与函数的单调性', [refOf(request.user, 3)]), lessonOf('恒成立问题怎么转化', '恒成立问题', [])] }] }] }) })
  const { courseId, job } = await papers.startCourse({ paperId })
  await wait(job)
  const prompt = calls.find(call => /Design the course blueprint/u.test(call.user)).user
  assert.match(prompt, /<learning_goal>\n学会《高三数学周测（五）》里我还不会的题/u)
  assert.match(prompt, /第3题 导数与函数的单调性 .*to learn, 5 points/u)
  assert.match(prompt, /第1题 集合的运算 .*the learner can do it/u)
  assert.match(prompt, /2 ideas, so about 2 lessons/u)
  assert.match(prompt, /No projects/u)
  assert.doesNotMatch(prompt, /"terms"/u, 'a maths paper in Chinese is not in English')
  const course = await courses.readCourse(courseId)
  const [three, sixteen] = await ids(paperId, '3', '16')
  const keys = flattenLessons(course).map(({ lesson }) => lesson.sources.map(source => source.key))
  assert.deepEqual(keys, [[three, sixteen], [sixteen]], 'what the model left out is bound by the names of its ideas')
  assert.deepEqual([course.materialIds, course.filing.subject, course.projects], [[paperMaterialId(paperId)], 'math', []])
  const { papers: [row] } = await papers.forCourse({ courseId })
  assert.deepEqual([row.paperId, row.questions.filter(question => question.state === 'planned').map(question => question.number)], [paperId, ['3', '16']])
  assert.equal((await papers.list()).papers[0].course.id, courseId)
  await store.updateJson(store.paths.course(courseId), null, value => ({ ...value, archived: true }))
  assert.equal((await papers.list()).papers[0].course, null)
})

test('an outline whose units a model put into one another keeps all of its lessons', async t => {
  const { papers, readPaper, said, wait, courses } = await setup(t)
  const paperId = await readPaper()
  await papers.mark({ paperId, marks: {}, all: true })
  const unit = (title, lessons, ...inside) => ({ title, lectures: [{ title, lessons }, ...inside] })
  said({ blueprint: request => ({ title: '周测', subject: 'math', units: [unit('导数', [lessonOf('单调性', '导数与函数的单调性', [refOf(request.user, 3)])], unit('集合', [lessonOf('集合', '集合的运算', [refOf(request.user, 1)])], unit('向量', [lessonOf('向量', '向量', [refOf(request.user, 4)])])))] }) })
  const { courseId, job } = await papers.startCourse({ paperId })
  await wait(job)
  const { units } = await courses.readCourse(courseId)
  assert.deepEqual(units.map(({ title, lectures }) => [title, lectures.flatMap(lecture => lecture.lessons).length]), [['导数', 1], ['集合', 1], ['向量', 1]])
})

test('doing it once says what there is to learn of a question added later, and counts for nothing in the course there is', async t => {
  const { papers, paperId, courseId, round, wait, store, states } = await withCourse(t)
  const { id, job } = await papers.saveQuestion({ paperId, question: { number: '17', kind: 'choice', prompt: '补上的题', options: ['甲', '乙'], answer: 'B' } })
  await wait(job).catch(() => undefined)
  const [item] = (await round({ paperId, run: 'first', questionIds: [id] })).round.items
  assert.deepEqual([item.id, item.context.courseId, item.context.source], [id, undefined, { kind: 'original', paperId, questionId: id }])
  await papers.answer({ source: item.context.source, first: true, correct: false, score: 0 })
  assert.deepEqual([await states(paperId, '17'), await store.readJson(store.paths.mistakes(courseId), null)], [['learn'], null])
})

test('nothing is planned when nothing is to be learned, and what was left out is asked for by name', async t => {
  const { papers, paperId, courseId, ids, said, wait, calls, courses } = await withCourse(t)
  await rejects(papers.planRest({ paperId }), 'paper-planned')
  const [four] = await ids(paperId, '4')
  await papers.mark({ paperId, marks: { [four]: 'learn' } })
  said({ other: request => { const current = JSON.parse(/<current_blueprint>\n([\s\S]*?)\n<\/current_blueprint>/u.exec(request.user)[1]); current.units[0].lectures[0].lessons.push(lessonOf('向量怎么分解', '向量的线性运算', [refOf(request.user, 4)])); return current } })
  const { job } = await papers.planRest({ paperId })
  await wait(job)
  assert.match(calls.at(-1).user, /<change_request>\nThese questions of the exam paper "高三数学周测（五）" are in the "src" of no lesson yet: 第4题 \(向量\)/u)
  assert.match(calls.at(-1).user, /A lesson you keep that a question is for gets it in its "src" all the same/u)
  await courses.applyProposal({ courseId })
  assert.deepEqual(flattenLessons(await courses.readCourse(courseId)).map(({ lesson }) => lesson.sources.map(source => source.key)).at(-1), [four])
  const all = await papers.get({ paperId })
  await papers.mark({ paperId, marks: Object.fromEntries(all.paper.questions.map(question => [question.id, 'can'])) })
  await rejects(papers.startCourse({ paperId }), 'paper-nothing')
})

test('after the last of its lessons a question is done again, then a variant, and both count in the course', async t => {
  const { papers, shelf, store, lessons, mistakes, learner, paperId, courseId, lessonsOf, ids, round, states, wait, pass } = await withCourse(t)
  const [three, sixteen] = await ids(paperId, '3', '16')
  const [first, second] = await lessonsOf()
  const ended = await lessons.complete({ courseId, lessonId: first.id })
  assert.deepEqual(ended.questions, [{ paperId, title: '高三数学周测（五）', questions: [{ id: three, number: '3' }] }], 'not the one that has a lesson to come')
  assert.deepEqual(await states(paperId, '3', '16', '1'), ['back', 'planned', 'can'])
  const { round: back } = await round({ paperId, run: 'back' })
  assert.deepEqual(back.items.map(item => item.id), [three])
  const [item] = back.items
  assert.deepEqual([item.context.courseId, item.context.lessonId, item.conceptIds], [courseId, first.id, [first.concepts[0].id]])
  const answer = (from, response, correct, more = {}) => lessons.record({ courseId, lessonId: from.context.lessonId, conceptIds: from.conceptIds, evidence: { kind: 'practice', score: correct ? 1 : 0, correct, confidence: 'sure', hintsUsed: 0, ...more }, item: { source: from.context.source, response, sig: itemSig(from) } })
  // Wrong: into the mistake book, and the question stays open.
  const missed = await answer(item, 'a', false)
  assert.deepEqual(await states(paperId, '3'), ['wrong'])
  const course = await store.readJson(store.paths.course(courseId))
  const [mistake] = await mistakes.list(course)
  assert.deepEqual([mistake.source ?? mistake.key, missed.mastery[first.concepts[0].id] > 0].length, 2)
  assert.equal((await mistakes.entries(course))[0].key, `original:${paperId}:${three}`)
  // Taken back, it is as if it had never been given.
  await lessons.takeBack({ courseId, evidenceId: missed.evidenceId, source: item.context.source })
  assert.deepEqual([await states(paperId, '3'), (await mistakes.entries(course)).length, (await store.readJson(store.paths.progress(courseId))).concepts[first.concepts[0].id]], [['back'], 0, undefined])
  await answer(item, 'a', false)
  pass(DAY)
  // Due again the next day, where the answer counts for the paper as well.
  const due = (await learner.reviewSession({ courseId, mistakes: true })).items[0]
  assert.deepEqual(due.source, { kind: 'original', paperId, questionId: three, courseId })
  await lessons.record({ courseId, lessonId: due.lessonId, conceptIds: due.item.conceptIds, evidence: { kind: 'practice', score: 1, correct: true, confidence: 'sure', hintsUsed: 1 }, item: { source: due.source, response: 'b', sig: due.sig } })
  assert.deepEqual(await states(paperId, '3'), ['hinted'], 'with a hint it is not done')
  await answer(item, 'b', true)
  assert.deepEqual(await states(paperId, '3'), ['variant'])
  const { round: varied } = await wait((await papers.variants({ paperId, questionId: three })).job)
  assert.deepEqual([varied.items.length, varied.items[0].context.source], [3, { kind: 'variant', paperId, questionId: three, itemId: 'r1i1', courseId }])
  await answer(varied.items[0], 'z', false)
  assert.deepEqual(await states(paperId, '3'), ['variant'])
  // The ones not done yet come first; only then is a new set written.
  assert.deepEqual((await papers.variants({ paperId, questionId: three })).round.items.map(entry => entry.id), ['r1i2', 'r1i3'])
  await answer(varied.items[1], 'x', true)
  assert.deepEqual(await states(paperId, '3', '16'), ['done', 'planned'])
  await answer(varied.items[2], 'x', true)
  const again = await wait((await papers.variants({ paperId, questionId: three })).job)
  assert.equal(again.round.items[0].id, 'r2i1')
  // A lesson leads back to its own questions, not to others that wait.
  await answer(item, 'a', false)
  assert.deepEqual(await states(paperId, '3'), ['wrong'])
  assert.deepEqual((await lessons.complete({ courseId, lessonId: second.id })).questions.map(row => row.questions), [[{ id: sixteen, number: '16' }]])
  assert.equal((await shelf.read(paperId)).tries[three].filter(entry => entry.run === 'variant').length, 3)
})

test('without a course its questions can be done all the same, and count on the paper alone', async t => {
  const { papers, readPaper, ids, round, states } = await setup(t)
  const paperId = await readPaper()
  const [one] = await ids(paperId, '1')
  const { round: back } = await round({ paperId, run: 'back', questionIds: [one] })
  assert.equal(back.items[0].context.courseId, undefined)
  const { evidenceId } = await papers.answer({ source: back.items[0].context.source, correct: true, score: 1 })
  assert.deepEqual(await states(paperId, '1'), ['variant'])
  await papers.takeBack({ source: back.items[0].context.source, evidenceId })
  assert.deepEqual(await states(paperId, '1'), ['open'])
})

test('whoever plans or teaches is told what the questions ask for, and never sees them', async t => {
  const { store, paperId, courseId, shelf, lessons, lessonsOf, calls, said, wait, papers, ids } = await withCourse(t)
  const materials = await readMaterials(store, [paperMaterialId(paperId)])
  const [{ meta, chunks }] = materials
  assert.equal(paperOfMaterial(meta.id), paperId)
  assert.deepEqual([meta.kind, meta.questions, meta.todo, questionIdeas(materials), sourcing(materials, 'zh-CN')], ['paper', 16, 2, 2, { refs: true, termsLanguage: null, questions: true }])
  const told = passageText([{ meta, passages: chunks.slice(2, 3) }])
  assert.match(told, /You are not shown the questions/u)
  assert.match(told, /第3题 \(choice, 5 points\): 求多项式与指数函数之积的单调递减区间 — 导数与函数的单调性/u)
  const summary = materialsSummary(materials, { refs: true })
  assert.match(summary, /Leave none of them out/u)
  assert.match(summary, /第16题 .*to learn, 10 points, 讨论含参函数的单调性/u)
  // Neither its words, nor its options, nor its answer are in anything a course
  // is planned or taught from: a model works on the board whatever it is shown.
  const [three, four] = await ids(paperId, '3', '4')
  await papers.mark({ paperId, marks: { [four]: 'learn' } })
  const STEP = JSON.stringify({ say: '先看导数。', ops: [{ t: 'title', text: '单调性' }] })
  said({ other: request => (/THE WHITEBOARD/u.test(request.system) ? `${STEP}\n${STEP}\n${STEP}` : { lessons: {}, items: [] }) })
  const [first] = await lessonsOf()
  const board = await lessons.prepare({ courseId, lessonId: first.id })
  await wait(board.job)
  await wait((await lessons.practice({ courseId, lessonId: first.id })).job).catch(() => undefined)
  const { questions, keys } = await shelf.read(paperId)
  const shown = [JSON.stringify(materials), summary, ...calls.filter(call => !/Work out every question/u.test(call.user)).map(call => call.user)]
  assert.equal(shown.length >= 4, true, 'the board and its practice were asked for')
  const secret = [questions.find(question => question.id === three).prompt.slice(0, 24), questions.find(question => question.id === three).options[1], '$f(x)=\\ln x-ax', keys?.[three]?.explanation ?? '第3题的讲解']
  for (const text of shown) for (const words of secret) assert.equal(text.includes(words), false, `${words} in ${text.slice(0, 80)}`)
})

test('practice, a quiz and a drill leave out what is the paper\'s own question', async t => {
  const { lessons, courseId, lessonsOf, courses, said, wait, store, papers, paperId, ids } = await withCourse(t)
  const own = { kind: 'choice', prompt: '已知 $f(x)=\\left(x^{2}-3\\right)e^x$，它的单调递减区间是', options: ['对的', '错一', '错二', '错三'], answer: 0, explanation: '', hints: [] }
  const other = n => ({ kind: 'blank', prompt: `函数 $f(x)=(x-${n})e^x$ 的单调递减区间是____`, answer: ['x'], explanation: '', hints: [] })
  const [first, second] = await lessonsOf()
  const asked = []
  said({ other: ({ user }) => { asked.push(user); return /For EACH lesson/u.test(user) ? { lessons: { [first.id]: { items: [own, other(2), other(3)] }, [second.id]: { items: [own] } } } : { items: [own, ...[2, 3, 4, 5, 6, 7, 8, 9].map(other)] } } })
  await wait((await lessons.practice({ courseId, lessonId: first.id })).job)
  const practice = await store.readJson(store.paths.practice(courseId, first.id))
  const prompts = items => items.filter(item => item.prompt.includes('{2}-3')).length
  assert.deepEqual([practice.items.length, prompts(practice.items)], [2, 0])
  assert.equal((await store.readJson(store.paths.practice(courseId, second.id))).items.length, 1, 'rather that than nothing')
  const [unit] = (await courses.readCourse(courseId)).units
  const { quiz } = await wait((await lessons.unitQuiz({ courseId, unitId: unit.id })).job)
  const { drill } = await wait((await lessons.conceptDrill({ courseId, conceptId: first.concepts[0].id })).job)
  assert.deepEqual([prompts(quiz.items), prompts(drill.items), quiz.items.length > 2, drill.items.length > 2], [0, 0, true, true])
  // One the learner can do is no secret.
  const [three] = await ids(paperId, '3')
  await papers.mark({ paperId, marks: { [three]: 'can' } })
  assert.equal(prompts((await wait((await lessons.unitQuiz({ courseId, unitId: unit.id, force: true })).job)).quiz.items), 1)
  // Nobody was told what the questions are.
  for (const user of asked) assert.doesNotMatch(user, /x\^2 - 3|x\^2-3/u)
})

test('「讲这题」 and a check see the page the figure is on, and not the paper as reading', async t => {
  const { papers, lessons, readPaper, ids, round, calls, wait, said } = await setup(t)
  const paperId = await readPaper()
  const [four] = await ids(paperId, '4')
  const { round: back } = await round({ paperId, run: 'back', questionIds: [four] })
  const STEP = JSON.stringify({ say: '先看图。', ops: [{ t: 'title', text: '向量' }] })
  said({ other: request => (/Explain this one question/u.test(request.user) ? `${STEP}\n${STEP}` : { verdict: 'right', summary: '没错', explanation: '' }) })
  calls.length = 0
  await wait(lessons.explainItem({ source: back.items[0].context.source, response: '', shown: { unanswered: true } }))
  const [explained] = calls
  assert.equal(explained.images.length, 1)
  assert.match(explained.user, /The learner has not answered it/u)
  assert.match(explained.user, /<figure>\n三角形/u)
  assert.match(explained.user, /The last picture is a page of the exam paper/u)
  assert.doesNotMatch(explained.user, /source_passages|"scan"/u)
  await wait(lessons.challengeItem({ source: back.items[0].context.source, response: 'b', shown: { correct: true, score: 1 } }))
  assert.equal(calls.at(-1).images.length, 1)
  assert.match(calls.at(-1).user, /<figure>/u)
  // In a course its other questions are no reading for it either.
  await papers.mark({ paperId, marks: {}, all: true })
  said({ blueprint: request => ({ title: '周测', units: [{ title: '向量', lectures: [{ title: '向量', lessons: [lessonOf('向量', '向量', [refOf(request.user, 4)])] }] }] }), other: () => `${STEP}\n${STEP}` })
  await wait((await papers.startCourse({ paperId })).job)
  const [taught] = (await round({ paperId, run: 'back', questionIds: [four] })).round.items
  assert.ok(taught.context.source.courseId)
  await wait(lessons.explainItem({ source: taught.context.source, response: '', shown: { unanswered: true } }))
  assert.match(calls.at(-1).user, /Explain this one question/u)
  assert.doesNotMatch(calls.at(-1).user, /source_passages|第5题/u)
})

test('a question mended by hand is worked out and sorted anew; one added takes its place', async t => {
  const { papers, shelf, readPaper, ids, round, wait, said } = await setup(t)
  const paperId = await readPaper()
  const [one, two] = await ids(paperId, '1', '2')
  await round({ paperId, run: 'back', questionIds: [one] })
  said({ ideas: () => ({ ideas: [{ name: '集合的运算', questions: [1] }] }) })
  const added = await papers.saveQuestion({ paperId, question: { number: '1-1', kind: 'blank', prompt: '补上的题', options: [], answer: '42' }, after: one })
  await wait(added.job)
  let paper = await shelf.read(paperId)
  assert.deepEqual(paper.questions.slice(0, 3).map(question => question.number), ['1', '1-1', '2'])
  assert.deepEqual([paper.questions[1].section, paper.questions[1].ideas, paper.printed[added.id].answer], [paper.questions[0].section, ['k1'], '42'])
  assert.notEqual(paper.keys[one], undefined)
  said({ ideas: () => ({ ideas: [{ name: '别的知识点', questions: [1] }] }) })
  await wait((await papers.saveQuestion({ paperId, question: { id: one, number: '1', kind: 'choice', prompt: '改成别的', options: ['甲', '乙'] } })).job)
  paper = await shelf.read(paperId)
  assert.deepEqual([paper.questions[0].prompt, paper.keys[one], paper.ideas.find(idea => idea.id === paper.questions[0].ideas[0]).name], ['改成别的', undefined, '别的知识点'])
  await papers.removeQuestion({ paperId, questionId: two })
  assert.equal((await shelf.read(paperId)).questions.some(question => question.id === two), false)
  await rejects(papers.saveQuestion({ paperId, question: { number: '9', prompt: '' } }), 'invalid')
  await rejects(papers.saveQuestion({ paperId, question: { id: two, number: '2', prompt: 'x' } }), 'not-found')
})

test('a question that asks something else now, or is deleted, takes what was answered to it along', async t => {
  const { papers, shelf, store, lessons, mistakes, courses, paperId, courseId, ids, round, states, wait, said } = await withCourse(t)
  const [three, sixteen] = await ids(paperId, '3', '16')
  const keys = async () => (await mistakes.entries(await courses.readCourse(courseId))).map(entry => entry.key)
  const wrong = item => lessons.record({ courseId, lessonId: item.context.lessonId, conceptIds: item.conceptIds, evidence: { kind: 'practice', score: 0, correct: false }, item: { source: item.context.source, response: 'a', sig: itemSig(item) } })
  for (const item of (await round({ paperId, run: 'back', questionIds: [three, sixteen] })).round.items) await wrong(item)
  const [variant] = (await wait((await papers.variants({ paperId, questionId: three })).job)).round.items
  await wrong(variant)
  assert.equal((await keys()).length, 3)
  const before = (await shelf.read(paperId)).questions.find(question => question.id === three)
  const save = async more => wait((await papers.saveQuestion({ paperId, question: { ...before, ...more } })).job).catch(() => undefined)
  said({ ideas: () => ({ ideas: [{ name: '单调性', questions: [1] }] }) })
  // Its number or its points put right, it is the same question.
  await save({ points: 6 })
  assert.deepEqual([(await keys()).length, await states(paperId, '3'), (await shelf.read(paperId)).keys[three] !== undefined], [3, ['wrong'], true])
  await save({ points: 6, prompt: '函数 $f(x)=(x^2-8)e^x$ 的单调递减区间是' })
  const paper = await shelf.read(paperId)
  assert.deepEqual([await keys(), paper.tries[three], paper.keys[three], await store.exists(store.paths.testPaperVariants(paperId, three))], [[`original:${paperId}:${sixteen}`], undefined, undefined, false])
  await papers.removeQuestion({ paperId, questionId: sixteen })
  assert.deepEqual(await keys(), [])
  // What the learner said of it by hand stays; what an answer said does not.
  const [one, two] = await ids(paperId, '1', '2')
  await papers.mark({ paperId, marks: { [one]: 'can' } })
  await shelf.update(paperId, current => ({ ...current, questions: current.questions.map(question => (question.id === two ? { ...question, mark: 'learn', byHand: undefined } : question)) }))
  for (const id of [one, two]) { const question = (await shelf.read(paperId)).questions.find(entry => entry.id === id); await wait((await papers.saveQuestion({ paperId, question: { ...question, prompt: `改过的${question.number}` } })).job).catch(() => undefined) }
  assert.deepEqual((await shelf.read(paperId)).questions.slice(0, 2).map(question => question.mark), ['can', undefined])
})

test('a wrong answer is kept with the mistakes of the course though no lesson of it is on the question', async t => {
  const { lessons, mistakes, courses, paperId, courseId, ids, round } = await withCourse(t)
  const [four] = await ids(paperId, '4')
  const [item] = (await round({ paperId, run: 'back', questionIds: [four] })).round.items
  assert.deepEqual([item.context.courseId, item.context.lessonId, item.conceptIds], [courseId, null, []])
  const { evidenceId } = await lessons.record({ courseId, lessonId: null, conceptIds: [], evidence: { kind: 'practice', score: 0, correct: false }, item: { source: item.context.source, response: 'a', sig: itemSig(item) } })
  assert.match(evidenceId, /^evd_/u, 'it can be taken back')
  assert.deepEqual((await mistakes.entries(await courses.readCourse(courseId))).map(entry => entry.key), [`original:${paperId}:${four}`])
})

test('a paper that is removed takes its mistakes along and leaves its courses', async t => {
  const { papers, store, lessons, mistakes, paperId, courseId, ids, round, courses } = await withCourse(t)
  const [three] = await ids(paperId, '3')
  const { round: back } = await round({ paperId, run: 'back', questionIds: [three] })
  const [item] = back.items
  await lessons.record({ courseId, lessonId: item.context.lessonId, conceptIds: item.conceptIds, evidence: { kind: 'practice', score: 0, correct: false }, item: { source: item.context.source, response: 'a', sig: itemSig(item) } })
  const course = await courses.readCourse(courseId)
  assert.equal((await mistakes.entries(course)).length, 1)
  await papers.remove({ paperId })
  assert.deepEqual([(await mistakes.entries(course)).length, await store.exists(store.paths.testPaperDir(paperId)), (await papers.list()).papers], [0, false, []])
  assert.deepEqual((await readMaterials(store, course.materialIds)).length, 0)
  assert.equal((await lessons.complete({ courseId, lessonId: flattenLessons(course)[0].lesson.id })).questions, undefined)
  await rejects(papers.get({ paperId }), 'not-found')
})

test('the browser reaches all of it through checked calls, and a page as a picture', async t => {
  const { papers, store, jobs, readPaper, ids, lessons } = await setup(t)
  const paperId = await readPaper()
  const [one] = await ids(paperId, '1')
  const handler = createRpcHandler(createRoutes({ testPapers: papers, lessons, jobs }))
  const call = async (endpoint, payload) => handler(endpoint, payload, undefined, undefined)
  assert.equal((await call('testpaper/get', { paperId })).value.paper.questions.length, 16)
  assert.equal((await call('testpaper/mark', { paperId, marks: { [one]: 'can' } })).ok, true)
  for (const [endpoint, payload] of [
    ['testpaper/get', { paperId: 'epr_../../x' }], ['testpaper/mark', { paperId, marks: { [one]: 'maybe' } }], ['testpaper/page', { paperId, n: 1, image: 'PHN2Zz4=' }], ['testpaper/page', { paperId, n: 0, image: JPEG }], ['testpaper/page', { paperId, n: 9, image: JPEG }],
    ['testpaper/create', { materialIds: [PDF], ranges: { [PDF]: { from: 3, to: 1 } } }], ['testpaper/answer', { source: { kind: 'original', paperId, questionId: 'x' } }], ['testpaper/question', { paperId, question: 'x' }], ['testpaper/variants', { paperId, questionId: 'qst_1' }],
  ]) assert.equal((await call(endpoint, payload)).error?.code, 'aha-tutor/invalid', `${endpoint} ${JSON.stringify(payload)}`)
  const route = materialRoute({ originals: createOriginals({ store, jobs }) })
  const page = query => route.fetch(new Request(`http://x/api/aha-tutor/material?${query}`))
  const picture = await page(`id=${paperMaterialId(paperId)}&page=2`)
  assert.deepEqual([picture.status, picture.headers.get('content-type'), Buffer.from(await picture.arrayBuffer()).toString('base64')], [200, 'image/jpeg', JPEG])
  assert.equal(picture.headers.get('x-content-type-options'), 'nosniff')
  for (const query of [`id=${paperMaterialId(paperId)}&page=9`, `id=${paperMaterialId(paperId)}`, `id=${paperMaterialId('epr_missing001')}&page=1`]) assert.equal((await page(query)).status, 404, query)
})

// ── its files ───────────────────────────────────────────────────────────────

test('files put up for a paper alone are kept out of the library and go with it', async t => {
  const { store, llm, jobs, papers, filing, calls, wait, pass } = await setup(t)
  const studio = createStudio({ store, llm, jobs, filing })
  const route = uploadRoute({ studio })
  const upload = async (name, bytes, query = '&for=paper') => { const { value } = await (await route.fetch(new Request(`http://x/api/aha-tutor/upload?name=${encodeURIComponent(name)}${query}`, { method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } }))).json(); return (await wait(value.job)).material }
  // A scan, with nothing in it to read as text, is looked at by its pages later.
  const scan = buildPdf({ title: '', pages: [{ lines: [] }, { lines: [] }] })
  const photo = Buffer.from(JPEG, 'base64')
  const [pdf, first, second] = [await upload('扫描卷.pdf', scan), await upload('IMG_1.jpg', photo), await upload('IMG_1.jpg', photo)]
  assert.deepEqual([pdf.paperOnly, pdf.pages, pdf.brief, first.kind, calls.length], [true, 2, null, 'image', 0], 'no model is asked about them')
  assert.deepEqual((await studio.listMaterials()).map(material => material.id).filter(id => [pdf.id, first.id].includes(id)), [])
  assert.equal((await filing.state()).materials, (await createFiling({ store, llm, jobs }).state()).materials)
  const made = await papers.create({ materialIds: [pdf.id, first.id] })
  assert.deepEqual(await papers.create({ materialIds: [pdf.id, second.id] }), { paperId: made.paperId, known: true }, 'the same file put up again')
  const shared = await papers.create({ materialIds: [first.id] })
  // A day later what no paper was made of is gone; the library keeps its own.
  const there = async id => store.exists(store.paths.material(id))
  await store.updateJson(store.paths.material(NOTES), null, meta => ({ ...meta, createdAt: '2026-01-01T00:00:00.000Z' }))
  await papers.list()
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(await there(second.id), true, 'not before')
  pass(2 * DAY)
  await papers.list()
  for (let turn = 0; turn < 200 && await there(second.id); turn += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual([await there(second.id), await there(pdf.id), await there(first.id), await there(NOTES)], [false, true, true, true])
  await papers.remove({ paperId: made.paperId })
  assert.deepEqual([await there(pdf.id), await there(first.id)], [false, true], 'another paper has the photo too')
  await papers.remove({ paperId: shared.paperId })
  assert.equal(await there(first.id), false)
  const library = await papers.create({ materialIds: [NOTES] })
  await papers.remove({ paperId: library.paperId })
  assert.equal(await there(NOTES), true)
})

test('a paper is no book to look things up in, and stays behind when its course goes to someone else', async t => {
  const { store, jobs, courses, paperId, courseId, lessonsOf } = await withCourse(t)
  await store.updateJson(store.paths.course(courseId), null, course => ({ ...course, materialIds: [...course.materialIds, NOTES] }))
  const originals = createOriginals({ store, jobs })
  const [first] = await lessonsOf()
  assert.deepEqual(await originals.books({ scope: { courseId, lessonId: first.id } }), { books: [{ id: NOTES, title: '答案', paged: false }], start: null })
  assert.ok(Object.keys((await originals.places({ id: paperMaterialId(paperId) })).keys).every(key => key.startsWith('qst_')))
  const pack = JSON.stringify(exportCoursePack({ course: await courses.readCourse(courseId), progress: null, boards: {}, practice: {}, sheets: {}, cards: [] }))
  assert.doesNotMatch(JSON.stringify(importCoursePack(pack)), /mat_epr|qst_/u)
})

test('courses joined into one take the paper along, with what was answered', async t => {
  const { store, llm, jobs, courses, learner, mistakes, papers, lessons, paperId, courseId, ids, round, states, wait } = await withCourse(t)
  const [three] = await ids(paperId, '3')
  const [item] = (await round({ paperId, run: 'back', questionIds: [three] })).round.items
  await lessons.record({ courseId, lessonId: item.context.lessonId, conceptIds: item.conceptIds, evidence: { kind: 'practice', score: 0, correct: false }, item: { source: item.context.source, response: 'a', sig: itemSig(item) } })
  await store.writeJson(store.paths.course('crs_other00001'), { id: 'crs_other00001', title: '集合', goal: '集合', emoji: '📘', status: 'ready', language: 'zh-CN', units: [{ id: 'unt_other00001', title: '集合', objectives: [], lectures: [{ id: 'lec_other00001', title: '集合', lessons: [{ id: 'les_other00001', title: '集合', objectives: [], concepts: [{ id: 'cpt_other00001', name: '集合' }], estMinutes: 20, depth: 'application', requires: [] }] }] }], projects: [], materialIds: [], createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' })
  const merger = createMerger({ store, llm, jobs, courses, learner, pictures: createPictures({ store, llm, jobs }) })
  const merged = await wait(merger.merge({ courseIds: [courseId, 'crs_other00001'], title: '数学' }))
  const detail = await papers.get({ paperId })
  assert.deepEqual([detail.course.id, await states(paperId, '3', '16')], [merged.courseId, ['wrong', 'planned']])
  assert.deepEqual((await mistakes.entries(await courses.readCourse(merged.courseId))).map(entry => entry.key), [`original:${paperId}:${three}`])
  // The next answer counts in the course there is now.
  const [again] = (await round({ paperId, run: 'back' })).round.items
  assert.deepEqual([again.context.courseId, again.context.source.courseId], [merged.courseId, merged.courseId])
  await lessons.record({ courseId: merged.courseId, lessonId: again.context.lessonId, conceptIds: again.conceptIds, evidence: { kind: 'practice', score: 1, correct: true, confidence: 'sure' }, item: { source: again.context.source, response: 'b', sig: itemSig(again) } })
  assert.deepEqual(await states(paperId, '3'), ['variant'])
})
