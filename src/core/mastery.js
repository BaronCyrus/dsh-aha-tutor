// Concept mastery tracking: Bayesian Knowledge Tracing whose slip/guess
// parameters are adjusted by how the learner answered (confidence, hints,
// hesitation), so a lucky guess counts for little and a confident mistake
// is flagged as a likely misconception, until two right answers in a row
// (the second not a guess) show it is overcome. A high estimate alone is not
// "mastered" yet: that also takes MASTERED_ANSWERS and a later day.

import { toDay } from './planner.js'

export const BKT_DEFAULTS = Object.freeze({
  pInit: 0.2,
  pTransit: 0.15,
  pSlip: 0.1,
  pGuess: 0.2,
})

export const MASTERY_LEVELS = Object.freeze([
  { id: 'struggling', min: 0 },
  { id: 'learning', min: 0.4 },
  { id: 'proficient', min: 0.7 },
  { id: 'mastered', min: 0.9 },
])

const CONFIDENCE = new Set(['sure', 'unsure', 'guess'])
const EVIDENCE_KINDS = new Set(['check', 'practice', 'quiz', 'project', 'flashcard', 'reexplain', 'self'])
const HISTORY_LIMIT = 50
const MISCONCEPTION_LIMIT = 10
const MISCONCEPTION_CLEARED_AFTER = 2

// What shows that a concept is mastered, besides a high estimate: this many
// right answers in a row, each without a hint and not a guess, at least one
// of them on a later day than the first, and at least one to a question the
// learner answers without options to pick from; a question counts once a day.
// Days are the learner's own calendar days, as in the mistake book.
export const MASTERED_ANSWERS = 3
export const MASTERED_PERCENT = 90
const NO_PROOF = Object.freeze({ count: 0, first: null, last: null, questions: Object.freeze([]), written: false })
// Answered by picking or arranging what is given; any other kind is typed or
// worked out.
const PICKED_KINDS = new Set(['choice', 'multi', 'order'])
export const isWrittenKind = kind => typeof kind === 'string' && !PICKED_KINDS.has(kind)
// Questions remembered for the day, far more than MASTERED_ANSWERS needs.
const QUESTIONS_KEPT = 20

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const round4 = (value) => Math.round(value * 10000) / 10000

export function createConceptState(id, name = '', params = {}) {
  if (typeof id !== 'string' || !id) throw new TypeError('concept id must be a non-empty string')
  const pInit = clamp(Number(params.pInit ?? BKT_DEFAULTS.pInit), 0.01, 0.99)
  return {
    id,
    name: String(name || id),
    pKnown: pInit,
    attempts: 0,
    correct: 0,
    streak: 0,
    fragile: 0,
    reexplains: 0,
    proof: NO_PROOF,
    lastSeenAt: null,
    misconceptions: [],
    history: [],
  }
}

// Evidence shape:
//   kind:       one of EVIDENCE_KINDS (default 'practice')
//   score:      0..1 (partial credit allowed); required except for 'reexplain'
//   correct, partial: whether it was right or partly right, when the grader
//               said so
//   confidence: 'sure' | 'unsure' | 'guess' (optional)
//   hintsUsed:  number of hints shown before answering
//   timeMs / expectedMs: answer time vs. expected time, for hesitation
//   errorTag:   short label of the mistake type, recorded for confident errors
//   question:   a fingerprint of the question answered (itemSig), when known
//   itemKind:   its kind (choice, blank, number, …), when known
//   rating:     1..5 self-rating, only for kind 'self'
export function applyEvidence(state, evidence, now = Date.now()) {
  const kind = EVIDENCE_KINDS.has(evidence?.kind) ? evidence.kind : 'practice'
  const at = new Date(now).toISOString()
  const next = {
    ...state,
    proof: proofAfter(proofOf(state), { ...evidence, kind }, at),
    misconceptions: [...state.misconceptions],
    history: [...state.history],
    lastSeenAt: at,
  }

  if (kind === 'reexplain') {
    // Asking for another explanation is weak negative evidence and no learning step.
    next.reexplains += 1
    next.pKnown = round4(clamp(next.pKnown * 0.9, 0.01, 0.99))
    pushHistory(next, { kind, at: next.lastSeenAt, pKnown: next.pKnown })
    return next
  }

  if (kind === 'self') {
    const rating = clamp(Math.round(Number(evidence.rating) || 3), 1, 5)
    const target = (rating - 1) / 4
    next.pKnown = round4(clamp(next.pKnown * 0.8 + target * 0.2, 0.01, 0.99))
    pushHistory(next, { kind, rating, at: next.lastSeenAt, pKnown: next.pKnown })
    return next
  }

  const score = clamp(Number(evidence.score), 0, 1)
  if (!Number.isFinite(score)) throw new TypeError('evidence.score must be a number between 0 and 1')
  const confidence = CONFIDENCE.has(evidence.confidence) ? evidence.confidence : null
  const { pSlip, pGuess } = adjustedParams(evidence, confidence)
  const prior = next.pKnown

  // Partial credit: mix the posteriors for a correct and an incorrect observation.
  const pCorrect = prior * (1 - pSlip) + (1 - prior) * pGuess
  const posteriorIfCorrect = (prior * (1 - pSlip)) / pCorrect
  const posteriorIfWrong = (prior * pSlip) / (1 - pCorrect)
  const posterior = score * posteriorIfCorrect + (1 - score) * posteriorIfWrong
  const pTransit = kind === 'quiz' ? BKT_DEFAULTS.pTransit / 2 : BKT_DEFAULTS.pTransit
  next.pKnown = round4(clamp(posterior + (1 - posterior) * pTransit, 0.01, 0.99))

  next.attempts += 1
  const isCorrect = score >= 0.6
  if (isCorrect) {
    next.correct += 1
    next.streak += 1
    if (confidence === 'unsure' || confidence === 'guess') next.fragile += 1
    // The streak starts again at every mistake, so these are right answers
    // since the last one.
    if (next.streak >= MISCONCEPTION_CLEARED_AFTER && confidence !== 'guess') next.misconceptions = []
  } else {
    next.streak = 0
    if (confidence === 'sure') {
      const tag = String(evidence.errorTag || 'confident-error').slice(0, 80)
      next.misconceptions = [tag, ...next.misconceptions.filter((item) => item !== tag)].slice(0, MISCONCEPTION_LIMIT)
    }
  }

  pushHistory(next, {
    kind,
    score: round4(score),
    confidence,
    at: next.lastSeenAt,
    pKnown: next.pKnown,
  })
  return next
}

