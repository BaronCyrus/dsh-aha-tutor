// The learner across courses: a profile the tutor remembers (and the learner
// can edit or wipe), the study plan built from every active course, and the
// review queue fed by spaced repetition, the mistake books and the exams
// ahead.
//
// The profile (see core/profile.js) has the learner's part, which every
// course uses, and what the tutor noted in each course, which only that
// course uses. The refresh after a lesson changes only the tutor's entries
// in that lesson's course, and the background and the style while the
// learner has not written their own; a tutor's entry the learner deleted is
// remembered, so it does not come back.

import { CALENDAR_WEEKS, calendarMarks, calendarState, isClock } from '../core/calendar-file.js'
import { pickedLessons } from '../core/course-cut.js'
import { conceptIndex, findLesson, flattenLessons, takeEvenly, text } from '../core/course-model.js'
import { itemKey } from '../core/evidence-log.js'
import { mockRef, mockSlots } from '../core/exam.js'
import { countsSince, examScope, roundState } from '../core/exam-round.js'
import { isId, newId } from '../core/ids.js'
import { isWrittenKind, lacksWritten, masteryNeeds, masteryPercent } from '../core/mastery.js'
import { dueMistakes, itemSig, MISTAKE_ROUND, mistakeState } from '../core/mistakes.js'
import { dueIn } from '../core/overview.js'
import { addDays, buildPlan, daysBetween, inOrder, mergeAgenda, planCalendar, REVIEW_MINUTES, ROUND_EARLIEST, roundStarts, toDay, WEEKLY_CHOICES } from '../core/planner.js'
import { WARM_UP } from '../core/prerequisites.js'
import { cleanProfile, COURSE_NOTES, emptyProfile, entryList, LIST_ITEMS, MY_NOTES, NOTE_CHARS, PROFILE_FIELDS, PROFILE_LISTS } from '../core/profile.js'
import { cleanStyle, GUESS_CHARS } from '../core/teaching-style.js'
import { leftToOthers } from '../core/upgrade.js'
import { readProfile, readProgress } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { createMistakes } from './mistakes.js'
import { readShaky } from './prerequisites.js'
import { profilePrompt } from './prompts.js'

const PROFILE_REFRESH_MS = 10 * 60_000

const AGENDA_DAYS = 180
const MAX_CHECKS = 1000
// Exams further ahead than this get no review round yet.
const EXAMS_AHEAD = 365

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
    // A mock paper: its exam and which of its papers. A review brought
    // forward: the exam it is for.
    ...(kind !== 'lesson' && /^exm_[a-z0-9]{6,40}$/u.test(String(raw.examId)) ? { examId: raw.examId } : {}),
    ...(kind === 'mock' && raw.examId ? { n: Math.min(9, Math.max(1, Math.round(Number(raw.n) || 1))) } : {}),
  }
}

