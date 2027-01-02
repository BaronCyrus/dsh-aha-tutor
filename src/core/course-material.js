// A course the learner takes, used as a material of another course, a
// question or a study aid. Nothing is copied: its id names the course, and
// what it says is read from the course each time (host/course-material.js),
// so that it grows as more of the course is taught. It holds what the teacher
// taught, on the board and in words, and the course's outline; never the
// learner's questions, answers or mistakes, which stay with their course.

import { flattenLessons } from './course-model.js'
import { isBrought } from './course-parts.js'

const MATERIAL = /^mat_crs([a-z0-9]{6,37})$/u

// Real materials' ids start with the time they were made, which has not begun
// with these letters since 1999 (see ids.js).
export const courseMaterialId = courseId => `mat_crs${String(courseId).slice(4)}`

// The course a material is, or null for any other material.
export function courseOfMaterial(id) {
  const match = MATERIAL.exec(String(id ?? ''))
  return match ? `crs_${match[1]}` : null
}

// The lessons a course has taught, in its order: those the learner has begun
// and that have a board. An imported course came with its boards, and they
// count from the start. written: the ids of the lessons with a board.
export function taughtLessons(course, progress, written) {
  const boards = new Set(written)
  return flattenLessons(course).filter(({ unit, lesson }) => boards.has(lesson.id) && (isBrought(course, unit) || ['learning', 'done'].includes(progress?.lessons?.[lesson.id]?.status)))
}

// The contents of such a material, over its passages: every unit, and inside
// it the lectures and lessons that were taught. spans: a taught lesson's
// passages by its id, { first, last } counted from 1. Passages move when a
// lesson before them is taught, so an entry has a `key`, the id of what it is
// in the course, and what is bound to it is found again by that (see
// placedSource in contents.js). note: how far a unit is, for prompts.
// picked: the ids of the lessons to list, and no others, when the learner
// picked them (course-cut.js). Those not taught yet are listed as well, with
// the ideas they are on (about), since that is all there is of them.
export function courseOutline(course, spans, { picked = null } = {}) {
  const over = lessons => {
    const own = lessons.map(lesson => spans.get(lesson.id)).filter(Boolean)
    return own.length ? { first: Math.min(...own.map(span => span.first)), last: Math.max(...own.map(span => span.last)) } : {}
  }
  const listed = lesson => (picked ? picked.has(lesson.id) : spans.has(lesson.id))
  const entryOf = lesson => {
    const entry = { title: lesson.title, level: 3, key: lesson.id, ...spans.get(lesson.id) }
    return spans.has(lesson.id) ? entry : { ...entry, note: 'not taught yet', about: ideasOf(lesson).slice(0, 4).join('; ') }
  }
  const entries = (course?.units ?? []).flatMap(unit => {
    const lessons = unit.lectures.flatMap(lecture => lecture.lessons).filter(lesson => !picked || picked.has(lesson.id))
    if (!lessons.length) return []
    const taught = lessons.filter(lesson => spans.has(lesson.id)).length
    return [
      { title: unit.title, level: 1, key: unit.id, ...over(lessons), ...(taught === lessons.length ? {} : { note: taught ? `${taught} of ${picked ? 'the' : 'its'} ${lessons.length} lessons ${picked ? 'picked ' : ''}taught so far` : 'not taught yet' }) },
      ...unit.lectures.filter(lecture => lecture.lessons.some(listed)).flatMap(lecture => [
        { title: lecture.title, level: 2, key: lecture.id, ...over(lecture.lessons) },
        ...lecture.lessons.filter(listed).map(entryOf),
      ]),
    ]
  })
  return { source: 'course', entries }
}

const ideasOf = lesson => (lesson.concepts ?? []).map(concept => concept.name).filter(Boolean)

// The lessons of such a material the learner has not been taught yet, for a
// teacher who is asked something (aheadText in host/context.js). rows: all of
// its lessons, as flattenLessons gives them; spans: as above.
export const lessonsAhead = (rows, spans) => rows.filter(({ lesson }) => !spans.has(lesson.id)).map(({ unit, lesson }) => ({ key: lesson.id, unit: unit.title, title: lesson.title, summary: lesson.summary ?? '', ideas: ideasOf(lesson) }))

// What is known of a course as a material without reading its boards.
export function courseMaterial(course, { taught = 0, total = flattenLessons(course).length } = {}) {
  return {
    id: courseMaterialId(course.id),
    kind: 'course',
    courseId: course.id,
    title: course.title || course.goal || '',
    emoji: course.emoji ?? '',
    taught,
    total,
    brief: { summary: course.summary || course.subtitle || '', topics: (course.units ?? []).map(unit => unit.title), level: course.level ?? '', suggestedGoal: '' },
    filing: course.filing ?? null,
    createdAt: course.createdAt ?? null,
  }
}
