import assert from 'node:assert/strict'
import { test } from 'node:test'

import { blueprintDiff, flattenLessons, lessonMark, LIMITS, normalizeBlueprint } from '../src/core/course-model.js'
import { learnedLessons, learnedNote, learnedSummary, markLearned, readChange, settleOutline } from '../src/core/learned.js'
import { applyEvidence, createConceptState } from '../src/core/mastery.js'

// What the learner has begun of a course stays when its outline is changed,
// whatever the model does to it (GitHub issue #11).

const lesson = (name, title = name, more = {}) => ({ id: `les_${name}`, title, summary: `${title}的内容`, objectives: [`会${title}`], concepts: [{ id: `cpt_${name}`, name: title }], estMinutes: 15, kind: 'lesson', depth: 'definition', ...more })
const lecture = (name, ...lessons) => ({ id: `lec_${name}`, title: `${name}章`, summary: '', lessons })
const unit = (name, ...lectures) => ({ id: `unt_${name}`, title: `${name}单元`, summary: '', objectives: [], lectures })
const clone = value => JSON.parse(JSON.stringify(value))
// Two units: limits (jixian, daoshu, weifen) and integrals (jifen1, jifen2).
const COURSE = { id: 'crs_gaoshu1', title: '高数', language: 'zh-CN', units: [
  unit('weifenx', lecture('weifenx', lesson('jixian', '极限'), lesson('daoshu', '导数'), lesson('weifen', '微分'))),
  unit('jifenxx', lecture('jifenxx', lesson('jifen1', '不定积分'), lesson('jifen2', '定积分'))),
] }
const answers = (id, name, ...right) => right.reduce((state, ok, index) => applyEvidence(state, { kind: 'practice', score: ok ? 1 : 0, correct: ok, confidence: 'sure' }, Date.parse('2026-12-20T02:00:00Z') + index * 86_400_000), createConceptState(id, name))
const PROGRESS = { lessons: { les_jixian: { status: 'done' }, les_daoshu: { status: 'done' } }, concepts: { cpt_jixian: answers('cpt_jixian', '极限', true, true, true, true), cpt_daoshu: answers('cpt_daoshu', '导数', true, false, false) } }
const LEARNED = learnedLessons(COURSE, PROGRESS)
const titles = units => units.map(entry => entry.lectures.map(part => part.lessons.map(item => item.title)))
const read = (raw, options) => readChange(raw, COURSE.units, LEARNED, { language: 'zh-CN', ...options })
// The units as a model writes them: every lesson written out.
const written = (edit = value => value) => edit(clone(COURSE.units))
const only = id => ({ id })
const LES = flattenLessons(COURSE).map(row => row.lesson)
const saved = id => LES.find(entry => entry.id === `les_${id}`)

test('a lesson is begun once it was started, asked about, answered on or ticked', () => {
  const course = { units: [unit('aaaaaa', lecture('aaaaaa', lesson('started'), lesson('finished'), lesson('asked1'), lesson('ticked'), lesson('answered'), lesson('opened'), lesson('untouched')))] }
  const progress = { lessons: { les_started: { status: 'learning' }, les_finished: { status: 'done' }, les_opened: { status: 'new' } }, concepts: { cpt_answered: answers('cpt_answered', 'x', true) } }
  const learned = learnedLessons(course, progress, { asked: new Set(['les_asked1']), ticked: new Set(['les_ticked']) })
  assert.deepEqual([...learned.keys()], ['les_started', 'les_finished', 'les_asked1', 'les_ticked', 'les_answered'])
  assert.deepEqual([...learnedLessons(course, null)], [], 'nothing without progress')
})

