import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  apportion,
  assemblePaper,
  clockElapsed,
  clockLeft,
  cleanAnswer,
  difficultyCounts,
  effectiveMix,
  findPaperItem,
  gradeOf,
  mockRef,
  mockSlots,
  normalizeStructure,
  objectivePoints,
  openPoints,
  paperQuestions,
  paperScore,
  pauseClock,
  runClock,
  splitPoints,
  structureTotals,
  writtenSection,
} from '../src/core/exam.js'
import { conceptIndex, normalizeBlueprint, numberedOutline, partConcepts } from '../src/core/course-model.js'
import { buildPlan, planCalendar } from '../src/core/planner.js'

// Exam prep: a school's paper as a structure, mock papers written to it,
// scored by its rules, against a clock, with days kept in the plan.

const mathFinal = {
  subject: '数学',
  grade: '八年级',
  minutes: 120,
  mix: { easy: 7, medium: 2, hard: 1 },
  rules: { multi: 'proportional', calculator: false },
  sections: [
    { title: '选择题', kind: 'choice', count: 3, points: 3 },
    { title: '多选题', kind: 'multi', count: 1, points: 6 },
    { title: '填空题', kind: 'blank', count: 2, points: 4 },
    { title: '解答题', kind: 'work', count: 2, points: [10, 12] },
    { title: '作文', kind: 'essay', count: 1, points: 40 },
  ],
  topics: [{ name: '勾股定理', weight: 3, conceptIds: ['cpt_aaaaaa1', 'cpt_unknown'] }, { name: '一次函数', weight: 2 }, ''],
  guessed: ['minutes'],
}

test('a structure keeps its sections, points and topics, and says what it guessed', () => {
  const structure = normalizeStructure(mathFinal, { concepts: [{ id: 'cpt_aaaaaa1', name: '勾股定理' }] })
  assert.equal(structure.minutes, 120)
  assert.deepEqual(structure.mix, { easy: 70, medium: 20, hard: 10 })
  assert.deepEqual(structure.sections.map(section => [section.id, section.kind, section.count, section.points]), [
    ['s1', 'choice', 3, [3, 3, 3]],
    ['s2', 'multi', 1, [6]],
    ['s3', 'blank', 2, [4, 4]],
    ['s4', 'work', 2, [10, 12]],
    ['s5', 'essay', 1, [40]],
  ])
  assert.deepEqual(structure.topics, [
    { id: 't1', name: '勾股定理', weight: 3, conceptIds: ['cpt_aaaaaa1'] },
    { id: 't2', name: '一次函数', weight: 2, conceptIds: [] },
  ], 'topics name only the course concepts that exist')
  assert.equal(structure.guessed.minutes, true)
  assert.equal(structure.guessed.sections, false)
  assert.deepEqual(structureTotals(structure), {
    total: 85,
    written: 45,
    questions: 8,
    unwritten: [{ id: 's5', title: '作文', kind: 'essay', points: 40 }],
  })
})

