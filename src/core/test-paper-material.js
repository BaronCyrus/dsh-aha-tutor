// A paper (test-paper.js) used as a material of a course: its questions are
// the contents lessons are planned from and bound to, so that a lesson knows
// which questions it is for, and the learner goes back to them after it.
// Nothing is copied: its id names the paper, and its questions are read from
// it each time (host/test-paper-material.js). It says of each question which
// ideas it is on and what it has one do, never the question itself: told not to,
// a model works it on the board all the same (DeepSeek-V4.1-Flash, 2027-01-02),
// and there is nothing left to come back to.

import { normalizeSources } from './lesson-sources.js'
import { ideaKey, ideasOf, isAsked, toLearn } from './test-paper.js'

const MATERIAL = /^mat_epr([a-z0-9]{6,37})$/u

// Real materials' ids start with the time they were made, which has not begun
// with these letters since 2006 (see ids.js).
export const paperMaterialId = paperId => `mat_epr${String(paperId).slice(4)}`

// The paper a material is, or null for any other material.
export function paperOfMaterial(id) {
  const match = MATERIAL.exec(String(id ?? ''))
  return match ? `epr_${match[1]}` : null
}

// What a question is called among the others, in the paper's language.
export function questionName(language, number) {
  const base = String(language ?? '').split('-')[0]
  return base === 'zh' ? `第${number}题` : base === 'vi' ? `Câu ${number}` : base === 'ja' ? `問${number}` : `Question ${number}`
}

// A lesson's source that is a question of a paper, and what that is called: the
// beginning of its title (paperOutline), before the ideas it is on.
export const isQuestionSource = source => String(source?.key ?? '').startsWith('qst_')
export const nameOfQuestion = source => /^(?:第\S+?题|(?:Câu|Question)\s\S+|問\S+)/u.exec(source?.title ?? '')?.[0] ?? source?.title ?? ''

// A question as a passage of its material: what it is called, what it asks for
// and which ideas that takes.
export function questionPassage(paper, question) {
  const about = [question.kind, question.points ? `${question.points} points` : ''].filter(Boolean).join(', ')
  return [`${questionName(paper.language, question.number)} (${about})`, [question.asks, ideasOf(paper, question).map(idea => idea.name).join('; ')].filter(Boolean).join(' — ')].filter(Boolean).join(': ')
}

// The contents of such a material over its passages: its sections, and the
// questions in them with the ideas each is on. spans: a question's passages by
// its id, { first, last } counted from 1. Passages move when a question is
// added or mended, so an entry has a `key`, the question's id, and what is
// bound to it is found again by that (see placedSource in contents.js). note:
// what there is to do about it, for prompts; optional: nothing.
export function paperOutline(paper, spans) {
  const entries = []
  const titled = new Map((paper.sections ?? []).map(section => [section.id, section]))
  let open = null
  for (const question of paper.questions ?? []) {
    const span = spans.get(question.id)
    if (!span) continue
    const section = titled.get(question.section)
    if (section && section !== open?.section) {
      open = { section, entry: { title: section.title, level: 1, first: span.first, last: span.last } }
      entries.push(open.entry)
    } else if (!section) {
      open = null
    }
    if (open) open.entry.last = span.last
    const todo = isAsked(question) && question.mark !== 'can'
    const ideas = ideasOf(paper, question).map(idea => idea.name).join('; ')
    entries.push({
      title: [questionName(paper.language, question.number), ideas].filter(Boolean).join(' '),
      level: open ? 2 : 1,
      key: question.id,
      ...span,
      note: [todo ? 'to learn' : isAsked(question) ? 'the learner can do it' : 'not asked in this app', question.points ? `${question.points} points` : '', todo && question.asks ? question.asks : ''].filter(Boolean).join(', '),
      ...(todo ? { ideas: ideasOf(paper, question).map(idea => idea.name) } : { optional: true }),
    })
  }
  return { source: 'paper', entries }
}

// The questions to learn bound to every lesson that teaches an idea they are
// on, by the name the paper has for it. A model that plans lessons names their
// questions itself and now and then leaves one out; a lesson on one of its ideas
// is always one the question takes. metas: of the course's materials. Changes
// and returns the units.
export function bindQuestions(units, metas) {
  const wanted = new Map()
  for (const meta of metas ?? []) {
    if (meta?.kind !== 'paper') continue
    for (const entry of meta.outline?.entries ?? []) {
      for (const idea of entry.ideas ?? []) {
        const source = { materialId: meta.id, first: entry.first, last: entry.last, title: entry.title, key: entry.key }
        wanted.set(ideaKey(idea), [...(wanted.get(ideaKey(idea)) ?? []), source])
      }
    }
  }
  if (!wanted.size) return units
  for (const unit of units ?? []) {
    for (const lecture of unit.lectures ?? []) {
      for (const lesson of lecture.lessons ?? []) {
        const own = (lesson.concepts ?? []).flatMap(concept => wanted.get(ideaKey(concept.name ?? concept)) ?? [])
        if (own.length) lesson.sources = normalizeSources([...(lesson.sources ?? []), ...own])
      }
    }
  }
  return units
}

// What is known of a paper as a material without its passages.
export function paperMaterial(paper) {
  const todo = toLearn(paper)
  const wanted = new Set(todo.flatMap(question => question.ideas ?? []))
  return {
    id: paperMaterialId(paper.id),
    kind: 'paper',
    paperId: paper.id,
    title: paper.title || '',
    questions: paper.questions?.length ?? 0,
    todo: todo.length,
    brief: { summary: '', topics: (paper.ideas ?? []).filter(idea => wanted.has(idea.id)).map(idea => idea.name), level: '', suggestedGoal: '' },
    filing: paper.filing ?? null,
    createdAt: paper.createdAt ?? null,
  }
}