test('how well a lesson is known comes from the answers on all it teaches', () => {
  const two = { concepts: [{ id: 'cpt_one', name: '一' }, { id: 'cpt_two', name: '二' }] }
  const level = concepts => learnedLessons({ units: [unit('aaaaaa', lecture('aaaaaa', lesson('both', '两个', two)))] }, { lessons: { les_both: { status: 'done' } }, concepts }).get('les_both')
  const good = id => answers(id, id, true, true, true, true)
  assert.equal(level({}).level, 'begun')
  assert.equal(level({ cpt_one: good('cpt_one') }).level, 'partly', 'the other one was never asked about')
  assert.equal(level({ cpt_one: good('cpt_one'), cpt_two: good('cpt_two') }).level, 'well')
  const shaky = level({ cpt_one: good('cpt_one'), cpt_two: answers('cpt_two', '二', false) })
  assert.deepEqual([shaky.level, shaky.weak.map(concept => concept.name)], ['shaky', ['二']])
})

test('the learner is told what they have begun, and what they have yet to get, the weakest first', () => {
  const remedial = lesson('again1', '巩固：导数', { kind: 'remedial', concepts: saved('daoshu').concepts })
  const course = { ...COURSE, units: [unit('weifenx', lecture('weifenx', ...LES.slice(0, 3), remedial)), COURSE.units[1]] }
  const progress = { lessons: PROGRESS.lessons, concepts: { ...PROGRESS.concepts, cpt_weifen: answers('cpt_weifen', '微分', true) } }
  const learned = learnedLessons(course, progress)
  assert.equal(learned.has('les_again1'), true, 'a lesson that goes over it again stays with it')
  const summary = learnedSummary(progress, learned)
  assert.deepEqual(summary.lessons, ['les_jixian', 'les_daoshu', 'les_weifen'], 'but is not one they have begun')
  assert.deepEqual(summary.weak, ['导数', '微分'])
})

test('a prompt says which lessons are begun and how they went', () => {
  const marked = flattenLessons({ units: markLearned(COURSE.units, LEARNED) }).map(({ lesson: { learned, shaky } }) => [learned, shaky])
  assert.deepEqual(marked, [['well', undefined], ['shaky', ['导数']], [undefined, undefined], [undefined, undefined], [undefined, undefined]])
  assert.equal(COURSE.units[0].lectures[0].lessons[0].learned, undefined, 'the course itself is left alone')
  assert.deepEqual(LES.slice(0, 3).map(entry => learnedNote(LEARNED, entry)), [' [learned]', ' [learned, shaky]', ''])
})

test('a lesson begun may be named by its id alone, and comes back whole', () => {
  const { units, removed, deeper } = read({ units: [{ id: 'unt_weifenx', title: '微分学', lectures: [{ id: 'lec_weifenx', title: '章', lessons: [only('les_jixian'), 'les_daoshu', { title: '导数的证明题', deepens: 'les_daoshu', concepts: ['可导性'], requires: ['导数'] }, { ...saved('weifen'), depth: 'application' }] }] }, COURSE.units[1]] })
  const [first, second, added, changed] = units[0].lectures[0].lessons
  assert.deepEqual([first, second], [saved('jixian'), saved('daoshu')])
  assert.deepEqual([added.title, added.deepens, changed.depth], ['导数的证明题', undefined, 'application'])
  assert.deepEqual(deeper, { [added.id]: 'les_daoshu' })
  assert.deepEqual(removed, [])
})