test('a topic points at the parts of the course it covers, however many concepts they hold', () => {
  const lesson = (name, count) => ({ title: name, concepts: Array.from({ length: count }, (_, index) => `${name}${index + 1}`) })
  const course = normalizeBlueprint({ title: '代数', units: [
    { title: '数与式', lectures: [{ title: '有理数', lessons: [lesson('正负数', 3), lesson('绝对值', 3)] }, { title: '整式', lessons: [lesson('单项式', 2)] }] },
    { title: '方程', lectures: [{ title: '一元一次方程', lessons: [lesson('移项', 2), { title: '去分母', concepts: ['去分母'] }] }] },
    { title: '函数', lectures: [{ title: '一次函数', lessons: [lesson('斜率', 2)] }] },
  ] })
  const outline = numberedOutline(course)
  assert.deepEqual(outline.split('\n').slice(0, 5), ['1 数与式', '1.1 有理数', '1.1.1 正负数 (正负数1; 正负数2; 正负数3)', '1.1.2 绝对值 (绝对值1; 绝对值2; 绝对值3)', '1.2 整式'])
  assert.match(outline, /\n2\.1\.2 去分母\n/u, 'a concept named like its lesson is not said twice')
  assert.equal(numberedOutline(course, { maxChars: 100 }).includes('('), false, 'too long, it leaves out the concepts')
  assert.equal(numberedOutline(course, { maxChars: 60 }).includes('1.1.1'), false, 'then the lessons')
  assert.equal(numberedOutline(null), '')

  const parts = partConcepts(course)
  const concepts = [...conceptIndex(course).values()]
  const names = topic => topic.conceptIds.map(id => concepts.find(concept => concept.id === id).name)
  const sections = [{ kind: 'choice', count: 2, points: 5 }]
  const { topics, mapped } = normalizeStructure({ sections, topics: [
    { name: '第一章', covers: ['1'] },
    { name: '绝对值和移项', covers: ['1.1.2', '2.1.1', '第 2.1.1 节', '9.9'] },
    { name: '后两章', covers: ['2-3'] },
    { name: '前三章', covers: ['第1章到第3章'] },
    { name: '有理数两课', covers: ['1.1.1-1.1.2'] },
    { name: '不相邻', covers: ['1.2~3'] },
    { name: '方程', covers: '2' },
    { name: '没说范围' },
  ] }, { concepts, parts })
  assert.deepEqual(topics.map(topic => topic.conceptIds.length), [8, 5, 5, 13, 6, 4, 3, 0])
  assert.deepEqual(names(topics[1]), ['绝对值1', '绝对值2', '绝对值3', '移项1', '移项2'])
  assert.equal(mapped, true)
  // Without a course, or with ids only, nothing says that whole parts are covered.
  assert.equal(normalizeStructure({ sections, topics: [{ name: '第一章', covers: ['1'] }] }).mapped, undefined)
  assert.equal(normalizeStructure({ sections, topics: [{ name: '第一章', conceptIds: [concepts[0].id] }] }, { concepts, parts }).mapped, undefined)
  // The page sends the structure back as it got it.
  const again = normalizeStructure({ sections, topics, mapped }, { concepts })
  assert.deepEqual([again.topics.map(topic => topic.conceptIds.length), again.mapped], [[8, 5, 5, 13, 6, 4, 3, 0], true])
})

test('a structure fills gaps: kinds from titles, points from subtotals, sane defaults', () => {
  const structure = normalizeStructure({
    sections: [
      { title: '一、单项选择题', count: 10, subtotal: 30 },
      { title: '二、阅读理解', count: 12, points: 2, passages: 9 },
      { title: '三、完形填空', type: 'cloze', count: 0 },
      { title: '听力', count: 5, points: 1.5 },
    ],
    minutes: 999,
    level: 'impossible',
    rules: { multi: 'random' },
  })
  assert.deepEqual(structure.sections.map(section => section.kind), ['choice', 'reading', 'cloze', 'listening'])
  assert.deepEqual(structure.sections[0].points, Array(10).fill(3))
  assert.equal(structure.sections[1].passages, 6, 'at most six passages')
  assert.equal(structure.sections[2].count, 1)
  assert.equal(structure.minutes, 300)
  assert.equal(structure.level, 'same')
  assert.equal(structure.rules.multi, 'proportional')
  assert.throws(() => normalizeStructure({ sections: [{ kind: 'essay', count: 1, points: 50 }] }), /no section a mock paper can hold/u)
})

test('a paper too long to write is cut from its last sections', () => {
  const structure = normalizeStructure({ sections: [{ kind: 'choice', count: 40, points: 1 }, { kind: 'cloze', count: 40, points: 1 }, { kind: 'reading', count: 40, points: 2 }] })
  assert.deepEqual(structure.sections.map(section => section.count), [40, 40, 20])
  assert.equal(structureTotals(structure).questions, 100)
})

test('points split into halves that add up exactly', () => {
  assert.deepEqual(splitPoints(10, [1, 1, 1]), [3.5, 3.5, 3])
  assert.deepEqual(splitPoints(2, [5, 0, 0]), [1, 0.5, 0.5], 'a part without a weight counts as one')
  assert.deepEqual(splitPoints(0.5, [1, 1]), [0.5, 0])
  assert.deepEqual(apportion(12, [70, 20, 10]), [8, 3, 1])
  assert.deepEqual(apportion(5, [100, 0, 0]), [5, 0, 0])
  assert.deepEqual(difficultyCounts(12, { easy: 80, medium: 20, hard: 0 }), { easy: 10, medium: 2, hard: 0 })
})

