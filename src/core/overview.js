// 总导图, the map of all the learner's courses (drawn by src/ui/Overview.jsx):
// what it is told of each, lesson by lesson: how far the learner is, how well
// they know it and what is due again. Only what the map shows goes along, for
// there can be hundreds of lessons. Pure functions over plain data.

import { taughtLessons } from './course-material.js'
import { conceptIndex, flattenLessons, lessonStatus } from './course-model.js'
import { lessonStage, masteryStage } from './mastery.js'
import { dueMistakes, mistakeState } from './mistakes.js'

// What is due again in a course by now, each with its place: the lesson it is
// of, or else the unit (a question of its quiz on no idea of the course), or
// the course. First the mistakes (entry), then the concepts to be reviewed
// (conceptId) that no such mistake is on, both the longest due first. book: the
// course's mistakes (host/mistakes.js entries).
export function dueIn(course, progress, book, now = Date.now()) {
  const index = conceptIndex(course)
  const lessons = new Set(flattenLessons(course).map(({ lesson }) => lesson.id))
  const units = new Set(course.units.map(unit => unit.id))
  const covered = new Set()
  const mistakes = dueMistakes(book, now).map(entry => {
    const on = [...(entry.item?.conceptIds ?? []), ...(entry.conceptIds ?? [])].filter(id => index.has(id))
    for (const id of on) covered.add(id)
    const place = lessons.has(entry.lessonId) ? entry.lessonId : on.length ? index.get(on[0]).lessonId : units.has(entry.unitId) ? entry.unitId : course.id
    return { place, entry, dueAt: Date.parse(mistakeState(entry).dueAt) }
  })
  const concepts = Object.entries(progress?.reviews ?? {})
    .map(([id, card]) => ({ place: index.get(id)?.lessonId, conceptId: id, dueAt: Date.parse(card?.dueAt) }))
    .filter(({ place, conceptId, dueAt }) => place && dueAt <= now && !covered.has(conceptId))
    .sort((a, b) => a.dueAt - b.dueAt)
  return [...mistakes, ...concepts]
}

// When the learner was last in a course, as far as its progress tells.
function lastIn(progress) {
  const times = [...Object.values(progress?.lessons ?? {}).map(state => state?.lastAt), progress?.events?.at(-1)?.at].filter(Boolean)
  return times.sort().at(-1) ?? null
}

// A course as the map shows it. written: the ids of its lessons with a board.
// One still being made has no lessons yet to show.
export function mapRow(course, { progress = null, written = [], book = [], now = Date.now() } = {}) {
  const row = {
    id: course.id,
    title: course.title || course.goal || '',
    emoji: course.emoji ?? '📘',
    status: course.status,
    archived: course.archived === true,
    filing: course.filing ?? null,
    createdAt: course.createdAt ?? null,
    lastAt: lastIn(progress),
    units: [],
  }
  if (course.status !== 'ready') return row
  const due = new Map()
  for (const { place } of dueIn(course, progress, book, now)) due.set(place, (due.get(place) ?? 0) + 1)
  const dueAt = place => (due.has(place) ? { due: due.get(place) } : {})
  const taught = new Set(taughtLessons(course, progress, written).map(({ lesson }) => lesson.id))
  return {
    ...row,
    ...dueAt(course.id),
    units: (course.units ?? []).map(unit => ({
      id: unit.id,
      title: unit.title,
      ...dueAt(unit.id),
      lessons: unit.lectures.flatMap(lecture => lecture.lessons.map(lesson => ({
        id: lesson.id,
        title: lesson.title,
        chapter: lecture.title,
        summary: lesson.summary ?? '',
        minutes: lesson.estMinutes,
        status: lessonStatus(progress, lesson.id),
        ...lessonStage(lesson, progress),
        // Whether the teacher has taught it, so that there is something to read.
        taught: taught.has(lesson.id),
        ...dueAt(lesson.id),
        ideas: (lesson.concepts ?? []).map(({ id, name }) => ({ name, stage: masteryStage(progress?.concepts?.[id]) })),
      }))),
    })),
  }
}
