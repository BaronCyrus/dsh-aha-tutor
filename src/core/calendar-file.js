// The study plan for a calendar app: which events it becomes, the .ics file
// they are written into (RFC 5545), and whether the plan has moved since the
// file was made. The plan says on which day and for how many minutes, never
// at what time, so the time the day's study starts is chosen for the file.

import { addDays, parseDay } from './planner.js'

// How far ahead a file may reach, in weeks (0: the whole plan), and what is
// offered first.
export const CALENDAR_WEEKS = Object.freeze([1, 2, 4, 0])
export const CALENDAR_DEFAULTS = Object.freeze({ time: '19:30', weeks: 4 })

// An event shorter than this cannot be read in a calendar.
const SHORTEST = 10

export const isClock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(String(value ?? ''))

// The day after the last one a file holds; null for the whole plan.
export const calendarEnd = (today, weeks) => (weeks ? addDays(today, weeks * 7) : null)

const minutesOf = items => items.reduce((sum, item) => sum + (Number(item.minutes) || 0), 0)

// days: the plan from today on, [{ day, items }] (see planner.js buildPlan),
// today's without what is done already. → the events, in order:
//   { kind: 'exam', key, day, item }                      all day long
//   { kind: 'mock', key, day, start, end, item }          in ms
//   { kind: 'study', key, day, start, end, minutes, items }
// A day's lessons and reviews are one event; a mock paper is one of its own
// before it. Exams and mock papers come however far ahead they are. What
// should have started by now is left out.
export function calendarEvents({ days, today, time, weeks, now = Date.now() }) {
  const end = calendarEnd(today, weeks)
  const [hour, minute] = time.split(':').map(Number)
  const events = []
  for (const { day, items } of days) {
    if (day < today) continue
    for (const item of items) if (item.kind === 'exam') events.push({ kind: 'exam', key: item.refId, day, item })
    const start = parseDay(day)
    start.setHours(hour, minute)
    let from = start.getTime()
    const add = (event, minutes) => {
      const until = from + Math.max(SHORTEST, minutes) * 60_000
      if (from >= now) events.push({ ...event, day, start: from, end: until })
      from = until
    }
    for (const item of items) if (item.kind === 'mock') add({ kind: 'mock', key: item.refId, item }, Number(item.minutes) || 0)
    const study = items.filter(item => item.kind === 'lesson' || item.kind === 'review')
    if (study.length && (!end || day < end)) add({ kind: 'study', key: day, minutes: minutesOf(study), items: study }, minutesOf(study))
  }
  return events
}

// ── has the plan moved since? ──────────────────────────────────────────────

// What a day's events say that a learner would miss: which lessons, mock
// papers and exams it has. How many reviews a day holds changes with every
// lesson, so that alone does not count.
const markOf = (day, items, end) => items
  .filter(item => item.kind === 'exam' || item.kind === 'mock' || (item.kind === 'lesson' && (!end || day < end)))
  .map(item => `${item.kind === 'lesson' ? '' : `${item.kind}:`}${item.refId}`)
  .sort()
  .join(' ')

// { [day]: mark } of the days a file made today says something about.
export function calendarMarks({ days, today, weeks }) {
  const end = calendarEnd(today, weeks)
  return Object.fromEntries(days.filter(({ day }) => day >= today).map(({ day, items }) => [day, markOf(day, items, end)]).filter(([, mark]) => mark))
}

// Where the last file stands: made: { at, day, time, weeks, marks }.
// changed: on how many of the days after today the plan says something
// else now. over: the days it was made for have passed.
export function calendarState(made, { days, today }) {
  if (!made?.marks) return null
  const end = calendarEnd(made.day, made.weeks)
  const now = Object.fromEntries(days.map(({ day, items }) => [day, markOf(day, items, end)]))
  const all = new Set([...Object.keys(made.marks), ...Object.keys(now)])
  const changed = [...all].filter(day => day > today && (made.marks[day] ?? '') !== (now[day] ?? '')).length
  return { at: made.at, time: made.time, weeks: made.weeks, changed, over: Boolean(end) && end <= today }
}

// ── the file ───────────────────────────────────────────────────────────────

const pad = value => String(value).padStart(2, '0')
const dateOnly = day => day.replaceAll('-', '')
// A moment in UTC, which every calendar shows in its own time.
const moment = ms => {
  const at = new Date(ms)
  return `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`
}

const escape = value => String(value ?? '').replace(/\r\n?/gu, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/gu, ' ').replace(/[\\;,]/gu, '\\$&').replace(/\n/gu, '\\n')

// A line holds 75 bytes at most; what is over goes on the next ones, which
// begin with a space. A character is never cut.
function fold(line) {
  const encoder = new TextEncoder()
  let out = ''
  let used = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    if (used + size > 75) {
      out += '\r\n '
      used = 1
    }
    out += char
    used += size
  }
  return out
}

// id: what the learner's calendar file is known by, so that the same day has
// the same event in a later file and a calendar can replace it.
// events: calendarEvents(…), each with its title and notes added. One with
// a time rings when it starts.
export function calendarFile({ id, name, events, now = Date.now() }) {
  const stamp = moment(now)
  // Grows with every file, which tells a calendar which one is newer.
  const sequence = Math.max(0, Math.floor((now - Date.UTC(2026, 0, 1)) / 60_000))
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//dsh-aha-tutor//Study plan//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `NAME:${escape(name)}`, `X-WR-CALNAME:${escape(name)}`,
  ]
  for (const event of events) {
    lines.push('BEGIN:VEVENT', `UID:${event.kind}-${event.key.replace(/[^a-z0-9_-]/giu, '-')}.${id}@dsh-aha-tutor`, `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`, `SEQUENCE:${sequence}`)
    if (event.kind === 'exam') lines.push(`DTSTART;VALUE=DATE:${dateOnly(event.day)}`, `DTEND;VALUE=DATE:${dateOnly(addDays(event.day, 1))}`, 'TRANSP:TRANSPARENT')
    else lines.push(`DTSTART:${moment(event.start)}`, `DTEND:${moment(event.end)}`)
    lines.push(`SUMMARY:${escape(event.title)}`)
    if (event.notes) lines.push(`DESCRIPTION:${escape(event.notes)}`)
    if (event.kind !== 'exam') lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(event.title)}`, 'TRIGGER:PT0S', 'END:VALARM')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}
