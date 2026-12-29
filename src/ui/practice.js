// The numbers on a practice round's results card, the one next step the
// mastery model suggests, and what a course page recommends. Framework-free
// so it can be tested without a browser.

import { conceptIndex, nextLesson } from '../core/course-model.js'
import { MASTERED_PERCENT, masteryPercent, masteryStage, stageForPercent } from '../core/mastery.js'
import { addDays, parseDay, toDay } from '../core/planner.js'

// The i18n key of each mastery stage.
export const STAGE_LABELS = Object.freeze({ none: 'stageNone', weak: 'stageWeak', learning: 'stageLearning', proficient: 'stageProficient', mastered: 'stageMastered' })

// An answer counts for nothing when the teacher was not sure about it
// (unscored), or it was taken back as given by mistake (takenBack).
export const counted = result => Boolean(result) && !result.unscored && !result.takenBack

// results: what each answered item reported ({ score, correct }).
export function sessionStats(results) {
  const answered = results.filter(counted)
  const accuracy = answered.length ? answered.reduce((sum, result) => sum + (Number(result.score) || 0), 0) / answered.length : 0
  let run = 0
  let best = 0
  for (const result of answered) {
    run = result.correct ? run + 1 : 0
    best = Math.max(best, run)
  }
  return {
    answered: answered.length,
    correct: answered.filter(result => result.correct).length,
    accuracy,
    stars: accuracy >= 0.9 ? 3 : accuracy >= 0.6 ? 2 : 1,
    streak: run,
    bestStreak: best,
    unscored: results.filter(result => result && !counted(result)).length,
  }
}

// recommendation: from lesson/record ({ action: remediate | review |
// challenge | advance }). Returns { kind: 'relearn' | 'review' | 'quiz' |
// 'next' | 'course', lessonId?, unitId? }.
export function nextStepFor(recommendation, { lessonId, unitId, nextLessonId } = {}) {
  const action = recommendation?.action
  if (action === 'remediate') return lessonId ? { kind: 'relearn', lessonId } : { kind: 'review' }
  if (action === 'review') return { kind: 'review' }
  if (action === 'challenge' && unitId) return { kind: 'quiz', unitId }
  return nextLessonId ? { kind: 'next', lessonId: nextLessonId } : { kind: 'course' }
}

// What a concept still needs to be mastered (see core/mastery.js
// masteryNeeds), in words; '' when nothing is to be said.
export function needsText(t, needs) {
  if (!needs) return ''
  if (needs.answers === 1) {
    if (needs.written) return t(needs.laterDay ? 'masteryWrittenTomorrow' : 'masteryWritten')
    return t(needs.laterDay ? 'masteryTomorrow' : needs.other ? 'masteryOther' : 'masteryOnce')
  }
  const rules = [needs.laterDay && 'masteryRuleDay', needs.written && 'masteryRuleWritten', 'masteryRuleOnce'].filter(Boolean)
  return t('masteryMore', { count: needs.answers, rules: rules.map(key => t(key)).join(t('clauseJoin')) })
}

// A lesson's stage: "none" until any of its concepts has evidence, then the
// mean over its concepts (an untouched one at its starting estimate), below
// "mastered" until every one of them is.
export function lessonStage(lesson, progress) {
  const states = (lesson.concepts ?? []).map(concept => progress?.concepts?.[concept.id])
  if (!states.some(state => masteryStage(state) !== 'none')) return { stage: 'none', percent: 0 }
  const mean = Math.round(states.reduce((sum, state) => sum + masteryPercent(state ?? { pKnown: 0.2 }), 0) / states.length)
  const percent = states.every(state => masteryStage(state) === 'mastered') ? mean : Math.min(mean, MASTERED_PERCENT - 1)
  return { stage: stageForPercent(percent), percent }
}

// The one thing a course page suggests: reviews that are due (mistakes:
// how many of its mistakes are due again; exam: the concepts today's plan
// brings forward for an exam), then the weakest concept, then the next
// lesson.
export function courseNextStep(course, progress, { now = Date.now(), mistakes = 0, exam = [] } = {}) {
  const concepts = conceptIndex(course)
  const brought = new Set(exam.filter(id => concepts.has(id)))
  const due = Object.entries(progress?.reviews ?? {}).filter(([id, card]) => concepts.has(id) && !brought.has(id) && Date.parse(card?.dueAt) <= now).length
  if (due || mistakes || brought.size) return { kind: 'review', count: due, ...(mistakes ? { mistakes } : {}), ...(brought.size ? { exam: brought.size } : {}) }
  const weakest = [...concepts.values()]
    .map(concept => ({ concept, state: progress?.concepts?.[concept.id] }))
    .filter(entry => masteryStage(entry.state) === 'weak')
    .sort((a, b) => a.state.pKnown - b.state.pKnown)[0]
  if (weakest) return { kind: 'practice', lessonId: weakest.concept.lessonId, conceptId: weakest.concept.id, concept: weakest.concept.name }
  const next = nextLesson(course, progress)
  if (next) return { kind: 'lesson', lessonId: next.lesson.id, title: next.lesson.title }
  return { kind: 'done', unitId: course.units?.at(-1)?.id ?? null }
}

// What there is to review, as the course page says it.
export function reviewText(t, { count = 0, mistakes = 0, exam = 0 }) {
  const due = mistakes ? (count ? t('nextStepReviewMistakes', { mistakes, count }) : t('nextStepMistakes', { count: mistakes })) : count ? t('nextStepReview', { count }) : ''
  return [exam ? t('nextStepExam', { count: exam }) : '', due].filter(Boolean).join(t('clauseJoin'))
}

// How many of the mistakes a course page lists (see core/mistakes.js
// listMistakes) are due again.
export function mistakesDue(rows, now = Date.now()) {
  return (Array.isArray(rows) ? rows : []).filter(row => !row.resolvedAt && Date.parse(row.dueAt) <= now).length
}

// A day as the mistake book names it: today, tomorrow, or its date.
export function dayName(t, at, now = Date.now()) {
  const day = toDay(new Date(at))
  const today = toDay(new Date(now))
  if (day === today) return t('dayToday')
  if (day === addDays(today, 1)) return t('dayTomorrow')
  const date = parseDay(day)
  return t('monthDay', { month: date.getMonth() + 1, day: date.getDate() })
}

// When a listed mistake comes back, or when it was resolved.
export function mistakeWhen(t, row, now = Date.now()) {
  if (row.resolvedAt) return t('mistakeResolvedOn', { day: dayName(t, row.resolvedAt, now) })
  return Date.parse(row.dueAt) <= now ? t('mistakeDueNow') : t('mistakeDueOn', { day: dayName(t, row.dueAt, now) })
}
