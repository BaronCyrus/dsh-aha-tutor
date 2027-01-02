import assert from 'node:assert/strict'
import { test } from 'node:test'

import { flattenLessons } from '../src/core/course-model.js'
import { courseFor, isBrought, partsOf } from '../src/core/course-parts.js'
import { learnedLessons } from '../src/core/learned.js'
import { sourceIndex } from '../src/core/lesson-sources.js'
import { applyEvidence, createConceptState } from '../src/core/mastery.js'
import { mergedCourse } from '../src/core/merge.js'
import { buildPlan } from '../src/core/planner.js'
import { advancedCourse, answersSince, answerTo, demands, goesOnFrom, leftToOthers, openQuestions, outlineToCompare, pointsNow, pointsOf, readComparison, resultOf, seenBy, speaksOf, takeFor, unseen, unseenProblem, UPGRADE, upgradedFields, wantsLesson } from '../src/core/upgrade.js'

// 按新目标升级 without a model and without files: what a goal demands beside
// what is known (GitHub issue #11).

const lesson = (name, title, more = {}) => ({ id: `les_${name}`, title, summary: '', objectives: [`会${title}`], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 20, kind: 'lesson', depth: 'definition', ...more })
const unit = (name, title, ...lessons) => ({ id: `unt_${name}`, title, summary: '', objectives: [], lectures: [{ id: `lec_${name}`, title: `${title}章`, summary: '', lessons }] })
const COURSE = { id: 'crs_gaoshu', title: '高数', level: '入门', summary: '期末够用', goal: '期末及格', language: 'zh-CN', status: 'ready', settings: { weeklyMinutes: 120, deadline: '2027-01-10', style: '严一点' }, units: [
  unit('weifen', '微分学', lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('lianxu', '连续性', { concepts: [{ id: 'cpt_lianxu', name: '连续性' }, { id: 'cpt_jianda', name: '间断点' }] }), lesson('danzhe', '单调性与极值')),
  unit('jifenx', '积分学', lesson('jifen1', '不定积分'), lesson('jifen2', '定积分')),
] }
const answered = (id, name, ...right) => right.reduce((state, ok, index) => applyEvidence(state, { kind: 'practice', score: ok ? 1 : 0, correct: ok, confidence: 'sure' }, Date.parse('2026-12-20T02:00:00Z') + index * 86_400_000), createConceptState(id, name))
const PROGRESS = { lessons: { les_jixian: { status: 'done' }, les_daoshu: { status: 'done' }, les_lianxu: { status: 'done' }, les_danzhe: { status: 'learning' } }, concepts: { cpt_jixian: answered('cpt_jixian', '极限', true, true, true), cpt_daoshu: answered('cpt_daoshu', '导数', true, false, false), cpt_jianda: answered('cpt_jianda', '间断点', false, false) } }
const record = (progress = PROGRESS, course = COURSE) => ({ progress, learned: learnedLessons(course, progress) })
const point = (title, lessons, reach = 'enough', more = {}) => ({ id: `pt${title.length}`, title, needs: '', weight: 2, lessons: lessons.map(name => `les_${name}`), reach, web: [], sources: [], ...more })
const standing = (...points) => pointsNow(COURSE, { points, questions: [], answers: {} }, record()).map(({ state, deeper, by }) => [state, deeper, ...(by ? [by] : [])])

// ── reading what a goal demands ─────────────────────────────────────────────

test('what a goal demands is read with the lessons on it, by their numbers', () => {
  const { points, beyond } = readComparison({ points: [
    { point: '极限', needs: '会用定义证明极限', lessons: ['1.1.1'], reach: 'deeper', weight: 3 },
    { point: '积分学全部', lessons: ['2'], reach: 'enough', weight: '1' },
    { point: '中值定理', lessons: ['1.1.1'], reach: 'none' },
    { point: '级数', lessons: ['9.9.9'], reach: 'enough', weight: 7 },
    { point: ' 极 限 ', lessons: [], reach: 'none' },
    { needs: '没有名字' },
  ], beyond: '线性代数' }, { course: COURSE })
  assert.deepEqual(points.map(({ id, title, needs, weight, lessons, reach }) => [id, title, needs, weight, lessons, reach]), [
    ['pt1', '极限', '会用定义证明极限', 3, ['les_jixian'], 'deeper'],
    ['pt2', '积分学全部', '', 1, ['les_jifen1', 'les_jifen2'], 'enough'],
    ['pt3', '中值定理', '', 2, [], 'none'],
    ['pt4', '级数', '', 2, [], 'none'],
  ], 'one the course has no lesson on is new whatever its reach says, and nothing is listed twice')
  assert.equal(beyond, '线性代数')
  assert.equal(readComparison({ points: Array.from({ length: 60 }, (_, index) => ({ point: `第${index}点` })) }, { course: COURSE }).points.length, UPGRADE.points)
  assert.deepEqual(readComparison({}, { course: COURSE }), { points: [], questions: [], beyond: '' })
})