test('the level moves the mix ten points toward easy or hard', () => {
  const base = { mix: { easy: 70, medium: 20, hard: 10 } }
  assert.deepEqual(effectiveMix({ ...base, level: 'same' }), { easy: 70, medium: 20, hard: 10 })
  assert.deepEqual(effectiveMix({ ...base, level: 'easier' }), { easy: 80, medium: 20, hard: 0 })
  assert.deepEqual(effectiveMix({ ...base, level: 'harder' }), { easy: 60, medium: 25, hard: 15 })
  assert.deepEqual(effectiveMix({ mix: { easy: 95, medium: 5, hard: 0 }, level: 'easier' }), { easy: 100, medium: 0, hard: 0 })
})

const choice = (prompt, difficulty = 2, extra = {}) => ({ kind: 'choice', prompt, options: ['甲', '乙', '丙', '丁'], answer: 0, explanation: '因为甲。', difficulty, ...extra })

test('a written section keeps the questions it needs, easiest first, with their points', () => {
  const structure = normalizeStructure(mathFinal)
  const [choices] = structure.sections
  const written = writtenSection({ items: [choice('难', 3), choice('易', 1, { topic: 't1' }), { kind: 'blank', prompt: '不是选择题', answer: ['x'] }, choice('中', 2, { topic: 't9' }), choice('多余', 1)] }, choices, { topics: structure.topics })
  assert.deepEqual(written.map(item => [item.prompt, item.points]), [['易', 3], ['中', 3], ['难', 3]])
  assert.equal(written[0].topic, 't1')
  assert.equal(written[1].topic, undefined, 'an unknown topic is dropped')
  assert.throws(() => writtenSection({ items: [choice('只有一道')] }, choices), /Write 3 questions for "选择题"; 1 usable came back/u)
})

test('open questions get scoring points worth their points; worked parts become one question', () => {
  const structure = normalizeStructure(mathFinal)
  const work = structure.sections[3]
  const written = writtenSection({
    items: [
      { kind: 'work', prompt: '解方程 $2x+1=5$。', answer: '$x=2$', scoring: [{ text: '移项得 $2x=4$', points: 2 }, { text: '得 $x=2$', points: 1 }], difficulty: 1 },
      {
        kind: 'group',
        stem: '已知直角三角形两直角边为 3 和 4。',
        difficulty: 3,
        parts: [
          { prompt: '求斜边。', answer: '5', points: 4, scoring: [{ text: '用勾股定理', points: 1 }, { text: '斜边为 5', points: 1 }] },
          { prompt: '求面积。', answer: '6', points: 8 },
        ],
      },
    ],
  }, work)
  assert.deepEqual(written.map(item => [item.kind, item.points]), [['work', 10], ['work', 12]])
  assert.deepEqual(written[0].scoring, [{ text: '移项得 $2x=4$', points: 7 }, { text: '得 $x=2$', points: 3 }].map((row, index) => ({ ...row, points: [6.5, 3.5][index] })))
  assert.match(written[1].prompt, /^已知直角三角形两直角边为 3 和 4。\n\n\(1\) 求斜边。\n\n\(2\) 求面积。$/u)
  assert.equal(written[1].answer, '(1) 5\n\n(2) 6')
  assert.deepEqual(written[1].scoring.map(row => row.text), ['(1) 用勾股定理', '(1) 斜边为 5', '(2) 6'])
  assert.deepEqual(written[1].scoring.map(row => row.points), [2, 2, 8])
  assert.equal(written[1].scoring.reduce((sum, row) => sum + row.points, 0), 12)
})

test('a reading section is passages whose questions add up to the section', () => {
  const structure = normalizeStructure({ sections: [{ title: '阅读理解', kind: 'reading', count: 3, points: 2, passages: 2 }] })
  const passage = (stem, count) => ({ kind: 'group', stem, parts: Array.from({ length: count }, (_, index) => choice(`${stem}-${index + 1}`)) })
  const written = writtenSection({ items: [passage('A 篇', 2), { kind: 'group', stem: '', parts: [choice('无材料')] }, passage('B 篇', 2)] }, structure.sections[0])
  assert.deepEqual(written.map(group => [group.stem, group.parts.map(part => [part.prompt, part.points])]), [
    ['A 篇', [['A 篇-1', 2], ['A 篇-2', 2]]],
    ['B 篇', [['B 篇-1', 2]]],
  ])
  assert.throws(() => writtenSection({ items: [passage('A 篇', 2)] }, structure.sections[0]), /Write 3 questions on the passages of "阅读理解" in all/u)
})

