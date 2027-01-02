// Reads a course as a material (core/course-material.js) from the course's
// own files: its outline, and what the teacher taught in it so far. Of a part
// of a course (core/course-cut.js) only that; which part, is kept in one file
// for all of them.

import { taughtText } from '../core/board-script.js'
import { scrubPages } from '../core/citations.js'
import { courseMaterial, courseMaterialId, courseOfMaterial, courseOutline, lessonsAhead, taughtLessons } from '../core/course-material.js'
import { cutTitle, isCut, newCutId, pickedLessons, pickedTitles, pickOf } from '../core/course-cut.js'
import { partOf } from '../core/course-parts.js'
import { chunkText } from './materials.js'

// Where a course goes on being taught: itself, or, once it was joined with
// others (host/merge.js), the units that came from it in the course made of
// them, or, once it is archived, the 进阶版 made from it (host/upgrade.js).
// Returns the course with those units, and whose files they are in.
async function goesOnIn(store, course) {
  const own = new Set([course.id, ...(course.parts ?? []).map(part => part.courseId)])
  let home = course
  // Either of these can be joined, or taken on to a new goal, again.
  for (let hop = 0; home.archived && (home.mergedInto || home.continuedIn) && hop < 8; hop += 1) {
    const next = await store.readJson(store.paths.course(home.mergedInto ?? home.continuedIn), null)
    if (!next?.units) break
    // A 进阶版 is the whole course, with the units it has got since.
    if (!home.mergedInto && own.has(home.id)) own.add(next.id)
    home = next
  }
  const units = home === course ? course.units : home.units.filter(unit => own.has(partOf(home, unit.id)?.courseId ?? home.id))
  return units.length ? { course: { ...course, units }, home: home.id } : { course, home: course.id }
}

// The parts of courses that are used as materials, by their ids: { courseId,
// keys, at }, keys as pickOf gives them.
const cutsOf = value => (value?.cuts && typeof value.cuts === 'object' ? value.cuts : {})
export const readCuts = async store => cutsOf(await store.readJson(store.paths.courseCuts(), null))

// The materials some picks are, for what is to be made from them: [{ courseId,
// keys }], keys being ids of units and lessons, null for the whole course. One
// that was picked before is the same material. A course that is gone, or has
// nothing of what was picked any more, is left out.
export async function keepCuts(store, picks) {
  const wanted = []
  for (const { courseId, keys } of picks) {
    const course = await store.readJson(store.paths.course(courseId), null)
    if (course?.status !== 'ready' || !course.units?.length) continue
    const kept = pickOf(course, keys)
    if (!kept || kept.length) wanted.push({ courseId, keys: kept })
  }
  const same = (a, b) => a.courseId === b.courseId && JSON.stringify(a.keys) === JSON.stringify(b.keys)
  const ids = []
  if (wanted.some(({ keys }) => keys)) {
    await store.updateJson(store.paths.courseCuts(), null, stored => {
      const cuts = { ...cutsOf(stored) }
      for (const pick of wanted) {
        const id = pick.keys ? Object.keys(cuts).find(known => same(cuts[known], pick)) ?? newCutId() : courseMaterialId(pick.courseId)
        if (pick.keys) cuts[id] ??= { ...pick, at: new Date().toISOString() }
        ids.push(id)
      }
      return { cuts }
    })
  } else {
    ids.push(...wanted.map(({ courseId }) => courseMaterialId(courseId)))
  }
  return (await Promise.all(ids.map(id => readCourseMeta(store, id)))).filter(Boolean)
}

// The parts of a course that is deleted are nothing any more.
export async function dropCuts(store, courseId) {
  const mine = cuts => Object.keys(cuts).filter(id => cuts[id].courseId === courseId)
  if (!mine(await readCuts(store)).length) return
  await store.updateJson(store.paths.courseCuts(), null, stored => {
    const cuts = { ...cutsOf(stored) }
    for (const id of mine(cuts)) delete cuts[id]
    return { cuts }
  })
}

// The course a material is, or is a part of: where it is taught, its lessons
// (rows) and those of them it has taught; null when there is no such course, it
// has no outline yet, or none of what was picked is in it any more. cuts: what
// readCuts gave, for who asks about many.
async function taughtCourse(store, id, cuts) {
  const cut = isCut(id) ? (cuts ?? await readCuts(store))[id] : null
  const courseId = cut?.courseId ?? courseOfMaterial(id)
  const found = courseId ? await store.readJson(store.paths.course(courseId), null) : null
  if (!found?.units?.length || found.status !== 'ready') return null
  const { course, home } = await goesOnIn(store, found)
  const rows = pickedLessons(course, cut?.keys ?? null)
  if (!rows.length) return null
  const [progress, written] = await Promise.all([store.readJson(store.paths.progress(home), null), store.listIds(store.paths.boardsDir(home), 'les')])
  const own = new Set(rows.map(({ lesson }) => lesson.id))
  return { id, keys: cut?.keys ?? null, course, home, rows, taught: taughtLessons(course, progress, written).filter(({ lesson }) => own.has(lesson.id)) }
}

// What is known of it without its text. A part is called by what was picked,
// and knows the course it is of (courseTitle) and which part it is (keys).
function metaOf({ id, keys, course, rows }, taught) {
  const meta = courseMaterial(course, { taught, total: rows.length })
  return keys ? { ...meta, id, title: cutTitle(course, keys), courseTitle: meta.title, keys, brief: { ...meta.brief, summary: '', topics: pickedTitles(course, keys) } } : meta
}

// What it is, without its text.
export async function readCourseMeta(store, id, cuts) {
  const found = await taughtCourse(store, id, cuts)
  return found && metaOf(found, found.taught.length)
}

// What every part that was picked so far is.
export async function readCutMetas(store) {
  const cuts = await readCuts(store)
  return (await Promise.all(Object.keys(cuts).map(id => readCourseMeta(store, id, cuts).catch(() => null)))).filter(Boolean)
}

// The material with its passages, a lesson after another, as readMaterials
// (context.js) gives any other. The pages a board names are those of that
// course's books, which another course may not have: they are left out.
// ahead: what of it is still to be taught, which has no passages.
export async function readCourseMaterial(store, id) {
  const found = await taughtCourse(store, id)
  if (!found) return null
  const { course, home, rows, taught, keys } = found
  const boards = await Promise.all(taught.map(({ lesson }) => store.readJson(store.paths.board(home, lesson.id), null)))
  const chunks = []
  const spans = new Map()
  taught.forEach(({ lesson }, index) => {
    const first = chunks.length + 1
    for (const chunk of chunkText(scrubPages(taughtText(boards[index])), { section: lesson.title.slice(0, 80) })) chunks.push({ id: `c${chunks.length + 1}`, ...chunk })
    if (chunks.length >= first) spans.set(lesson.id, { first, last: chunks.length })
  })
  // What the learner picked is listed lesson by lesson: a part, or all of a
  // course they have not begun.
  const picked = keys || !spans.size ? new Set(rows.map(({ lesson }) => lesson.id)) : null
  return { meta: { ...metaOf(found, spans.size), chars: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0), outline: courseOutline(course, spans, { picked }), ahead: lessonsAhead(rows, spans) }, chunks }
}