test('copied out as it was, a lesson begun is no change; written anew it goes back to the model', () => {
  const copy = written(units => { units[0].lectures[0].lessons[1] = { id: 'les_daoshu', title: '导数', objectives: ['会导数。'], concepts: ['导数'], estMinutes: 20, depth: 'application' }; return units })
  assert.deepEqual(read({ units: copy }).units[0].lectures[0].lessons[1], saved('daoshu'), 'its length and depth do not count')
  copy[0].lectures[0].lessons[1].title = '导数（已学）'
  assert.deepEqual(read({ units: copy }).units[0].lectures[0].lessons[1], saved('daoshu'), 'nor does a title alone')
  const anew = written(units => { units[0].lectures[0].lessons[1] = { id: 'les_daoshu', title: '导数', objectives: ['会证明可导性'], concepts: ['导数', '可导性'], requires: ['极限'] }; return units })
  assert.throws(() => read({ units: anew }), /stay as they are: "导数" \(les_daoshu\)\..*new lesson right after it, with "deepens"/u)

  // The second time, what it wrote is the lesson after it that it should have been.
  const { units, deeper } = read({ units: anew }, { last: true })
  const [, kept, next] = units[0].lectures[0].lessons
  assert.deepEqual(kept, saved('daoshu'))
  assert.deepEqual([next.title, next.concepts, next.requires, next.objectives], ['导数（进阶）', ['可导性'], ['导数', '极限'], ['会证明可导性']])
  assert.deepEqual(deeper, { [next.id]: 'les_daoshu' })
  const english = readChange({ units: anew }, COURSE.units, LEARNED, { last: true, language: 'en' }).units[0].lectures[0].lessons[2]
  assert.equal(english.title, '导数 (further)')
})

test('a lesson begun goes only when it is named as one to go', () => {
  const without = written(units => { units[0].lectures[0].lessons.splice(1, 1); return units })
  assert.throws(() => read({ units: without }), /are missing: "导数" \(les_daoshu\)\. Put each back in its place as \{"id":"…"\}, or name it in "removed"/u)
  for (const removed of [['les_daoshu'], [{ id: 'les_daoshu' }], ['导数']]) assert.deepEqual(read({ units: without, removed }).removed, ['les_daoshu'])
  assert.deepEqual(read({ units: written(), removed: ['les_daoshu'] }).removed, [], 'one that is still there stays')
  assert.deepEqual(read({ units: [COURSE.units[1]], removed: ['unt_weifenx'] }).removed, ['les_jixian', 'les_daoshu'], 'a unit stands for what was begun in it')
  // Materials that join a course cannot ask for that.
  assert.throws(() => read({ units: without, removed: ['les_daoshu'] }, { removable: false }), /are missing: "导数" \(les_daoshu\)\. Put each back in its place as \{"id":"…"\}\.$/u)
  assert.deepEqual(read({ units: without, removed: ['les_daoshu'] }, { removable: false, last: true }).removed, [])
  assert.deepEqual(read({ units: written(units => { units[0].lectures[0].lessons.splice(2, 1); return units }) }).removed, [], 'what was not begun may go without a word')
})

test('an id is not given to two lessons, nor one copied from elsewhere kept', () => {
  const { units, deeper } = read({ units: written(units => {
    const { lessons } = units[0].lectures[0]
    lessons.push(only('les_daoshu'), { ...saved('daoshu'), title: '高阶导数', objectives: ['会求高阶导数'], concepts: [{ id: 'cpt_daoshu', name: '高阶导数' }] }, { ...saved('weifen'), title: '微分的应用', objectives: ['会用微分估算'] }, { ...saved('weifen') }, { id: 'les_elsewhere', title: '别处的讲' })
    units.push({ title: '又一单元', lectures: [{ ...units[1].lectures[0], title: '又一章', lessons: [{ title: '又一讲' }] }] })
    return units
  }) })
  const lessons = units[0].lectures.flatMap(part => part.lessons)
  assert.deepEqual(units.map(entry => entry.lectures[0].id), ['lec_weifenx', 'lec_jifenxx', undefined])
  assert.deepEqual(lessons.map(entry => entry.title), ['极限', '导数', '微分', '高阶导数', '微分的应用', '别处的讲'])
  assert.equal(new Set(lessons.map(entry => entry.id)).size, 6)
  assert.ok(!lessons.slice(3).some(entry => LES.some(was => was.id === entry.id) || entry.id === 'les_elsewhere'))
  assert.deepEqual(deeper, { [lessons[3].id]: 'les_daoshu' })
  // A concept id would bring the mastery of the lesson it is from along.
  assert.deepEqual(lessons[3].concepts, ['高阶导数'])
  const copied = read({ units: written(list => { list[1].lectures[0].lessons.push({ title: '导数的应用', concepts: [{ id: 'cpt_daoshu', name: '导数' }] }); return list }) })
  assert.notEqual(normalizeBlueprint({ units: copied.units }).units[1].lectures[0].lessons[2].concepts[0].id, 'cpt_daoshu')
})

