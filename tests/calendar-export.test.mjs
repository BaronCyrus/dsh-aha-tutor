import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { CALENDAR_DEFAULTS, CALENDAR_WEEKS, calendarEvents, calendarFile, calendarMarks, calendarState, isClock } from '../src/core/calendar-file.js'
import { flattenLessons } from '../src/core/course-model.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createMistakes } from '../src/host/mistakes.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { en, format, zh } from '../src/ui/i18n.js'
import { calendarLine, eventsText, planCalendarFile, planEvents } from '../src/ui/plan-calendar.js'

// 「导出到日历」: the events a plan becomes, the file they go into, and
// whether the plan has moved since. That macOS's own calendar library reads
// such a file was checked by hand.

const t = (key, values) => format(zh[key] ?? key, values)
const tEn = (key, values) => format(en[key] ?? key, values)

const lesson = (id, title = id, minutes = 25) => ({ kind: 'lesson', refId: id, courseId: 'crs_a', title, courseTitle: '静电场', courseEmoji: '⚡', minutes })
const review = (id, more = {}) => ({ kind: 'review', refId: id, courseId: 'crs_a', title: id, courseTitle: '静电场', minutes: 5, ...more })
const exam = { kind: 'exam', refId: 'exm_a', courseId: 'crs_a', title: '期末', minutes: 0 }
const mock = n => ({ kind: 'mock', refId: `exm_a:m${n}`, examId: 'exm_a', courseId: 'crs_a', title: '期末', n, minutes: 90 })
const TODAY = '2026-12-29'
// At a time of a day here.
const at = (day, hour, minute = 0) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)), hour, minute).getTime()
const NOW = at(TODAY, 9)
const DAYS = [
  { day: TODAY, items: [lesson('l1', '库仑定律'), lesson('l2'), review('r1')] },
  { day: '2026-12-31', items: [mock(1), review('r2', { examId: 'exm_a' }), review('r3')] },
  { day: '2027-01-04', items: [lesson('l3')] },
  { day: '2027-01-05', items: [review('r4')] },
  { day: '2027-01-26', items: [mock(2), lesson('l4')] },
  { day: '2027-02-07', items: [exam, lesson('l5')] },
]

test('a day of study is one event at the time chosen, exams and mock papers are their own', () => {
  const events = calendarEvents({ days: DAYS, today: TODAY, time: '19:30', weeks: 4, now: NOW })
  assert.deepEqual(events.map(event => [event.kind, event.key, event.day]), [
    ['study', TODAY, TODAY], ['mock', 'exm_a:m1', '2026-12-31'], ['study', '2026-12-31', '2026-12-31'], ['study', '2027-01-04', '2027-01-04'], ['study', '2027-01-05', '2027-01-05'],
    // Four weeks end with January 25; what is later comes only for the exam.
    ['mock', 'exm_a:m2', '2027-01-26'], ['exam', 'exm_a', '2027-02-07'],
  ])
  const [first, paper, after, , short] = events
  assert.deepEqual([first.start, first.end, first.minutes], [at(TODAY, 19, 30), at(TODAY, 20, 25), 55])
  // The mock paper comes first, the reviews once it is done.
  assert.deepEqual([paper.start, paper.end, after.start, after.end], [at('2026-12-31', 19, 30), at('2026-12-31', 21), at('2026-12-31', 21), at('2026-12-31', 21, 10)])
  assert.equal(short.end - short.start, 10 * 60_000, 'five minutes would not be seen')
  assert.equal(calendarEvents({ days: DAYS, today: TODAY, time: '19:30', weeks: 0, now: NOW }).filter(event => event.kind === 'study').length, 6, 'the whole plan')
  assert.deepEqual(calendarEvents({ days: DAYS, today: TODAY, time: '19:30', weeks: 1, now: NOW }).filter(event => event.kind === 'study').map(event => event.day), [TODAY, '2026-12-31', '2027-01-04'])
  // What should have started by now is left out; an exam today is not.
  const late = calendarEvents({ days: [{ day: '2026-12-28', items: [exam, lesson('gone')] }, { day: TODAY, items: [exam, mock(1), lesson('l1')] }], today: TODAY, time: '08:00', weeks: 4, now: NOW })
  assert.deepEqual(late.map(event => event.kind), ['exam', 'study'], 'the mock paper has begun, the study after it has not')
  // Late in the evening it goes on past midnight.
  const [night] = calendarEvents({ days: [{ day: TODAY, items: [lesson('l1', 'x', 60)] }], today: TODAY, time: '23:30', weeks: 1, now: NOW })
  assert.equal(night.end, at('2026-12-30', 0, 30))
  assert.deepEqual(calendarEvents({ days: [], today: TODAY, time: '19:30', weeks: 4, now: NOW }), [])
})