function samplePaper() {
  const structure = normalizeStructure({
    rules: { multi: 'proportional' },
    sections: [
      { title: '选择题', kind: 'choice', count: 2, points: 3 },
      { title: '多选题', kind: 'multi', count: 1, points: 6 },
      { title: '阅读', kind: 'reading', count: 2, points: 2 },
      { title: '解答题', kind: 'work', count: 1, points: 10 },
      { title: '作文', kind: 'essay', count: 1, points: 30 },
    ],
    topics: [{ name: '甲' }, { name: '乙' }],
  })
  const written = new Map([
    ['s1', writtenSection({ items: [choice('一', 1, { topic: 't1' }), choice('二', 2, { topic: 't2' })] }, structure.sections[0], { topics: structure.topics })],
    ['s2', writtenSection({ items: [{ kind: 'multi', prompt: '选出所有', options: ['a', 'b', 'c', 'd'], answer: [0, 1, 2], topic: 't1' }] }, structure.sections[1], { topics: structure.topics })],
    ['s3', writtenSection({ items: [{ kind: 'group', stem: '材料', topic: 't2', parts: [choice('三'), { kind: 'short', prompt: '概括', answer: '要点', scoring: ['要点一', '要点二'] }] }] }, structure.sections[2], { topics: structure.topics })],
    ['s4', writtenSection({ items: [{ kind: 'work', prompt: '证明', answer: '证毕', scoring: [{ text: '思路', points: 4 }, { text: '结论', points: 6 }], topic: 't1' }] }, structure.sections[3], { topics: structure.topics })],
  ])
  return { structure, paper: { ...assemblePaper(structure, written), structure } }
}

test('a paper is numbered through, passages included, and lists what it does not write', () => {
  const { paper } = samplePaper()
  assert.equal(paper.total, 26)
  assert.equal(paper.fullTotal, 56)
  assert.equal(paper.questions, 6)
  assert.deepEqual(paperQuestions(paper).map(({ item, sectionId, group }) => [item.id, item.number, sectionId, group?.id ?? null]), [
    ['q1', '1', 's1', null],
    ['q2', '2', 's1', null],
    ['q3', '3', 's2', null],
    ['q4', '4', 's3', 'g1'],
    ['q5', '5', 's3', 'g1'],
    ['q6', '6', 's4', null],
  ])
  assert.deepEqual(paper.sections.at(-1), { id: 's5', title: '作文', kind: 'essay', unwritten: true, count: 1, points: 30, entries: [] })
  assert.equal(findPaperItem(paper, 'q5').item.kind, 'short')
  assert.equal(findPaperItem(paper, 'q9'), null)
})

test('objective answers score by the paper rules; multi-select part marks', () => {
  const multi = { kind: 'multi', points: 6, options: ['a', 'b', 'c', 'd'].map(id => ({ id, text: id })), answer: ['a', 'b', 'c'] }
  assert.equal(objectivePoints(multi, ['a', 'b', 'c']), 6)
  assert.equal(objectivePoints(multi, ['a', 'b']), 4, 'two of three right options: two thirds')
  assert.equal(objectivePoints(multi, ['a']), 2)
  assert.equal(objectivePoints(multi, ['a', 'd']), 0, 'a wrong pick scores nothing')
  assert.equal(objectivePoints(multi, []), 0)
  assert.equal(objectivePoints(multi, ['a', 'b'], { multi: 'half' }), 3)
  assert.equal(objectivePoints(multi, ['a', 'b'], { multi: 'strict' }), 0)
  assert.equal(objectivePoints({ ...multi, points: 5, answer: ['a', 'b'] }, ['b']), 2.5)
  const single = { kind: 'choice', points: 3, options: multi.options, answer: 'b' }
  assert.equal(objectivePoints(single, 'b'), 3)
  assert.equal(objectivePoints(single, 'a'), 0)
  assert.equal(objectivePoints({ kind: 'blank', points: 4, answer: ['5', '五'] }, ' 五 '), 4)
  assert.equal(objectivePoints({ kind: 'number', points: 4, answer: 0.5, tolerance: 0.01 }, '1/2'), 4)
})

