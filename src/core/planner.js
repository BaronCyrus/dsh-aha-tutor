// Study planning: lay out the remaining lessons of every active course over
// the learner's study days, keep a slice of each day for due reviews, bring
// reviews forward before an exam, and say whether each course's deadline is
// still reachable at the current pace.
// Pure functions over plain data; dates are local calendar days (YYYY-MM-DD).

const DAY_MS = 24 * 60 * 60 * 1000
const HORIZON_DAYS = 400
const REVIEW_SHARE = 0.3
// On the days of a round before an exam, reviews may take half of the day.
const EXAM_SHARE = 0.5
export const REVIEW_MINUTES = 5
// A round starts a week before its exam, or up to two weeks before it when
// the last week cannot hold every concept.
export const ROUND_DAYS = 7
export const ROUND_EARLIEST = 14
// The study time a week the plan page offers, in minutes.
export const WEEKLY_CHOICES = Object.freeze([60, 120, 180, 240, 300, 420, 600, 900])
// One a course is given, within reason; null for none.
export function weeklyPace(value) {
  const number = Math.round(Number(value))
  return Number.isFinite(number) && number > 0 ? Math.min(3000, Math.max(30, number)) : null
}

export function toDay(date) {
  const value = date instanceof Date ? date : new Date(date)
  const y = value.getFullYear()
  const m = String(value.getMonth() + 1).padStart(2, '0')
  const d = String(value.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseDay(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(day))
  if (!match) throw new TypeError(`invalid day "${day}"`)
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

export function addDays(day, count) {
  const date = parseDay(day)
  date.setDate(date.getDate() + count)
  return toDay(date)
}

export function daysBetween(fromDay, toDayValue) {
  return Math.round((parseDay(toDayValue) - parseDay(fromDay)) / DAY_MS)
}

function normalizeSettings(settings = {}) {
  const studyDays = Array.isArray(settings.studyDays) && settings.studyDays.length
    ? [...new Set(settings.studyDays.map(Number).filter(day => day >= 0 && day <= 6))]
    : [1, 2, 3, 4, 5, 6, 0]
  const weeklyMinutes = clampNumber(settings.weeklyMinutes, 30, 6000, 300)
  const dailyMinutes = Math.max(15, Math.round(weeklyMinutes / studyDays.length))
  return { studyDays, weeklyMinutes, dailyMinutes }
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

// How many reviews for exams a day holds: up to half of a study day, in
// what mock papers and the time already studied leave of it.
function examSlots({ dailyMinutes, studyDays }, day, { mocks = 0, spent = 0, reviewed = 0 } = {}) {
  if (!studyDays.includes(parseDay(day).getDay())) return 0
  return Math.max(0, Math.floor(Math.min(dailyMinutes - mocks - spent, Math.round(dailyMinutes * EXAM_SHARE) - reviewed) / REVIEW_MINUTES))
}

const mockMinutes = mock => clampNumber(mock.minutes, 10, 300, 90)
const minutesOn = (mocks, day) => mocks.filter(mock => mock.day === day).reduce((sum, mock) => sum + mockMinutes(mock), 0)

// The day each exam's round starts: exams: [{ id, day, total }], total being
// all of its concepts, reviewed or not, so that the day stays put while the
// round goes on. The days before the exams are filled from the last one
// back, exams that share a day taking turns.
export function roundStarts({ exams, mocks = [], settings }) {
  const pace = normalizeSettings(settings)
  const left = new Map(exams.map(exam => [exam.id, exam.total]))
  const starts = new Map(exams.map(exam => [exam.id, addDays(exam.day, -ROUND_DAYS)]))
  if (!exams.length) return starts
  const examDays = exams.map(exam => exam.day).sort()
  const first = addDays(examDays[0], -ROUND_EARLIEST)
  for (let day = addDays(examDays.at(-1), -1); day >= first; day = addDays(day, -1)) {
    const open = exams.filter(exam => day < exam.day && day >= addDays(exam.day, -ROUND_EARLIEST))
    let slots = open.length ? examSlots(pace, day, { mocks: minutesOn(mocks, day) }) : 0
    while (slots > 0 && open.some(exam => left.get(exam.id) > 0)) {
      for (const exam of open) {
        if (!slots || !left.get(exam.id)) continue
        left.set(exam.id, left.get(exam.id) - 1)
        slots -= 1
        if (day < starts.get(exam.id)) starts.set(exam.id, day)
      }
    }
  }
  return starts
}

// What a round asks first on a day: the concepts whose own review is due,
// then those due only after the exam, the weakest first; one that is due
// later in the round waits for its day when there is time.
const byNeed = (day, examDay) => {
  const turn = item => (item.dueDay && item.dueDay <= day ? 0 : item.dueDay && item.dueDay < examDay ? 2 : 1)
  return (a, b) => turn(a) - turn(b) || (turn(a) === 1 ? 0 : a.dueDay.localeCompare(b.dueDay)) || a.rank - b.rank
}
export const inOrder = (items, day, examDay) => [...items].sort(byNeed(day, examDay))

// The reviews a day takes out of the rounds. Each round keeps an even pace up
// to its exam, or takes the concepts that are due when there are more of
// them; a day takes more than that when the days after it could not hold the
// rest. When not everything fits, the exams get a like part of their
// concepts reviewed instead of the nearest one taking all the time.
function takeExamReviews(rounds, day, slotsOn, today) {
  const near = rounds.filter(round => round.items.length && day < round.day && addDays(round.day, -ROUND_EARLIEST) <= day)
  const open = near.filter(round => round.start <= day)
  let free = open.length ? slotsOn(day) : 0
  if (!free) return []
  // Days are counted from this one (0); before[n]: the slots of the days
  // before day n. first, last: the days a round can use, last being its exam.
  const slots = Array.from({ length: ROUND_EARLIEST }, (_, offset) => slotsOn(addDays(day, offset)))
  const before = slots.reduce((sums, count) => [...sums, sums.at(-1) + count], [0])
  const first = new Map(near.map(round => [round, Math.max(0, daysBetween(day, round.start))]))
  const last = new Map(near.map(round => [round, daysBetween(day, round.day)]))
  // Whether so many reviews of each round fit from day `from` on, with
  // `used` slots of this day gone: the rounds that lie within a stretch of
  // days must not want more than it holds.
  const fits = (count, { from = 0, used = 0 } = {}) => near.every(one => near.every(other => {
    const [start, end] = [Math.max(from, first.get(one)), last.get(other)]
    const wanted = near.reduce((sum, round) => (Math.max(from, first.get(round)) >= start && last.get(round) <= end ? sum + count(round) : sum), 0)
    return !wanted || wanted <= (end > start ? before[end] - before[start] : 0) - (start === 0 ? used : 0)
  }))

  // What each round gets before its exam: all of it, or else one more at a
  // time for the exam with the smallest part reviewed so far.
  const share = new Map(near.map(round => [round, round.items.length]))
  if (!fits(round => share.get(round))) {
    for (const round of near) share.set(round, 0)
    const part = round => (round.total - round.items.length + share.get(round)) / round.total
    let growing = [...near]
    while (growing.length) {
      const next = growing.reduce((least, round) => (part(round) < part(least) ? round : least))
      share.set(next, share.get(next) + 1)
      const room = fits(round => share.get(round))
      if (!room) share.set(next, share.get(next) - 1)
      if (!room || share.get(next) === next.items.length) growing = growing.filter(round => round !== next)
    }
  }

  const pace = new Map(open.map(round => {
    const done = day === today ? round.doneToday ?? 0 : 0
    const days = slots.slice(0, last.get(round)).filter(Boolean).length
    const due = round.items.filter(item => item.dueDay && item.dueDay <= day).length
    return [round, Math.min(share.get(round), Math.max(due, Math.ceil((share.get(round) + done) / days) - done))]
  }))
  const count = new Map(near.map(round => [round, 0]))
  const rest = round => share.get(round) - count.get(round)
  for (let used = 0; free > 0; used += 1, free -= 1) {
    // More than the pace only when tomorrow would be too late.
    const goal = fits(rest, { from: 1 }) ? pace : share
    const next = open.filter(round => count.get(round) < goal.get(round))
      .sort((a, b) => count.get(a) / pace.get(a) - count.get(b) / pace.get(b) || a.day.localeCompare(b.day))
      .find(round => fits(other => rest(other) - (other === round ? 1 : 0), { used: used + 1 }))
    if (!next) break
    count.set(next, count.get(next) + 1)
  }

  const taken = []
  for (const round of open) {
    for (const item of inOrder(round.items, day, round.day).slice(0, count.get(round))) {
      taken.push({ ...item, examId: round.examId })
      // Reviewed once, it is reviewed for every round that has started.
      for (const other of open) other.items = other.items.filter(entry => entry.id !== item.id)
    }
  }
  return taken
}

// courses: [{ id, title, deadline?, priority?, lessons: [{ id, title, minutes, done }] }]
// reviews: [{ id, courseId?, concept?, title, courseTitle?, courseEmoji?,
//          dueDay, minutes }]
// exams:   [{ id, title, day, courseId? }]
// mocks:   [{ id, examId, title, day, minutes, courseId? }] (see core/exam.js
//          mockSlots): kept on their day before anything else
// rounds:  [{ examId, courseId, title, day, start, total, doneToday, items:
//          [{ id, courseId, title, courseTitle?, courseEmoji?, dueDay?, rank }]
//          }]: the reviews before each exam that are still to do (see
//          core/exam-round.js), brought forward from start on. The ones
//          that do not fit keep their own review day. concepts?: the ids of
//          all it asks, done or not. Another course may have one of them too
//          (leftToOthers in upgrade.js): its review waits there until the day
//          of the exam.
// spentToday: minutes already studied today, which today's list leaves out;
//          reviewedToday: how many of them were reviews.
export function buildPlan({ today, settings, courses = [], reviews = [], exams = [], mocks = [], rounds = [], spentToday = 0, reviewedToday = 0 }) {
  const start = today ?? toDay(new Date())
  const { studyDays, weeklyMinutes, dailyMinutes } = normalizeSettings(settings)

  const queues = courses
    .map(course => ({
      id: course.id,
      title: course.title,
      emoji: course.emoji || '',
      deadline: course.deadline || null,
      priority: Number(course.priority) || 0,
      remaining: (course.lessons || []).filter(lesson => !lesson.done).map(lesson => ({
        id: lesson.id,
        title: lesson.title,
        minutes: clampNumber(lesson.minutes, 5, 240, 20),
      })),
      finishDay: null,
    }))
    .filter(queue => queue.remaining.length > 0)

  const pendingReviews = [...reviews]
    .map(item => ({ ...item, minutes: clampNumber(item.minutes, 2, 60, 5), dueDay: item.dueDay || start }))
    .sort((a, b) => a.dueDay.localeCompare(b.dueDay))
  const examRounds = rounds.map(round => ({ ...round, items: round.items.map(item => ({ ...item })) })).sort((a, b) => a.day.localeCompare(b.day))
  const studied = Math.max(0, Number(spentToday) || 0)
  const reviewed = Math.max(0, Number(reviewedToday) || 0)
  const slots = new Map()
  const slotsOn = day => {
    if (!slots.has(day)) slots.set(day, examSlots({ dailyMinutes, studyDays }, day, { mocks: minutesOn(mocks, day), ...(day === start ? { spent: studied, reviewed } : {}) }))
    return slots.get(day)
  }

  const days = []
  let rotation = 0
  for (let offset = 0; offset < HORIZON_DAYS; offset += 1) {
    const day = addDays(start, offset)
    const weekday = parseDay(day).getDay()
    const examsToday = exams.filter(exam => exam.day === day)
    const items = examsToday.map(exam => ({ kind: 'exam', refId: exam.id, courseId: exam.courseId ?? null, title: exam.title, minutes: 0 }))
    // A mock paper takes its time out of the day it is set for.
    const mocksToday = mocks.filter(mock => mock.day === day).map(mock => ({ kind: 'mock', refId: mock.id, examId: mock.examId, courseId: mock.courseId ?? null, title: mock.title, n: mock.n, minutes: mockMinutes(mock) }))
    items.push(...mocksToday)

    if (studyDays.includes(weekday)) {
      const spent = (offset === 0 ? studied : 0) + mocksToday.reduce((sum, mock) => sum + mock.minutes, 0)
      let budget = dailyMinutes - spent
      const share = examRounds.some(round => round.items.length && round.start <= day && day < round.day) ? EXAM_SHARE : REVIEW_SHARE
      const reviewBudget = Math.min(Math.max(0, budget), Math.round(dailyMinutes * share) - (offset === 0 ? reviewed : 0))
      let reviewUsed = 0
      const add = (review, minutes) => {
        reviewUsed += minutes
        items.push({ kind: 'review', refId: review.id, courseId: review.courseId ?? null, ...(review.examId ? { examId: review.examId } : {}), title: review.title, courseTitle: review.courseTitle ?? '', courseEmoji: review.courseEmoji ?? '', minutes })
        // Its next day is not known yet, for a round that starts later.
        for (const round of examRounds) for (const item of round.items) if (item.id === review.id) item.dueDay = null
      }
      for (const review of takeExamReviews(examRounds, day, slotsOn, start)) {
        add(review, REVIEW_MINUTES)
        const own = pendingReviews.findIndex(item => item.id === review.id)
        if (own >= 0) pendingReviews.splice(own, 1)
      }
      // A concept a round still has to review waits for its turn there, and one
      // the round of another course asks waits until that exam, whether it came
      // due in those days or was carried over into them.
      const open = examRounds.filter(round => round.start <= day && day < round.day)
      const waiting = new Set(open.flatMap(round => round.items.map(item => item.id)))
      const elsewhere = review => open.some(round => round.courseId !== review.courseId && round.concepts?.includes(review.concept))
      for (let next = 0; next < pendingReviews.length && pendingReviews[next].dueDay <= day;) {
        const review = pendingReviews[next]
        if (waiting.has(review.id) || elsewhere(review)) {
          next += 1
          continue
        }
        if (reviewUsed + review.minutes > reviewBudget) break
        pendingReviews.splice(next, 1)
        add(review, review.minutes)
      }
      budget -= reviewUsed

      const ordered = orderQueues(queues, day, rotation)
      rotation += 1
      let placed = true
      while (budget > 0 && placed) {
        placed = false
        for (const queue of ordered) {
          const lesson = queue.remaining[0]
          if (!lesson) continue
          const dayIsEmpty = !spent && !items.some(item => item.kind === 'lesson')
          if (lesson.minutes <= budget || dayIsEmpty) {
            queue.remaining.shift()
            budget -= lesson.minutes
            items.push({ kind: 'lesson', refId: lesson.id, courseId: queue.id, title: lesson.title, courseTitle: queue.title, courseEmoji: queue.emoji, minutes: lesson.minutes })
            if (queue.remaining.length === 0) queue.finishDay = day
            placed = true
            break
          }
        }
      }
    }

    if (items.length) days.push({ day, items, minutes: items.reduce((sum, item) => sum + item.minutes, 0) })
    const lessonsLeft = queues.some(queue => queue.remaining.length)
    if (!lessonsLeft && !pendingReviews.length && !exams.some(exam => exam.day > day) && !mocks.some(mock => mock.day > day)) break
  }

  const warnings = []
  const courseSummaries = queues.map(queue => {
    const summary = { courseId: queue.id, finishDay: queue.finishDay, deadline: queue.deadline, onTrack: true }
    if (queue.remaining.length) {
      summary.onTrack = false
      warnings.push({ kind: 'beyond-horizon', courseId: queue.id })
    } else if (queue.deadline && queue.finishDay && queue.finishDay > queue.deadline) {
      summary.onTrack = false
      summary.neededWeeklyMinutes = neededWeeklyMinutes(courses.find(course => course.id === queue.id), start, queue.deadline, studyDays)
      warnings.push({ kind: 'deadline-at-risk', courseId: queue.id, finishDay: queue.finishDay, deadline: queue.deadline, neededWeeklyMinutes: summary.neededWeeklyMinutes })
    }
    return summary
  })

  // What a round could not place before its exam. fits: how many of its
  // concepts will have been reviewed by then.
  for (const round of examRounds) {
    if (round.items.length) warnings.push({ kind: 'exam-reviews-short', examId: round.examId, courseId: round.courseId ?? null, title: round.title, day: round.day, fits: round.total - round.items.length, total: round.total })
  }

  return { start, weeklyMinutes, dailyMinutes, studyDays, days, courses: courseSummaries, warnings }
}

// Deadlines first, then explicit priority, then fair rotation.
function orderQueues(queues, day, rotation) {
  const active = queues.filter(queue => queue.remaining.length)
  if (!active.length) return []
  const rotated = active.map((queue, index) => ({ queue, turn: (index - rotation + active.length * 1000) % active.length }))
  return rotated
    .sort((a, b) => {
      const da = a.queue.deadline ?? '9999-12-31'
      const db = b.queue.deadline ?? '9999-12-31'
      if (da !== db) return da.localeCompare(db)
      if (a.queue.priority !== b.queue.priority) return b.queue.priority - a.queue.priority
      return a.turn - b.turn
    })
    .map(entry => entry.queue)
}

function neededWeeklyMinutes(course, start, deadline, studyDays) {
  const remaining = (course?.lessons || []).filter(lesson => !lesson.done).reduce((sum, lesson) => sum + clampNumber(lesson.minutes, 5, 240, 20), 0)
  const span = Math.max(1, daysBetween(start, deadline) + 1)
  let studyDayCount = 0
  for (let offset = 0; offset < span; offset += 1) {
    if (studyDays.includes(parseDay(addDays(start, offset)).getDay())) studyDayCount += 1
  }
  if (!studyDayCount) return null
  const perDay = remaining / studyDayCount / (1 - REVIEW_SHARE)
  return Math.ceil((perDay * studyDays.length) / 10) * 10
}

export function todayItems(plan, day) {
  return plan?.days?.find(entry => entry.day === day)?.items ?? []
}

const itemKey = item => `${item.kind}:${item.refId}`

// Today's planned items join what was already planned today (a lesson done
// this morning stays on the list, ticked).
export function mergeAgenda(saved = [], planned = []) {
  const seen = new Set(saved.map(itemKey))
  return [...saved, ...planned.filter(item => !seen.has(itemKey(item)))]
}

// The calendar the plan page shows: past days as they were planned and what
// came of them, today's list, and the plan ahead.
//   agenda:  { [day]: items } as planned on each day
//   done:    { lessons: Map(refId → { day, item }),
//              reviews: Map(refId → Set of the days it was reviewed on),
//              mocks: Map(refId → { day, item }) (a mock paper handed in) }
//   checks:  [{ refId, day, item }] ticked by hand
// Each item gets checked: 'auto' | 'manual' | false (future days and exams
// are never ticked). A lesson finished on a day it was not planned for still
// shows on that day; a review counts only where it was planned or ticked.
export function planCalendar({ today, agenda = {}, plan, done = {}, checks = [], ahead = 120 }) {
  const lessonsDone = done.lessons ?? new Map()
  const reviewsDone = done.reviews ?? new Map()
  const mocksDone = done.mocks ?? new Map()
  const last = addDays(today, ahead)
  const days = new Map()
  const put = (day, item) => {
    const list = days.get(day) ?? []
    if (!list.some(entry => itemKey(entry) === itemKey(item))) list.push(item)
    days.set(day, list)
  }
  for (const [day, items] of Object.entries(agenda)) if (day <= today) for (const item of items) put(day, item)
  for (const entry of plan?.days ?? []) if (entry.day >= today && entry.day <= last) for (const item of entry.items) put(entry.day, item)
  for (const { day, item } of lessonsDone.values()) if (day <= today) put(day, item)
  for (const { day, item } of mocksDone.values()) if (day <= today) put(day, item)
  for (const check of checks) if (check.day <= today && check.item) put(check.day, check.item)
  const status = (item, day) => {
    if (day > today || item.kind === 'exam') return false
    if (checks.some(check => check.refId === item.refId && check.day === day)) return 'manual'
    if (item.kind === 'lesson' && lessonsDone.get(item.refId)?.day === day) return 'auto'
    if (item.kind === 'review' && reviewsDone.get(item.refId)?.has(day)) return 'auto'
    if (item.kind === 'mock' && mocksDone.get(item.refId)?.day === day) return 'auto'
    return false
  }
  const out = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, items]) => ({ day, items: items.map(item => ({ ...item, checked: status(item, day) })) }))
  return { today: out.find(entry => entry.day === today)?.items ?? [], days: out }
}