test('a lesson that comes back without its id is known by its title', () => {
  const again = { title: '微分', objectives: ['会用微分证明'], concepts: ['微分'] }
  const nameless = units => units[0].lectures[0].lessons.map(entry => entry.id)
  const { units } = read({ units: written(list => { list[0].lectures[0].lessons[2] = again; return list }) })
  assert.deepEqual([nameless(units)[2], units[0].lectures[0].lessons[2].objectives], ['les_weifen', ['会用微分证明']])
  // What was begun and is as it was is that lesson; written anew it goes back.
  const copy = (...changes) => written(list => { const { id: _id, ...rest } = list[0].lectures[0].lessons[1]; list[0].lectures[0].lessons[1] = Object.assign(rest, ...changes); return list })
  assert.deepEqual(read({ units: copy() }).units[0].lectures[0].lessons[1], saved('daoshu'))
  assert.throws(() => read({ units: copy({ objectives: ['会证明'] }) }), /stay as they are: "导数"/u)
  // One that is there by its id has no double, and one that is to go stays gone.
  const double = read({ units: written(list => { list[1].lectures[0].lessons.push({ ...again }); return list }) })
  assert.ok(!LES.some(entry => entry.id === double.units[1].lectures[0].lessons[2].id))
  const gone = read({ units: copy({ objectives: ['另一种导数'] }), removed: ['les_daoshu'] })
  assert.deepEqual([gone.removed, LES.some(entry => entry.id === nameless(gone.units)[1])], [['les_daoshu'], false])
})

test('what is named without being written out is as it was', () => {
  const { units } = read({ units: [{ id: 'unt_weifenx' }, { id: 'unt_jifenxx', lectures: [{ id: 'lec_jifenxx', lessons: [only('les_jifen1'), { id: 'les_jifen2', depth: 'application' }] }] }] })
  const outline = normalizeBlueprint({ units })
  assert.deepEqual(titles(outline.units), [[['极限', '导数', '微分']], [['不定积分', '定积分']]])
  assert.deepEqual([outline.units[1].title, outline.units[1].lectures[0].title], ['jifenxx单元', 'jifenxx章'])
  const [whole, changed] = flattenLessons({ units: [outline.units[1]] }).map(row => row.lesson)
  assert.deepEqual([whole.objectives, whole.estMinutes], [['会不定积分'], 15])
  assert.deepEqual([changed.objectives, changed.depth], [['会定积分'], 'application'])
})

test('a unit that comes back without its id keeps it, as what it holds tells', () => {
  const { units } = read({ units: [{ title: '新单元', lectures: [{ title: '章', lessons: [{ title: '新的一讲' }] }] }, { title: '微分学', lectures: [{ title: '章', lessons: [only('les_jixian'), only('les_daoshu'), { title: '中值定理' }] }] }] })
  assert.deepEqual(units.map(entry => entry.id), [undefined, 'unt_weifenx'])
  const twice = read({ units: [...written(), { ...clone(COURSE.units[1]), title: '又一次', lectures: [{ title: '章', lessons: [{ title: '新的一讲' }] }] }] })
  assert.deepEqual(twice.units.map(entry => entry.id), ['unt_weifenx', 'unt_jifenxx', undefined])
})

