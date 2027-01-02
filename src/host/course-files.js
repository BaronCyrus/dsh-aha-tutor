// What is kept of a course besides its outline, copied for another course that
// has the same lessons: one joined from several (merge.js) or a 进阶版
// (upgrade.js). All of it goes by the ids of lessons, units and concepts, which
// these courses keep.

import { mergeDecks } from '../core/merge.js'

// What a course keeps by lesson, unit or concept.
const FOLDERS = ['boardsDir', 'practiceDir', 'asidesDir', 'handoutsDir', 'sheetsDir', 'quizzesDir', 'unitCardsDir', 'drillsDir']

export function createCourseFiles({ store, pictures }) {
  async function folders(from, to) {
    for (const folder of FOLDERS) await store.copyFiles(store.paths[folder](from), store.paths[folder](to))
  }

  // The answers a course keeps, with their photos copied for the new course:
  // deleting either course then leaves the other its own.
  async function answers(from, to) {
    const progress = await store.readJson(store.paths.progress(from), null)
    const mistakes = (await store.readJson(store.paths.mistakes(from), null))?.items ?? []
    const refs = [...(progress?.evidenceLog ?? []).map(entry => entry.item), ...mistakes.flatMap(entry => entry.attempts ?? [])].filter(holder => holder?.pictures?.length)
    const copies = await pictures.copyAnswers(refs.flatMap(holder => holder.pictures.map(ref => ref.id)), to)
    for (const holder of refs) holder.pictures = holder.pictures.map(ref => (copies.has(ref.id) ? { ...ref, id: copies.get(ref.id) } : ref))
    return { progress, mistakes }
  }

  // The whole-course decks of versions before 1.10 of some courses, as the one
  // deck the new course has.
  async function oldDecks(from, to) {
    const decks = await Promise.all(from.map(async courseId => ({ courseId, deck: await store.readJson(store.paths.cards(courseId), null) })))
    const old = mergeDecks(decks)
    if (old) await store.writeJson(store.paths.cards(to), old)
  }

  return Object.freeze({ folders, answers, oldDecks })
}
