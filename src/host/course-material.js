// Reads a course as a material (core/course-material.js) from the course's
// own files: its outline, and what the teacher taught in it so far.

import { taughtText } from '../core/board-script.js'
import { scrubPages } from '../core/citations.js'
import { courseMaterial, courseOfMaterial, courseOutline, taughtLessons } from '../core/course-material.js'
import { partOf } from '../core/course-parts.js'
import { chunkText } from './materials.js'

// Where a course goes on being taught: itself, or, once it was joined with
// others (host/merge.js), the units that came from it in the course made of
// them. Returns the course with those units, and whose files they are in.
async function goesOnIn(store, course) {
  const own = new Set([course.id, ...(course.parts ?? []).map(part => part.courseId)])
  let home = course
  // A merged course can be joined with others again.
  for (let hop = 0; home.archived && home.mergedInto && hop < 8; hop += 1) {
    const next = await store.readJson(store.paths.course(home.mergedInto), null)
    if (!next?.units) break
    home = next
  }
  const units = home === course ? course.units : home.units.filter(unit => own.has(partOf(home, unit.id)?.courseId))
  return units.length ? { course: { ...course, units }, home: home.id } : { course, home: course.id }
}

// The course a material is, where it is taught and the lessons it has taught;
// null when there is no such course, or it has no outline yet.
async function taughtCourse(store, id) {
  const found = await store.readJson(store.paths.course(courseOfMaterial(id)), null)
  if (!found?.units?.length || found.status !== 'ready') return null
  const { course, home } = await goesOnIn(store, found)
  const [progress, written] = await Promise.all([store.readJson(store.paths.progress(home), null), store.listIds(store.paths.boardsDir(home), 'les')])
  return { course, home, taught: taughtLessons(course, progress, written) }
}

// What it is, without its text.
export async function readCourseMeta(store, id) {
  const found = await taughtCourse(store, id)
  return found && courseMaterial(found.course, { taught: found.taught.length })
}

// The material with its passages, a lesson after another, as readMaterials
// (context.js) gives any other. The pages a board names are those of that
// course's books, which another course may not have: they are left out.
export async function readCourseMaterial(store, id) {
  const found = await taughtCourse(store, id)
  if (!found) return null
  const { course, home, taught } = found
  const boards = await Promise.all(taught.map(({ lesson }) => store.readJson(store.paths.board(home, lesson.id), null)))
  const chunks = []
  const spans = new Map()
  taught.forEach(({ lesson }, index) => {
    const first = chunks.length + 1
    for (const chunk of chunkText(scrubPages(taughtText(boards[index])), { section: lesson.title.slice(0, 80) })) chunks.push({ id: `c${chunks.length + 1}`, ...chunk })
    if (chunks.length >= first) spans.set(lesson.id, { first, last: chunks.length })
  })
  const meta = courseMaterial(course, { taught: spans.size })
  return { meta: { ...meta, chars: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0), outline: courseOutline(course, spans) }, chunks }
}
