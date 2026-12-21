// The learner across courses: a profile the tutor remembers (and the learner
// can edit or wipe), the study plan built from every active course, and the
// review queue fed by spaced repetition and the mistake books.
//
// The profile (see core/profile.js) has the learner's part, which every
// course uses, and what the tutor noted in each course, which only that
// course uses. The refresh after a lesson changes only the tutor's entries
// in that lesson's course, and the background and the style while the
// learner has not written their own; a tutor's entry the learner deleted is
// remembered, so it does not come back.

import { conceptIndex, findLesson, flattenLessons, text } from '../core/course-model.js'
import { itemKey } from '../core/evidence-log.js'
import { mockRef, mockSlots } from '../core/exam.js'
import { isId, newId } from '../core/ids.js'
import { masteryPercent } from '../core/mastery.js'
import { dueMistakes, itemSig, MISTAKE_ROUND, mistakeState } from '../core/mistakes.js'
import { addDays, buildPlan, mergeAgenda, planCalendar, toDay } from '../core/planner.js'
import { cleanProfile, COURSE_NOTES, emptyProfile, entryList, LIST_ITEMS, MY_NOTES, NOTE_CHARS, PROFILE_FIELDS, PROFILE_LISTS } from '../core/profile.js'
import { readProfile, readProgress } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { createMistakes } from './mistakes.js'
import { profilePrompt } from './prompts.js'

const PROFILE_REFRESH_MS = 10 * 60_000

const AGENDA_DAYS = 180
const MAX_CHECKS = 1000

// A plan item as stored with the agenda or a tick: only what the calendar
// shows, every field capped.
function agendaItem(raw) {
  const kind = ['lesson', 'review', 'mock'].includes(raw?.kind) ? raw.kind : null
  const refId = text(raw?.refId, 80)
  if (!kind || !refId) return null
  return {
    kind,
    refId,
    courseId: /^crs_[a-z0-9]{6,40}$/u.test(String(raw.courseId)) ? raw.courseId : null,
    title: text(raw.title, 160),
    courseTitle: text(raw.courseTitle, 160),
    courseEmoji: text(raw.courseEmoji, 8),
    minutes: Math.min(300, Math.max(0, Math.round(Number(raw.minutes) || 0))),
    // A mock paper: its exam and which of its papers.
    ...(kind === 'mock' && /^exm_[a-z0-9]{6,40}$/u.test(String(raw.examId)) ? { examId: raw.examId, n: Math.min(9, Math.max(1, Math.round(Number(raw.n) || 1))) } : {}),
  }
}

