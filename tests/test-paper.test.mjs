// The rules of a paper to learn from (core/test-paper.js). The readings in
// fixtures/papers are what DeepSeek-V4.1-Flash wrote of two papers made for
// this (2027-01-02): maths, whose question 14 runs over onto page 3, and
// history, with its answers on the last page.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { contentsTree } from '../src/core/contents.js'
import { parseJsonLines } from '../src/core/json-extract.js'
import { bindQuestions, isQuestionSource, nameOfQuestion, paperMaterial, paperMaterialId, paperOfMaterial, paperOutline, questionName, questionPassage } from '../src/core/test-paper-material.js'
import { areasOf, asksElse, askedQuestion, cleanPageLines, cleanQuestion, conceptsFor, countStates, givesAway, groupOf, hasGaps, isAsked, joinReading, keepKnown, keepTry, keyText, marked, pagesText, placeOnPages, positionsOf, printedAlone, questionNumber, questionsFor, questionText, readIdeas, readingGaps, readingParts, readKey, readLines, setMarks, standingOf, stateOf, takeFix, TEST_PAPER, toLearn, unplanned } from '../src/core/test-paper.js'

const readingOf = (name, pages) => readLines(parseJsonLines(readFileSync(new URL(`fixtures/papers/${name}.jsonl`, import.meta.url), 'utf8')).items, pages)
const MATH = () => joinReading([readingOf('math-1-2', [1, 2]), readingOf('math-3', [3])])
const HISTORY = () => joinReading([readingOf('history-1-2', [1, 2]), readingOf('history-3', [3])])
const numbered = (paper, number) => paper.questions.find(question => question.number === number)
const q = (number, more = {}) => ({ q: number, kind: 'choice', text: `题目${number}的内容`, options: ['甲', '乙', '丙', '丁'], page: 1, ...more })
const read = (...lines) => joinReading([readLines(lines, [1, 2])])

test('pages are read two at a time', () => {
  assert.deepEqual(readingParts(1), [[1]])
  assert.deepEqual(readingParts(5), [[1, 2], [3, 4], [5]])
  assert.deepEqual(readingParts(0), [])
})