test('open answers score by their scoring points, never past them', () => {
  const item = { kind: 'work', points: 10, scoring: [{ text: '思路', points: 4 }, { text: '结论', points: 6 }] }
  assert.equal(openPoints(item, [4, 6]), 10)
  assert.equal(openPoints(item, [9, 2.3]), 6.5, 'a point gets at most its own points, in halves')
  assert.equal(openPoints(item, [-1]), 0)
  assert.deepEqual(gradeOf(item, 6.5), { points: 6.5, max: 10, correct: false, partial: true })
  assert.deepEqual(gradeOf(item, 12), { points: 10, max: 10, correct: true, partial: false })
})

test('a paper score adds up by section and names the topics that lost most', () => {
  const { paper } = samplePaper()
  const grades = {
    q1: gradeOf(findPaperItem(paper, 'q1').item, 3),
    q2: gradeOf(findPaperItem(paper, 'q2').item, 0),
    q3: gradeOf(findPaperItem(paper, 'q3').item, 4),
    q4: gradeOf(findPaperItem(paper, 'q4').item, 2),
    q5: gradeOf(findPaperItem(paper, 'q5').item, 1),
  }
  const score = paperScore(paper, grades)
  assert.equal(score.points, 10)
  assert.equal(score.max, 26)
  assert.equal(score.graded, 5)
  assert.equal(score.right, 2)
  assert.deepEqual(score.sections.map(section => [section.id, section.points, section.max]), [['s1', 3, 6], ['s2', 4, 6], ['s3', 3, 4], ['s4', 0, 10]])
  assert.deepEqual(score.topics.map(topic => [topic.name, topic.lost, topic.max]), [['甲', 12, 19], ['乙', 4, 7]], 'a question on a passage counts for the passage topic')
})

test('answers are kept in the form each question takes', () => {
  const options = ['a', 'b', 'c'].map(id => ({ id, text: id }))
  assert.equal(cleanAnswer({ kind: 'choice', options }, 'b'), 'b')
  assert.equal(cleanAnswer({ kind: 'choice', options }, 'z'), null)
  assert.deepEqual(cleanAnswer({ kind: 'multi', options }, ['c', 'a', 'c', 'q']), ['a', 'c'])
  assert.equal(cleanAnswer({ kind: 'multi', options }, []), null)
  assert.equal(cleanAnswer({ kind: 'blank' }, '  x+1  '), 'x+1')
  assert.equal(cleanAnswer({ kind: 'work' }, '第一行\r\n第二行'), '第一行\n第二行')
  assert.equal(cleanAnswer({ kind: 'short' }, { evil: true }), null)
})

test('the clock runs, pauses and resumes', () => {
  let clock = runClock(null, 1000)
  assert.equal(clockElapsed(clock, 61_000), 60_000)
  clock = pauseClock(clock, 61_000)
  assert.deepEqual(clock, { ms: 60_000, since: null })
  assert.equal(clockElapsed(clock, 999_999), 60_000, 'a paused clock stands still')
  clock = runClock(clock, 100_000)
  assert.equal(clockElapsed(clock, 130_000), 90_000)
  assert.equal(runClock(clock, 200_000), clock, 'a running clock is left as it is')
  assert.equal(clockLeft(clock, 2, 130_000), 30_000)
})