function adjustedParams(evidence, confidence) {
  let pSlip = BKT_DEFAULTS.pSlip
  let pGuess = BKT_DEFAULTS.pGuess
  if (confidence === 'guess') pGuess = 0.5
  else if (confidence === 'unsure') pGuess = 0.32
  else if (confidence === 'sure') pSlip = 0.05

  const hints = clamp(Math.floor(Number(evidence.hintsUsed) || 0), 0, 5)
  pGuess += hints * 0.08

  const timeMs = Number(evidence.timeMs)
  const expectedMs = Number(evidence.expectedMs)
  if (timeMs > 0 && expectedMs > 0 && timeMs > expectedMs * 2) pGuess += 0.08

  return { pSlip: clamp(pSlip, 0.01, 0.4), pGuess: clamp(pGuess, 0.05, 0.65) }
}

const laterDay = (at, than) => Boolean(at && than) && toDay(at) > toDay(than)
const sameDay = (at, as) => Boolean(at && as) && toDay(at) === toDay(as)

// Whether one of the right answers in a row was typed or worked out. Those
// recorded before 1.25 do not tell their kind, and pass.
const hasWritten = proof => proof.count > 0 && (proof.written ?? true)

// The right answers in a row behind "mastered": how many, when the first and
// the last were given, the questions counted on the day of the last, and
// whether one was typed or worked out (written). A miss starts them again; a
// partly right answer, a guess, one with a hint or one to a question counted
// that day neither counts nor starts them again.
function proofAfter(proof, { kind, score, correct, partial, confidence, hintsUsed, question, itemKind }, at) {
  if (kind === 'self' || kind === 'reexplain' || partial === true) return proof
  if (!(Number(score) >= 0.6)) return NO_PROOF
  const right = typeof correct === 'boolean' ? correct : Number(score) >= 0.8
  if (!right || confidence === 'guess' || Number(hintsUsed) > 0) return proof
  const counted = sameDay(proof.last, at) ? proof.questions ?? [] : []
  if (question && counted.includes(question)) return proof
  return { count: proof.count + 1, first: proof.first ?? at, last: at, questions: question ? [...counted, question].slice(-QUESTIONS_KEPT) : counted, written: hasWritten(proof) || !PICKED_KINDS.has(itemKind) }
}

// A state saved by 1.23 or earlier has none: its history tells (all but the
// hints and the questions, which it did not keep).
export function proofOf(state) {
  return state?.proof ?? (state?.history ?? []).reduce((proof, line) => proofAfter(proof, line, line.at), NO_PROOF)
}

function isProven(state) {
  const proof = proofOf(state)
  return proof.count >= MASTERED_ANSWERS && laterDay(proof.last, proof.first) && hasWritten(proof)
}

// The learner has yet to answer a question on it without options to pick
// from, in the present run of right answers.
export const lacksWritten = state => !hasWritten(proofOf(state))

function pushHistory(state, entry) {
  state.history.push(entry)
  if (state.history.length > HISTORY_LIMIT) state.history.splice(0, state.history.length - HISTORY_LIMIT)
}

const estimate = state => Math.round(clamp(Number(state?.pKnown) || 0, 0, 1) * 100)

// The estimate, held just below "mastered" until the answers show it.
export function masteryPercent(state) {
  const percent = estimate(state)
  return percent >= MASTERED_PERCENT && !isProven(state) ? MASTERED_PERCENT - 1 : percent
}