test('a full lecture goes on in another when a lesson has to be added to it', () => {
  const many = Array.from({ length: LIMITS.lessonsPerLecture }, (_, index) => lesson(`many${index}x`, `第${index}讲`))
  const before = [unit('manyxx', lecture('manyxx', ...many))]
  const learned = learnedLessons({ units: before }, { lessons: { les_many0x: { status: 'done' } } })
  const raw = clone(before)
  raw[0].lectures[0].lessons[0].objectives = ['更深的目标']
  const { units } = readChange({ units: raw }, before, learned, { last: true, language: 'zh-CN' })
  assert.deepEqual(units[0].lectures.map(part => [part.title, part.lessons.length]), [['manyxx章', 8], ['manyxx章（二）', 1]])
  // One the model made too long itself is its own to divide.
  raw[0].lectures[0].lessons = [...many, { title: '第九讲' }]
  assert.equal(readChange({ units: raw }, before, learned).units[0].lectures[0].lessons.length, 9)
})

// ── applied to the course as it is ──────────────────────────────────────────

const BASE = LES.map(entry => entry.id)
const settle = (units, { learned = LEARNED, course = COURSE, base = BASE, ...more } = {}) => settleOutline(course, { blueprint: { title: '高数', units: clone(units) }, ...(base ? { base } : {}), ...more }, learned).units

test('lessons begun are as they are now, whatever the change says of them', () => {
  const units = written(list => { Object.assign(list[0].lectures[0].lessons[1], { title: '导数新讲', objectives: ['别的'], concepts: [{ id: 'cpt_neu111', name: '别的' }] }); return list })
  assert.deepEqual(settle(units)[0].lectures[0].lessons[1], saved('daoshu'))
  // Begun since the change was proposed: the same.
  const since = written(list => { list[0].lectures[0].lessons[2].title = '微分新讲'; return list })
  assert.equal(settle(since)[0].lectures[0].lessons[2].title, '微分新讲')
  const learned = learnedLessons(COURSE, { ...PROGRESS, lessons: { ...PROGRESS.lessons, les_weifen: { status: 'learning' } } })
  assert.equal(settle(since, { learned })[0].lectures[0].lessons[2].title, '微分')
})

test('pages found for a lesson begun stay with it, unless they are those of another lesson', () => {
  const source = { materialId: 'mat_aaaaaa1', first: 1, last: 2, title: '1.2 导数' }
  const units = written(list => { list[0].lectures[0].lessons[1].sources = [source]; Object.assign(list[0].lectures[0].lessons[2], { objectives: ['别的'], sources: [source] }); return list })
  const learned = learnedLessons(COURSE, { ...PROGRESS, lessons: { ...PROGRESS.lessons, les_weifen: { status: 'learning' } } })
  const [, daoshu, weifen] = settle(units, { learned })[0].lectures[0].lessons
  assert.deepEqual(daoshu, { ...saved('daoshu'), sources: [source] })
  assert.deepEqual(weifen, saved('weifen'), 'it was to be changed, and was begun since')
})

test('one that was lost is put back where it was, and one that was to go is not', () => {
  const drop = (...ids) => written(list => list.map(entry => ({ ...entry, lectures: entry.lectures.map(part => ({ ...part, lessons: part.lessons.filter(item => !ids.includes(item.id)) })).filter(part => part.lessons.length) })).filter(entry => entry.lectures.length))
  assert.deepEqual(titles(settle(drop('les_daoshu'))), [[['极限', '导数', '微分']], [['不定积分', '定积分']]])
  assert.deepEqual(titles(settle(drop('les_jixian', 'les_daoshu'))), [[['极限', '导数', '微分']], [['不定积分', '定积分']]], 'before the one that followed it')
  assert.deepEqual(titles(settle(drop('les_daoshu'), { removed: ['les_daoshu'] })), [[['极限', '微分']], [['不定积分', '定积分']]])
  assert.deepEqual(titles(settle(drop('les_weifen'))), [[['极限', '导数']], [['不定积分', '定积分']]], 'what was not begun goes')
  const [first] = settle(drop('les_jixian', 'les_daoshu', 'les_weifen'))
  assert.deepEqual([first.id, first.lectures[0].id, first.lectures[0].lessons.map(item => item.title)], ['unt_weifenx', 'lec_weifenx', ['极限', '导数']], 'with its unit, when that is gone')
})

