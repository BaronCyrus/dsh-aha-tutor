import assert from 'node:assert/strict'
import { test } from 'node:test'

import { assemblePaper, gradeOf, normalizeStructure, paperScore, writtenSection } from '../src/core/exam.js'
import { addSection, answerLines, answerSheet, clockText, clockView, daysLeft, editSection, groupRange, isAnswered, moveSection, removeSection, reportView, sectionMark, sectionPoints, sectionTotal, settled, sheetCounts, structureDiff, structureRows, topicToPractise } from '../src/ui/exam.js'

// What the exam page and a mock paper's page show, worked out without React.

const choice = prompt => ({ kind: 'choice', prompt, options: ['1', '2', '3', '4'], answer: 1 })

function paper() {
  const structure = normalizeStructure({
    minutes: 40,
    sections: [
      { title: '选择题', kind: 'choice', count: 2, points: 3 },
      { title: '阅读', kind: 'reading', count: 2, points: 2 },
      { title: '解答题', kind: 'work', count: 1, points: 10 },
      { title: '作文', kind: 'essay', count: 1, points: 30 },
    ],
    topics: [{ name: '甲' }, { name: '乙' }],
  })
  const written = new Map([
    ['s1', writtenSection({ items: [{ ...choice('一'), topic: 't1' }, { ...choice('二'), topic: 't2' }] }, structure.sections[0], { topics: structure.topics })],
    ['s2', writtenSection({ items: [{ kind: 'group', stem: '材料', parts: [choice('三'), choice('四')] }] }, structure.sections[1])],
    ['s3', writtenSection({ items: [{ kind: 'work', prompt: '证明', answer: '证毕', scoring: ['思路', '结论'], topic: 't1' }] }, structure.sections[2], { topics: structure.topics })],
  ])
  return { ...assemblePaper(structure, written), structure, language: 'zh-CN' }
}

test('the answer sheet shows what is answered and flagged', () => {
  const sheet = answerSheet(paper(), { q1: { response: 'b' }, q2: { response: [], flagged: true }, q4: { response: '  ' }, q5: { response: '', pictures: ['pic_abcdef12'] } })
  assert.deepEqual(sheet.map(entry => [entry.number, entry.answered, entry.flagged]), [['1', true, false], ['2', false, true], ['3', false, false], ['4', false, false], ['5', true, false]])
  assert.deepEqual(sheetCounts(sheet), { answered: 2, empty: 3, flagged: 1 })
  assert.equal(isAnswered({ response: 0 }), true)
  assert.equal(isAnswered(null), false)
})

test('the clock shows time left, then time over', () => {
  assert.equal(clockText(65_000), '01:05')
  assert.equal(clockText(3_725_000), '1:02:05')
  assert.deepEqual(clockView(30 * 60_000, 40), { left: 600_000, over: 0, up: false, text: '10:00', low: false })
  assert.equal(clockView(37 * 60_000, 40).low, true, 'the last few minutes are marked')
  assert.deepEqual(clockView(41 * 60_000, 40), { left: 0, over: 60_000, up: true, text: '+01:00', low: false })
})

test('section headings, passages and the room an open question gets on paper', () => {
  const sample = paper()
  assert.equal(sectionMark(1, 'zh-CN'), '二、')
  assert.equal(sectionMark(2, 'en'), 'III. ')
  assert.deepEqual(sectionPoints(sample.sections[0]), { count: 2, each: 3, total: 6 })
  assert.deepEqual(sectionPoints(sample.sections[1]), { count: 2, each: 2, total: 4 })
  assert.equal(groupRange(sample.sections[1].entries[0]), '3–4')
  assert.equal(answerLines(sample.sections[2].entries[0]), 15)
  assert.equal(answerLines(sample.sections[0].entries[0]), 0)
})