test('a start time is a time of day', () => {
  assert.ok(isClock(CALENDAR_DEFAULTS.time) && CALENDAR_WEEKS.includes(CALENDAR_DEFAULTS.weeks))
  assert.deepEqual(['00:00', '23:59', '9:30', '24:00', '19:60', '', null, '19:30:00'].map(isClock), [true, true, false, false, false, false, false, false])
})

// The file as a calendar reads it: its lines joined again, each value under
// its name; an event's alarm with it.
function read(text) {
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/u.test(text), 'every line ends with CR and LF')
  for (const line of text.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `too long: ${line}`)
  const lines = text.replace(/\r\n /gu, '').trimEnd().split('\r\n')
  assert.deepEqual([lines[0], lines.at(-1)], ['BEGIN:VCALENDAR', 'END:VCALENDAR'])
  const value = line => line.slice(line.indexOf(':') + 1).replace(/\\([\\;,nN])/gu, (_, char) => (char.toLowerCase() === 'n' ? '\n' : char))
  const head = {}
  const events = []
  let event = null
  let alarm = null
  for (const line of lines.slice(1, -1)) {
    if (line === 'BEGIN:VEVENT') events.push(event = {})
    else if (line === 'BEGIN:VALARM') event.alarm = alarm = {}
    else if (line === 'END:VALARM') alarm = null
    else if (line === 'END:VEVENT') event = null
    else (alarm ?? event ?? head)[line.slice(0, line.indexOf(':'))] = value(line)
  }
  return { head, events }
}

test('the file says it all in a calendar\'s own words', () => {
  const long = `${'很长的标题，'.repeat(12)}带;分号\\和🙂`
  const events = calendarEvents({ days: DAYS, today: TODAY, time: '19:30', weeks: 4, now: NOW }).map((event, index) => ({ ...event, title: index ? `第 ${index} 个` : long, notes: index ? '' : '一\r\n二,三\u0007' }))
  const { head, events: got } = read(calendarFile({ id: 'cal_x1', name: '开窍学习计划', events, now: NOW }))
  assert.deepEqual([head.VERSION, head['X-WR-CALNAME'], head.CALSCALE], ['2.0', '开窍学习计划', 'GREGORIAN'])
  assert.equal(got.length, events.length)
  const utc = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/gu, '')
  assert.deepEqual([got[0].DTSTART, got[0].DTEND, got[0].DTSTAMP], [utc(at(TODAY, 19, 30)), utc(at(TODAY, 20, 25)), utc(NOW)])
  assert.deepEqual([got[0].SUMMARY, got[0].DESCRIPTION, got[1].DESCRIPTION], [long, '一\n二,三 ', undefined])
  assert.deepEqual(got[0].alarm, { ACTION: 'DISPLAY', DESCRIPTION: long, TRIGGER: 'PT0S' }, 'it rings when the study starts')
  const last = got.at(-1)
  assert.deepEqual([last['DTSTART;VALUE=DATE'], last['DTEND;VALUE=DATE'], last.TRANSP, last.alarm], ['20270207', '20270208', 'TRANSPARENT', undefined], 'an exam is all day long')
  assert.equal(new Set(got.map(event => event.UID)).size, got.length)
  for (const event of got) assert.match(event.UID, /^[a-z0-9-]+_?[a-z0-9_-]*\.cal_x1@dsh-aha-tutor$/u)
  // A later file has the same days under the same names, and says it is newer.
  const again = read(calendarFile({ id: 'cal_x1', name: 'x', events, now: NOW + 3_600_000 })).events
  assert.deepEqual(again.map(event => event.UID), got.map(event => event.UID))
  assert.ok(Number(again[0].SEQUENCE) > Number(got[0].SEQUENCE))
  assert.notEqual(read(calendarFile({ id: 'cal_other', name: 'x', events, now: NOW })).events[0].UID, got[0].UID, 'another learner\'s are others')
  assert.deepEqual(read(calendarFile({ id: 'cal_x1', name: 'x', events: [], now: NOW })).events, [])
})