test('lessons and sources may come in one string, and a lesson without a reach is not deep enough', () => {
  const web = [{ url: 'https://a.cn', title: '大纲', text: '理解洛必达法则' }]
  const [read] = readComparison({ points: [{ point: '洛必达法则', lessons: '1.1.1、1.1.2', from: 'W1' }] }, { course: COURSE, web }).points
  assert.deepEqual([read.lessons, read.reach, read.web], [['les_jixian', 'les_daoshu'], 'deeper', [1]])
})

test('a point names only sources that speak of it', () => {
  const web = [{ url: 'https://a.cn', title: '考研数学一大纲', text: '掌握用洛必达法则求未定式极限的方法' }, { url: 'https://b.cn', title: '招生简章', text: '报名时间与地点' }]
  const [read] = readComparison({ points: [{ point: '洛必达法则', from: ['W1', '[W2]', 'W9', 'W1', 'x'] }] }, { course: COURSE, web }).points
  assert.deepEqual(read.web, [1])
  assert.equal(speaksOf('洛必达（L’Hôpital）法则', '会用洛必达法则'), true)
  assert.equal(speaksOf('泰勒公式', '会用洛必达法则'), false)
  assert.equal(speaksOf('Mean value theorem', 'the mean value theorem and its uses'), true)
  assert.equal(speaksOf('', 'x'), false)
})

test('a point is traced to its place in what the learner added', () => {
  const chunks = [{ id: 'c1', text: '第一章 极限与连续：理解极限的概念', page: 1 }, { id: 'c2', text: '第二章 导数：会用中值定理证明', page: 2 }]
  const index = sourceIndex([
    { meta: { id: 'mat_dagang1', title: '考试大纲', outline: { source: 'bookmarks', entries: [{ title: '第一章 极限与连续', level: 1, first: 1, last: 1, page: 1, end: 1 }, { title: '第二章 导数', level: 1, first: 2, last: 2, page: 2, end: 2 }] } }, chunks },
    { meta: { id: 'mat_beizhu', title: '老师的要求' }, chunks: [{ id: 'c1', text: '这学期要会中值定理' }] },
  ])
  const sources = from => readComparison({ points: [{ point: '中值定理', from }] }, { course: COURSE, index }).points[0].sources.map(({ materialId, page, title }) => [materialId, page ?? null, title])
  assert.deepEqual(sources(['M1.2']), [['mat_dagang1', 2, '第二章 导数']])
  assert.deepEqual(sources(['M1.1']), [], 'that chapter says nothing of it')
  assert.deepEqual(sources(['M2', 'M7', 'M1']), [['mat_beizhu', null, '老师的要求'], ['mat_dagang1', null, '考试大纲']], 'one named without a place is named as a whole')
})

test('questions are kept with their points: none the model has to grade, eight at most, those that matter most', () => {
  const ask = (more = {}) => ({ kind: 'choice', prompt: '选哪个？', options: ['甲', '乙'], answer: 0, hints: ['看清'], ...more })
  const { questions } = readComparison({ points: [
    { point: '甲点', ask: ask({ kind: 'short', options: undefined, answer: '自己写' }) },
    { point: '乙点', ask: ask({ options: ['甲'] }) },
    { point: '丙点', ask: { kind: 'number', prompt: '几？', answer: 3, tolerance: 0 } },
    ...Array.from({ length: 9 }, (_, index) => ({ point: `第${index}点`, weight: index < 2 ? 1 : 3, ask: ask({ prompt: `题${index}？` }) })),
  ] }, { course: COURSE })
  assert.equal(questions.length, UPGRADE.questions)
  assert.deepEqual(questions.map(question => question.point), ['pt3', ...Array.from({ length: 7 }, (_, index) => `pt${index + 6}`)], 'the two that matter least have none')
  assert.deepEqual(questions.map(question => question.id), Array.from({ length: 8 }, (_, index) => `q${index + 1}`))
  assert.ok(questions.every(question => question.hints.length === 0))
})

// ── how the learner stands on it ────────────────────────────────────────────

