// What a lesson builds on that the learner has yet to get, read from what is
// kept of the course and the study plan (see core/prerequisites.js).

import { shakyIdeas } from '../core/prerequisites.js'

// options: as shakyIdeas takes them (own). A lesson counts as gone through
// when it is finished, ticked by hand on the plan, or was left on one of its
// last two steps without being closed.
export async function readShaky(store, course, progress, lessonId, options = {}) {
  const lessons = progress.lessons ?? {}
  const learned = new Set(Object.keys(lessons).filter(id => lessons[id]?.status === 'done'))
  const find = () => shakyIdeas(course, progress, lessonId, { ...options, learned })
  const fresh = ideas => ideas.filter(idea => idea.kind === 'new')
  if (!fresh(find()).length) return find()
  const checks = (await store.readJson(store.paths.plan(), null))?.checks
  for (const check of Array.isArray(checks) ? checks : []) if (check?.kind === 'lesson') learned.add(check.refId)
  for (const { lessonId: id } of fresh(find())) {
    if (lessons[id]?.status !== 'learning' || learned.has(id)) continue
    const steps = (await store.readJson(store.paths.board(course.id, id), null))?.steps?.length ?? 0
    if (steps && (lessons[id].stepIndex ?? 0) >= steps - 2) learned.add(id)
  }
  return find()
}