test('the time of day stays the same when the clocks change', context => {
  const zone = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    if (new Date(Date.UTC(2027, 6, 1)).getTimezoneOffset() !== 240) return context.skip('TZ says nothing here')
    // Clocks go forward on March 14, 2027.
    const days = ['2027-03-12', '2027-03-15'].map(day => ({ day, items: [lesson('x')] }))
    const { events } = read(calendarFile({ id: 'cal_x', name: 'x', events: calendarEvents({ days, today: '2027-03-12', time: '19:30', weeks: 4, now: 0 }).map(event => ({ ...event, title: 'x' })), now: 0 }))
    assert.deepEqual(events.map(event => event.DTSTART), ['20270313T003000Z', '20270315T233000Z'])
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})

test('whether the plan has moved since: lessons, mock papers and exams count, reviews do not', () => {
  const made = { at: new Date(NOW).toISOString(), day: TODAY, time: '19:30', weeks: 4, marks: calendarMarks({ days: DAYS, today: TODAY, weeks: 4 }) }
  assert.deepEqual(Object.keys(made.marks), [TODAY, '2026-12-31', '2027-01-04', '2027-01-26', '2027-02-07'], 'a day of reviews alone has none')
  const state = (days, today = TODAY) => calendarState(made, { days, today })
  assert.deepEqual(state(DAYS), { at: made.at, time: '19:30', weeks: 4, changed: 0, over: false })
  const with_ = (day, change) => DAYS.map(entry => (entry.day === day ? { day, items: change(entry.items) } : entry))
  const count = days => state(days).changed
  assert.equal(count(with_('2027-01-04', items => [...items, review('new'), review('other')])), 0)
  assert.equal(count(with_('2027-01-04', items => [lesson('other'), ...items])), 1)
  const two = [{ day: '2027-01-04', items: [lesson('a'), lesson('b')] }]
  assert.equal(calendarState({ ...made, marks: calendarMarks({ days: two, today: TODAY, weeks: 4 }) }, { days: [{ ...two[0], items: [...two[0].items].reverse() }], today: TODAY }).changed, 0, 'the order within a day says nothing')
  assert.equal(count(with_(TODAY, () => [])), 0, 'today is being done')
  assert.equal(count(DAYS.filter(entry => entry.day !== '2027-01-04')), 1)
  assert.equal(count([...DAYS, { day: '2027-01-06', items: [lesson('l9')] }]), 1)
  // Later than the file reaches only what it says there counts.
  assert.equal(count(with_('2027-01-26', items => items.filter(item => item.kind === 'mock'))), 0)
  assert.equal(count(with_('2027-01-26', items => items.filter(item => item.kind !== 'mock'))), 1)
  assert.equal(count(DAYS.map(entry => (entry.day === '2027-02-07' ? { ...entry, day: '2027-02-08' } : entry))), 2, 'the exam has another day')
  // Days gone by do not count, however they went.
  assert.equal(state([{ day: '2027-01-05', items: [] }, ...DAYS.slice(4)], '2027-01-04').changed, 0)
  assert.deepEqual([state(DAYS, '2027-01-25').over, state(DAYS, '2027-01-26').over], [false, true])
  assert.equal(calendarState(null, { days: DAYS, today: TODAY }), null)
  assert.equal(calendarState({ at: 'x' }, { days: DAYS, today: TODAY }), null)
  const whole = { ...made, weeks: 0, marks: calendarMarks({ days: DAYS, today: TODAY, weeks: 0 }) }
  assert.deepEqual([calendarState(whole, { days: DAYS, today: '2028-01-01' }).over, calendarState(whole, { days: with_('2027-02-07', () => [exam]), today: TODAY }).changed], [false, 1])
})