test('what was learned well is known, what went wrong is shaky, and the rest is still to learn', () => {
  assert.deepEqual(standing(
    point('极限', ['jixian']),
    point('导数', ['daoshu']),
    point('极限的证明', ['jixian'], 'deeper'),
    point('导数的证明', ['daoshu'], 'deeper'),
    point('定积分', ['jifen2']),
    point('定积分的证明', ['jifen2'], 'deeper'),
    point('级数', [], 'none'),
    point('没了的讲', ['gonexx']),
  ), [['known', false], ['shaky', false], ['deeper', true], ['shaky', true], ['ahead', false], ['ahead', true], ['new', false], ['new', false]])
})

test('of a lesson on several ideas the one the goal names tells', () => {
  assert.deepEqual(standing(point('间断点的分类', ['lianxu']), point('连续性', ['lianxu']), point('闭区间上的性质', ['lianxu'])), [
    ['shaky', false],
    ['unsure', false],
    ['shaky', false],
  ], 'they went wrong on the one, were never asked about the other, and anything else the lesson is on is as shaky as it is')
  assert.deepEqual(standing(point('单调性与极值', ['danzhe'])), [['unsure', false]], 'gone through, and nothing answered')
  assert.deepEqual(standing(point('极限与定积分', ['jixian', 'jifen2'])), [['ahead', false]], 'part of it is still to come')
})

test('a lesson that goes over another again and was not begun is none of its own', () => {
  const again = { ...COURSE, units: [unit('weifen', '微分学', lesson('jixian', '极限'), lesson('gonggu', '巩固：极限', { kind: 'remedial', concepts: [{ id: 'cpt_jixian', name: '极限' }] }))] }
  const [{ state }] = pointsNow(again, { points: [point('极限', ['gonggu'])], questions: [] }, record({ lessons: { les_jixian: { status: 'done' } }, concepts: { cpt_jixian: answered('cpt_jixian', '极限', true, true) } }, again))
  assert.equal(state, 'ahead')
})

test('what the learner says wins over the record, and an answer over a doubt', () => {
  assert.deepEqual(standing(
    point('导数', ['daoshu'], 'enough', { mark: 'known' }),
    point('极限', ['jixian'], 'enough', { mark: 'learn' }),
    point('定积分', ['jifen2'], 'enough', { mark: 'learn' }),
    point('级数', [], 'none', { mark: 'known' }),
  ), [['known', false, 'learner'], ['deeper', true, 'learner'], ['ahead', false], ['known', false, 'learner']])
  const questions = [{ id: 'q1', point: 'ptA' }, { id: 'q2', point: 'ptB' }, { id: 'q3', point: 'ptC' }, { id: 'q4', point: 'ptD' }]
  const answers = { q1: { correct: true }, q2: { correct: true, guessed: true }, q3: { correct: false, passed: true } }
  const points = [point('级数', [], 'none', { id: 'ptA' }), point('级数', [], 'none', { id: 'ptB' }), point('极限', ['jixian'], 'enough', { id: 'ptC' }), point('极限', ['jixian'], 'enough', { id: 'ptD' })]
  assert.deepEqual(pointsNow(COURSE, { points, questions, answers }, record()).map(({ state, by, result }) => [state, by ?? null, result]), [
    ['known', 'test', 'right'],
    ['new', null, 'wrong'],
    ['deeper', 'test', 'wrong'],
    ['known', null, null],
  ], 'a guess proves nothing; one they cannot do takes more than the lesson taught')
  const [mine] = pointsNow(COURSE, { points: [{ ...points[0], mark: 'learn' }], questions, answers }, record())
  assert.equal(mine.state, 'new', 'they want to learn it all the same')
})

test('a point with two questions is known once both went well', () => {
  const questions = [{ id: 'q1', point: 'pt1' }, { id: 'q2', point: 'pt1' }]
  assert.equal(resultOf('pt1', questions, {}), null)
  assert.equal(resultOf('pt1', questions, { q1: { correct: true } }), null)
  assert.equal(resultOf('pt1', questions, { q1: { correct: true }, q2: { correct: true } }), 'right')
  assert.equal(resultOf('pt1', questions, { q2: { correct: false } }), 'wrong')
  assert.equal(resultOf('pt2', questions, { q1: { correct: true } }), null)
})

