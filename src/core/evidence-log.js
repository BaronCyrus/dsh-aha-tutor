// The recent evidence behind each concept's mastery, kept so that an answer
// graded wrongly can be graded again exactly, and one given by mistake taken
// back: the concept and its review card go back to how they were before that
// answer, take it with its new score (or not at all), then take every later
// answer again, in order and at its own time.

import { applyEvidence, createConceptState } from './mastery.js'
import { createCard, gradeFromScore, review } from './srs.js'

export const EVIDENCE_KEPT = 50

const scored = evidence => evidence?.kind !== 'reexplain' && evidence?.kind !== 'self' && Number.isFinite(Number(evidence?.score))
// A concept's state without its history (the history is rebuilt on replay).
const withoutHistory = ({ history, ...state }) => state

// One piece of evidence applied to a concept and its review card (an
// answer with a score also schedules the concept's next review).
export function takeEvidence(state, card, evidence, at) {
  const next = applyEvidence(state, evidence, at)
  if (!scored(evidence)) return { state: next, card }
  return { state: next, card: review(card ?? createCard(state.id, at), gradeFromScore(Number(evidence.score), evidence.confidence), at) }
}

// What a concept was before a piece of evidence (null: not seen yet).
export function stateBefore(state, card) {
  return { state: state ? withoutHistory(state) : null, card: card ?? null }
}

// entry: { id, at (ISO), lessonId, conceptIds, evidence, before: { [conceptId]:
// stateBefore }, item? }. item: { key, response } for an answer to a question
// kept in the course (see itemKey), so that a fix of the question can grade
// it again.
export function logEvidence(progress, entry) {
  progress.evidenceLog = [...(Array.isArray(progress.evidenceLog) ? progress.evidenceLog : []), entry].slice(-EVIDENCE_KEPT)
}

// A question by where its course keeps it: a lesson's practice, a unit
// quiz, the check of a lesson step or a set on one concept; or a question
// of a mock paper (whose exam may belong to a course, see host/exams.js); or
// one of a paper the learner learns from, or a variant of it
// (host/test-paper-shelf.js). Null for one kept outside a course.
export function itemKey(source) {
  if (source?.kind === 'original') return `original:${source.paperId}:${source.questionId}`
  if (source?.kind === 'variant') return `variant:${source.paperId}:${source.questionId}:${source.itemId}`
  if (source?.kind === 'paper') return `paper:${source.paperId}:${source.itemId}`
  if (source?.kind === 'practice') return `practice:${source.lessonId}:${source.itemId}`
  if (source?.kind === 'quiz') return `quiz:${source.unitId}:${source.itemId}`
  if (source?.kind === 'check') return `check:${source.lessonId}:${source.stepId}`
  if (source?.kind === 'drill') return `drill:${source.conceptId}:${source.itemId}`
  return null
}

// The logged answers to a question, oldest first, but one (the answer being
// checked).
export function answersTo(progress, key, except = null) {
  if (!key) return []
  return (Array.isArray(progress?.evidenceLog) ? progress.evidenceLog : []).filter(entry => entry.item?.key === key && entry.id !== except && scored(entry.evidence))
}

// The concepts of the logged answer at index, worked out again from how each
// was before it: with evidence in its place (null: without that answer),
// then with every later answer. Every piece of evidence adds one line to a
// concept's history, so the lines from that answer on are the last ones and
// are written again. known(conceptId) gives a concept's name, or null for
// one the course no longer has. Returns the concepts it changed.
function replay(progress, log, index, evidence, known) {
  const entry = log[index]
  const later = log.slice(index + 1)
  progress.concepts ??= {}
  progress.reviews ??= {}
  const changed = []
  for (const conceptId of entry.conceptIds ?? []) {
    const name = known(conceptId)
    const base = entry.before?.[conceptId]
    if (name === null || name === undefined || (!base && !evidence)) continue
    const after = later.filter(item => item.conceptIds?.includes(conceptId))
    const history = (progress.concepts[conceptId]?.history ?? []).slice(0, -1 - after.length)
    let state = base?.state ? { ...base.state, history } : null
    let card = base?.card ?? null
    const take = (one, at) => ({ state, card } = takeEvidence(state ?? { ...createConceptState(conceptId, name), history }, card, one, Date.parse(at)))
    if (evidence) take(evidence, entry.at)
    for (const item of after) {
      item.before = { ...item.before, [conceptId]: stateBefore(state, card) }
      take(item.evidence, item.at)
    }
    // Not seen before that answer, nor since: not seen at all.
    if (state) progress.concepts[conceptId] = state
    else delete progress.concepts[conceptId]
    if (card) progress.reviews[conceptId] = card
    else delete progress.reviews[conceptId]
    changed.push(conceptId)
  }
  return changed
}

// Grade a logged answer again. patch changes its evidence (a new score, and
// no error tag once it is right). Returns the concepts it changed (see
// replay), or null when the answer is no longer in the log or has no score.
export function correctEvidence(progress, id, patch, { known = conceptId => conceptId, at = new Date().toISOString() } = {}) {
  const log = Array.isArray(progress.evidenceLog) ? progress.evidenceLog : []
  const index = log.findIndex(entry => entry.id === id)
  if (index < 0) return null
  const entry = log[index]
  const evidence = { ...entry.evidence, ...patch }
  if (!scored(entry.evidence) || !scored(evidence)) return null
  const conceptIds = replay(progress, log, index, evidence, known)
  entry.corrected = { score: entry.corrected?.score ?? entry.evidence.score, at }
  entry.evidence = evidence
  return { conceptIds }
}

// Take back a logged answer given by mistake: its concepts and their reviews
// are as if it had never been given, and it leaves the log. Returns the
// concepts it changed and the answer's photos, or null when the answer is no
// longer in the log or has no score.
export function withdrawEvidence(progress, id, { known = conceptId => conceptId } = {}) {
  const log = Array.isArray(progress.evidenceLog) ? progress.evidenceLog : []
  const index = log.findIndex(entry => entry.id === id)
  if (index < 0 || !scored(log[index].evidence)) return null
  const conceptIds = replay(progress, log, index, null, known)
  const [entry] = log.splice(index, 1)
  return { conceptIds, pictures: entry.item?.pictures ?? [] }
}
