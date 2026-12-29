// The study plan as calendar events in the learner's language: what each
// says, and the file they go into (core/calendar-file.js). Framework-free so
// it can be tested without a browser; CalendarExport.jsx is the dialog.

import { calendarEvents, calendarFile } from '../core/calendar-file.js'
import { spokenText } from './board/inline.js'
import { dayName } from './practice.js'

// A calendar shows plain text, so formulas in a title read as characters.
const plain = value => spokenText(value).replace(/\s+/gu, ' ').trim()

// What a day of study is, short enough for a calendar: the first lesson by
// its name, the others and the reviews by their number.
function studyTitle(t, { items, minutes }) {
  const lessons = items.filter(item => item.kind === 'lesson')
  const early = items.filter(item => item.kind === 'review' && item.examId).length
  const reviews = items.length - lessons.length - early
  const what = [
    lessons.length ? t(lessons.length > 1 ? 'calLessons' : 'calLesson', { title: plain(lessons[0].title), count: lessons.length, more: lessons.length - 1 }) : '',
    early ? t('calExamReviews', { count: early }) : '',
    reviews ? t('calReviews', { count: reviews }) : '',
  ].filter(Boolean).join(t('clauseJoin'))
  return t('calStudy', { what, minutes })
}

function studyNotes(t, { items }) {
  const rows = items.map((item, index) => {
    const title = plain(item.title)
    const what = item.kind === 'lesson' ? title : t(item.examId ? 'calExamReview' : 'calReview', { title })
    return t('calItem', { n: index + 1, what: [plain(item.courseTitle), what].filter(Boolean).join(' · '), minutes: item.minutes })
  })
  return [...rows, '', t('calNote')].join('\n')
}

// courses: id → title, for the course an exam belongs to.
function worded(t, event, courses) {
  if (event.kind === 'study') return { ...event, title: studyTitle(t, event), notes: studyNotes(t, event) }
  const { item } = event
  const course = plain(courses.get(item.courseId) ?? '')
  if (event.kind === 'mock') return { ...event, title: t('calMock', { n: item.n ?? 1, title: plain(item.title), minutes: item.minutes }), notes: [course, t('calNote')].filter(Boolean).join('\n\n') }
  return { ...event, title: t('calExam', { title: plain(item.title) }), notes: course }
}

// plan: what plan/get returned. → the events a file made now would have.
// Today has what its list still holds: an item planned this morning stays
// there, wherever the plan would put it by now.
export function planEvents(plan, { time, weeks, now = Date.now() }) {
  const today = plan.plan.start
  const days = [{ day: today, items: plan.today.filter(item => !item.checked) }, ...plan.plan.days.filter(({ day }) => day > today)]
  return calendarEvents({ days, today, time, weeks, now })
}

export function planCalendarFile(t, { id, plan, time, weeks, courses = new Map(), now = Date.now() }) {
  return calendarFile({ id, name: t('calName'), events: planEvents(plan, { time, weeks, now }).map(event => worded(t, event, courses)), now })
}

// "21 days of study, 2 mock papers and 1 exam"; '' without any.
export function eventsText(t, events) {
  return [['study', 'calDays'], ['mock', 'calMocks'], ['exam', 'calExams']]
    .map(([kind, key]) => [events.filter(event => event.kind === kind).length, key])
    .filter(([count]) => count)
    .map(([count, key]) => t(key, { count }))
    .join(t('listJoin'))
}

// What the plan page says beside the button: when the last file was made,
// and whether it still holds. Null without one.
export function calendarLine(t, state, now = Date.now()) {
  if (!state) return null
  if (state.over) return t('calOver')
  const day = dayName(t, state.at, now)
  return state.changed ? t('calChanged', { day, count: state.changed }) : t('calSame', { day })
}