test('an answer is graded here, and "I cannot do it" is one too', () => {
  const number = { id: 'q1', kind: 'number', answer: 3, tolerance: 0 }
  assert.deepEqual(answerTo(number, { response: '3' }, 'T'), { response: '3', correct: true, at: 'T' })
  assert.deepEqual(answerTo(number, { response: '3', guessed: true }, 'T'), { response: '3', correct: true, guessed: true, at: 'T' })
  assert.deepEqual(answerTo(number, { response: '4' }, 'T').correct, false)
  assert.deepEqual(answerTo(number, { passed: true }, 'T'), { passed: true, correct: false, at: 'T' })
})

test('only what the record leaves open is asked', () => {
  const titles = [point('极限', ['jixian']), point('导数', ['daoshu'], 'deeper'), point('极限的证明', ['jixian'], 'deeper'), point('级数', [], 'none'), point('连续性', ['lianxu']), point('定积分', ['jifen2'], 'enough', { mark: 'learn' })].map((entry, index) => ({ ...entry, id: `pt${index}` }))
  const upgrade = { points: titles, questions: titles.map((entry, index) => ({ id: `q${index}`, point: entry.id })), answers: { q3: { correct: true } } }
  assert.deepEqual(openQuestions(upgrade, pointsNow(COURSE, upgrade, record())).map(question => question.id), ['q2', 'q4'], 'not what is known or shaky, what they spoke of themselves, or what was answered')
})

// ── what the teacher is told ────────────────────────────────────────────────

test('the points go to the teacher by what there is to do for them, numbered', () => {
  const points = pointsNow(COURSE, { points: [
    point('极限', ['jixian'], 'enough', { id: 'a' }),
    point('定积分', ['jifen2'], 'enough', { id: 'b', weight: 1 }),
    point('洛必达法则', [], 'none', { id: 'c', needs: '会求未定式', weight: 3 }),
    point('导数的证明', ['daoshu'], 'deeper', { id: 'd' }),
    point('导数', ['daoshu'], 'enough', { id: 'e' }),
    point('不定积分的技巧', ['jifen1'], 'deeper', { id: 'f' }),
  ], questions: [] }, record())
  const told = demands(COURSE, points, { ids: true })
  assert.equal(told.todo, [
    'R1 洛必达法则: 会求未定式 [not in the course; weight 3]',
    'R2 导数的证明 [learned in "导数" (les_daoshu), not deep enough, and the learner is shaky on it; weight 2]',
    'R3 不定积分的技巧 [still to come in "不定积分" (les_jifen1), which does not go deep enough; weight 2]',
  ].join('\n'))
  assert.equal(told.keep, 'R4 定积分: "定积分" (les_jifen2) [weight 1]')
  assert.deepEqual([told.known, told.review], ['"极限"', '"导数"'])
  assert.deepEqual([...told.refs], [['R1', 'c'], ['R2', 'd'], ['R3', 'f'], ['R4', 'b']])
  assert.equal(told.lines.get('d'), told.todo.split('\n')[1])
  assert.doesNotMatch(demands(COURSE, points).todo, /les_/u)
  assert.deepEqual(points.map(wantsLesson), [false, true, true, true, false, true])
})

test('the outline says what each lesson aims at and how well it is known, as far as there is room', () => {
  const { learned } = record()
  const whole = outlineToCompare(COURSE, learned)
  assert.match(whole, /^1 微分学\n1\.1 微分学章\n1\.1\.1 极限 — 会极限 \(极限\) \[definition, learned: well\]\n1\.1\.2 导数 — 会导数 \(导数\) \[definition, learned: shaky \(导数\)\]/u)
  assert.match(whole, /1\.1\.4 单调性与极值 .*learned: begun\]/u)
  assert.match(whole, /2\.1\.2 定积分 .*\[definition, still to come\]$/u)
  const short = outlineToCompare(COURSE, learned, { maxChars: whole.length - 1 })
  assert.match(short, /1\.1\.1 极限 \(极限\) \[definition, learned: well\]/u)
  assert.ok(outlineToCompare(COURSE, learned, { maxChars: 60 }).length <= 62)
})

test('which lesson sees to what is taken out of the outline, in any spelling of the numbers', () => {
  const refs = new Map([['R1', 'a'], ['R12', 'b']])
  const { units, sees } = takeFor([{ id: 'unt_x', lectures: [{ lessons: [{ id: 'les_aaaaaa', for: ['R1', '[r12]', 'R1', 'R9'] }, { title: '新', for: 'R12' }, { id: 'les_bbbbbb', for: [] }, null] }] }, { title: 'x' }], refs)
  const [first, second, third, fourth] = units[0].lectures[0].lessons
  assert.deepEqual([first, third, fourth], [{ id: 'les_aaaaaa' }, { id: 'les_bbbbbb' }, null])
  assert.match(second.id, /^les_/u, 'a new one is known by the id it gets')
  assert.deepEqual(sees, { les_aaaaaa: ['a', 'b'], [second.id]: ['b'] })
  assert.deepEqual(units[1], { title: 'x' })
  assert.deepEqual(pointsOf(undefined, refs), [])
})