test('mock papers are kept about a week and two days before the exam, on study days', () => {
  const everyDay = [0, 1, 2, 3, 4, 5, 6]
  // 2026-12-20 is a Sunday; the exam is on Thursday 2027-01-14.
  assert.deepEqual(mockSlots({ examDay: '2027-01-14', today: '2026-12-20', studyDays: everyDay }), [{ n: 1, day: '2027-01-07' }, { n: 2, day: '2027-01-12' }])
  // Weekdays only: the week-before Thursday stays, the Tuesday too.
  assert.deepEqual(mockSlots({ examDay: '2027-01-16', today: '2026-12-20', studyDays: [1, 2, 3, 4, 5] }), [{ n: 1, day: '2027-01-08' }, { n: 2, day: '2027-01-14' }])
  // A paper handed in fills the first slot.
  assert.deepEqual(mockSlots({ examDay: '2027-01-14', today: '2026-12-20', studyDays: everyDay, done: 1 }), [{ n: 2, day: '2027-01-12' }])
  assert.deepEqual(mockSlots({ examDay: '2027-01-14', today: '2026-12-20', studyDays: everyDay, done: 2 }), [])
  // Five days away: the first slot is today.
  assert.deepEqual(mockSlots({ examDay: '2026-12-25', today: '2026-12-20', studyDays: everyDay }), [{ n: 1, day: '2026-12-20' }, { n: 2, day: '2026-12-23' }])
  // Three days away or closer: one.
  assert.deepEqual(mockSlots({ examDay: '2026-12-23', today: '2026-12-20', studyDays: everyDay }), [{ n: 1, day: '2026-12-21' }])
  assert.deepEqual(mockSlots({ examDay: '2026-12-21', today: '2026-12-20', studyDays: everyDay }), [{ n: 1, day: '2026-12-20' }])
  assert.deepEqual(mockSlots({ examDay: '2026-12-21', today: '2026-12-20', studyDays: [3] }), [], 'no study day before it')
  assert.deepEqual(mockSlots({ examDay: '2026-12-20', today: '2026-12-20', studyDays: everyDay }), [])
  assert.equal(mockRef('exm_abcdef1', 2), 'exm_abcdef1:m2')
})

test('the plan keeps a mock paper its time and ticks it once it is handed in', () => {
  const today = '2026-12-20'
  const settings = { weeklyMinutes: 420, studyDays: [0, 1, 2, 3, 4, 5, 6] }
  const course = { id: 'crs_abcdef1', title: '数学', lessons: Array.from({ length: 6 }, (_, index) => ({ id: `les_abcdef${index}`, title: `第 ${index + 1} 讲`, minutes: 30, done: false })) }
  const mocks = [{ id: 'exm_abcdef1:m1', examId: 'exm_abcdef1', title: '期末考试', n: 1, day: '2026-12-21', minutes: 120, courseId: 'crs_abcdef1' }]
  const plan = buildPlan({ today, settings, courses: [course], mocks })
  const monday = plan.days.find(entry => entry.day === '2026-12-21')
  assert.deepEqual(monday.items.map(item => [item.kind, item.minutes]), [['mock', 120]], 'a mock paper longer than the day leaves no room for a lesson')
  assert.equal(monday.items[0].examId, 'exm_abcdef1')
  assert.equal(plan.days.find(entry => entry.day === today).items[0].kind, 'lesson')
  const handed = new Map([['exm_abcdef1:m1', { day: today, item: { kind: 'mock', refId: 'exm_abcdef1:m1', title: '期末考试', minutes: 120 } }]])
  const calendar = planCalendar({ today, plan: buildPlan({ today, settings, courses: [course] }), done: { mocks: handed } })
  const todayItems = calendar.days.find(entry => entry.day === today).items
  assert.deepEqual(todayItems.filter(item => item.kind === 'mock').map(item => item.checked), ['auto'], 'a paper handed in shows on its day, ticked')
})

test('section titles lose their numbering and notes their counts; a structure keeps the exam\'s own language', async () => {
  const { sectionTitle, sectionNote } = await import('../src/core/exam.js')
  assert.equal(sectionTitle('一、选择题'), '选择题')
  assert.equal(sectionTitle('第二部分 阅读（第一节）'), '阅读（第一节）')
  assert.equal(sectionTitle('Part II Reading'), 'Reading')
  assert.equal(sectionTitle('一次函数应用题'), '一次函数应用题')
  assert.equal(sectionNote('共 10 小题，每小题 3 分，共 30 分；每小题只有一个正确选项'), '每小题只有一个正确选项')
  assert.equal(sectionNote('阅读下列短文（共 15 小题；每小题 2.5 分），从每题所给的 A、B、C、D 四个选项中选出最佳选项。'), '阅读下列短文，从每题所给的 A、B、C、D 四个选项中选出最佳选项')
  assert.equal(sectionNote('(15 questions, 2 points each) Read the passages.'), 'Read the passages.')
  assert.equal(normalizeStructure({ language: 'en', sections: [{ kind: 'choice', count: 1, points: 1 }] }).language, 'en')
  assert.equal(normalizeStructure({ language: 'zh', sections: [{ kind: 'choice', count: 1, points: 1 }] }).language, 'zh-CN')
  assert.equal(normalizeStructure({ language: 'English please', sections: [{ kind: 'choice', count: 1, points: 1 }] }).language, '')
  assert.equal(normalizeStructure({ sections: [{ title: '一、选择题', kind: 'choice', count: 1, points: 1 }] }).sections[0].title, '选择题')
})

