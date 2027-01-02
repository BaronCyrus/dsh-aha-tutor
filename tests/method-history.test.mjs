import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BOARD_LIMITS, boardToPlainText, normalizeBoard } from '../src/core/board-script.js'
import { itemWords, marksHold, marksIn, marksThen, methodsOnBoard, namedMethods, namesOf, stepWords } from '../src/core/method-names.js'
import { changeMethod, changesOf, cleanMethods, cleanSources, METHOD_LIMITS, methodMark, methodsOf, methodsText, methodText, normalizeMethod, takenBack, triedMethod } from '../src/core/methods.js'

const idOf = title => `mth_${[...title].map(char => char.codePointAt(0).toString(36)).join('').slice(0, 30).padEnd(6, 'a')}`
const method = (title, more = {}) => ({ id: idOf(title), title, when: '', steps: ['看时间', '圈关键词'], phrases: [], pitfalls: [], subject: 'history', on: true, sources: [], createdAt: 't0', updatedAt: 't0', ...more })
const from = (materialId, title, places) => ({ materialId, title, ...(places ? { places } : {}) })

// ── where it is from ────────────────────────────────────────────────────────

test('a source keeps its places, each once, and whatever else is in the file is left out', () => {
  const page = { unit: 'page', place: 12, label: '10' }
  assert.deepEqual(cleanSources([from('mat_aaaaaa1', '讲义', [page, page, { unit: 'page', place: 13 }]), from('mat_aaaaaa1', '讲义（新名字）', [{ unit: 'page', place: 12, label: '10' }, { unit: 'page', place: 14 }])]),
    [from('mat_aaaaaa1', '讲义（新名字）', [page, { unit: 'page', place: 13 }, { unit: 'page', place: 14 }])], 'said twice, it is one source with all of its places')
  assert.deepEqual(cleanSources([from('mat_bbbbbb2', 'x', [{ unit: 'chapter', place: 1 }, { unit: 'page', place: 0 }, { unit: 'page', place: 'x' }, { unit: 'page', place: 1.5 }, null, 'p.3', { unit: 'section', place: 2, title: ' 2:00\n–4:10 ', key: '../x', more: 1 }])]),
    [from('mat_bbbbbb2', 'x', [{ unit: 'section', place: 2, title: '2:00 –4:10' }])])
  // A lesson is the same one wherever its text is by now.
  assert.deepEqual(cleanSources([from('mat_crshistory1', '课', [{ unit: 'section', place: 2, title: '分封制', key: 'les_aaaaaa1' }, { unit: 'section', place: 5, title: '分封制', key: 'les_aaaaaa1' }])])[0].places, [{ unit: 'section', place: 5, title: '分封制', key: 'les_aaaaaa1' }])
  assert.equal(cleanSources([from('mat_cccccc3', 'x', Array.from({ length: 20 }, (_, index) => ({ unit: 'page', place: index + 1 })))])[0].places.length, METHOD_LIMITS.places)
  assert.deepEqual(cleanSources([from('mat_cccccc3', 'x', [])]), [from('mat_cccccc3', 'x')], 'nowhere is not said')
  for (const nothing of [null, 'x', [null, {}, { materialId: 3 }, { materialId: '../etc' }]]) assert.deepEqual(cleanSources(nothing), [])
})

test('the teacher is told where the learner has a method from, in words to say aloud', () => {
  const line = (sources, own = []) => /^From: (.*)$/mu.exec(methodText(method('四步法', { sources }), '1', { own }))?.[1]
  const lesson = [{ unit: 'section', place: 2, title: '洋务运动', key: 'les_aaaaaa1' }]
  assert.equal(line([from('mat_aaaaaa1', '选择题技巧', [{ unit: 'page', place: 12, label: '10' }])]), '"选择题技巧"', 'never a page: one said in class is one of the course\'s own books')
  assert.equal(line([from('mat_crshistory1', '晚清史', lesson), from('mat_aaaaaa1', '讲义')]), 'their course "晚清史", the lesson "洋务运动"')
  assert.equal(line([from('mat_crshistory1', '晚清史')]), 'their course "晚清史"')
  assert.equal(line([from('mat_crshistory1', '晚清史', lesson)], ['crs_other001', 'crs_history1']), 'this very course, the lesson "洋务运动"')
  assert.equal(line([]), 'they wrote it themselves')
  // Who only asks or marks is not told.
  assert.doesNotMatch(methodsText([method('四步法')]), /From:/u)
  assert.match(methodsText([method('四步法'), method('三层法')], { own: [] }), /^\[1\] 四步法\nFrom: they wrote it themselves\nSteps: [\s\S]*\n\n\[2\] 三层法\nFrom: /u)
})