test('a maths paper read by the model comes together: every question, its points, and the one that runs over a page', () => {
  const paper = MATH()
  assert.deepEqual(paper.questions.map(question => question.number), Array.from({ length: 16 }, (_, index) => String(index + 1)))
  assert.deepEqual(paper.questions.map(question => question.kind), [...Array(6).fill('choice'), ...Array(3).fill('multi'), ...Array(3).fill('blank'), ...Array(4).fill('work')])
  assert.equal(paper.questions.reduce((sum, question) => sum + question.points, 0), 100)
  assert.deepEqual(readingGaps(paper), { missing: [], cut: [], pages: [] })
  assert.equal(hasGaps(readingGaps(paper)), false)
  const over = numbered(paper, '14')
  assert.equal(over.prompt, '如图，在四棱锥 $P - ABCD$ 中，底面 $ABCD$ 是正方形，$PA \\perp$ 平面 $ABCD$，$PA = AB = 2$，$E$ 为 $PD$ 的中点.\n(1) 证明：$PB \\parallel$ 平面 $AEC$；\n(2) 求二面角 $E-AC-D$ 的余弦值.')
  assert.equal(over.cut, undefined)
  assert.equal(over.figure, true, 'its figure is on the second of its pages')
  assert.deepEqual(areasOf(over).map(area => area.page), [2, 3])
  // The points in front of a question are kept apart from its words.
  assert.match(numbered(paper, '15').prompt, /^某校为了/u)
  // A bracket escaped inside a formula would not be drawn.
  assert.doesNotMatch(numbered(paper, '16').prompt, /\\\(/u)
  assert.deepEqual(paper.sections.map(section => section.title), ['一、单项选择题', '二、多项选择题', '三、填空题', '四、解答题'])
  assert.deepEqual(paper.said, { title: '高三数学周测（五）', subject: '数学', questions: 16, points: 100, minutes: 80 })
})

test('the answers printed at the end of a paper go to its questions', () => {
  const paper = HISTORY()
  assert.equal(paper.questions.length, 10)
  assert.equal(paper.questions.slice(0, 8).map(question => paper.printed[question.id].answer).join(''), 'BCABABBC')
  assert.match(paper.printed[numbered(paper, '10').id].answer, /第一期：洋务运动/u)
  assert.equal(numbered(paper, '3').options.length, 4)
  assert.match(numbered(paper, '3').prompt, /\| 1913 \| 48 \| 21 \|/u)
  // A key that leaves some out goes by the numbers, not by the order.
  const some = read(q('1'), q('2'), q('3'), { a: '1', answer: 'A' }, { a: '3', answer: 'C' })
  assert.deepEqual(some.questions.map(question => some.printed[question.id]?.answer), ['A', undefined, 'C'])
})

test('numbers are read however they are written', () => {
  for (const [said, number] of [['7', '7'], ['７．', '7'], ['第7题', '7'], ['(7)', '7'], ['Question 12', '12'], [14, '14'], ['3-2', '3-2'], ['一', '一'], ['', '']]) assert.equal(questionNumber(said), number, String(said))
})

test('a question is of the kind it looks like, whatever it was called', () => {
  const kinds = (...lines) => read(...lines).questions.map(question => question.kind)
  assert.deepEqual(kinds(q('1', { kind: 'short' })), ['choice'], 'options are there to pick from')
  assert.deepEqual(kinds({ section: '二、多选题' }, q('1')), ['multi'])
  assert.deepEqual(kinds(q('1', { kind: '不定项选择' })), ['multi'])
  assert.deepEqual(kinds(q('1', { kind: 'listening' }), q('2', { kind: 'essay', options: [] })), ['listening', 'essay'])
  assert.deepEqual(kinds({ section: '三、填空题' }, q('1', { kind: '', options: [] })), ['blank'])
  assert.deepEqual(kinds({ section: '四、解答题' }, q('1', { kind: 'choice', options: [] })), ['work'], 'a choice without options is none')
  assert.deepEqual(kinds(q('1', { kind: 'nonsense', options: [] })), ['short'])
  assert.deepEqual(read(q('1', { kind: 'listening' })).questions.map(isAsked), [false])
})

test('options lose the letters they came with only when all of them have theirs', () => {
  assert.deepEqual(read(q('1', { options: ['A. 甲', 'B．乙', '(C) 丙', 'D、丁'] })).questions[0].options, ['甲', '乙', '丙', '丁'])
  assert.deepEqual(read(q('1', { options: ['A. 甲', '乙'] })).questions[0].options, ['A. 甲', '乙'])
})

test('a passage goes to the questions it names, else to those behind it in its section', () => {
  const paper = read({ section: '一' }, { group: '材料一的全文', for: '2-3', page: 1 }, q('1'), q('2'), q('3'), q('4'))
  assert.deepEqual(paper.questions.map(question => question.group ?? null), [null, 'g1', 'g1', null])
  const loose = read({ section: '一' }, q('1'), { group: '一段短文', page: 1 }, q('2'), q('3'), { section: '二' }, q('4'))
  assert.deepEqual(loose.questions.map(question => question.group ?? null), [null, 'g1', 'g1', null])
  assert.deepEqual(read({ group: '没有题的材料', for: '9' }, q('1')).groups, [], 'one no question is on is left out')
  assert.equal(questionText(loose, loose.questions[1]), '一段短文\n题目2的内容\nA. 甲\nB. 乙\nC. 丙\nD. 丁')
  assert.equal(questionText(loose, loose.questions[1], { stem: false }).startsWith('题目2'), true)
  assert.equal(questionText(loose, loose.questions[1], { maxStem: 2 }).startsWith('一段…'), true)
})

test('what runs over goes on where it was cut: a question, a passage, options, an answer', () => {
  const over = (first, more) => joinReading([readLines([first], [1, 2]), readLines([more], [3, 4])])
  assert.equal(over(q('1', { text: '已知 $a$，', options: [], cut: true }), { more: '求 $b$。', page: 3 }).questions[0].prompt, '已知 $a$，求 $b$。')
  assert.equal(over(q('1', { text: '第一句。', options: [] }), { more: '（1）求值', page: 3 }).questions[0].prompt, '第一句。\n（1）求值')
  const options = over(q('1', { kind: 'short', options: ['甲', '乙'] }), { more: '', options: ['丙', '丁'], page: 3 }).questions[0]
  assert.deepEqual([options.options, options.kind], [['甲', '乙', '丙', '丁'], 'choice'])
  const passage = joinReading([readLines([{ group: '上半段，', for: '5-6', page: 2 }], [1, 2]), readLines([{ more: '下半段', page: 3 }, q('5', { page: 3 })], [3, 4])])
  assert.equal(groupOf(passage, passage.questions[0]).stem, '上半段，下半段')
  const answer = joinReading([readLines([q('1', { kind: 'work', options: [] }), { a: '1', answer: '第一步，', why: '' }], [1, 2]), readLines([{ more: '第二步' }], [3])])
  assert.equal(answer.printed[answer.questions[0].id].answer, '第一步，第二步')
  // Nothing goes on from a part nobody could read, nor from the middle of one.
  assert.equal(joinReading([readLines([q('1')], [1, 2]), null, readLines([{ more: '别处的' }], [5])]).questions[0].prompt, '题目1的内容')
  assert.equal(read(q('1'), { more: '中间的' }).questions[0].prompt, '题目1的内容')
})

test('a question two parts give is one; the same number in another section is another', () => {
  const twice = joinReading([readLines([q('1'), q('2')], [1, 2]), readLines([q('2', { page: 3 }), q('3', { page: 3 })], [3, 4])])
  assert.deepEqual(twice.questions.map(question => question.number), ['1', '2', '3'])
  const again = read({ section: '一' }, q('1'), q('2'), { section: '二' }, q('1', { text: '另一道' }), q('2', { text: '再一道' }), { a: '1', answer: 'A' }, { a: '2', answer: 'B' }, { a: '1', answer: 'C' }, { a: '2', answer: 'D' })
  assert.deepEqual(again.questions.map(question => again.printed[question.id].answer), ['A', 'B', 'C', 'D'], 'the key begins anew where the paper does')
  assert.deepEqual(readingGaps(again).missing, [])
})

test('an answer and its solution may come apart', () => {
  const paper = read(q('1'), q('2'), { a: '1', answer: 'A' }, { a: '2', answer: 'B' }, { a: '1', answer: '', why: '因为甲' })
  assert.deepEqual(paper.printed[paper.questions[0].id], { answer: 'A', why: '因为甲' })
})

test('what the reading may have missed is found without a model', () => {
  const paper = read({ paper: { questions: 6, points: 30 } }, q('1', { points: 5 }), q('2', { points: 5 }), q('4', { points: 5, cut: true }))
  assert.deepEqual(readingGaps({ ...paper, unread: [5, 6] }), { missing: ['3'], count: { said: 6, read: 3 }, points: { said: 30, read: 15 }, cut: ['4'], pages: [5, 6] })
  assert.equal(hasGaps(readingGaps(paper)), true)
  assert.deepEqual(readingGaps(read(q('7'), q('9'))).missing, ['8'], 'a part of a paper says nothing of what is before it')
  assert.deepEqual(readingGaps(read(q('2'), q('3'))).missing, ['1'])
  // Points say nothing while some questions have none.
  assert.equal(readingGaps(read({ paper: { points: 30 } }, q('1', { points: 5 }), q('2'))).points, undefined)
})

test('a question the learner mends keeps its place; one that asks something else is told apart', () => {
  const [before] = read(q('3', { points: 5, cut: true })).questions
  const after = cleanQuestion({ number: '3', kind: 'choice', prompt: '改过的题', options: ['甲', '乙', '丙'], points: '6' }, before)
  assert.deepEqual([after.id, after.prompt, after.options.length, after.points, after.edited, after.cut], [before.id, '改过的题', 3, 6, true, undefined])
  assert.equal(asksElse(before, after), true)
  assert.equal(asksElse(before, cleanQuestion({ ...before, prompt: ' 题目3 的内容。' }, before)), false, 'spaces and marks ask nothing else')
  assert.equal(asksElse(before, { ...before, kind: 'multi' }), true)
  assert.equal(cleanQuestion({ number: '', prompt: 'x' }), null)
  assert.equal(cleanQuestion({ number: '1', prompt: '' }), null)
  assert.match(cleanQuestion({ number: '1', prompt: '新的题' }).id, /^qst_/u)
})

test('ideas several questions share are one, by any way of writing the name', () => {
  const paper = read(q('1'), q('2'), q('3'), q('4', { kind: 'listening' }))
  const raw = { ideas: [{ name: '导数与单调性', module: '导数', questions: [1, '#2'] }, { name: '导数 与单调性', questions: [3] }, { name: '不存在的题', questions: [9] }, { name: '', questions: [1] }] }
  const { ideas, of, left } = readIdeas(raw, paper.questions)
  assert.deepEqual(ideas, [{ id: 'k1', name: '导数与单调性', module: '导数' }])
  assert.deepEqual(paper.questions.map(question => of[question.id]), [['k1'], ['k1'], ['k1'], []])
  assert.deepEqual(left, [], 'a question that is only listed needs none')
  const more = readIdeas({ ideas: [{ name: '导数与单调性', questions: [1] }, { name: '极值', questions: [1] }] }, [paper.questions[0]], [{ id: 'k4', name: '导数与单调性' }])
  assert.deepEqual([more.ideas.map(idea => idea.id), more.of[paper.questions[0].id]], [['k4', 'k5'], ['k4', 'k5']])
  const asked = readIdeas({ ideas: [{ name: '极值', questions: [1, 2] }], asks: [{ q: 1, task: '求极值' }, { q: '#2', task: ' ' }, { q: 9, task: '没有这题' }] }, paper.questions)
  assert.deepEqual(asked.asks, { [paper.questions[0].id]: '求极值' })
  const many = { ideas: Array.from({ length: 5 }, (_, index) => ({ name: `想法${index}`, questions: [1] })) }
  assert.equal(readIdeas(many, paper.questions).of[paper.questions[0].id].length, TEST_PAPER.ideasEach)
})

test('a key is read in the form its question takes', () => {
  const paper = read(q('1'), { section: '填空' }, q('2', { kind: 'blank', options: [] }), q('3', { kind: 'work', options: [] }))
  const [choice, blank, work] = paper.questions
  assert.equal(readKey({ kind: 'choice', answer: 'B', explanation: 'x' }, choice).answer, 'b')
  assert.deepEqual(readKey({ kind: 'choice', answer: ['A', 'C'] }, choice).answer, ['a', 'c'], 'several right options make it a multi')
  assert.equal(readKey({ kind: 'choice', answer: ['A', 'C'] }, choice).kind, 'multi')
  assert.equal(readKey({ kind: 'number', answer: 3 }, blank).kind, 'number', 'a gap may take a number')
  assert.equal(readKey({ kind: 'choice', answer: 'A' }, blank)?.kind, 'blank', 'but never an option')
  assert.equal(readKey({ kind: 'work', answer: '' }, work), null)
  assert.equal(readKey({ kind: 'choice', answer: 'Z' }, choice), null)
  assert.deepEqual(readKey({ kind: 'work', answer: '过程', rubric: ['一', '二'], hints: ['提示'], difficulty: 3 }, work), { kind: 'work', answer: '过程', explanation: '', hints: ['提示'], difficulty: 3, rubric: ['一', '二'] })
})

test('a printed answer marks a question alone when it takes no reading', () => {
  const [choice, , blank] = read(q('1'), q('2'), q('3', { kind: 'number', options: [] })).questions
  assert.equal(printedAlone(choice, { answer: 'B' }).answer, 'b')
  assert.equal(printedAlone(choice, { answer: '见解析' }), null)
  assert.equal(printedAlone(choice, { answer: '因为 A 错，所以选 B' }), null)
  assert.deepEqual(printedAlone({ ...choice, kind: 'multi' }, { answer: 'A、C' }).answer, ['a', 'c'])
  assert.equal(printedAlone(blank, { answer: '-160' }).answer, -160)
  assert.equal(printedAlone(choice, null), null)
})

test('a question is asked with its passage and its figure, never without a key', () => {
  const paper = { ...read({ group: '阅读材料', page: 1, top: 10, bottom: 30, figure: '一张地图' }, q('1', { top: 30, bottom: 50 })), id: 'epr_paper001' }
  const [question] = paper.questions
  assert.equal(askedQuestion(paper, question), null)
  paper.keys = { [question.id]: { kind: 'choice', answer: 'b', explanation: '因为', hints: [], difficulty: 2, from: 'teacher' } }
  const item = askedQuestion(paper, question, { conceptIds: ['cpt_000001'] })
  assert.equal(item.prompt, '阅读材料\n\n题目1的内容')
  assert.deepEqual([item.id, item.kind, item.answer, item.options[1], item.conceptIds, item.key], [question.id, 'choice', 'b', { id: 'b', text: '乙' }, ['cpt_000001'], { from: 'teacher' }])
  assert.deepEqual([item.scan.paperId, item.scan.about, item.scan.areas.length], ['epr_paper001', '一张地图', 1], 'only what has a figure is shown')
  assert.equal(askedQuestion({ ...paper, questions: [{ ...question, kind: 'listening' }] }, { ...question, kind: 'listening' }), null)
  assert.equal(keyText(question, paper.keys[question.id]), 'B. 乙')
})

test('a fix is taken apart into the question and its key, and leaves the passage alone', () => {
  const paper = read({ group: '阅读材料', page: 1 }, q('1'))
  const [question] = paper.questions
  paper.keys = { [question.id]: { kind: 'choice', answer: 'b', explanation: '旧', hints: [], difficulty: 2, from: 'paper' } }
  const item = askedQuestion(paper, question)
  const fixed = takeFix(paper, question, { ...item, prompt: '阅读材料\n\n改好的题', answer: 'c', explanation: '新', fixed: { was: {}, at: 'x' } })
  assert.deepEqual([fixed.question.prompt, fixed.key.answer, fixed.key.explanation, fixed.key.from, fixed.key.fixed], ['改好的题', 'c', '新', 'teacher', { was: {}, at: 'x' }])
  assert.equal(takeFix(paper, question, { ...item, prompt: '改动了的材料\n\n题目1的内容', explanation: '新' }).question.prompt, '题目1的内容')
  assert.equal(takeFix(paper, question, { ...item, explanation: '新' }).key.from, 'paper', 'the answer is still the one that was printed')
})

const line = (text, top, { left = 0.1, right = 0.9, height = 0.02 } = {}) => ({ text, left, right, top, bottom: top + height })
test('questions are found on their pages by their numbers, figures under them included', () => {
  const paper = read({ section: '一、选择题' }, q('1', { text: '已知集合 A' }), q('2', { text: '若复数 z' }), { section: '二、填空题' }, q('3', { text: '二项式展开', page: 2 }))
  const pages = { 1: [line('高三数学', 0.03), line('一、选择题', 0.1), line('1. 已知集合 A，则', 0.15), line('A. 甲', 0.18), line('2．若复数 z 满足', 0.5), line('A. 乙', 0.54)], 2: [line('二、填空题', 0.05), line('3、二项式展开的常数项', 0.1)] }
  const areas = placeOnPages(paper, pages)
  const [first, second, third] = paper.questions.map(question => areas[question.id])
  assert.deepEqual(first, [{ page: 1, left: 0.075, right: 0.925, top: 0.144, bottom: 0.496 }], 'down to the next question, with what is drawn between')
  assert.deepEqual([second[0].top, second[0].bottom], [0.494, 0.97], 'the last one on a page has the rest of it')
  assert.equal(third[0].page, 2)
  // Where the reading saw a question end, no more is shown, but all its lines are.
  const said = read(q('1', { text: '已知集合 A', top: 14, bottom: 30 }), q('2', { text: '若复数 z', top: 50, bottom: 52 }))
  const placed = placeOnPages(said, pages)
  assert.deepEqual(said.questions.map(question => placed[question.id][0].bottom), [0.33, 0.564])
  // A number that begins another sentence is not the question.
  assert.equal(placeOnPages(read(q('1', { text: '已知集合 A' })), { 1: [line('1. 本卷共三页', 0.1)] })[paper.questions[0].id], undefined)
})

test('a line is read whole, though a PDF has its formulas apart from its words', () => {
  const part = (text, left, top, right = left + 0.1) => ({ text, left, right, top, bottom: top + 0.015 })
  const pages = { 1: [
    part('B', 0.8, 0.2, 0.81), part('7．已知', 0.08, 0.1, 0.15), part('，则下列不等式⼀定成⽴的是', 0.24, 0.1, 0.48), part('8．已知函数', 0.08, 0.3, 0.18), part('，则', 0.37, 0.3, 0.41),
    part('a > b > 0', 0.15, 0.098, 0.23), part('f(x) = x −3 3x + 1', 0.19, 0.298, 0.37), part('周测 第 1 页（共 2 页）', 0.38, 0.967, 0.62),
  ], 2: [part('9．如图，正方体', 0.08, 0.06, 0.15), part('周测 第 2 页（共 2 页）', 0.38, 0.967, 0.62)] }
  const clean = Object.fromEntries(Object.entries(pages).map(([n, lines]) => [n, cleanPageLines(lines)]))
  assert.equal(pagesText(clean), '7．已知 a > b > 0 ，则下列不等式一定成立的是\nB\n8．已知函数 f(x) = x −3 3x + 1 ，则\n\n9．如图，正方体')
  const paper = read(q('7', { text: '已知 $a>b>0$，则下列不等式一定成立的是' }), q('8', { text: '已知函数 $f(x)=x^3-3x+1$，则' }), q('9', { text: '如图，正方体', page: 2 }))
  const areas = placeOnPages(paper, clean)
  assert.deepEqual(paper.questions.map(question => areas[question.id].map(area => [area.page, area.top])), [[[1, 0.092]], [[1, 0.292]], [[2, 0.054]]])
})

test('a line in the margin stays unless it is a page number or stands on every page', () => {
  const pages = { 1: [line('1. 第一题', 0.02), line('内部资料', 0.96), line('— 1 —', 0.97)], 2: [line('2. 第二题', 0.3), line('内部资料', 0.96), line('接下页的最后一句', 0.97)] }
  assert.equal(pagesText(pages), '1. 第一题\n\n2. 第二题\n接下页的最后一句')
})

test('two columns are read one after the other', () => {
  const left = Array.from({ length: 9 }, (_, index) => line(index === 2 ? '1. 已知集合' : `左栏第${index}行`, 0.1 + index * 0.05, { left: 0.05, right: 0.45 }))
  const right = Array.from({ length: 9 }, (_, index) => line(index === 1 ? '2. 若复数' : `右栏第${index}行`, 0.1 + index * 0.05, { left: 0.55, right: 0.95 }))
  const paper = read(q('1', { text: '已知集合' }), q('2', { text: '若复数' }))
  const areas = placeOnPages(paper, { 1: [...left, ...right] })
  assert.deepEqual(areas[paper.questions[0].id].map(area => [area.left, area.right]), [[0.025, 0.475], [0.525, 0.975]], 'it goes on at the top of the right one')
  assert.deepEqual(areas[paper.questions[1].id].map(area => [area.left, area.right]), [[0.525, 0.975]])
})

test('options side by side make no second column', () => {
  const side = (text, top, left) => line(text, top, { left, right: left + 0.12 })
  const lines = Array.from({ length: 6 }, (_, index) => index + 1).flatMap(number => [line(`${number}. 第${number}题的题目，一直写到右边`, number * 0.14), side('A. 甲', number * 0.14 + 0.03, 0.12), side('B. 乙', number * 0.14 + 0.03, 0.55), side('C. 丙', number * 0.14 + 0.06, 0.12), side('D. 丁', number * 0.14 + 0.06, 0.55)])
  const paper = read(...Array.from({ length: 6 }, (_, index) => q(String(index + 1), { text: `第${index + 1}题的题目，一直写到右边` })))
  const areas = placeOnPages(paper, { 1: lines })
  assert.deepEqual(paper.questions.map(question => areas[question.id].map(area => [area.left, area.right])), Array.from({ length: 6 }, () => [[0.075, 0.925]]))
})

test('a page as the browser sends it is checked', () => {
  assert.deepEqual(cleanPageLines([{ text: ' 一行 ', left: -1, top: 0.1, right: 2, bottom: 0.12 }, { text: '', left: 0, top: 0, right: 1, bottom: 1 }, { text: '反的', left: 0.5, right: 0.2, top: 0, bottom: 1 }, null]), [{ text: '一行', left: 0, top: 0.1, right: 1, bottom: 0.12 }])
  assert.deepEqual(cleanPageLines('x'), [])
})

const back = (correct, more = {}) => ({ id: `evd_${Math.random()}`, run: 'back', correct, ...more })
const variant = (correct, more = {}) => ({ ...back(correct, more), run: 'variant' })
test('a question is done once it was right without help, and a variant of it after that', () => {
  const at = (...tries) => standingOf(tries)
  assert.deepEqual(at(), { solid: false, varied: false, wrong: false, tried: false })
  assert.equal(at({ run: 'first', correct: true }).tried, false, 'what was answered before learning says nothing')
  assert.deepEqual(at(back(true), variant(true)), { solid: true, varied: true, wrong: false, tried: true })
  assert.equal(at(variant(true)).varied, false, 'a variant alone is not enough')
  assert.equal(at(back(true, { hinted: true }), variant(true)).varied, false)
  assert.equal(at(back(true, { guessed: true })).solid, false)
  assert.equal(at(back(true), variant(true, { hinted: true })).varied, false)
  assert.equal(at(back(true), variant(true), back(false)).varied, false, 'wrong again, it begins anew')
  assert.equal(at(back(true), variant(true), back(false), back(true)).varied, false)
  assert.equal(at(back(true), variant(false)).solid, true, 'a variant missed leaves the question done')
})

test('a question goes from learning over its lessons back to itself and to a variant', () => {
  const paper = read(q('1'), q('2', { kind: 'essay', options: [] }))
  const [question, essay] = paper.questions
  const state = (tries, lessons, more = {}) => stateOf({ ...paper, tries: { [question.id]: tries } }, { ...question, ...more }, lessons)
  assert.equal(stateOf(paper, essay), 'listed')
  assert.equal(state([], []), 'open', 'nothing was said of it yet')
  assert.equal(state([], [], { mark: 'learn' }), 'learn')
  assert.equal(state([], [{ done: true }, { done: false }]), 'planned')
  assert.equal(state([], [{ done: true }]), 'back')
  assert.equal(state([back(false)], [{ done: true }]), 'wrong')
  assert.equal(state([back(true, { hinted: true })], [{ done: true }]), 'hinted')
  assert.equal(state([back(true)], [{ done: true }]), 'variant')
  assert.equal(state([back(true), variant(true)], [{ done: false }]), 'done')
  assert.equal(state([back(false)], [], { mark: 'can' }), 'can')
})

test('what is to be learned is what the learner does not say they can do', () => {
  const paper = read(q('1'), q('2'), q('3'), q('4', { kind: 'listening' }))
  const [one, two, three] = paper.questions
  const said = setMarks(paper, { marks: { [one.id]: 'can', [two.id]: 'nonsense' } })
  assert.deepEqual(toLearn(said).map(question => question.number), ['2', '3'])
  assert.deepEqual(setMarks(said, { all: true }).questions.map(question => question.mark ?? null), ['can', 'learn', 'learn', null])
  assert.deepEqual(questionsFor(said, 'first').map(question => question.number), ['2', '3'], 'one they have spoken of is not asked first')
  assert.deepEqual(questionsFor(paper, 'back', { states: { [two.id]: 'back', [three.id]: 'variant' } }).map(question => question.number), ['2'])
  assert.deepEqual(questionsFor(paper, 'back', { only: [three.id] }).map(question => question.number), ['3'], 'any they pick themselves')
})

test('an answer before learning marks its question, until the learner says otherwise', () => {
  const question = { id: 'qst_000001' }
  const first = (correct, more) => [{ run: 'first', correct, ...more }]
  assert.equal(marked(question, first(true)).mark, 'can')
  assert.equal(marked(question, first(true, { hinted: true })).mark, 'learn')
  assert.equal(marked(question, first(true, { guessed: true })).mark, 'learn')
  assert.equal(marked(question, first(false, { skipped: true })).mark, 'learn')
  assert.equal(marked({ ...question, mark: 'learn' }, []).mark, undefined, 'taken back, it says nothing')
  const own = { ...question, mark: 'learn', byHand: true }
  assert.equal(marked(own, first(true)).mark, 'learn')
  assert.equal(marked(own, first(true), { anew: true }).mark, 'can', 'a new answer is newer than what they said')
})

test('answers are kept once each, the latest of them', () => {
  const tries = keepTry([{ id: 'a', correct: false }], { id: 'a', correct: true })
  assert.deepEqual(tries, [{ id: 'a', correct: true }])
  assert.equal(Array.from({ length: 40 }).reduce((list, _, index) => keepTry(list, { id: String(index) }), []).length, TEST_PAPER.tries)
})

const MATERIAL = 'mat_eprpaper001'
const course = (...lessons) => ({ units: [{ lectures: [{ lessons: lessons.map(([id, concept, keys]) => ({ id, title: id, concepts: [{ id: `cpt_${id}`, name: concept }], sources: keys.map(key => ({ materialId: MATERIAL, key })) })) }] }] })
test('lessons lead back to the questions they name, and their answers count for the idea they share', () => {
  const paper = { ...read(q('1'), q('2'), q('3')), ideas: [{ id: 'k1', name: '单调性' }, { id: 'k2', name: '极值' }] }
  const [one, two, three] = paper.questions
  Object.assign(one, { ideas: ['k1'] })
  const plan = course(['a', '基础', [one.id]], ['b', '单调性', [one.id, two.id]])
  const progress = { lessons: { a: { status: 'done' } } }
  const at = positionsOf(paper, plan, progress, MATERIAL)
  assert.deepEqual([at[one.id].state, at[one.id].lessons.map(lesson => lesson.done)], ['planned', [true, false]])
  assert.equal(at[three.id].state, 'open')
  assert.deepEqual(countStates(at), { planned: 2, open: 1 })
  assert.deepEqual(unplanned(paper, plan, MATERIAL).map(question => question.number), ['3'])
  const lessons = plan.units[0].lectures[0].lessons
  assert.deepEqual(conceptsFor(paper, one, lessons), ['cpt_b'], 'the one that goes by the name of its idea')
  assert.deepEqual(conceptsFor(paper, two, [lessons[1]]), ['cpt_b'], 'else what the lesson is on')
  assert.deepEqual(positionsOf(paper, null, null)[one.id], { state: 'open', lessons: [] })
})

test('a paper read again keeps what is known of each question', () => {
  const first = read(q('1'), q('2'), q('3'))
  const [one, two] = first.questions
  Object.assign(one, { mark: 'can', byHand: true, ideas: ['k1'], asks: '求单调区间' })
  Object.assign(two, cleanQuestion({ ...two, prompt: '我改过的第二题' }, two))
  const own = { ...cleanQuestion({ number: '2-1', prompt: '我自己加的题' }), section: 's9' }
  const before = { ...first, questions: [one, two, own, first.questions[2]] }
  const again = keepKnown(before, read(q('1'), q('2', { text: '原来的第二题' }), q('3', { text: '换了内容的第三题' }), q('4'), { a: '1', answer: 'A' }, { a: '2', answer: 'B' }))
  assert.deepEqual(again.questions.map(question => question.number), ['1', '2', '2-1', '3', '4'])
  assert.deepEqual([again.questions[0].id, again.questions[0].mark, again.questions[0].byHand, again.questions[0].ideas, again.questions[0].asks], [one.id, 'can', true, ['k1'], '求单调区间'])
  assert.deepEqual([again.questions[1].id, again.questions[1].prompt], [two.id, '我改过的第二题'])
  assert.equal(again.questions[2].section, undefined, 'a section that is gone is not named')
  assert.notEqual(again.questions[3].id, first.questions[2].id, 'another question in its place is a new one')
  assert.deepEqual([again.printed[one.id].answer, again.printed[two.id].answer], ['A', 'B'])
})

test('a question is known again though its formulas are written otherwise, and never for another of its number', () => {
  const first = read({ section: '一、选择题', page: 1 }, q('1', { text: '函数 $f(x) = (x^2 - 3)e^x$ 的单调递减区间是' }), q('2'), { section: '二、填空题', page: 2 }, q('1', { kind: 'blank', options: [], text: '二项展开式 $(x-\\frac{2}{x})^6$ 的常数项为____' }))
  const [one, two, other] = first.questions
  Object.assign(other, cleanQuestion({ ...other, prompt: '我重写了这道填空题' }, other))
  const again = keepKnown(first, read({ section: '一、选择题', page: 1 }, q('1', { text: '函数$f(x)=\\left(x^{2}-3\\right)\\mathrm{e}^{x}$的单调递减区间是（ ）' }), { section: '二、填空题', page: 2 }, q('1', { kind: 'blank', options: [], text: '二项展开式 $(x-\\frac{2}{x})^6$ 的常数项为____' })))
  assert.deepEqual(again.questions.map(question => question.id), [one.id, other.id])
  assert.deepEqual([again.questions[1].prompt, again.questions.some(question => question.id === two.id)], ['我重写了这道填空题', false])
  // Without the first section the mended one is not taken for its first question.
  const less = keepKnown({ ...first, questions: [two, other] }, read({ section: '一、选择题', page: 1 }, q('1', { text: '完全不同的一道题目' }), { section: '二、填空题', page: 2 }, q('1', { kind: 'blank', options: [], text: '二项展开式的常数项' })))
  assert.deepEqual(less.questions.map(question => question.id === other.id), [false, true])
})

test('a question written for the course gives one of the paper away when it has its very formula, however that is written', () => {
  const of = (prompt, more = {}) => ({ prompt, ...more })
  const three = of('函数 $f(x) = (x^2 - 3)e^x$ 的单调递减区间是')
  for (const same of ['已知 $f(x)=(x^2-3)e^x$，求它的单调递减区间。', '求 $g(x)=\\left(x^{2}-3\\right)\\mathrm{e}^{x}\\ (x\\in\\mathbf{R})$ 的极值', '$$y = (x^2-3) e^x$$ 的图象']) assert.equal(givesAway(same, three), true, same)
  for (const other of ['求 $f(x)=(x^2-8)e^x$ 的单调递减区间', '求 $f(x)=(x-3)e^x$ 的单调区间', '函数的单调递减区间是', '', undefined]) assert.equal(givesAway(other, three), false, String(other))
  assert.equal(givesAway('数列满足 $a_{n+1} = 2a_{n} + 1$，求通项', of('已知 $a_1=1$，$a_{n+1}=2a_n+1$，则 $a_n=$____')), true)
  // What every text on a subject writes gives nothing away, nor what nobody can compare.
  for (const general of ['$\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1$', '$f(x)=\\sin(\\omega x+\\varphi)$', '$a_{n+1}=qa_n+p$', '$S_n$ 与 $n=10$']) assert.equal(givesAway(general, of(general)), false, general)
  assert.equal(givesAway('$f(x)=2\\sin(2x+1)$', of('图为 $f(x)=2\\sin(2x+1)$', { figure: true })), false)
})

// ── as a material of a course ───────────────────────────────────────────────

const asked = (number, mark, ideas, more = {}) => ({ id: `qst_${number.padStart(6, '0')}`, number, kind: 'choice', prompt: `第${number}题原文 $x=${number}$`, options: ['甲', '乙'], ...(mark ? { mark } : {}), ideas, ...more })
const PAPER = { id: 'epr_aaaaaaaa', title: '周测', language: 'zh-CN', sections: [{ id: 's1', title: '一、选择题' }, { id: 's2', title: '四、解答题' }], ideas: [{ id: 'k1', name: '单调性' }, { id: 'k2', name: '极值' }, { id: 'k3', name: '用不上的' }], questions: [
  asked('1', 'can', ['k2'], { section: 's1' }), asked('2', 'learn', ['k1'], { section: 's1', points: 5, asks: '求单调区间' }), asked('3', null, ['k1', 'k2'], { section: 's2' }), asked('4', null, [], { kind: 'essay' }),
] }
const spans = new Map(PAPER.questions.map((question, index) => [question.id, { first: index + 1, last: index + 1 }]))

test('a paper goes by an id of its own among the materials, and its questions by the names it has in its language', () => {
  assert.equal(paperMaterialId('epr_abc12345'), 'mat_eprabc12345')
  assert.deepEqual(['mat_eprabc12345', 'mat_eabc1234567', 'crs_eprabc12345', null].map(paperOfMaterial), ['epr_abc12345', null, null, null])
  assert.deepEqual(['zh-CN', 'vi', 'ja', 'en-GB', undefined].map(language => questionName(language, '16')), ['第16题', 'Câu 16', '問16', 'Question 16', 'Question 16'])
  assert.deepEqual(['第3题 导数', '第II-3题 导数', 'Câu 3 Đạo hàm', 'Question 3 Derivatives', '問3 微分', '第一章 导数'].map(title => nameOfQuestion({ title })), ['第3题', '第II-3题', 'Câu 3', 'Question 3', '問3', '第一章 导数'])
  assert.deepEqual([{ key: 'qst_000001' }, { key: 'les_000001' }, {}, null].map(isQuestionSource), [true, false, false, false])
})

test('its contents are its questions, none of them given away', () => {
  const outline = paperOutline(PAPER, spans)
  assert.deepEqual(outline.entries.map(entry => [entry.title, entry.level, entry.note, entry.optional ?? false]), [
    ['一、选择题', 1, undefined, false], ['第1题 极值', 2, 'the learner can do it', true], ['第2题 单调性', 2, 'to learn, 5 points, 求单调区间', false],
    ['四、解答题', 1, undefined, false], ['第3题 单调性; 极值', 2, 'to learn', false], ['第4题', 1, 'not asked in this app', true],
  ])
  assert.deepEqual([outline.entries[0].first, outline.entries[0].last], [1, 2])
  assert.deepEqual(PAPER.questions.map(question => questionPassage(PAPER, question)), ['第1题 (choice): 极值', '第2题 (choice, 5 points): 求单调区间 — 单调性', '第3题 (choice): 单调性; 极值', '第4题 (essay)'])
  assert.doesNotMatch(JSON.stringify([outline, PAPER.questions.map(question => questionPassage(PAPER, question)), paperMaterial(PAPER)]), /原文|甲|乙/u)
  // "解答题" closes a chapter in a textbook; here it is what there is to teach.
  const { nodes } = contentsTree(outline)
  assert.deepEqual(nodes.map(node => node.skip), [false, false, false, false, false, false])
  const meta = paperMaterial(PAPER)
  assert.deepEqual([meta.id, meta.kind, meta.questions, meta.todo, meta.brief.topics], ['mat_epraaaaaaaa', 'paper', 4, 2, ['单调性', '极值']])
})

test('a lesson on an idea of the paper is for every question on it, whatever the model named', () => {
  const meta = { ...paperMaterial(PAPER), outline: paperOutline(PAPER, spans) }
  const lesson = (concepts, sources) => ({ concepts, ...(sources ? { sources } : {}) })
  const plan = lessons => [{ lectures: [{ lessons }] }]
  const book = { materialId: 'mat_book0001', first: 4, last: 6, title: '第三章' }
  const units = plan([lesson([{ name: '单 调性' }], [book]), lesson(['极值']), lesson([{ name: '别的' }])])
  const bound = bindQuestions(units, [meta, { id: 'mat_book0001', kind: 'pdf', outline: { entries: [{ title: '单调性', first: 1, last: 2, ideas: ['单调性'] }] } }])
  assert.equal(bound, units, 'the units themselves')
  const keys = bound[0].lectures[0].lessons.map(({ sources }) => (sources ?? []).map(source => source.key ?? source.title))
  assert.deepEqual(keys, [['第三章', 'qst_000002', 'qst_000003'], ['qst_000003'], []], 'not the one the learner can do')
  const again = structuredClone(bound)
  assert.deepEqual(bindQuestions(again, [meta]), bound, 'once each')
  const plain = plan([lesson(['单调性'])])
  assert.deepEqual(bindQuestions(plain, [{ id: 'mat_book0001', kind: 'pdf' }]), plan([lesson(['单调性'])]))
})