test('a point is seen to by the lessons that say so, or by its own when that is deep enough', () => {
  const { learned } = record()
  const points = pointsNow(COURSE, { points: [point('定积分', ['jifen2'], 'enough', { id: 'a' }), point('不定积分的技巧', ['jifen1'], 'deeper', { id: 'b' }), point('级数', [], 'none', { id: 'c' }), point('极限', ['jixian'], 'enough', { id: 'd' })], questions: [] }, record())
  const sees = { les_daoshu: ['c'] }
  assert.deepEqual(points.map(entry => seenBy(entry, COURSE, { sees, learned })), [['les_jifen2'], [], ['les_daoshu'], []])
  assert.deepEqual(unseen(points, COURSE, { sees, learned }).map(({ id }) => id), ['b'])
  assert.deepEqual(unseen(points, COURSE, { sees, learned, left: ['b'] }), [])
  const without = { ...COURSE, units: COURSE.units.slice(0, 1) }
  assert.deepEqual(unseen(points, without, { sees, learned }).map(({ id }) => id), ['a', 'b'], 'its lesson was taken out')
  const [half] = pointsNow(COURSE, { points: [point('极限和积分', ['jixian', 'jifen2'], 'enough')], questions: [] }, record())
  assert.deepEqual([half.state, seenBy(half, COURSE, { learned })], ['ahead', ['les_jifen2']], 'the half of it that was learned is done')
  const { refs } = demands(COURSE, points)
  assert.match(unseenProblem([points[1]], refs), /No lesson sees to R1 \(不定积分的技巧\)\. Add a lesson/u)
  assert.match(unseenProblem([points[1]], refs, { fits: true }), /goes into "left"\./u)
})

// ── once it is settled ──────────────────────────────────────────────────────

test('an upgrade sets the goal and the time, and keeps what the course showed', () => {
  const course = { ...COURSE, sources: [{ url: 'https://old.cn', title: '旧' }, { url: 'https://a.cn', title: '旧名' }] }
  const fields = upgradedFields(course, { summary: '给考研的人', level: '考研' }, { goal: '考研 120+', deadline: '2027-12-25', weeklyMinutes: 300, sources: [{ url: 'https://a.cn', title: '新名' }, { url: 'https://new.cn', title: '新' }] }, 'T')
  assert.deepEqual(fields.settings, { weeklyMinutes: 300, deadline: '2027-12-25', style: '严一点' })
  assert.deepEqual(fields.sources.map(({ title }) => title), ['旧', '新名', '新'])
  assert.deepEqual(fields.upgraded, { goal: '考研 120+', was: '期末及格', at: 'T' })
  assert.equal(fields.parts, undefined)
  const plain = upgradedFields(COURSE, {}, { goal: 'x' }, 'T')
  assert.deepEqual([plain.settings.weeklyMinutes, plain.settings.deadline, plain.sources], [120, null, undefined], 'a goal without a day has none; a pace nobody set stays')
  assert.equal(upgradedFields({ ...COURSE, upgraded: { was: '最早的目标' } }, {}, { goal: 'x' }, 'T').upgraded.was, '最早的目标')
})

test('the parts of a merged course are written for the new goal from then on', () => {
  const merged = { ...COURSE, parts: [{ courseId: 'crs_a', title: '甲', goal: '期末', summary: '浅', level: '入门', language: 'zh-CN', materialIds: ['mat_a'], units: ['unt_weifen'] }] }
  const [part] = upgradedFields(merged, { summary: '给考研的人', level: '考研' }, { goal: '考研' }, 'T').parts
  assert.deepEqual([part.goal, part.summary, part.level, part.title, part.materialIds], ['考研', '给考研的人', '考研', '甲', ['mat_a']])
  assert.deepEqual(part.upgraded, { goal: '考研', was: '期末' }, 'what was answered for that part was said for its own goal')
})