test('the structure table edits sections and keeps the points in step', () => {
  const structure = normalizeStructure({ sections: [{ title: '选择题', kind: 'choice', count: 3, points: 3 }, { title: '解答题', kind: 'work', count: 2, points: [10, 12] }], guessed: ['sections', 'points', 'minutes'] })
  let edited = editSection(structure, 0, { count: 5 })
  assert.deepEqual(edited.sections[0].points, [3, 3, 3, 3, 3], 'a uniform section keeps its points each')
  assert.equal(edited.guessed.sections, false)
  assert.equal(edited.guessed.minutes, true)
  edited = editSection(edited, 1, { count: 3 })
  assert.deepEqual(edited.sections[1].points, [10, 12, 12], 'a listed one repeats its last')
  edited = editSection(edited, 1, { points: 7.3 })
  assert.deepEqual(edited.sections[1].points, [7.5, 7.5, 7.5])
  edited = editSection(edited, 0, { kind: 'reading', passages: 9 })
  assert.equal(edited.sections[0].passages, 5)
  edited = editSection(edited, 0, { kind: 'nonsense' })
  assert.equal(edited.sections[0].kind, 'reading')
  edited = sectionTotal(edited, 1, 30)
  assert.deepEqual(edited.sections[1].points, [10, 10, 10])
  edited = addSection(edited, 'blank', '填空题')
  assert.deepEqual(edited.sections.map(section => section.id), ['s1', 's2', 's3'])
  edited = moveSection(moveSection(edited, 2, -1), 1, -1)
  assert.equal(moveSection(edited, 0, -1), edited, 'the first one cannot go up')
  assert.deepEqual(edited.sections.map(section => [section.id, section.kind]), [['s1', 'blank'], ['s2', 'reading'], ['s3', 'work']])
  edited = removeSection(edited, 0)
  assert.deepEqual(edited.sections.map(section => section.id), ['s1', 's2'])
  const rows = structureRows(edited)
  assert.equal(rows.total, 45)
  assert.equal(settled(edited, 'minutes', { minutes: 75 }).guessed.minutes, false)
})

test('a proposed change is told line by line', () => {
  const before = normalizeStructure({ minutes: 60, sections: [{ title: '选择题', kind: 'choice', count: 10, points: 3 }, { title: '填空', kind: 'blank', count: 4, points: 4 }], topics: [{ name: '甲' }, { name: '乙' }] })
  const after = normalizeStructure({ minutes: 90, level: 'harder', sections: [{ title: '选择题', kind: 'choice', count: 12, points: 3 }], topics: [{ name: '甲' }, { name: '丙' }] })
  assert.deepEqual(structureDiff(before, after).map(line => line.kind), ['minutes', 'level', 'section-changed', 'section-removed', 'topics-added', 'topics-removed'])
  assert.deepEqual(structureDiff(before, after)[2].changes, ['count', 'points'])
  assert.deepEqual(structureDiff(before, before), [])
})

test('a topic that lost points is practised where its questions were missed', () => {
  const sample = paper()
  const questions = sample.sections.flatMap(section => section.entries.flatMap(entry => (entry.kind === 'group' ? entry.parts : [entry])))
  Object.assign(questions.find(entry => entry.id === 'q1'), { conceptIds: ['cpt_a'] })
  Object.assign(questions.find(entry => entry.id === 'q5'), { conceptIds: ['cpt_b', 'cpt_c'] })
  sample.structure.topics[0].conceptIds = ['cpt_first', 'cpt_a', 'cpt_b']
  const grades = { q1: { correct: true }, q5: { correct: false } }
  assert.equal(topicToPractise(sample, { grades }, 't1'), 'cpt_b')
  assert.equal(topicToPractise(sample, { grades: { q1: { correct: true } } }, 't1'), 'cpt_first')
  assert.equal(topicToPractise(sample, { grades }, 't2'), null)
})

test('the report: score, time, sections, the topics that lost most, what is still to mark', () => {
  const sample = paper()
  const item = id => sample.sections.flatMap(section => section.entries.flatMap(entry => (entry.kind === 'group' ? entry.parts : [entry]))).find(entry => entry.id === id)
  const grades = { q1: gradeOf(item('q1'), 3), q2: gradeOf(item('q2'), 0), q3: gradeOf(item('q3'), 2), q4: gradeOf(item('q4'), 0, { blank: true }), q5: gradeOf(item('q5'), 0, { unreadable: true }) }
  const attempt = { mode: 'screen', clock: { ms: 45 * 60_000 }, grades, score: paperScore(sample, grades), withinTime: { score: { points: 3 } } }
  const report = reportView(sample, attempt)
  assert.equal(report.points, 5)
  assert.equal(report.max, 20)
  assert.equal(report.fullTotal, 50)
  assert.deepEqual(report.unwritten, [{ title: '作文', kind: 'essay', points: 30 }])
  assert.equal(report.withinTime, 3)
  assert.equal(report.overMs, 5 * 60_000)
  assert.deepEqual(report.sections.map(section => [section.id, section.rate]), [['s1', 0.5], ['s2', 0.5], ['s3', 0]])
  assert.deepEqual(report.topics.map(topic => topic.name), ['甲', '乙'])
  assert.deepEqual(report.missed, ['q2', 'q4'])
  assert.deepEqual(report.pending, ['q5'])
  assert.equal(reportView(sample, { ...attempt, withinTime: { score: { points: 5 } } }).withinTime, null, 'the same score within time is not said twice')
  assert.equal(daysLeft('2027-01-14', '2027-01-10'), 4)
})