// ── in the learner's words ─────────────────────────────────────────────────

const planOf = (days, today = days[0]?.items ?? []) => ({ plan: { start: TODAY, days }, today, calendarFile: null })

test('an event says what to learn, for how long, and lists all of it', () => {
  const days = [
    { day: TODAY, items: [lesson('l1', '电场强度 $E=\\frac{F}{q}$'), lesson('l2', '第二讲'), review('库仑定律'), review('电荷', { examId: 'exm_a' })] },
    { day: '2026-12-30', items: [lesson('l3', '第三讲')] },
    { day: '2026-12-31', items: [mock(1), review('电势')] },
    { day: '2027-02-07', items: [exam] },
  ]
  const courses = new Map([['crs_a', '静电场']])
  const events = words => read(planCalendarFile(words, { id: 'cal_x', plan: planOf(days), time: '19:30', weeks: 4, courses, now: NOW })).events
  const [first, second, paper, reviews, last] = events(t)
  assert.equal(first.SUMMARY, '学《电场强度 E=F/q》等 2 讲，考前复习 1 个知识点，复习 1 个知识点（60 分钟）')
  assert.equal(first.DESCRIPTION, '1. 静电场 · 电场强度 E=F/q（25 分钟）\n2. 静电场 · 第二讲（25 分钟）\n3. 静电场 · 复习：库仑定律（5 分钟）\n4. 静电场 · 考前复习：电荷（5 分钟）\n\n来自开窍的学习计划。计划会随学习进度变，变了以后可以重新导出。')
  assert.equal(second.SUMMARY, '学《第三讲》（25 分钟）')
  assert.equal(paper.SUMMARY, '做模拟卷 1：期末（90 分钟）')
  assert.ok(paper.DESCRIPTION.startsWith('静电场\n\n'))
  assert.equal(reviews.SUMMARY, '复习 1 个知识点（5 分钟）')
  assert.deepEqual([last.SUMMARY, last.DESCRIPTION], ['考试：期末', '静电场'])
  assert.equal(events(tEn)[0].SUMMARY, 'Learn “电场强度 E=F/q” and 1 more, exam review: 1, review: 1 (60 min)')
  assert.equal(eventsText(t, planEvents(planOf(days), { time: '19:30', weeks: 4, now: NOW })), '3 天的学习、1 套模拟卷、1 场考试')
  assert.equal(eventsText(t, []), '')
})

test('today has what the page still lists for it', () => {
  const days = [{ day: '2026-12-30', items: [lesson('l1')] }]
  const listed = [{ ...lesson('l0'), checked: 'auto' }, { ...lesson('l1'), checked: false }, { ...exam, checked: false }]
  const events = planEvents(planOf(days, listed), { time: '19:30', weeks: 4, now: NOW })
  assert.deepEqual(events.map(event => [event.kind, event.day, event.items?.map(item => item.refId)]), [['exam', TODAY, undefined], ['study', TODAY, ['l1']], ['study', '2026-12-30', ['l1']]])
  assert.equal(planEvents(planOf(days, [listed[0]]), { time: '19:30', weeks: 4, now: NOW }).length, 1, 'all of it is done')
})

test('the line beside the button', () => {
  const state = { at: new Date(at('2026-12-20', 12)).toISOString(), changed: 0, over: false }
  assert.equal(calendarLine(t, null), null)
  assert.equal(calendarLine(t, state, NOW), '12 月 20 日导出过，之后安排没有变。')
  assert.equal(calendarLine(t, { ...state, changed: 3 }, NOW), '12 月 20 日导出过，之后有 3 天的安排变了。重新导出，日历里的才会更新。')
  assert.equal(calendarLine(t, { ...state, changed: 3, over: true }, NOW), '上次导出的计划已经过完了，可以再导出一次。')
  assert.equal(calendarLine(tEn, state, NOW), 'Last exported: 12/20. The plan has not changed since.')
})

// ── on the host ────────────────────────────────────────────────────────────

