// Which lessons of a course the learner has begun, and how well they know
// them, read from what is kept of the course and the study plan (see
// core/learned.js).

import { learnedLessons } from '../core/learned.js'
import { readProgress } from './context.js'

// Returns { progress, learned }.
export async function readLearned(store, course) {
  const [progress, written, plan] = await Promise.all([
    readProgress(store, course.id),
    store.listIds(store.paths.asidesDir(course.id), 'les'),
    store.readJson(store.paths.plan(), null),
  ])
  // Something asked at the board of a lesson still on its first step.
  const asked = new Set()
  for (const id of written) {
    if (['learning', 'done'].includes(progress.lessons?.[id]?.status)) continue
    if ((await store.readJson(store.paths.asides(course.id, id), null))?.items?.length) asked.add(id)
  }
  const ticked = new Set((Array.isArray(plan?.checks) ? plan.checks : []).filter(check => check?.kind === 'lesson').map(check => check.refId))
  return { progress, learned: learnedLessons(course, progress, { asked, ticked }) }
}
