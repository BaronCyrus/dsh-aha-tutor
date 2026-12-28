// The review round before an exam: every concept the exam covers and the
// learner has learned is asked once more in the last days before it, also
// when its own review would come only after the exam. Nothing is written to
// the review schedule: a round is worked out from the exam's day and the
// answers there are, so an exam taken off the plan takes its round along.
// When a round starts and what each day takes of it: see core/planner.js.
// Pure functions over plain data; days are local calendar days (YYYY-MM-DD).

import { squeeze } from './citations.js'
import { conceptIndex, flattenLessons } from './course-model.js'
import { MASTERY_STAGES, masteryStage } from './mastery.js'
import { addDays, ROUND_DAYS, toDay } from './planner.js'

// Long enough to be told apart when it is found inside another name: two
// characters of Chinese, Japanese or Korean, four of other scripts.
const telling = name => name.length >= (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(name) ? 2 : 4)

// The concepts of a course an exam covers, with how much each matters
// (1–3): those its topics name. A topic without any (the learner typed it
// in) takes the concepts, lessons and units whose name holds its name, or
// the other way round; so does one that may name only some of its concepts
// (mapped: false, a structure from 1.24 or earlier). unmatched lists the
// topics that still have none. When no topic has any, the exam covers the
// whole course (whole).
export function examScope(course, topics = [], { mapped = false } = {}) {
  const concepts = conceptIndex(course)
  const places = flattenLessons(course).flatMap(({ unit, lecture, lesson }) => (lesson.concepts ?? []).map(concept => ({
    id: concept.id,
    names: [concept.name, lesson.title, lecture?.title, unit?.title].map(squeeze).filter(telling),
  })))
  const weights = new Map()
  const unmatched = []
  for (const topic of topics) {
    const ids = (topic.conceptIds ?? []).filter(id => concepts.has(id))
    const name = squeeze(topic.name)
    if ((!ids.length || !mapped) && telling(name)) ids.push(...places.filter(place => place.names.some(other => other.includes(name) || name.includes(other))).map(place => place.id))
    if (!ids.length) unmatched.push(topic.name)
    for (const id of ids) weights.set(id, Math.max(weights.get(id) ?? 1, Number(topic.weight) || 1))
  }
  const whole = !weights.size
  if (whole) for (const id of concepts.keys()) weights.set(id, 1)
  return { weights, unmatched, whole }
}

// The day a concept was last reviewed: answered right (a miss is not a
// review done), or its review ticked by hand.
function reviewedOn({ card, tickedOn }) {
  const answered = card?.lastReviewedAt && card.intervalDays >= 1 ? toDay(new Date(card.lastReviewedAt)) : ''
  return [answered, tickedOn ?? ''].sort().at(-1) || null
}

// The day from which a review counts for a learner who opens a round on
// their own: its start, or before that the last week, so that starting early
// does not ask the same concepts again.
export const countsSince = (start, today) => (start <= today ? start : addDays(today, -ROUND_DAYS))

// Where a round stands. concepts: the learned ones, each { id, state, card,
// weight, tickedOn, … }. Returns the ones not reviewed since that day,
// weakest first and the more important ones first among equals (left, each
// with its rank and the day its own review is due), how many are done, and
// how many of those today (doneToday, without the ones first learned today).
export function roundState({ concepts, since, today }) {
  const stage = entry => MASTERY_STAGES.indexOf(masteryStage(entry.state))
  const known = entry => Number(entry.state?.pKnown) || 0
  const reviewed = concepts.map(entry => ({ entry, day: reviewedOn(entry) }))
  const isDone = ({ day }) => Boolean(day) && day >= since
  const learnedToday = ({ entry }) => Boolean(entry.state?.history?.[0]) && toDay(new Date(entry.state.history[0].at)) === today
  const left = reviewed.filter(row => !isDone(row)).map(({ entry }) => entry)
    .sort((a, b) => stage(a) - stage(b) || b.weight - a.weight || known(a) - known(b))
    .map((entry, rank) => ({ ...entry, rank, dueDay: entry.card ? toDay(new Date(entry.card.dueAt)) : null }))
  return {
    left,
    done: concepts.length - left.length,
    doneToday: reviewed.filter(row => isDone(row) && row.day === today && !learnedToday(row)).length,
  }
}