// ── earlier versions ────────────────────────────────────────────────────────

test('every change keeps what was there before, and can be taken back, also going back', () => {
  const first = method('四步法', { sources: [from('mat_aaaaaa1', '讲义')] })
  const second = changeMethod(first, { ...first, steps: ['看时间', '圈关键词', '排除绝对化'] }, { how: 'edit', at: 't1' })
  const third = changeMethod(second, { title: '四步审题法', when: '单选题', sources: [...second.sources, from('mat_bbbbbb2', '视频')] }, { how: 'distill', why: '补了适用的题', at: 't2' })
  assert.deepEqual([third.title, third.when, third.steps.length, third.sources.length, third.updatedAt, third.id, third.on], ['四步审题法', '单选题', 3, 2, 't2', first.id, true])
  assert.deepEqual(third.past.map(({ n, at, how, why, was }) => [n, at, how, why, was.title, was.steps.length, was.sources.length]), [[2, 't2', 'distill', '补了适用的题', '四步法', 3, 1], [1, 't1', 'edit', undefined, '四步法', 2, 1]])
  assert.equal(first.past, undefined, 'nothing is changed in place')

  // Back before the first change; that is a change, and is taken back too.
  const back = takenBack(third, 1, 't3')
  assert.deepEqual([back.title, back.when, back.steps, back.sources.map(source => source.title)], ['四步法', '', ['看时间', '圈关键词'], ['讲义']])
  assert.deepEqual([back.past.length, back.past[0].n, back.past[0].how, back.past[0].to, back.past[0].was.title], [3, 3, 'back', 1, '四步审题法'])
  const again = takenBack(back, 3, 't4')
  assert.deepEqual([again.title, again.steps.length, again.sources.length, again.past[0].n], ['四步审题法', 3, 2, 4])
  assert.equal(methodMark(again), methodMark(third), 'the very same method')
  assert.equal(takenBack(third, 9, 't5'), null)
  assert.equal(takenBack(first, 1, 't5'), null)

  // What each change made of it.
  assert.deepEqual(changesOf(again).map(({ n, was, is }) => [n, was.title, is.title]), [[4, '四步法', '四步审题法'], [3, '四步审题法', '四步法'], [2, '四步法', '四步审题法'], [1, '四步法', '四步法']])
  assert.deepEqual(changesOf(first), [])
})

test('what says the same as before is no change; the oldest are forgotten in the end', () => {
  const first = method('四步法')
  const same = changeMethod(first, { ...first, sources: [from('mat_aaaaaa1', '讲义')] }, { how: 'distill', at: 't1' })
  assert.deepEqual([same.past, same.sources.length, same.updatedAt], [undefined, 1, 't1'])
  let current = first
  for (let n = 1; n <= METHOD_LIMITS.past + 5; n += 1) current = changeMethod(current, { when: `第 ${n} 种题` }, { how: 'question', question: `题\n\n干${'长'.repeat(300)}`, why: '因为'.repeat(400), at: `t${n}` })
  assert.deepEqual([current.past.length, current.past[0].n, current.past.at(-1).n], [METHOD_LIMITS.past, METHOD_LIMITS.past + 5, 6])
  assert.ok(current.past[0].question.startsWith('题 干长') && current.past[0].question.length === METHOD_LIMITS.question && current.past[0].question.endsWith('…'))
  assert.equal(current.past[0].why.length, METHOD_LIMITS.why)
  // It goes through the file as it is.
  const [kept] = cleanMethods(JSON.parse(JSON.stringify({ methods: [current] }))).methods
  assert.deepEqual(kept.past, current.past)
  assert.deepEqual(cleanMethods({ methods: [kept] }).methods[0], kept)
})