// examInfo(): the exams with a paper structure (see host/exams.js
// planInfo), whose mock papers the plan keeps days for; examRemoved({
// examId, courseId }): an exam was taken off the plan.
export function createLearner({ store, llm, now = () => new Date(), logger, mistakes = createMistakes({ store }), examInfo = async () => [], examRemoved = async () => {} }) {
  // When the profile was last refreshed after a lesson, by course.
  const lastRefresh = new Map()
  let refreshing = null

  // Change the stored profile (in its current shape).
  function updateProfile(change) {
    return store.updateJson(store.paths.profile(), null, stored => cleanProfile({ ...change(cleanProfile(stored)), updatedAt: now().toISOString() }))
  }

  // The profile for its page: each course's entries with that course's
  // title and emoji as they are now; a course that is gone is left out.
  async function getProfile() {
    const profile = await readProfile(store)
    const courses = {}
    for (const [id, entry] of Object.entries(profile.courses)) {
      const course = await store.readJson(store.paths.course(id), null)
      if (course) courses[id] = { ...entry, title: text(course.title, 160) || entry.title, emoji: text(course.emoji, 8) }
    }
    return { ...profile, courses }
  }

  // The learner saves the profile page. Fields left out keep their values;
  // the lists and the notes are theirs as they give them. The background and
  // the style are theirs once they change them, and the tutor's again once
  // they empty them.
  async function saveProfile(patch = {}) {
    await updateProfile(current => {
      const own = { ...current.own }
      const background = patch.background === undefined ? current.background : text(patch.background, 600)
      if (background !== current.background) own.background = Boolean(background)
      const style = patch.preferences?.style === undefined ? current.preferences.style : text(patch.preferences.style, 120)
      if (style !== current.preferences.style) own.style = Boolean(style)
      return {
        ...current,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        background,
        preferences: { ...current.preferences, ...(patch.preferences ?? {}), style },
        ...Object.fromEntries(PROFILE_LISTS.map(field => [field, entryList(patch[field]) ?? current[field]])),
        notes: entryList(patch.notes, { max: MY_NOTES, chars: NOTE_CHARS }) ?? current.notes,
        own,
      }
    })
    return getProfile()
  }

  // Everything goes: the learner's part and all the tutor noted.
  async function clearProfile() {
    await store.writeJson(store.paths.profile(), { ...emptyProfile(), updatedAt: now().toISOString() })
    return getProfile()
  }

  // The learner deletes one of the tutor's entries, noted in a course
  // (courseId) or before courses had their own (no courseId). The tutor does
  // not note it again.
  async function forget({ courseId = null, field, entry }) {
    await updateProfile(current => {
      const from = courseId ? current.courses[courseId] : current.earlier
      if (!from?.[field]?.includes(entry)) return current
      const rest = { ...from, [field]: from[field].filter(item => item !== entry) }
      return {
        ...current,
        ...(courseId ? { courses: { ...current.courses, [courseId]: rest } } : { earlier: rest }),
        removed: { ...current.removed, [field]: [...current.removed[field].filter(item => item !== entry), entry] },
      }
    })
    return getProfile()
  }

  // The learner keeps an entry noted before courses had their own as one of
  // theirs, which every course uses.
  async function keep({ field, entry }) {
    await updateProfile(current => {
      if (!current.earlier[field]?.includes(entry)) return current
      const mine = current[field].includes(entry) ? current[field] : [...current[field], entry]
      if (mine.length > (field === 'notes' ? MY_NOTES : LIST_ITEMS)) throw new TutorError('profile-list-full', `The learner's ${field} are full`)
      return { ...current, [field]: mine, earlier: { ...current.earlier, [field]: current.earlier[field].filter(item => item !== entry) } }
    })
    return getProfile()
  }

  // A course was deleted: what the tutor noted in it goes too.
  async function forgetCourse(courseId) {
    if (!(await readProfile(store)).courses[courseId]) return
    await updateProfile(current => ({ ...current, courses: Object.fromEntries(Object.entries(current.courses).filter(([id]) => id !== courseId)) }))
  }

  // After a lesson, let the model refresh what the tutor noted in its
  // course, and the background and the style the learner has not written —
  // at most every ten minutes a course, one at a time and in the background,
  // so lessons never wait for it (the promise is for tests).
  async function noteLesson({ course, lesson, states }) {
    if (!isId(course?.id, 'crs')) return
    const at = now().getTime()
    if (refreshing || at - (lastRefresh.get(course.id) ?? -Infinity) < PROFILE_REFRESH_MS) return
    lastRefresh.set(course.id, at)
    refreshing = (async () => {
      const profile = await readProfile(store)
      const noted = profile.courses[course.id]
      const events = [
        `Finished "${lesson.title}" in the course "${course.title}".`,
        ...states.map(state => `Concept "${state.name}": mastery ${masteryPercent(state)}${state.misconceptions.length ? `, misconceptions: ${state.misconceptions.join('; ')}` : ''}${state.reexplains ? `, asked for ${state.reexplains} re-explanation(s)` : ''}`),
      ].join('\n')
      const { own } = profile
      const update = await generateJson(llm, {
        purpose: 'quick',
        prompt: profilePrompt({
          course: course.title,
          profile: {
            ...(own.background ? {} : { background: profile.background }),
            ...Object.fromEntries(PROFILE_LISTS.map(field => [field, noted?.[field] ?? []])),
            ...(own.style ? {} : { preferences: { style: profile.preferences.style } }),
            ...(noted?.notes.length ? { notes: noted.notes } : {}),
          },
          own: {
            ...(own.background ? { background: profile.background } : {}),
            ...Object.fromEntries(PROFILE_FIELDS.map(field => [field, profile[field]]).filter(([, items]) => items.length)),
            ...(own.style ? { preferences: { style: profile.preferences.style } } : {}),
          },
          removed: Object.fromEntries(PROFILE_FIELDS.map(field => [field, profile.removed[field]]).filter(([, items]) => items.length)),
          events,
          language: course.language,
        }),
        maxTokens: 1500,
      })
      // A course deleted meanwhile keeps nothing.
      if (!(await store.exists(store.paths.course(course.id)))) return
      await updateProfile(current => {
        const before = current.courses[course.id] ?? { goals: [], strengths: [], weaknesses: [], notes: [] }
        // The tutor's new lists, without what the learner wrote or deleted.
        const merged = field => {
          const theirs = entryList(update?.[field])
          return theirs ? theirs.filter(item => !current[field].includes(item) && !current.removed[field].includes(item)) : before[field]
        }
        const note = text(update?.newNote, NOTE_CHARS)
        const fresh = note && ![...before.notes, ...current.notes, ...current.removed.notes].includes(note)
        const background = text(update?.background, 600)
        const style = text(update?.preferences?.style, 120)
        return {
          ...current,
          background: current.own.background ? current.background : background || current.background,
          preferences: { ...current.preferences, ...(style && !current.own.style ? { style } : {}) },
          courses: {
            ...current.courses,
            [course.id]: {
              title: course.title,
              ...Object.fromEntries(PROFILE_LISTS.map(field => [field, merged(field)])),
              notes: fresh ? [...before.notes, note].slice(-COURSE_NOTES) : before.notes,
              at: now().toISOString(),
            },
          },
        }
      })
    })().catch(error => logger?.debug?.('aha-tutor profile refresh skipped: %s', error?.message)).finally(() => { refreshing = null })
    return refreshing
  }

  async function readPlanFile() {
    const plan = (await store.readJson(store.paths.plan(), null)) ?? {}
    return {
      settings: { weeklyMinutes: plan.settings?.weeklyMinutes ?? 300, studyDays: plan.settings?.studyDays ?? [1, 2, 3, 4, 5, 6, 0] },
      exams: Array.isArray(plan.exams) ? plan.exams : [],
      checks: Array.isArray(plan.checks) ? plan.checks : [],
      agenda: plan.agenda && typeof plan.agenda === 'object' ? plan.agenda : {},
    }
  }

  const validDay = value => (/^\d{4}-\d{2}-\d{2}$/u.test(String(value ?? '')) ? value : null)

  async function activeCourses() {
    const ids = await store.listIds(store.paths.courses(), 'crs')
    const result = []
    for (const id of ids) {
      const course = await store.readJson(store.paths.course(id), null)
      if (!course || course.status !== 'ready' || course.archived) continue
      result.push({ course, progress: await readProgress(store, id) })
    }
    return result
  }

  // The plan from today on, and a calendar of what was planned and done.
  // A lesson ticked by hand counts as done for planning; a review ticked by
  // hand leaves today's list only (its review schedule is untouched). Time
  // already studied today comes off today's list, so finishing an item does
  // not pull the next one in.
  async function plan({ today } = {}) {
    const file = await readPlanFile()
    const day = validDay(today) ?? toDay(now())
    const active = await activeCourses()
    const tickedLessons = new Set(file.checks.filter(check => check.kind === 'lesson' && check.day <= day).map(check => check.refId))
    const tickedToday = new Set(file.checks.filter(check => check.day === day).map(check => check.refId))
    const reviews = []
    const done = { lessons: new Map(), reviews: new Map() }
    for (const { course, progress } of active) {
      const label = { courseId: course.id, courseTitle: course.title, courseEmoji: course.emoji ?? '' }
      const index = conceptIndex(course)
      for (const [conceptId, card] of Object.entries(progress.reviews ?? {})) {
        const concept = index.get(conceptId)
        if (!concept) continue
        const id = `${course.id}:${conceptId}`
        if (card.lastReviewedAt) done.reviews.set(id, toDay(new Date(card.lastReviewedAt)))
        if (!tickedToday.has(id)) reviews.push({ id, ...label, title: concept.name, dueDay: toDay(new Date(card.dueAt)), minutes: 5 })
      }
      for (const { lesson } of flattenLessons(course)) {
        const record = progress.lessons?.[lesson.id]
        if (record?.status === 'done' && record.completedAt) done.lessons.set(lesson.id, { day: toDay(new Date(record.completedAt)), item: { kind: 'lesson', refId: lesson.id, title: lesson.title, minutes: lesson.estMinutes, ...label } })
      }
    }
    const spent = new Map()
    for (const { day: doneDay, item } of done.lessons.values()) if (doneDay === day) spent.set(item.refId, item.minutes)
    for (const item of file.agenda[day] ?? []) {
      if (item.kind === 'review' && (done.reviews.get(item.refId) === day || tickedToday.has(item.refId))) spent.set(item.refId, item.minutes)
    }
    for (const check of file.checks) if (check.day === day && check.item) spent.set(check.refId, check.item.minutes)
    // Mock papers: days kept before each exam with a structure, and the
    // papers handed in (the first ones fill the first days kept).
    const mocks = []
    done.mocks = new Map()
    const tickedMocks = new Set(file.checks.filter(check => check.kind === 'mock').map(check => check.refId))
    for (const exam of await examInfo().catch(() => [])) {
      const mock = n => ({ kind: 'mock', refId: mockRef(exam.id, n), examId: exam.id, courseId: exam.courseId, title: exam.title, n, minutes: exam.minutes })
      exam.handedIn.slice(0, 2).forEach((handed, index) => done.mocks.set(mockRef(exam.id, index + 1), { day: handed, item: mock(index + 1) }))
      for (const slot of mockSlots({ examDay: exam.day, today: day, studyDays: file.settings.studyDays, done: exam.handedIn.length })) {
        if (!tickedMocks.has(mockRef(exam.id, slot.n))) mocks.push({ id: mockRef(exam.id, slot.n), examId: exam.id, courseId: exam.courseId, title: exam.title, n: slot.n, day: slot.day, minutes: exam.minutes })
      }
    }
    for (const { day: handedDay, item } of done.mocks.values()) if (handedDay === day) spent.set(item.refId, item.minutes)
    const built = buildPlan({
      today: day,
      spentToday: [...spent.values()].reduce((sum, minutes) => sum + (Number(minutes) || 0), 0),
      settings: file.settings,
      courses: active.map(({ course, progress }) => ({
        id: course.id,
        title: course.title,
        emoji: course.emoji ?? '',
        deadline: course.settings?.deadline ?? null,
        lessons: flattenLessons(course).map(({ lesson }) => ({ id: lesson.id, title: lesson.title, minutes: lesson.estMinutes, done: progress.lessons?.[lesson.id]?.status === 'done' || tickedLessons.has(lesson.id) })),
      })),
      reviews,
      exams: file.exams.map(exam => ({ id: exam.id, title: exam.title, day: exam.day, courseId: exam.courseId ?? null })),
      mocks,
    })
    // Keep what is planned today, so it stays on today's list once done.
    // The file is written only when today's list or the kept days change.
    const planned = (built.days.find(entry => entry.day === day)?.items ?? []).filter(item => item.kind !== 'exam').map(agendaItem)
    const oldest = addDays(day, -AGENDA_DAYS)
    const merged = mergeAgenda(file.agenda[day] ?? [], planned).slice(0, 40)
    let agenda = file.agenda
    if (JSON.stringify(merged) !== JSON.stringify(file.agenda[day] ?? []) || Object.keys(file.agenda).some(key => key < oldest)) {
      const saved = await store.updateJson(store.paths.plan(), {}, current => {
        const kept = Object.fromEntries(Object.entries(current.agenda ?? {}).filter(([key]) => validDay(key) && key >= oldest))
        kept[day] = mergeAgenda(kept[day] ?? [], planned).slice(0, 40)
        return { ...current, agenda: kept }
      })
      agenda = saved.agenda
    }
    const calendar = planCalendar({ today: day, agenda, plan: built, done, checks: file.checks })
    return { settings: file.settings, exams: file.exams, plan: built, today: calendar.today, calendar: calendar.days }
  }

  // Tick an item by hand (on the day it belongs to), or take the tick back.
  async function check({ today, day, item }) {
    const current = validDay(today) ?? toDay(now())
    const when = validDay(day)
    const entry = agendaItem(item ?? {})
    if (!when || !entry || when > current) throw new TutorError('cannot-tick', 'Only today or an earlier day can be ticked')
    await store.updateJson(store.paths.plan(), {}, current => ({
      ...current,
      checks: [...(current.checks ?? []).filter(existing => !(existing.refId === entry.refId && existing.day === when)), { refId: entry.refId, kind: entry.kind, day: when, item: entry, at: now().toISOString() }].slice(-MAX_CHECKS),
    }))
    return plan({ today })
  }

  async function uncheck({ today, day, refId }) {
    await store.updateJson(store.paths.plan(), {}, current => ({ ...current, checks: (current.checks ?? []).filter(existing => !(existing.refId === refId && existing.day === day)) }))
    return plan({ today })
  }

  async function savePlanSettings({ weeklyMinutes, studyDays }) {
    await store.updateJson(store.paths.plan(), {}, current => ({
      ...current,
      settings: {
        weeklyMinutes: Math.min(3000, Math.max(30, Math.round(Number(weeklyMinutes) || 300))),
        studyDays: [...new Set((Array.isArray(studyDays) ? studyDays : []).map(Number).filter(value => value >= 0 && value <= 6))].sort(),
      },
    }))
    return plan()
  }

  async function addExam({ title, day, courseId }) {
    const name = text(title, 120)
    if (!name || !/^\d{4}-\d{2}-\d{2}$/u.test(String(day))) throw new TutorError('exam-incomplete', 'Exam needs a title and a date')
    await store.updateJson(store.paths.plan(), {}, current => ({
      ...current,
      exams: [...(current.exams ?? []), { id: newId('exm'), title: name, day, courseId: /^crs_[a-z0-9]+$/u.test(String(courseId)) ? courseId : null }].slice(-50),
    }))
    return plan()
  }

  // The exam leaves the plan, and its exam prep goes with it (see
  // host/exams.js removed).
  async function removeExam({ id }) {
    let gone = null
    await store.updateJson(store.paths.plan(), {}, current => {
      gone = (current.exams ?? []).find(exam => exam.id === id) ?? null
      return { ...current, exams: (current.exams ?? []).filter(exam => exam.id !== id) }
    })
    if (gone) await examRemoved({ examId: id, courseId: gone.courseId ?? null })
    return plan()
  }

  // Due reviews → a short mixed practice session, across all courses or one
  // course's only: the mistakes due again first (the longest due first),
  // then each due concept's question answered longest ago (or never), of
  // the ones not in the book as open mistakes. mistakes: a round of due
  // mistakes alone (more: how many more are due).
  async function reviewSession({ limit = 8, courseId, mistakes: only = false } = {}) {
    const at = now().getTime()
    const active = (await activeCourses()).filter(({ course }) => !courseId || course.id === courseId)
    const books = new Map()
    const due = []
    for (const { course } of active) {
      books.set(course.id, await mistakes.entries(course))
      for (const entry of dueMistakes(books.get(course.id), at)) due.push({ course, entry, dueAt: Date.parse(mistakeState(entry).dueAt) })
    }
    due.sort((a, b) => a.dueAt - b.dueAt)
    const room = only ? MISTAKE_ROUND : limit
    const items = due.slice(0, room).map(({ course, entry }) => mistakeItem(course, entry))
    if (only) return { items, more: Math.max(0, due.length - room) }
    // A due concept a mistake already practises needs no other question.
    const covered = new Set(items.flatMap(entry => (entry.item.conceptIds ?? []).map(id => `${entry.courseId}:${id}`)))
    for (const { course, progress } of active) {
      const index = conceptIndex(course)
      const open = new Set(books.get(course.id).filter(entry => mistakeState(entry)?.resolvedAt === null).map(entry => `${entry.key}~${entry.sig}`))
      const answered = lastAnswered(progress)
      const concepts = Object.entries(progress.reviews ?? {})
        .filter(([id, card]) => index.has(id) && Date.parse(card.dueAt) <= at && !covered.has(`${course.id}:${id}`))
        .sort((a, b) => Date.parse(a[1].dueAt) - Date.parse(b[1].dueAt))
      for (const [conceptId] of concepts) {
        if (items.length >= limit) break
        const concept = index.get(conceptId)
        const lesson = findLesson(course, concept.lessonId)?.lesson
        const set = await store.readJson(store.paths.practice(course.id, concept.lessonId), null)
        const board = await store.readJson(store.paths.board(course.id, concept.lessonId), null)
        const drill = await store.readJson(store.paths.drill(course.id, conceptId), null)
        // Each with where it is kept, so a question the learner challenges
        // is fixed there.
        const candidates = [
          ...(set?.items ?? []).map(item => ({ item, source: { kind: 'practice', courseId: course.id, lessonId: concept.lessonId, itemId: item.id } })),
          ...(board?.steps ?? []).filter(step => step.check).map(step => ({ item: step.check, source: { kind: 'check', courseId: course.id, lessonId: concept.lessonId, stepId: step.id } })),
          ...(drill?.items ?? []).map(item => ({ item, source: { kind: 'drill', courseId: course.id, conceptId, itemId: item.id } })),
        ].filter(({ item, source }) => item.conceptIds?.includes(conceptId) && item.kind !== 'short' && item.kind !== 'work' && !open.has(`${itemKey(source)}~${itemSig(item)}`))
        const pick = longestAgo(candidates, answered)
        if (pick) items.push({ courseId: course.id, courseTitle: course.title, lessonId: concept.lessonId, lessonTitle: lesson?.title ?? '', conceptId, conceptName: concept.name, item: pick.item, source: pick.source })
      }
    }
    return { items }
  }

  // A mistake as a review question: the question as the learner got it
  // wrong (fixed since, if a check fixed it), and where its course keeps it.
  function mistakeItem(course, entry) {
    const index = conceptIndex(course)
    const conceptId = [...(entry.item?.conceptIds ?? []), ...(entry.conceptIds ?? [])].find(id => index.has(id)) ?? null
    const lessonId = entry.lessonId ?? null
    const state = mistakeState(entry)
    return {
      courseId: course.id,
      courseTitle: course.title,
      lessonId,
      lessonTitle: lessonId ? findLesson(course, lessonId)?.lesson.title ?? '' : '',
      conceptId,
      conceptName: conceptId ? index.get(conceptId).name : '',
      item: entry.item,
      source: { ...entry.source, courseId: course.id },
      mistake: { wrong: state.wrong, lastWrongAt: state.lastWrongAt, ...(state.pictures ? { pictures: state.pictures } : {}) },
    }
  }

  return Object.freeze({ getProfile, saveProfile, clearProfile, forget, keep, forgetCourse, noteLesson, plan, check, uncheck, savePlanSettings, addExam, removeExam, reviewSession })
}

// When each question of a course was last answered, by its key (from the
// recent answers the course logs).
function lastAnswered(progress) {
  const times = new Map()
  for (const entry of Array.isArray(progress?.evidenceLog) ? progress.evidenceLog : []) {
    if (entry.item?.key) times.set(entry.item.key, Math.max(times.get(entry.item.key) ?? 0, Date.parse(entry.at) || 0))
  }
  return times
}

// The question answered longest ago, one never answered (as far as the log
// goes) first; a random one among equals.
function longestAgo(candidates, answered) {
  let best = []
  let oldest = Infinity
  for (const candidate of candidates) {
    const at = answered.get(itemKey(candidate.source)) ?? 0
    if (at < oldest) {
      oldest = at
      best = [candidate]
    } else if (at === oldest) {
      best.push(candidate)
    }
  }
  return best[Math.floor(Math.random() * best.length)] ?? null
}