test('a course that was upgraded and then joined with another still has its goal', () => {
  const upgraded = { ...COURSE, goal: '考研', upgraded: { goal: '考研', was: '期末及格', at: 'T', undo: true } }
  const joined = mergedCourse([upgraded, { ...COURSE, id: 'crs_other', units: [{ id: 'unt_otherx', title: '别的', lectures: [] }] }], { id: 'crs_joined', at: 'T' })
  assert.deepEqual(joined.parts.map(part => part.upgraded), [{ goal: '考研', was: '期末及格' }, undefined])
  assert.match(answersSince(courseFor(joined, joined.units[0]), '- 学到哪：期末'), /^The learner's goal now: 考研\n/u)
  assert.equal(answersSince(courseFor(joined, joined.units.at(-1)), '- 学到哪：期末'), '- 学到哪：期末')
})

test('a board is told of the new goal before what was answered for the old one', () => {
  assert.equal(answersSince(COURSE, '- 学到哪：期末'), '- 学到哪：期末')
  const told = answersSince({ ...COURSE, upgraded: { goal: '考研 120+', was: '期末及格' } }, '- 学到哪：期末')
  assert.match(told, /^The learner's goal now: 考研 120\+\nWhat they said earlier, when the course was designed for "期末及格" \(.*\):\n- 学到哪：期末$/u)
  assert.equal(answersSince({ ...COURSE, upgraded: { goal: '考研', was: '' } }, ''), "The learner's goal now: 考研")
})

test('a 进阶版 is a course of its own with the same lessons, and knows where it is from', () => {
  const next = { ...COURSE, title: '高数（考研）', upgraded: { goal: 'x' }, archived: false, mergedInto: 'crs_m', continuedIn: 'crs_y' }
  const made = advancedCourse({ ...COURSE, emoji: '📐' }, next, { id: 'crs_new', title: ' 考研高数 ', at: 'T', exams: ['exm_a'] })
  assert.deepEqual([made.id, made.title, made.createdAt, made.confirmedAt, made.status], ['crs_new', '考研高数', 'T', 'T', 'ready'])
  assert.deepEqual(made.origin, { kind: 'advanced', from: { id: 'crs_gaoshu', title: '高数', emoji: '📐' }, exams: ['exm_a'], at: 'T' })
  assert.deepEqual(['archived', 'mergedInto', 'continuedIn'].filter(key => key in made), [])
  assert.deepEqual(flattenLessons(made).map(row => row.lesson.id), flattenLessons(COURSE).map(row => row.lesson.id))
  assert.equal(advancedCourse(COURSE, next, { id: 'crs_b', title: '', at: 'T' }).title, '高数（考研）')
  const again = advancedCourse(made, made, { id: 'crs_third', at: 'T' })
  assert.deepEqual([again.origin.from.id, again.origin.line], ['crs_new', ['crs_gaoshu']])
})

test('a 进阶版 of an imported course still has its boards from it', () => {
  const pack = { ...COURSE, origin: { kind: 'pack' } }
  const made = advancedCourse(pack, pack, { id: 'crs_new', at: 'T' })
  assert.equal(isBrought(made, made.units[0]), true)
  assert.equal(isBrought(advancedCourse(made, made, { id: 'crs_b', at: 'T' }), made.units[0]), true)
  assert.equal(partsOf(made)[0].brought, true, 'also once it is joined with others')
  assert.equal(isBrought(advancedCourse(COURSE, COURSE, { id: 'crs_c', at: 'T' }), COURSE.units[0]), false)
})

// What each course leaves to the others, by how much of it that is.
const leaves = courses => {
  const left = leftToOthers(courses)
  return courses.map(course => {
    const ids = [...course.units.map(unit => unit.id), ...flattenLessons(course).flatMap(({ lesson }) => [lesson.id, ...lesson.concepts.map(concept => concept.id)])]
    const own = left.get(course.id)
    return ids.every(id => own.has(id)) && ids.length ? 'all' : ids.filter(id => own.has(id)).length
  })
}

test('of a course and the one that goes on from it only the latter is planned', () => {
  const first = { ...COURSE, id: 'crs_first', createdAt: '1' }
  const second = advancedCourse(first, first, { id: 'crs_second', at: '2' })
  assert.deepEqual(leaves([first, second]), ['all', 0])
  assert.deepEqual(leaves([second, first]), [0, 'all'], 'in whatever order they come')
  assert.deepEqual(leaves([second]), [0], 'alone it is taken whole')
  assert.deepEqual(leaves([first]), [0], 'and so is the old one, once it is alone')
})

test('two that were made from the same course take what they share in the later one, and the rest each', () => {
  const first = { ...COURSE, id: 'crs_first', createdAt: '1' }
  const grown = { ...COURSE, units: [...COURSE.units, { id: 'unt_nurxxx', title: '新', lectures: [{ id: 'lec_nurxxx', title: '新', lessons: [{ id: 'les_nurxxx', title: '只有这门有', concepts: [{ id: 'cpt_nurxxx', name: '新知识' }] }] }] }] }
  const one = advancedCourse(first, grown, { id: 'crs_one', at: '2' })
  const other = advancedCourse(first, COURSE, { id: 'crs_two', at: '3' })
  const left = leftToOthers([one, other])
  assert.equal(left.get('crs_two').size, 0)
  assert.deepEqual(['unt_nurxxx', 'les_nurxxx', 'cpt_nurxxx'].filter(id => left.get('crs_one').has(id)), [])
  assert.ok(flattenLessons(COURSE).every(({ lesson }) => left.get('crs_one').has(lesson.id) && lesson.concepts.every(concept => left.get('crs_one').has(concept.id))))
  // The old course joined with another one, beside its 进阶版.
  const joined = mergedCourse([first, { ...COURSE, id: 'crs_other', units: [] }], { id: 'crs_joined', at: '4' })
  assert.deepEqual(leaves([other, joined]), ['all', 0])
  // What the course a 进阶版 goes on from has and that one has not is left to nobody else: an earlier one still takes it.
  const [cut] = [flattenLessons(COURSE)[0].lesson.id]
  const between = advancedCourse(first, COURSE, { id: 'crs_between', at: '4' })
  const last = advancedCourse(between, { ...COURSE, units: COURSE.units.map(unit => ({ ...unit, lectures: unit.lectures.map(lecture => ({ ...lecture, lessons: lecture.lessons.filter(lesson => lesson.id !== cut) })) })) }, { id: 'crs_last', at: '5' })
  assert.equal(leftToOthers([other, between, last]).get('crs_two').has(cut), false)
  // A joined course taken again beside what it was made of, or beside another one made of that.
  const second = mergedCourse([first, { ...COURSE, id: 'crs_other', units: [] }], { id: 'crs_joined2', at: '6' })
  assert.deepEqual(leaves([first, joined]), ['all', 0])
  assert.deepEqual(leaves([joined, second]), ['all', 0])
})

// 2027-01-15 is a Friday; the exam is on the Wednesday after, and its round
// starts on the day after today unless a test says otherwise.
const REVIEW = (courseId, concept, dueDay = '2027-01-15') => ({ id: `${courseId}:${concept}`, courseId, concept, title: concept, dueDay, minutes: 5 })
const ROUND = (courseId, left, { start = '2027-01-16', day = '2027-01-20', concepts = left } = {}) => ({ examId: `exm_${courseId}`, courseId, title: '期末', day, start, total: concepts.length, doneToday: 0, concepts, items: left.map((concept, rank) => ({ id: `${courseId}:${concept}`, courseId, title: concept, dueDay: null, rank })) })
const EVERY_DAY = { weeklyMinutes: 300, studyDays: [0, 1, 2, 3, 4, 5, 6] }
const planOf = input => buildPlan({ today: '2027-01-15', settings: EVERY_DAY, exams: (input.rounds ?? []).map(round => ({ id: round.examId, title: round.title, day: round.day, courseId: round.courseId })), ...input })
// Which days a review is planned on.
const daysOf = (plan, id) => plan.days.filter(({ items }) => items.some(item => item.kind === 'review' && item.refId === id)).map(({ day }) => day)

test('what the exam of one course asks is planned in no other course until that exam, however it got into those days', () => {
  const due = [REVIEW('crs_new', 'cpt_a')]
  const rounds = [ROUND('crs_old', ['cpt_a', 'cpt_b'])]
  const both = input => { const plan = planOf({ reviews: due, rounds, ...input }); return [daysOf(plan, 'crs_new:cpt_a'), daysOf(plan, 'crs_old:cpt_a').length] }
  assert.deepEqual(both({}), [['2027-01-15'], 1], 'with time today, before the round begins, it is done today')
  // Carried over, it would come into the days of the round.
  assert.deepEqual(both({ spentToday: 43 }), [['2027-01-20'], 1], 'the time of today is used up')
  assert.deepEqual(both({ settings: { weeklyMinutes: 300, studyDays: [0, 1, 2, 3, 4, 6] } }), [['2027-01-20'], 1], 'today is no study day')
  assert.deepEqual(both({ settings: { weeklyMinutes: 300, studyDays: [0, 1, 2, 4, 6] } }), [['2027-01-21'], 1], 'nor is the day of the exam: the first one after it')
  const many = Array.from({ length: 6 }, (_, index) => REVIEW('crs_else', `cpt_${index}`, '2027-01-10'))
  assert.deepEqual(both({ reviews: [...many, ...due] })[0], ['2027-01-20'], 'there was more to review than today has room for')
  // Due in those days itself.
  assert.deepEqual(both({ reviews: [REVIEW('crs_new', 'cpt_a', '2027-01-17')] })[0], ['2027-01-20'])
  assert.deepEqual(both({ reviews: [REVIEW('crs_new', 'cpt_a', '2027-01-25')] })[0], ['2027-01-25'], 'due after the exam, it is on its own day')
  // What the round has had asked already is not asked elsewhere either.
  assert.deepEqual(both({ spentToday: 43, rounds: [ROUND('crs_old', ['cpt_b'], { concepts: ['cpt_a', 'cpt_b'] })] }), [['2027-01-20'], 0])
  // One exam after another.
  assert.deepEqual(both({ spentToday: 43, rounds: [...rounds, ROUND('crs_third', ['cpt_a'], { start: '2027-01-18', day: '2027-01-24' })] })[0], ['2027-01-24'])
})

test('a plan of courses that have nothing in common is as it always was', () => {
  const reviews = [REVIEW('crs_new', 'cpt_a'), REVIEW('crs_new', 'cpt_c', '2027-01-17'), REVIEW('crs_old', 'cpt_b', '2027-01-17'), REVIEW('crs_old', 'cpt_d')]
  const rounds = [ROUND('crs_old', ['cpt_b', 'cpt_d'])]
  const courses = [{ id: 'crs_new', title: '新', lessons: [{ id: 'les_a', title: '讲', minutes: 30 }] }]
  for (const more of [{}, { spentToday: 43 }, { settings: { weeklyMinutes: 60, studyDays: [1, 3] } }]) {
    const plain = { reviews: reviews.map(({ concept: _concept, ...review }) => review), rounds: rounds.map(({ concepts: _concepts, ...round }) => round) }
    assert.deepEqual(planOf({ courses, reviews, rounds, ...more }), planOf({ courses, ...plain, ...more }))
  }
  assert.deepEqual(daysOf(planOf({ reviews, rounds }), 'crs_new:cpt_c'), ['2027-01-17'], 'another course\'s round holds none of its own ideas back')
  assert.deepEqual(daysOf(planOf({ reviews: [REVIEW('crs_old', 'cpt_b', '2027-01-17')], rounds: [ROUND('crs_old', [], { concepts: ['cpt_b'] })] }), 'crs_old:cpt_b'), ['2027-01-17'], 'nor do the days of a round change what its own course has due after it was asked')
  const long = Array.from({ length: 12 }, (_, index) => `cpt_${index}`)
  const due = planOf({ settings: { ...EVERY_DAY, weeklyMinutes: 600 }, reviews: long.map(idea => REVIEW('crs_old', idea)), rounds: [ROUND('crs_old', long, { start: '2027-01-15' })] })
  for (const idea of long) assert.equal(daysOf(due, `crs_old:${idea}`).length, 1, `${idea} waits for its turn in the round`)
})

test('a course goes on from all those before it, whatever became of the ones between', () => {
  const first = { ...COURSE, id: 'crs_first', title: '一', createdAt: '1' }
  const second = advancedCourse(first, first, { id: 'crs_second', at: '2' })
  const third = advancedCourse(second, second, { id: 'crs_third', at: '3' })
  assert.deepEqual(goesOnFrom(third), ['crs_second', 'crs_first'])
  assert.deepEqual(leaves([first, third]), ['all', 0], 'the second one is archived')
  const other = { ...COURSE, id: 'crs_other', title: '别的', units: [] }
  const joined = mergedCourse([third, other], { id: 'crs_joined', at: '4' })
  assert.deepEqual(goesOnFrom(joined), ['crs_second', 'crs_first'])
  assert.deepEqual(leaves([first, joined]), ['all', 0], 'joined with another one it still does')
  const fourth = advancedCourse(joined, joined, { id: 'crs_fourth', at: '5' })
  assert.deepEqual(goesOnFrom(fourth), ['crs_joined', 'crs_second', 'crs_first'])
  assert.deepEqual([goesOnFrom(first), 'after' in mergedCourse([first, other], { id: 'crs_plain', at: 'T' }).origin], [[], false])
})