test('a file with broken versions loses those, never the method', () => {
  const good = n => ({ n, at: 't', how: 'edit', was: { title: `版本${n}`, steps: ['a'] } })
  const [kept] = cleanMethods({ methods: [{ ...method('四步法'), past: [good(5), { ...good(4), how: 'magic' }, { ...good(4), was: null }, { ...good(4), was: { title: '没有步骤' } }, good(7), good(3), 'x', null, { ...good(2), n: '2' }, { ...good(1), to: 'x', why: 3 }] }] }).methods
  assert.deepEqual(kept.past.map(({ n, was, why }) => [n, was.title, why]), [[5, '版本5', undefined], [3, '版本3', undefined], [1, '版本1', '3']], 'the latest first, each number once')
  for (const past of [null, 'x', {}, []]) assert.equal('past' in cleanMethods({ methods: [{ ...method('四步法'), past }] }).methods[0], false)
})

test('bringing a method into shape twice is the same as once', () => {
  const once = normalizeMethod({ title: ' 甲 ', steps: ['1. 2. 看时间', '第一步：① 圈词', '- - 排除'], phrases: ['(1) a'], pitfalls: [] })
  assert.deepEqual(once.steps, ['看时间', '圈词', '排除'])
  assert.deepEqual(normalizeMethod(once), once)
})

// ── tried on a question ─────────────────────────────────────────────────────

test('a method tried on a question changes only when the answer changes something', () => {
  const kept = method('四步法', { when: '单选题', phrases: ['根本原因'] })
  const change = triedMethod(kept, { verdict: 'change', reason: ' 材料有两个时间 ', steps: ['1. 看时间，有几个就都圈出来', '圈关键词'], phrases: [], title: '' })
  assert.deepEqual(change, { verdict: 'change', reason: '材料有两个时间', same: false, method: { title: '四步法', when: '单选题', steps: ['看时间，有几个就都圈出来', '圈关键词'], phrases: ['根本原因'], pitfalls: [] } }, 'what the answer leaves out stays')
  assert.deepEqual(triedMethod(kept, { verdict: 'change', reason: 'r', steps: ['看时间', '圈关键词'] }), { verdict: 'holds', reason: 'r', method: null, same: true })
  assert.deepEqual(triedMethod(kept, { verdict: 'holds', reason: 'r', steps: ['全改掉'] }), { verdict: 'holds', reason: 'r', method: null, same: false }, 'a method that holds is not touched, whatever else is said')
  assert.deepEqual(triedMethod(kept, { verdict: 'other', reason: 'r' }), { verdict: 'other', reason: 'r', method: null, same: false })
  for (const nothing of [null, {}, [], 'x', { verdict: 'change' }, { verdict: 'maybe', reason: 'r' }, { reason: 'r' }]) assert.equal(triedMethod(kept, nothing), null)
})

// ── known by name ───────────────────────────────────────────────────────────

const ALL = [method('四步审题法'), method('历史选择题四步审题法'), method('“原因”类材料题答题模板'), method('排除'), method('PEEL'), method('导数求切线 $f\'(x)$ 三步'), method('Four steps for sources'), method('3步法'), { ...method('新名字'), past: [{ was: { title: '旧名字法' } }] }, { id: 'x', title: '网页里的', names: ['以前叫这个'] }]
const named = text => namedMethods(text, ALL).map(entry => entry.title)