test('the plan remembers its last file, and that it has moved since', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aha-calendar-'))
  const jobs = createJobs()
  try {
    const clock = { at: NOW }
    const now = () => new Date(clock.at)
    const store = createStore({ root: join(root, 'aha-tutor') })
    const mistakes = createMistakes({ store })
    const courses = createCourses({ store, llm: {}, jobs, mistakes, now })
    const learner = createLearner({ store, llm: {}, mistakes, now })
    const { id: courseId } = await courses.importPack({ json: await readFile(new URL('../samples/bayes-thinking.aha-course.json', import.meta.url), 'utf8') })
    const lessons = flattenLessons(await courses.readCourse(courseId)).map(({ lesson: entry }) => entry.id)
    await learner.savePlanSettings({ weeklyMinutes: 120, studyDays: [0, 1, 2, 3, 4, 5, 6] })
    await learner.addExam({ title: '期末', day: '2027-03-01', courseId })
    assert.equal((await learner.plan({ today: TODAY })).calendarFile, null)

    for (const bad of [{ time: '25:00', weeks: 4 }, { time: '19:30', weeks: 3 }, { time: '19:30' }, { weeks: 4 }, { time: '19:30', weeks: '4' }]) await assert.rejects(learner.calendarExport({ today: TODAY, ...bad }), error => error.code === 'invalid', JSON.stringify(bad))
    assert.equal((await learner.plan({ today: TODAY })).calendarFile, null, 'nothing is noted of them')

    const made = await learner.calendarExport({ today: TODAY, time: '07:15', weeks: 0 })
    assert.match(made.id, /^cal_[a-z0-9]+$/u)
    assert.deepEqual(made.plan.calendarFile, { at: now().toISOString(), time: '07:15', weeks: 0, changed: 0, over: false })
    assert.deepEqual((await learner.plan({ today: TODAY })).calendarFile, made.plan.calendarFile)
    const text = planCalendarFile(t, { ...made, time: '19:30', weeks: 0, courses: new Map([[courseId, '贝叶斯']]), now: NOW })
    const { events } = read(text)
    assert.equal(events.filter(event => event.SUMMARY.startsWith('学')).length, made.plan.plan.days.filter(entry => entry.items.some(item => item.kind === 'lesson')).length)
    assert.equal(events.at(-1).SUMMARY, '考试：期末')

    // Today's lesson done on its day changes nothing; one more moves the rest.
    const progress = done => store.updateJson(store.paths.progress(courseId), null, value => ({ ...(value ?? { concepts: {}, reviews: {}, events: [] }), lessons: Object.fromEntries(done.map(id => [id, { status: 'done', completedAt: now().toISOString() }])) }))
    const planned = made.plan.plan.days[0].items.filter(item => item.kind === 'lesson').map(item => item.refId)
    assert.deepEqual(planned, lessons.slice(0, planned.length))
    await progress(planned)
    assert.equal((await learner.plan({ today: TODAY })).calendarFile.changed, 0)
    await progress(lessons.slice(0, planned.length + 1))
    const moved = (await learner.plan({ today: TODAY })).calendarFile.changed
    assert.ok(moved > 0, `${moved} days`)
    // Exported again, the same calendar is known by the same name.
    clock.at += 60_000
    const again = await learner.calendarExport({ today: TODAY, time: '20:00', weeks: 2 })
    assert.deepEqual([again.id, again.plan.calendarFile.changed, again.plan.calendarFile.time], [made.id, 0, '20:00'])
    assert.equal((await learner.plan({ today: '2027-01-12' })).calendarFile.over, true)
    // The rest of the plan's file is as it was.
    const file = await store.readJson(store.paths.plan(), null)
    assert.deepEqual([file.exams.length, file.settings.weeklyMinutes], [1, 120])
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('the route hands over the time and the reach', async () => {
  const seen = []
  const routes = createRoutes({ learner: { calendarExport: request => { seen.push(request); return {} } } })
  await routes['plan/calendar-export']({ today: TODAY, time: '19:30', weeks: 4, marks: 'x' })
  assert.deepEqual(seen, [{ today: TODAY, time: '19:30', weeks: 4 }])
})