test('gaps that share seven options keep them all, in order, shown once; gap marks take the paper\'s numbers', async () => {
  const { askedItem, renumberGaps, sharesBank } = await import('../src/core/exam.js')
  const structure = normalizeStructure({ sections: [{ title: '选择题', kind: 'choice', count: 1, points: 1 }, { title: '七选五', kind: 'reading', count: 3, points: 2.5, passages: 1 }] })
  const bank = ['A sentence.', 'B sentence.', 'C sentence.', 'D sentence.', 'E sentence.', 'F sentence.', 'G sentence.']
  const gaps = writtenSection({ items: [{ kind: 'group', stem: 'Start. ___1___ Middle (2)____ end ____(3).', parts: [0, 6, 3].map((answer, at) => ({ kind: 'choice', prompt: String(at + 1), options: bank, answer })) }] }, structure.sections[1])
  assert.equal(gaps[0].bank, true)
  assert.deepEqual(gaps[0].parts.map(part => [part.prompt, part.options.length, part.answer]), [['', 7, 'a'], ['', 7, 'g'], ['', 7, 'd']])
  const paper = assemblePaper(structure, new Map([['s1', writtenSection({ items: [choice('一')] }, structure.sections[0])], ['s2', gaps]]))
  assert.equal(paper.sections[1].entries[0].stem, 'Start. (2)\\_\\_\\_\\_\\_\\_ Middle (3)\\_\\_\\_\\_\\_\\_ end (4)\\_\\_\\_\\_\\_\\_.')
  assert.match(askedItem({ item: paper.sections[1].entries[0].parts[1], group: paper.sections[1].entries[0] }).prompt, /\n\n\(3\)$/u, 'a gap is asked by its number')
  assert.equal(sharesBank([{ kind: 'choice', options: [{ text: 'x' }, { text: 'y' }] }, { kind: 'choice', options: [{ text: 'y' }, { text: 'x' }] }]), false, 'the same options in another order are no bank')
  assert.equal(renumberGaps('（1）____ and (5)____', ['9']), '(9)\\_\\_\\_\\_\\_\\_ and (5)____', 'a gap without a question keeps its mark')
  assert.equal(renumberGaps('Read ___1___ here.'), 'Read (1)\\_\\_\\_\\_\\_\\_ here.', 'a passage whose questions name its gaps keeps their numbers')
  const reading = normalizeStructure({ sections: [{ title: '阅读', kind: 'reading', count: 2, points: 2 }] })
  const passage = writtenSection({ items: [{ kind: 'group', stem: 'A letter. (1)____ Bye.', parts: [choice('Who wrote it?'), choice('Which sentence fits blank (1)?')] }] }, reading.sections[0])
  assert.equal(assemblePaper(reading, new Map([['s1', passage]])).sections[0].entries[0].stem, 'A letter. (1)\\_\\_\\_\\_\\_\\_ Bye.')
})

test('a question that repeats one before it in the paper is found, a different one is not', async () => {
  const { likeness, repeatedQuestions } = await import('../src/core/exam.js')
  const sections = [{ id: 's1' }, { id: 's2' }]
  const written = new Map([
    ['s1', [{ prompt: '若二次根式 $\\sqrt{x-3}$ 在实数范围内有意义，则 $x$ 的取值范围是（　　）' }, { prompt: '计算 $\\sqrt{3}\\times\\sqrt{12}$' }]],
    ['s2', [{ prompt: '若 $\\sqrt{x-3}$ 在实数范围内有意义，则 $x$ 的取值范围是____。' }, { prompt: '平行四边形 $ABCD$ 中，$\\angle A=65^\\circ$，求 $\\angle B$。' }, { kind: 'group', parts: [] }]],
  ])
  assert.deepEqual([...repeatedQuestions(sections, written)], [['s2', [0]]])
  assert.ok(likeness('abc', 'xyz') === 0)
})