test('a method is known by its name, however that is written', () => {
  assert.deepEqual(named('接下来用你学过的方法：四步审题法。第一步锁时空'), ['四步审题法'])
  for (const text of ['**四步审题法**', '「四步审题法」', '四步 审题法', '四步“审题”法', '==四步审题法==']) assert.deepEqual(named(text), ['四步审题法'], text)
  assert.deepEqual(named('用原因类材料题答题模板来写'), ['“原因”类材料题答题模板'])
  assert.deepEqual(named('导数求切线f\'(x)三步'), ['导数求切线 $f\'(x)$ 三步'])
  assert.deepEqual(named('The four steps for sources.'), ['Four steps for sources'])
  assert.deepEqual(named('以前叫这个，还有旧名字法'), ['网页里的', '新名字'], 'by the names it had before, in the order of the text')
  // The longer name is meant where it stands; both, where both stand.
  assert.deepEqual(named('历史选择题四步审题法'), ['历史选择题四步审题法'])
  assert.deepEqual(named('历史选择题四步审题法就是四步审题法'), ['历史选择题四步审题法', '四步审题法'])
})

test('what only looks like a name is none', () => {
  for (const text of ['', null, undefined, '四步。审题法', '四步\n审题法', '四步走，认真审题，法子很多', '排除错的选项', 'peeled, peels', 'a peel', '13步法', '3步法则不用', 'Forty-four steps for sources?'.replace('Forty-four', 'Forty4')]) {
    assert.deepEqual(named(text).filter(title => title !== '3步法'), [], String(text))
  }
  assert.deepEqual(named('13步法'), [], 'a number goes on to the left')
  // A short everyday word counts in quotes, or in capitals when it has only those.
  assert.deepEqual([named('用“排除”这条'), named('【排除】'), named('先PEEL。'), named('"peel"')], [['排除'], ['排除'], ['PEEL'], ['PEEL']])
  for (const text of ['先用“排除”，再核对', '（“排除”）：看选项', '用 “排除” 。', '**「排除」**：', '“排除”“别的”']) assert.deepEqual(named(text), ['排除'], text)
  for (const text of ['说“先排除”', '“排除法”', '“先看”排除“再看”']) assert.deepEqual(named(text), [], text)
  assert.deepEqual(namedMethods('四步审题法', []), [])
  assert.deepEqual(namedMethods('四步审题法', undefined), [])
})

test('two subjects can have a method of the same name', () => {
  const same = [method('三步法'), method('三步法', { subject: 'politics' }), method('通用法', { subject: null })]
  assert.deepEqual(namedMethods('按三步法', same).map(entry => entry.subject), ['history', 'politics'])
  assert.deepEqual(methodsOf(same, ['politics']).map(entry => entry.subject), ['politics', null])
  assert.equal(methodsOf(same, []).length, 3)
  assert.equal(methodsOf(same, null).length, 3)
  assert.deepEqual(namesOf({ title: '甲', names: ['乙', '甲'], past: [{ was: { title: '丙' } }] }), ['甲', '乙', '丙'])
})

test('hundreds of methods are looked for in a long board without a wait', () => {
  const many = Array.from({ length: METHOD_LIMITS.kept }, (_, index) => method(`第${index}种材料题的答题方法`))
  const board = Array.from({ length: 200 }, (_, index) => `先看时间和主语，再用第${index}种材料题的答题方法，说明它的步骤。`.repeat(4))
  const started = performance.now()
  assert.equal(board.reduce((sum, text) => sum + namedMethods(text, many).length, 0), 200)
  assert.ok(performance.now() - started < 1500, `${performance.now() - started} ms`)
})

// ── what a board keeps ──────────────────────────────────────────────────────