// examInfo(): the exams with a paper structure (see host/exams.js
// planInfo), whose mock papers the plan keeps days for and whose topics say
// what to review before them; examRemoved({ examId, courseId }): an exam was
// taken off the plan.
export function createLearner({ store, llm, now = () => new Date(), logger, mistakes = createMistakes({ store }), examInfo = async () => [], examRemoved = async () => {} }) {
  // When the profile was last refreshed after a lesson, by course.
  const lastRefresh = new Map()
  let refreshing = null

  // Change the stored profile (in its current shape).
  function updateProfile(change) {
    return store.updateJson(store.paths.profile(), null, stored => cleanProfile({ ...change(cleanProfile(stored)), updatedAt: now().toISOString() }))
  }

  // The profile for its page: each course's entries with that course's
  // title and emoji as they are now; a course that is gone is left out, and
  // one that another stands for (joined with others, or split again; gone on
  // from in a 进阶版, or gone back from that).
  async function getProfile() {
    const profile = await readProfile(store)
    const courses = {}
    for (const [id, entry] of Object.entries(profile.courses)) {
      const course = await store.readJson(store.paths.course(id), null)
      const stoodFor = course?.archived && (course.mergedInto || course.continuedIn || course.origin?.splitAt || course.origin?.backAt)
      if (course && !stoodFor) courses[id] = { ...entry, title: text(course.title, 160) || entry.title, emoji: text(course.emoji, 8) }
    }
    return { ...profile, courses }
  }

  // The learner saves the profile page, or how they want to be taught (the
  // style, in the settings). Fields left out keep their values; the lists and
  // the notes are theirs as they give them. The background is theirs once
  // they change it, the style once they save one, even the tutor's words;
  // both are the tutor's again once they empty them.
  async function saveProfile(patch = {}) {
    await updateProfile(current => {
      const own = { ...current.own }
      const background = patch.background === undefined ? current.background : text(patch.background, 600)
      if (background !== current.background) own.background = Boolean(background)
      const style = patch.preferences?.style === undefined ? current.preferences.style : cleanStyle(patch.preferences.style)
      if (patch.preferences?.style !== undefined) own.style = Boolean(style)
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

  // Everything goes: the learner's part and all the tutor noted. How they
  // want to be taught stays: it is one of their settings.
  async function clearProfile() {
    await updateProfile(current => ({ ...emptyProfile(), ...(current.own.style ? { preferences: { ...emptyProfile().preferences, style: current.preferences.style }, own: { background: false, style: true } } : {}) }))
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

  // Courses were joined into one: what the tutor noted in each is known in
  // it, as much of each as there is room for.
  async function joinNotes(from, courseId, title) {
    const profile = await readProfile(store)
    const noted = from.map(id => profile.courses[id]).filter(Boolean)
    if (!noted.length) return
    const lists = Object.fromEntries(PROFILE_LISTS.map(field => [field, takeEvenly(noted.map(entry => entry[field]), LIST_ITEMS)]))
    await updateProfile(current => ({ ...current, courses: { ...current.courses, [courseId]: { title, ...lists, notes: takeEvenly(noted.map(entry => entry.notes), COURSE_NOTES), at: now().toISOString() } } }))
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
        const style = text(update?.preferences?.style, GUESS_CHARS)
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
      calendarFile: plan.calendarFile && typeof plan.calendarFile === 'object' ? plan.calendarFile : null,
    }
  }

  // change(plan): the plan file as it is to be from now on (see core/merge.js
  // movePlan). Without a plan there is nothing to change.
  async function changePlan(change) {
    if (await store.exists(store.paths.plan())) await store.updateJson(store.paths.plan(), {}, change)
  }

  const validDay = value => (/^\d{4}-\d{2}-\d{2}$/u.test(String(value ?? '')) ? value : null)

  // left: what each leaves to another one of them (leftToOthers in core/
  // upgrade.js): all of its lessons and reviews where a 进阶版 goes on from it.
  // Such courses come first, so that what several have is called by the one it
  // is taken in.
  async function activeCourses() {
    const ids = await store.listIds(store.paths.courses(), 'crs')
    const result = []
    for (const id of ids) {
      const course = await store.readJson(store.paths.course(id), null)
      if (!course || course.status !== 'ready' || course.archived) continue
      result.push({ course, progress: await readProgress(store, id) })
    }
    const left = leftToOthers(result.map(({ course }) => course))
    const all = result.map(entry => ({ ...entry, left: left.get(entry.course.id) }))
    const sharing = all.filter(entry => entry.left.size).sort((a, b) => String(a.course.createdAt ?? '').localeCompare(String(b.course.createdAt ?? '')))
    return [...sharing, ...all.filter(entry => !entry.left.size)]
  }

  // The questions a course keeps on a concept, each with where it is kept,
  // so a question the learner challenges is fixed there. files: what was
  // read already, for several concepts of a course.
  async function questionsOn(course, concept, files = new Map()) {
    const read = async path => {
      if (!files.has(path)) files.set(path, await store.readJson(path, null))
      return files.get(path)
    }
    const { id: conceptId, lessonId } = concept
    const set = await read(store.paths.practice(course.id, lessonId))
    const board = await read(store.paths.board(course.id, lessonId))
    const drill = await read(store.paths.drill(course.id, conceptId))
    return [
      ...(set?.items ?? []).map(item => ({ item, source: { kind: 'practice', courseId: course.id, lessonId, itemId: item.id } })),
      ...(board?.steps ?? []).filter(step => step.check).map(step => ({ item: step.check, source: { kind: 'check', courseId: course.id, lessonId, stepId: step.id } })),
      ...(drill?.items ?? []).map(item => ({ item, source: { kind: 'drill', courseId: course.id, conceptId, itemId: item.id } })),
    ].filter(({ item }) => item.conceptIds?.includes(conceptId))
  }

  // The same from every lesson on it. A lesson that goes over an idea again
  // (lessons.js complete) is on it as much as the one before, and has no
  // questions of its own until it is practised.
  async function everyQuestionOn(course, conceptId, files = new Map()) {
    const kept = new Map()
    for (const { lesson } of flattenLessons(course)) {
      if (!lesson.concepts?.some(concept => concept.id === conceptId)) continue
      for (const question of await questionsOn(course, { id: conceptId, lessonId: lesson.id }, files)) kept.set(itemKey(question.source), question)
    }
    return [...kept.values()]
  }

  // The exams of active courses with what each covers: the concepts learned
  // so far, which its review round asks once more (ready: false when there
  // is nothing to ask today, its only questions having been missed today),
  // and the ones it cannot ask yet (unready: not learned, or without any
  // question in the course). outside: the learned concepts the exam's topics
  // leave out, for the learner to check; partial: topics that may name only
  // some of their concepts (see core/exam-round.js examScope).
  // Exams just over are among them, so that the round of one after them
  // starts on the same day as before.
  async function examConcepts({ file, active, day, info, tickedLessons }) {
    const at = now().getTime()
    const outlined = new Map(info.map(exam => [exam.id, exam]))
    const ticked = new Map()
    for (const check of file.checks) if (check.kind === 'review' && check.day <= day && check.day > (ticked.get(check.refId) ?? '')) ticked.set(check.refId, check.day)
    const found = []
    for (const exam of file.exams) {
      const own = validDay(exam.day) && exam.courseId ? active.find(({ course }) => course.id === exam.courseId) : null
      if (!own || exam.day <= addDays(day, -2 * ROUND_EARLIEST) || exam.day > addDays(day, EXAMS_AHEAD)) continue
      const { course, progress } = own
      const index = conceptIndex(course)
      const outline = outlined.get(exam.id)
      const { weights, unmatched, whole } = examScope(course, outline?.topics ?? [], { mapped: outline?.mapped === true })
      // Whether there is a question to ask is looked up once it matters.
      const near = exam.day > day && daysBetween(day, exam.day) <= ROUND_EARLIEST
      const files = new Map()
      const book = near ? await mistakes.entries(course) : []
      const open = book.filter(isOpen)
      const again = dueMistakes(open, at)
      const learned = ({ id, lessonId }) => Boolean(progress.reviews?.[id]) || progress.lessons?.[lessonId]?.status === 'done' || tickedLessons.has(lessonId)
      const concepts = []
      const unready = []
      for (const [id, weight] of weights) {
        const { name, lessonId } = index.get(id)
        const card = progress.reviews?.[id] ?? null
        const place = { conceptId: id, name, lessonId }
        if (!learned({ id, lessonId })) {
          unready.push({ ...place, kind: 'lesson' })
          continue
        }
        const practises = entry => mistakeConcepts(entry).includes(id)
        const questions = near ? await everyQuestionOn(course, id, files) : null
        if (questions && !questions.length && !open.some(practises)) {
          unready.push({ ...place, kind: 'questions' })
          continue
        }
        const ready = !questions || again.some(practises) || notMissed(questions, open).length > 0
        concepts.push({ id, refId: `${course.id}:${id}`, name, lessonId, weight, card, state: progress.concepts?.[id] ?? null, tickedOn: ticked.get(`${course.id}:${id}`) ?? null, ready })
      }
      const outside = [...index.values()].filter(concept => !weights.has(concept.id) && learned(concept)).map(concept => concept.name)
      found.push({ exam, course, progress, concepts, unready, unmatched, whole, outside, partial: !whole && outline.mapped !== true })
    }
    return found
  }

  // The rounds ahead under given settings: when each starts and what is left
  // of it.
  function roundsAhead(exams, { day, settings, info }) {
    const mocks = info.flatMap(exam => mockSlots({ examDay: exam.day, today: addDays(exam.day, -ROUND_EARLIEST), studyDays: settings.studyDays }).map(slot => ({ day: slot.day, minutes: exam.minutes })))
    const starts = roundStarts({ exams: exams.map(({ exam, concepts }) => ({ id: exam.id, day: exam.day, total: concepts.length })), mocks, settings })
    return exams.filter(({ exam }) => exam.day > day).map(entry => {
      const start = starts.get(entry.exam.id)
      return { ...entry, start, ...roundState({ concepts: entry.concepts, since: start, today: day }) }
    })
  }

  // The plan from today on, with what it is made of. A lesson ticked by hand
  // counts as done for planning; a review ticked by hand leaves today's list
  // (its review schedule is untouched) and counts as done for an exam's
  // round. Time already studied today comes off today's list, so finishing
  // an item does not pull the next one in.
  async function layout({ today } = {}) {
    const file = await readPlanFile()
    const day = validDay(today) ?? toDay(now())
    const active = await activeCourses()
    const tickedLessons = new Set(file.checks.filter(check => check.kind === 'lesson' && check.day <= day).map(check => check.refId))
    const tickedToday = new Set(file.checks.filter(check => check.day === day).map(check => check.refId))
    const reviews = []
    const done = { lessons: new Map(), reviews: new Map() }
    for (const { course, progress, left } of active) {
      const label = { courseId: course.id, courseTitle: course.title, courseEmoji: course.emoji ?? '' }
      const index = conceptIndex(course)
      for (const [conceptId, card] of Object.entries(progress.reviews ?? {})) {
        const concept = index.get(conceptId)
        if (!concept) continue
        const id = `${course.id}:${conceptId}`
        if (card.lastReviewedAt) done.reviews.set(id, new Set([card.lastReviewedAt, ...answeredAt(progress.concepts?.[conceptId])].map(time => toDay(new Date(time)))))
        if (!left.has(conceptId) && !tickedToday.has(id)) reviews.push({ id, ...label, concept: conceptId, title: concept.name, dueDay: toDay(new Date(card.dueAt)), minutes: REVIEW_MINUTES })
      }
      for (const { lesson } of flattenLessons(course)) {
        const record = progress.lessons?.[lesson.id]
        if (record?.status === 'done' && record.completedAt) done.lessons.set(lesson.id, { day: toDay(new Date(record.completedAt)), item: { kind: 'lesson', refId: lesson.id, title: lesson.title, minutes: lesson.estMinutes, ...label } })
      }
    }
    const spent = new Map()
    for (const { day: doneDay, item } of done.lessons.values()) if (doneDay === day) spent.set(item.refId, item)
    for (const item of file.agenda[day] ?? []) {
      if (item.kind === 'review' && (done.reviews.get(item.refId)?.has(day) || tickedToday.has(item.refId))) spent.set(item.refId, item)
    }
    for (const check of file.checks) if (check.day === day && check.item) spent.set(check.refId, check.item)
    // Mock papers: days kept before each exam with a structure, and the
    // papers handed in (the first ones fill the first days kept).
    const mocks = []
    done.mocks = new Map()
    const tickedMocks = new Set(file.checks.filter(check => check.kind === 'mock').map(check => check.refId))
    const info = await examInfo().catch(() => [])
    for (const exam of info) {
      const mock = n => ({ kind: 'mock', refId: mockRef(exam.id, n), examId: exam.id, courseId: exam.courseId, title: exam.title, n, minutes: exam.minutes })
      exam.handedIn.slice(0, 2).forEach((handed, index) => done.mocks.set(mockRef(exam.id, index + 1), { day: handed, item: mock(index + 1) }))
      for (const slot of mockSlots({ examDay: exam.day, today: day, studyDays: file.settings.studyDays, done: exam.handedIn.length })) {
        if (!tickedMocks.has(mockRef(exam.id, slot.n))) mocks.push({ id: mockRef(exam.id, slot.n), examId: exam.id, courseId: exam.courseId, title: exam.title, n: slot.n, day: slot.day, minutes: exam.minutes })
      }
    }
    for (const { day: handedDay, item } of done.mocks.values()) if (handedDay === day) spent.set(item.refId, item)
    const minutes = items => items.reduce((sum, item) => sum + (Number(item.minutes) || 0), 0)
    const exams = await examConcepts({ file, active, day, info, tickedLessons })
    const courses = active.map(({ course, progress, left }) => ({
      id: course.id,
      title: course.title,
      emoji: course.emoji ?? '',
      deadline: course.settings?.deadline ?? null,
      lessons: flattenLessons(course).filter(({ lesson }) => !left.has(lesson.id)).map(({ lesson }) => ({ id: lesson.id, title: lesson.title, minutes: lesson.estMinutes, done: progress.lessons?.[lesson.id]?.status === 'done' || tickedLessons.has(lesson.id) })),
    }))
    const lay = settings => {
      const rounds = roundsAhead(exams, { day, settings, info })
      const built = buildPlan({
        today: day,
        spentToday: minutes([...spent.values()]),
        reviewedToday: minutes([...spent.values()].filter(item => item.kind === 'review')),
        settings,
        courses,
        reviews,
        exams: file.exams.map(exam => ({ id: exam.id, title: exam.title, day: exam.day, courseId: exam.courseId ?? null })),
        mocks,
        rounds: rounds.map(({ exam, course, concepts, start, left, doneToday }) => ({
          examId: exam.id,
          courseId: course.id,
          title: exam.title,
          day: exam.day,
          start,
          total: concepts.length,
          doneToday,
          concepts: concepts.map(({ id }) => id),
          items: left.map(({ refId, name, dueDay, rank }) => ({ id: refId, courseId: course.id, courseTitle: course.title, courseEmoji: course.emoji ?? '', title: name, dueDay, rank })),
        })),
      })
      return { rounds, built }
    }
    const { rounds, built } = lay(file.settings)
    // A round that does not fit: the study time a week that would hold it.
    const short = (plan, examId) => plan.warnings.some(warning => warning.kind === 'exam-reviews-short' && warning.examId === examId)
    const more = built.warnings.some(warning => warning.kind === 'exam-reviews-short')
      ? WEEKLY_CHOICES.filter(choice => choice > built.weeklyMinutes).map(choice => ({ choice, built: lay({ ...file.settings, weeklyMinutes: choice }).built }))
      : []
    built.warnings = built.warnings.map(warning => (warning.kind === 'exam-reviews-short' ? { ...warning, neededWeeklyMinutes: more.find(option => !short(option.built, warning.examId))?.choice ?? null } : warning))
    // Whether another course asks by now what one has as well: what that one
    // leaves to others (activeCourses), which is all of it once it is no longer
    // taken, or what the round of an exam asks in another. What the round of
    // its own exam (examId) asks stays with it.
    const leaves = new Map(active.map(({ course, left }) => [course.id, left]))
    const elsewhere = (courseId, concept, examId) => {
      const asking = rounds.filter(({ start, concepts }) => start <= day && concepts.some(({ id }) => id === concept))
      if (asking.some(({ exam, course }) => exam.id === examId && course.id === courseId)) return false
      return (leaves.get(courseId)?.has(concept) ?? active.some(({ course }) => conceptIndex(course).has(concept))) || asking.some(({ course }) => course.id !== courseId)
    }
    return { file, day, active, done, tickedToday, rounds, built, elsewhere }
  }

  async function plan({ today } = {}) {
    const { file, day, done, tickedToday, rounds, built, elsewhere } = await layout({ today })
    // Keep what is planned today, so it stays on today's list once done.
    // The file is written only when today's list or the kept days change.
    const planned = (built.days.find(entry => entry.day === day)?.items ?? []).filter(item => item.kind !== 'exam').map(agendaItem)
    const oldest = addDays(day, -AGENDA_DAYS)
    // What was planned for an exam that has left the plan since goes, and so
    // does a review that another course asks by now, or the idea would be on
    // the list twice. What was done stays.
    const examIds = new Set(file.exams.map(exam => exam.id))
    const moved = item => item.kind === 'review' && elsewhere(item.courseId, String(item.refId).slice(String(item.courseId).length + 1), item.examId)
    const stays = item => tickedToday.has(item.refId) || done.reviews.get(item.refId)?.has(day) || ((!item.examId || examIds.has(item.examId)) && !moved(item))
    const fresh = new Map(planned.map(item => [`${item.kind}:${item.refId}`, item]))
    const merge = saved => mergeAgenda((saved ?? []).filter(stays).map(item => fresh.get(`${item.kind}:${item.refId}`) ?? item), planned).slice(0, 40)
    const merged = merge(file.agenda[day])
    let agenda = file.agenda
    if (JSON.stringify(merged) !== JSON.stringify(file.agenda[day] ?? []) || Object.keys(file.agenda).some(key => key < oldest)) {
      const saved = await store.updateJson(store.paths.plan(), {}, current => {
        const kept = Object.fromEntries(Object.entries(current.agenda ?? {}).filter(([key]) => validDay(key) && key >= oldest))
        kept[day] = merge(kept[day])
        return { ...current, agenda: kept }
      })
      agenda = saved.agenda
    }
    const calendar = planCalendar({ today: day, agenda, plan: built, done, checks: file.checks })
    return {
      settings: file.settings,
      exams: file.exams,
      plan: built,
      today: calendar.today,
      calendar: calendar.days,
      rounds: rounds.map(round => roundView(round, { day, built, today: calendar.today })),
      // The calendar file made last, and whether the plan has moved since.
      calendarFile: calendarState(file.calendarFile, { days: built.days, today: day }),
    }
  }

  // The plan goes into a calendar file (the browser writes it, see
  // ui/plan-calendar.js): what it says is noted, so that the plan page can
  // tell when it no longer holds. id: what the learner's events are known by
  // in every file. time: when a day's study starts; weeks: how far the file
  // reaches (0: all of the plan).
  async function calendarExport({ today, time, weeks }) {
    if (!isClock(time) || !CALENDAR_WEEKS.includes(weeks)) throw new TutorError('invalid', 'Choose a start time')
    const { day, built } = await layout({ today })
    const saved = await store.updateJson(store.paths.plan(), {}, current => ({
      ...current,
      calendarFile: { id: isId(current.calendarFile?.id, 'cal') ? current.calendarFile.id : newId('cal'), at: now().toISOString(), day, time, weeks, marks: calendarMarks({ days: built.days, today: day, weeks }) },
    }))
    return { id: saved.calendarFile.id, plan: await plan({ today }) }
  }

  // A round as the exam and course pages show it: how many concepts it has
  // (total), how many are reviewed since it started (done), the ones today's
  // list still holds (today), how many there are to ask right now (pending),
  // and how many fit before the exam when not all do.
  function roundView({ exam, course, concepts, start, done, unready, unmatched, whole, outside, partial }, { day, built, today }) {
    const short = built.warnings.find(warning => warning.kind === 'exam-reviews-short' && warning.examId === exam.id)
    return {
      examId: exam.id,
      courseId: course.id,
      title: exam.title,
      day: exam.day,
      start,
      total: concepts.length,
      done,
      today: today.filter(item => item.kind === 'review' && item.examId === exam.id && !item.checked).map(item => item.refId.slice(course.id.length + 1)),
      pending: roundState({ concepts, since: countsSince(start, day), today: day }).left.filter(concept => concept.ready).length,
      ...(short ? { fits: short.fits, neededWeeklyMinutes: short.neededWeeklyMinutes } : {}),
      unready,
      unmatched,
      whole,
      outside,
      partial,
    }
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

  // Reviews → a short mixed practice session, across all courses or one
  // course's only: the mistakes due again first (the longest due first),
  // then the concepts today's plan brings forward for an exam, then the due
  // ones; for each concept the question answered longest ago (or never), of
  // the ones not in the book as open mistakes. mistakes: a round of due
  // mistakes alone. examId: what an exam's review round has left, whatever
  // day the plan has for it. more: how many more of either there are.
  // before: a lesson of the course, to warm up for (see warmUp). picks: parts
  // of courses picked on the map, to go over now (see pickedSession). All
  // courses together ask nothing twice that several of them have.
  async function reviewSession({ limit = 8, courseId, examId, before, picks, mistakes: only = false, today } = {}) {
    const at = now().getTime()
    if (before) return warmUpSession({ courseId, lessonId: before })
    if (picks) return pickedSession({ limit, picks, at })
    if (examId) return roundSession({ limit, examId, today, at })
    const active = (await activeCourses()).filter(({ course }) => !courseId || course.id === courseId)
    // Opened for one course it asks all there is in that course.
    const elsewhere = courseId || !active.some(({ left }) => left.size) ? () => false : (await layout({ today })).elsewhere
    const books = new Map()
    const due = []
    const passed = []
    for (const { course } of active) {
      books.set(course.id, await mistakes.entries(course))
      for (const entry of dueMistakes(books.get(course.id), at)) {
        const on = mistakeConcepts(entry)
        const list = (on.length ? on : [entry.lessonId ?? entry.unitId]).every(id => elsewhere(course.id, id)) ? passed : due
        list.push({ course, entry, dueAt: Date.parse(mistakeState(entry).dueAt) })
      }
    }
    due.sort((a, b) => a.dueAt - b.dueAt)
    const room = only ? MISTAKE_ROUND : limit
    const items = due.slice(0, room).map(({ course, entry }) => mistakeItem(course, entry))
    if (only) return { items, more: Math.max(0, due.length - room) }
    // A concept a mistake already practises needs no other question.
    const covered = new Set(items.flatMap(entry => entry.item.conceptIds ?? []))
    const askers = new Map(active.map(({ course, progress }) => [course.id, asker(course, progress, books.get(course.id), at)]))
    // For its exam a course may have nothing to ask but a mistake that was
    // passed over above.
    const missed = (from, conceptId) => {
      const row = passed.find(({ course, entry }) => course.id === from && mistakeConcepts(entry).includes(conceptId))
      return row ? mistakeItem(row.course, row.entry) : null
    }
    const brought = await broughtForward({ today })
    for (const { refId, courseId: from, exam } of brought) {
      if (items.length >= limit) break
      const conceptId = refId.slice(from.length + 1)
      const asked = covered.has(conceptId) ? null : await askers.get(from)?.(conceptId) ?? missed(from, conceptId)
      if (!asked) continue
      items.push({ ...asked, exam })
      for (const id of asked.item.conceptIds ?? []) covered.add(id)
    }
    for (const { course, progress } of active) {
      const index = conceptIndex(course)
      const concepts = Object.entries(progress.reviews ?? {})
        .filter(([id, card]) => index.has(id) && Date.parse(card.dueAt) <= at && !elsewhere(course.id, id) && !covered.has(id))
        .sort((a, b) => Date.parse(a[1].dueAt) - Date.parse(b[1].dueAt))
      for (const [conceptId] of concepts) {
        if (items.length >= limit) break
        const asked = await askers.get(course.id)(conceptId)
        if (asked) items.push(asked)
      }
    }
    return { items }
  }

  // The reviews on today's list for an exam that are still to do. The plan
  // is looked at only when an exam of a course is near.
  async function broughtForward({ today }) {
    const day = validDay(today) ?? toDay(now())
    const { exams } = await readPlanFile()
    if (!exams.some(exam => exam.courseId && exam.day > day && exam.day <= addDays(day, ROUND_EARLIEST))) return []
    const titles = new Map(exams.map(exam => [exam.id, exam.title]))
    return (await plan({ today })).today
      .filter(item => item.kind === 'review' && item.examId && item.courseId && !item.checked)
      .map(({ refId, courseId, examId }) => ({ refId, courseId, exam: { id: examId, title: titles.get(examId) ?? '' } }))
  }

  // An exam's round as a session of its own.
  async function roundSession({ limit, examId, today, at }) {
    const { rounds, day } = await layout({ today })
    const round = rounds.find(({ exam }) => exam.id === examId)
    if (!round) return { items: [], more: 0 }
    const { exam: { id, title, day: examDay }, course, progress, concepts, start } = round
    const book = await mistakes.entries(course)
    const again = dueMistakes(book, at)
    const ask = asker(course, progress, book, at)
    const items = []
    const covered = new Set()
    let more = 0
    for (const concept of inOrder(roundState({ concepts, since: countsSince(start, day), today: day }).left, day, examDay)) {
      if (covered.has(concept.id)) continue
      if (items.length >= limit) {
        more += 1
        continue
      }
      const mistake = again.find(entry => mistakeConcepts(entry).includes(concept.id))
      const asked = mistake ? mistakeItem(course, mistake) : await ask(concept.id)
      if (!asked) continue
      items.push({ ...asked, exam: { id, title } })
      for (const covers of [concept.id, ...(asked.item.conceptIds ?? [])]) covered.add(covers)
    }
    return { items, more }
  }

  // 复习这一块: a round on what the learner picked of some courses ([{ courseId,
  // keys }], see core/course-cut.js), whether it is due or not. What is due
  // comes first, mistakes before concepts; then, of the lessons they have
  // begun, the concepts they know least. The questions are those the courses
  // have, the one answered longest ago first, so that the next round asks
  // others. more: how many concepts this one had no room for.
  async function pickedSession({ limit, picks, at }) {
    const wanted = new Map(picks.map(({ courseId, keys }) => [courseId, keys]))
    const due = []
    const others = []
    const askers = new Map()
    for (const { course, progress } of (await activeCourses()).filter(({ course }) => wanted.has(course.id))) {
      const rows = pickedLessons(course, wanted.get(course.id))
      const own = new Set(rows.map(({ lesson }) => lesson.id))
      // What is of no lesson goes with its unit, or its course, picked whole.
      for (const unit of course.units) if (unit.lectures.every(lecture => lecture.lessons.every(lesson => own.has(lesson.id)))) own.add(unit.id)
      if (course.units.every(unit => own.has(unit.id))) own.add(course.id)
      const book = await mistakes.entries(course)
      askers.set(course.id, asker(course, progress, book, at))
      due.push(...dueIn(course, progress, book, at).filter(({ place }) => own.has(place)).map(row => ({ ...row, course })))
      for (const { lesson } of rows) {
        for (const { id } of lesson.concepts ?? []) {
          const state = progress.concepts?.[id]
          if (state || (progress.lessons?.[lesson.id]?.status ?? 'new') !== 'new') others.push({ course, conceptId: id, known: state ? masteryPercent(state) : 0 })
        }
      }
    }
    const byTime = (a, b) => a.dueAt - b.dueAt
    const line = [...due.filter(({ entry }) => entry).sort(byTime), ...due.filter(({ conceptId }) => conceptId).sort(byTime), ...others.sort((a, b) => a.known - b.known)]
    const items = []
    const covered = new Set()
    let more = 0
    for (const { course, entry, conceptId } of line) {
      if (conceptId && covered.has(`${course.id}:${conceptId}`)) continue
      if (items.length >= limit) {
        more += 1
        if (conceptId) covered.add(`${course.id}:${conceptId}`)
        continue
      }
      const asked = entry ? mistakeItem(course, entry) : await askers.get(course.id)(conceptId)
      if (!asked) continue
      items.push(asked)
      for (const id of [conceptId, ...(asked.item.conceptIds ?? [])]) covered.add(`${course.id}:${id}`)
    }
    return { items, more }
  }

  // The questions to ask before a lesson, on what it builds on and the
  // learner got wrong lately (ideas: see core/prerequisites.js shakyIdeas):
  // WARM_UP.each on every concept, taking turns, WARM_UP.most in all. All are
  // questions the course has already, and none needs the model to grade it.
  // For each concept, its mistakes due again come first, then the questions
  // answered longest ago (or never), the ones without options before the
  // others, and last the mistakes made today. The same state gives the same
  // questions, so the card before the lesson can say how many there are.
  async function warmUp(course, progress, ideas) {
    const at = now().getTime()
    const index = conceptIndex(course)
    const weak = ideas.filter(idea => idea.kind === 'weak').flatMap(idea => idea.ids).filter(id => index.has(id))
    if (!weak.length) return []
    const open = (await mistakes.entries(course)).filter(entry => isOpen(entry) && !needsGrader(entry.item))
    const due = dueMistakes(open, at)
    const answered = lastAnswered(progress)
    const lastAt = ({ source }) => answered.get(itemKey(source)) ?? 0
    const files = new Map()
    const lists = new Map()
    for (const id of weak) {
      const missed = list => list.filter(entry => mistakeConcepts(entry).includes(id)).map(entry => mistakeItem(course, entry))
      const others = notMissed(await everyQuestionOn(course, id, files), open)
        .filter(({ item }) => !needsGrader(item))
        .sort((a, b) => lastAt(a) - lastAt(b) || isWrittenKind(b.item.kind) - isWrittenKind(a.item.kind))
      lists.set(id, [...missed(due), ...others.map(question => conceptItem(course, index.get(id), question)), ...missed(open.filter(entry => !due.includes(entry)))])
    }
    const items = []
    const asked = new Map(weak.map(id => [id, 0]))
    for (let turn = 1; turn <= WARM_UP.each; turn += 1) {
      for (const [id, list] of lists) {
        if (items.length >= WARM_UP.most || asked.get(id) >= turn) continue
        const next = list.find(({ item, source }) => !items.some(taken => itemKey(taken.source) === itemKey(source) && itemSig(taken.item) === itemSig(item)))
        if (!next) continue
        items.push(next)
        // A question on two of them counts for both.
        for (const covers of new Set([id, ...(next.item.conceptIds ?? [])])) if (asked.has(covers)) asked.set(covers, asked.get(covers) + 1)
      }
    }
    return items
  }

  async function warmUpSession({ courseId, lessonId }) {
    const course = courseId ? await store.readJson(store.paths.course(courseId), null) : null
    const row = course ? findLesson(course, lessonId) : null
    if (!row) return { items: [] }
    const progress = await readProgress(store, course.id)
    return { items: await warmUp(course, progress, await readShaky(store, course, progress, lessonId)), lesson: { id: row.lesson.id, title: row.lesson.title } }
  }

  // Finds the question a review asks on a concept of a course, or null.
  function asker(course, progress, book, at) {
    const index = conceptIndex(course)
    const open = book.filter(isOpen)
    const answered = lastAnswered(progress)
    const files = new Map()
    return async conceptId => {
      const concept = index.get(conceptId)
      if (!concept) return null
      const candidates = notMissed(await everyQuestionOn(course, conceptId, files), open)
      const pick = longestAgo(reviewKinds(candidates, progress.concepts?.[conceptId], at), answered)
      return pick && conceptItem(course, concept, pick)
    }
  }

  // A question on a concept (from questionsOn) as a session asks it.
  function conceptItem(course, { id, name, lessonId }, { item, source }) {
    return { courseId: course.id, courseTitle: course.title, lessonId, lessonTitle: findLesson(course, lessonId)?.lesson.title ?? '', conceptId: id, conceptName: name, item, source }
  }

  // A mistake as a review question: the question as the learner got it
  // wrong (fixed since, if a check fixed it), and where its course keeps it.
  function mistakeItem(course, entry) {
    const index = conceptIndex(course)
    const conceptId = mistakeConcepts(entry).find(id => index.has(id)) ?? null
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

  return Object.freeze({ getProfile, saveProfile, clearProfile, forget, keep, forgetCourse, joinNotes, noteLesson, plan, changePlan, calendarExport, check, uncheck, savePlanSettings, addExam, removeExam, warmUp, reviewSession })
}

// Whether the model has to grade the answers to a question.
const needsGrader = item => item?.kind === 'short' || item?.kind === 'work'

// The concepts a mistake practises, and whether it is still to be redone.
const mistakeConcepts = entry => [...(entry.item?.conceptIds ?? []), ...(entry.conceptIds ?? [])]
const isOpen = entry => mistakeState(entry)?.resolvedAt === null

// The questions that are not in the book as open mistakes, which come back
// from there on their own day.
function notMissed(questions, open) {
  const missed = new Set(open.map(entry => `${entry.key}~${entry.sig}`))
  return questions.filter(({ item, source }) => !missed.has(`${itemKey(source)}~${itemSig(item)}`))
}

// The questions a review may ask on a concept. Answers the model has to grade
// take longer, so they are left out, unless one is just what the concept
// still needs to be mastered and no fill-in or number question is there. A
// concept without a right answer to a question with no options gets one of
// those first (see core/mastery.js).
function reviewKinds(candidates, state, at) {
  const graded = ({ item }) => needsGrader(item)
  const quick = candidates.filter(candidate => !graded(candidate))
  if (!lacksWritten(state)) return quick
  const typed = quick.filter(({ item }) => isWrittenKind(item.kind))
  if (typed.length) return typed
  const open = masteryNeeds(state, at)?.written ? candidates.filter(graded) : []
  return open.length ? open : quick
}

// When a concept's questions were answered (its history also has the
// learner's own ratings, which review nothing).
const answeredAt = state => (Array.isArray(state?.history) ? state.history : []).filter(line => Number.isFinite(line.score)).map(line => line.at)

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
