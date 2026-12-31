// A course the learner takes, used as a material of another course, a
// question or a study aid. Nothing is copied: its id names the course, and
// what it says is read from the course each time (host/course-material.js),
// so that it grows as more of the course is taught. It holds what the teacher
// taught, on the board and in words, and the course's outline; never the
// learner's questions, answers or mistakes, which stay with their course.

import { flattenLessons } from './course-model.js'
import { partOf } from './course-parts.js'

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
  const brought = unit => course?.origin?.kind === 'pack' || partOf(course, unit.id)?.brought
  return flattenLessons(course).filter(({ unit, lesson }) => boards.has(lesson.id) && (brought(unit) || ['learning', 'done'].includes(progress?.lessons?.[lesson.id]?.status)))
}

// The contents of such a material, over its passages: every unit, and inside
// it the lectures and lessons that were taught. spans: a taught lesson's
// passages by its id, { first, last } counted from 1. Passages move when a
// lesson before them is taught, so an entry has a `key`, the id of what it is
// in the course, and what is bound to it is found again by that (see
// placedSource in contents.js). note: how far a unit is, for prompts.
export function courseOutline(course, spans) {
  const over = lessons => {
    const own = lessons.map(lesson => spans.get(lesson.id)).filter(Boolean)
    return own.length ? { first: Math.min(...own.map(span => span.first)), last: Math.max(...own.map(span => span.last)) } : {}
  }
  const entries = (course?.units ?? []).flatMap(unit => {
    const lessons = unit.lectures.flatMap(lecture => lecture.lessons)
    const taught = lessons.filter(lesson => spans.has(lesson.id)).length
    return [
      { title: unit.title, level: 1, key: unit.id, ...over(lessons), ...(taught === lessons.length ? {} : { note: taught ? `${taught} of its ${lessons.length} lessons taught so far` : 'not taught yet' }) },
      ...unit.lectures.filter(lecture => lecture.lessons.some(lesson => spans.has(lesson.id))).flatMap(lecture => [
        { title: lecture.title, level: 2, key: lecture.id, ...over(lecture.lessons) },
        ...lecture.lessons.filter(lesson => spans.has(lesson.id)).map(lesson => ({ title: lesson.title, level: 3, key: lesson.id, ...spans.get(lesson.id) })),
      ]),
    ]
  })
  return { source: 'course', entries }
}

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