test('a board and a set of questions keep marks of the methods they go by, never their words', () => {
  const methods = [method('四步审题法'), method('三层法'), method('没用到的'), method('只在解析里')]
  const board = normalizeBoard([{ say: '用四步审题法。', ops: [{ t: 'p', text: '看时间' }] }, { say: '再看。', ops: [{ t: 'note', text: '三层法：根本、直接、主观' }], check: { kind: 'choice', prompt: '没用到的？', options: ['a', 'b'], answer: 0, explanation: '按“只在解析里”的做法' } }])
  const { methodMarks } = marksIn(board, methods)
  assert.deepEqual(Object.keys(methodMarks), [methods[0], methods[1], methods[3]].map(entry => entry.id), 'on the board, in words or in an explanation; a question only asks')
  assert.doesNotMatch(JSON.stringify(methodMarks), /[\u4e00-\u9fff]/u)
  assert.deepEqual(marksIn({ items: [{ prompt: '三层法？', explanation: '先看时间', hints: ['四步审题法'] }] }, methods), { methodMarks: { [methods[0].id]: methodMark(methods[0]) } })
  assert.deepEqual([marksIn(board, []), marksIn({ steps: [] }, methods), marksIn({}, methods)], Array(3).fill({ methodMarks: {} }), 'that it goes by none is kept too')
  assert.equal(itemWords(undefined), '')
  assert.match(stepWords(board.steps[1]), /三层法：根本、直接、主观\n再看。/u)

  assert.equal(marksHold(methodMarks, methods), true)
  assert.equal(marksHold(undefined, []), true, 'nobody knows')
  const changed = edit => methods.map(entry => (entry === methods[1] ? edit(entry) : entry))
  assert.equal(marksHold(methodMarks, changed(entry => ({ ...entry, steps: ['别的'] }))), false)
  assert.equal(marksHold(methodMarks, changed(entry => ({ ...entry, on: false }))), false, 'switched off')
  assert.equal(marksHold(methodMarks, methods.filter(entry => entry !== methods[1])), false, 'deleted')
  assert.equal(marksHold(methodMarks, changed(entry => ({ ...entry, subject: 'politics', sources: [from('mat_aaaaaa1', 'x')], updatedAt: 'later' }))), true, 'it still says the same')
  assert.equal(marksHold(methodMarks, [...methods.filter(entry => entry !== methods[2]), method('新的')]), true, 'one it does not go by')
  const edited = changeMethod(methods[1], { steps: ['别的'] }, { how: 'edit', at: 't1' })
  assert.equal(marksHold(methodMarks, changed(() => takenBack(edited, 1, 't2'))), true, 'changed and taken back')
})

test('a board from before there were marks goes by its methods as they were when it was written', () => {
  const board = createdAt => ({ ...normalizeBoard([{ say: '用四步审题法，不用三层法。', ops: [{ t: 'p', text: '看时间' }] }]), createdAt })
  const made = { ...method('四步审题法'), createdAt: '2026-12-01T00:00:00.000Z' }
  const [first, second] = ['2026-12-10T00:00:00.000Z', '2026-12-20T00:00:00.000Z']
  const now = changeMethod(changeMethod(made, { steps: ['改过'] }, { how: 'edit', at: first }), { title: '五步审题法', steps: ['又改过'] }, { how: 'question', at: second })
  const given = [now, { ...method('三层法'), createdAt: '2026-12-15T00:00:00.000Z' }]
  const then = at => marksThen(board(at), given)
  const as = steps => ({ [made.id]: methodMark({ ...made, steps }) })
  assert.deepEqual(then('2026-12-05T00:00:00.000Z'), as(made.steps), 'before any change')
  assert.deepEqual(then('2026-12-12T00:00:00.000Z'), as(['改过']), 'between two')
  assert.deepEqual(then(first), as(['改过']), 'written just after')
  assert.deepEqual(then('2026-12-25T00:00:00.000Z')[made.id], methodMark(now), 'after all of them, by its earlier name')
  assert.deepEqual(Object.keys(then('2026-12-25T00:00:00.000Z')).length, 2)
  assert.deepEqual(then('2026-11-30T00:00:00.000Z'), {}, 'a method made later is not the one it means')
  assert.deepEqual(then(undefined), {}, 'nobody knows when it was written')
  assert.equal(Object.keys(marksThen(board(first), [{ ...method('四步审题法'), createdAt: null }])).length, 1, 'a method kept without a date')
  assert.deepEqual(['2026-12-12', '2026-12-22'].map(day => marksHold(then(`${day}T00:00:00.000Z`), given)), [false, true])
})