test('one put back goes to its lecture, also where that stands in another unit now', () => {
  const units = written(list => { const [moved] = list[0].lectures.splice(0, 1); moved.lessons = [{ id: 'les_neuneu1', title: '新的一讲', objectives: [], concepts: [] }]; list[1].lectures.push(moved); return [list[1]] })
  const settled = settle(units)
  assert.deepEqual(settled.map(entry => [entry.id, entry.lectures.map(part => part.id)]), [['unt_jifenxx', ['lec_jifenxx', 'lec_weifenx']]])
  assert.deepEqual(settled[0].lectures[1].lessons.map(item => item.title), ['新的一讲', '极限', '导数'])
})

test('one put back stands behind what was added to the lesson before it', () => {
  const units = written(list => { list[0].lectures[0].lessons.splice(1, 2, { id: 'les_deeper', title: '极限的证明', objectives: [], concepts: [] }, clone(saved('weifen'))); return list })
  assert.deepEqual(titles(settle(units))[0], [['极限', '极限的证明', '导数', '微分']])
})

test('a lesson the course was given since the change was proposed stays', () => {
  const course = clone(COURSE)
  course.units[0].lectures[0].lessons.splice(2, 0, lesson('again1', '巩固：导数', { kind: 'remedial' }))
  assert.deepEqual(titles(settle(written(), { course }))[0], [['极限', '导数', '巩固：导数', '微分']])
  // What an older version proposed does not say what there was: as it is shown.
  assert.deepEqual(titles(settle([COURSE.units[1]], { base: null })), [[['不定积分', '定积分']]])
})

test('a full lecture is divided for one put back', () => {
  const many = Array.from({ length: LIMITS.lessonsPerLecture }, (_, index) => lesson(`many${index}x`, `第${index}讲`))
  const course = { units: [unit('manyxx', lecture('manyxx', ...many))] }
  const learned = learnedLessons(course, { lessons: { les_many3x: { status: 'done' } } })
  const units = clone(course.units)
  units[0].lectures[0].lessons.splice(3, 1, { id: 'les_neuneu1', title: '新的一讲', concepts: [], objectives: [] })
  const settled = settleOutline(course, { blueprint: { units }, base: many.map(item => item.id) }, learned).units[0].lectures
  assert.deepEqual(settled.map(part => part.lessons.map(item => item.title)), [['第0讲', '第1讲', '第2讲', '新的一讲', '第3讲'], ['第4讲', '第5讲', '第6讲', '第7讲']])
  assert.equal(settled[1].title, 'manyxx章（二）')
})

test('a board or a question set can tell that its lesson was changed', () => {
  const mark = lessonMark(saved('weifen'))
  assert.equal(lessonMark(clone(saved('weifen'))), mark)
  assert.equal(lessonMark({ ...saved('weifen'), id: 'les_other1', sources: [{}], requires: ['极限'] }), mark)
  for (const change of [{ title: '微分学' }, { objectives: ['会用微分证明'] }, { depth: 'derivation' }, { estMinutes: 25 }, { concepts: [{ id: 'cpt_weifen', name: '微分形式' }] }]) assert.notEqual(lessonMark({ ...saved('weifen'), ...change }), mark, JSON.stringify(change))
})

test('a lesson in another unit is said to have moved there', () => {
  const units = written(list => { list[1].lectures[0].lessons.unshift(list[0].lectures[0].lessons.pop()); return list })
  assert.deepEqual(blueprintDiff(COURSE, { title: '高数', units }).changed, [{ id: 'les_weifen', title: '微分', unit: 'jifenxx单元', moved: true }])
})