// What a concept with a high enough estimate still needs to be mastered: how
// many more right answers in a row, whether one of them has to wait for a
// later day than today (laterDay), whether one has to be typed or worked out
// (written), and whether today only questions other than those already
// counted help (other). Null when it is mastered, or not close yet.
export function masteryNeeds(state, now = Date.now()) {
  if (estimate(state) < MASTERED_PERCENT || isProven(state)) return null
  const { count, first, last, questions } = proofOf(state)
  return {
    answers: Math.max(1, MASTERED_ANSWERS - count),
    laterDay: !laterDay(last, first) && !laterDay(now, first),
    written: lacksWritten(state),
    other: Boolean(questions?.length) && sameDay(last, now),
  }
}

// Five stages for display: "none" until there is any evidence at all, then
// by the mastery thresholds above.
export const MASTERY_STAGES = Object.freeze(['none', 'weak', 'learning', 'proficient', 'mastered'])

export function masteryStage(state) {
  if (!state || (!state.attempts && !state.history?.length)) return 'none'
  return stageForPercent(masteryPercent(state))
}

export function stageForPercent(percent) {
  const value = Number(percent)
  if (!Number.isFinite(value)) return 'none'
  return value >= MASTERED_PERCENT ? 'mastered' : value >= 70 ? 'proficient' : value >= 40 ? 'learning' : 'weak'
}

// A lesson's stage: "none" until any of its concepts has evidence, then the
// mean over its concepts (an untouched one at its starting estimate), below
// "mastered" until every one of them is.
export function lessonStage(lesson, progress) {
  const states = (lesson.concepts ?? []).map(concept => progress?.concepts?.[concept.id])
  if (!states.some(state => masteryStage(state) !== 'none')) return { stage: 'none', percent: 0 }
  const mean = Math.round(states.reduce((sum, state) => sum + masteryPercent(state ?? { pKnown: BKT_DEFAULTS.pInit }), 0) / states.length)
  const percent = states.every(state => masteryStage(state) === 'mastered') ? mean : Math.min(mean, MASTERED_PERCENT - 1)
  return { stage: stageForPercent(percent), percent }
}

export function masteryLevel(state) {
  const p = masteryPercent(state) / 100
  let level = MASTERY_LEVELS[0].id
  for (const item of MASTERY_LEVELS) if (p >= item.min) level = item.id
  return level
}

// Decide what the tutor should do after a lesson or practice round.
//   remediate: a misconception or very low mastery needs a different explanation
//   review:    knowledge is there but fragile, revisit with fresh practice
//   challenge: everything is solid and fast, go deeper or skip ahead (how
//              well it went so far; "mastered" would take a later day)
//   advance:   continue with the next lesson
export function recommendNext(states, { passThreshold = 0.7 } = {}) {
  const list = (states || []).filter(Boolean)
  if (!list.length) return { action: 'advance', conceptIds: [], reason: 'no-evidence' }

  const misconceived = list.filter((state) => state.misconceptions.length && state.pKnown < 0.9)
  if (misconceived.length) {
    return { action: 'remediate', conceptIds: misconceived.map((state) => state.id), reason: 'misconception' }
  }
  const weak = list.filter((state) => state.attempts > 0 && state.pKnown < 0.4)
  if (weak.length) return { action: 'remediate', conceptIds: weak.map((state) => state.id), reason: 'low-mastery' }

  const shaky = list.filter((state) => state.pKnown < passThreshold || state.fragile > state.correct / 2)
  if (shaky.length) return { action: 'review', conceptIds: shaky.map((state) => state.id), reason: 'fragile' }

  const allSolid = list.every((state) => state.pKnown >= 0.9 && state.reexplains === 0)
  if (allSolid) return { action: 'challenge', conceptIds: list.map((state) => state.id), reason: 'solid' }
  return { action: 'advance', conceptIds: [], reason: 'on-track' }
}

// The concepts the learner is weakest on: tried, and below 70% or with a
// misconception, the weakest first. progress: a course's, which has their
// states.
export function weakConcepts(concepts, progress, limit = 8) {
  return concepts
    .map(concept => ({ concept, state: progress?.concepts?.[concept.id] }))
    .filter(({ state }) => state?.attempts > 0 && (state.pKnown < 0.7 || state.misconceptions?.length))
    .sort((a, b) => a.state.pKnown - b.state.pKnown)
    .slice(0, limit)
    .map(({ concept }) => concept)
}

// Compact projection for prompts: tells the model where the learner stands
// without leaking the whole event history. The estimate itself, not held
// below "mastered": it says how deep to teach, which waits for no later day.
export function summarizeForPrompt(states, limit = 12) {
  return (states || [])
    .filter(Boolean)
    .sort((a, b) => a.pKnown - b.pKnown)
    .slice(0, limit)
    .map((state) => ({
      concept: state.name,
      mastery: estimate(state),
      level: masteryLevel(state),
      misconceptions: state.misconceptions.slice(0, 3),
      fragile: state.fragile > 0,
    }))
}
