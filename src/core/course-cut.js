// A part of one of the learner's courses, picked by its units and lessons: to
// review it, or as a material of another course or a question (a cut of the
// course, see course-material.js for a whole one). Nothing is copied. A cut
// has an id of its own among the materials, and the host keeps which course
// and which units and lessons it stands for (host/course-material.js). A unit
// picked whole is kept by its own id, so that a lesson it gets later belongs
// to the cut as well.

import { courseOfMaterial } from './course-material.js'
import { flattenLessons, shortCourseTitle } from './course-model.js'
import { newId } from './ids.js'

const CUT = /^mat_cut[a-z0-9]{6,37}$/u

// Real materials' ids start with the time they were made, which has not begun
// with these letters since 2001 (see ids.js).
export const newCutId = () => `mat_cut${newId('mat').slice(4)}`
export const isCut = id => CUT.test(String(id ?? ''))

// Whether a material is what the learner was taught in a course of theirs, all
// of it or a part.
export const isCourseMaterial = id => isCut(id) || courseOfMaterial(id) !== null

// The lessons of a unit, of a course or of a row of the map (overview.js).
const lessonsOf = unit => (unit.lectures ? unit.lectures.flatMap(lecture => lecture.lessons) : unit.lessons ?? [])

// What was picked of a course, in the one form it is kept in. keys: the ids of
// units and lessons, in any order; null for the whole course. Returns null for
// all of it, or the ids in the course's order, a unit's in place of those of
// all its lessons. Empty when nothing of it is in the course.
export function pickOf(course, keys) {
  if (!keys) return null
  const picked = new Set(keys)
  const units = (course?.units ?? []).filter(unit => lessonsOf(unit).length)
  const kept = units.map(unit => {
    const lessons = lessonsOf(unit).map(lesson => lesson.id)
    const own = picked.has(unit.id) ? lessons : lessons.filter(id => picked.has(id))
    return own.length === lessons.length ? [unit.id] : own
  })
  return units.length && kept.every((own, index) => own[0] === units[index].id) ? null : kept.flat()
}

// The lessons a pick holds, as flattenLessons gives them.
export function pickedLessons(course, keys) {
  if (!keys) return flattenLessons(course)
  const wanted = new Set(keys)
  return flattenLessons(course).filter(({ unit, lesson }) => wanted.has(unit.id) || wanted.has(lesson.id))
}

// How many things a cut's name lists, and how long each may be.
const NAMED = 2
const NAME_CHARS = 24
const clip = value => ([...value].length > NAME_CHARS ? `${[...value].slice(0, NAME_CHARS).join('')}…` : value)

// The titles of what was picked: of a unit picked whole, else of its lessons.
export function pickedTitles(course, keys) {
  const wanted = new Set(keys ?? [])
  return (course?.units ?? []).flatMap(unit => (wanted.has(unit.id) ? [unit.title] : lessonsOf(unit).filter(lesson => wanted.has(lesson.id)).map(lesson => lesson.title)))
}

// What a cut is called: "高中数学 · 导数的概念、求导法则 +3".
export function cutTitle(course, keys) {
  const titles = pickedTitles(course, keys)
  const names = titles.slice(0, NAMED).map(clip).join(/^(?:zh|ja)/iu.test(String(course.language ?? '')) ? '、' : ', ')
  return `${shortCourseTitle(course.title)} · ${names}${titles.length > NAMED ? ` +${titles.length - NAMED}` : ''}`
}