test('looking back, the teacher says what a method lacks for the question', () => {
  const step = (say, more) => ({ say, ops: [], ...more })
  const back = (method, lacks, more) => ({ look_back: { method, word_for_word: '选到 A', lacks, ...more } })
  const marked = raw => normalizeBoard(raw).steps.map(({ misfit, lacks }) => [misfit, lacks].filter(Boolean).join(': '))
  const worked = [step('看题。'), step('用四步审题法。'), step('选 B。'), step('再练一道，还是用四步审题法。'), step('好。')]
  assert.deepEqual(marked([...worked, back(' 四步审题法 ', ' 最后一句可能是让步 ')]), ['', '', '', '', '四步审题法: 最后一句可能是让步'], 'on the step that stays on screen')
  for (const nothing of [back('四步审题法', ''), back('四步审题法', '  '), back('四步审题法', null), back('', '缺一步'), { look_back: null }, { look_back: 'x' }, { look_back: {} }]) assert.deepEqual(marked([...worked, nothing]).join(''), '', JSON.stringify(nothing))
  // Never shown, whatever else is in the line; never a step of its own.
  assert.equal(normalizeBoard([...worked, { ...back('四步审题法', '缺'), say: '照字面走会选 A' }]).steps.length, 5)
  assert.throws(() => normalizeBoard([back('四步审题法', '缺')]), /no steps/u)
  const long = Array.from({ length: BOARD_LIMITS.steps + 3 }, (_, index) => step(`第 ${index} 句`))
  assert.equal(normalizeBoard([...long.slice(0, BOARD_LIMITS.steps), back('四步审题法', '缺')]).steps.at(-1).misfit, '四步审题法')
  assert.equal(normalizeBoard(long).steps.length, BOARD_LIMITS.steps)
  // A kept board is brought into shape again, and keeps it; no other text has it.
  const { steps } = normalizeBoard([...worked, back('四步审题法', '最后一句可能是让步')])
  assert.deepEqual(normalizeBoard({ steps }).steps, steps)
  assert.doesNotMatch(boardToPlainText({ steps }), /让步/u)
  assert.equal(normalizeBoard([step('x', { misfit: 3 }), step('y', { misfit: '长'.repeat(200), lacks: 5 })]).steps.map(entry => entry.misfit?.length ?? 0).join(), '0,60')
})

test('the steps of a method go on after the one that names it', () => {
  const methods = [method('四步审题法'), method('三层法')]
  const steps = [
    { id: 's1', say: '先看题。', ops: [] },
    { id: 's2', say: '用四步审题法。第一步锁时空。', ops: [] },
    { id: 's3', say: '第二步，抓主语。', ops: [] },
    { id: 's4', say: '第 3 步找落脚点。', ops: [] },
    { id: 's5', say: '选 B。', ops: [] },
    { id: 's6', say: '第四步回扣。', ops: [] },
    { id: 's7', say: '大题用三层法，不用四步审题法。', ops: [], misfit: '四步审题法' },
    { id: 'a1_s1', say: '第一步是这样。', ops: [], aside: true },
  ]
  const used = methodsOnBoard(steps, methods, (a, b) => Boolean(a.aside) === Boolean(b.aside))
  assert.deepEqual([...used].map(([id, { methods: named, misfits, on }]) => [id, named.map(entry => entry.title).join(), misfits.length, Boolean(on)]), [
    ['s2', '四步审题法', 0, false], ['s3', '四步审题法', 0, true], ['s4', '四步审题法', 0, true], ['s7', '三层法,四步审题法', 1, false],
  ], 'not across a step without it, nor into another answer')
  assert.equal(methodsOnBoard(steps, []).size, 0)
  const latin = [{ id: 's1', say: 'Use PEEL here.', ops: [] }, { id: 's2', say: 'Step two: evidence.', ops: [] }, { id: 's3', say: 'In the next steps we relax.', ops: [] }]
  assert.deepEqual([...methodsOnBoard(latin, [method('PEEL')])].map(([id]) => id), ['s1', 's2'])
  // The name in "misfit" stands alone: a short one is meant all the same.
  assert.equal(methodsOnBoard([{ id: 's1', say: '不行。', ops: [], misfit: '排除' }], [method('排除')]).get('s1').misfits.length, 1)
})
