// Flashcards and mistakes for another app: what an Anki deck is made of
// (the browser makes the file, see ui/anki.js), each as it is kept, a card
// with how far the learner has got with it. Nothing is written for it, so a
// unit whose cards were never opened has none.

import { conceptIndex, findLesson } from '../core/course-model.js'
import { cleanResponse, responseText } from '../core/item-fix.js'
import { mistakeState } from '../core/mistakes.js'
import { TutorError } from './generate.js'

// What a mistake's card shows of its question.
const SHOWN = ['kind', 'prompt', 'options', 'answer', 'unit', 'explanation', 'svg', 'plot', 'scan']

const moment = value => Date.parse(value ?? '') || null

function deckOf(id, value, more = {}) {
  const cards = value.cards.map(card => ({ id: card.id, front: card.front, back: card.back, tag: card.tag ?? '', srs: value.srs?.[card.id] ?? null }))
  return { id, createdAt: moment(value.createdAt), cards, ...more }
}

// The whole-course deck of versions before 1.10. In a merged course it holds
// the decks of several courses (core/merge.js mergeDecks): each comes as it
// did from its own course, so that Anki knows the cards again.
function oldDecks(courseId, old) {
  const from = new Map()
  for (const card of old.cards) {
    const key = card.was?.deck ?? courseId
    if (!from.has(key)) from.set(key, { createdAt: card.was ? card.was.createdAt : old.createdAt, cards: [], srs: {} })
    const id = card.was?.id ?? card.id
    from.get(key).cards.push({ ...card, id })
    if (old.srs?.[card.id]) from.get(key).srs[id] = old.srs[card.id]
  }
  return [...from].map(([id, deck]) => deckOf(id, deck))
}

// A mistake as a card. Its key stays the same when a check fixes the
// question, and so does the moment it first went wrong, which tells it from
// another question that was in the same place.
function missedOf(entry, place) {
  const state = mistakeState(entry)
  if (!state || !entry.item?.prompt) return null
  const wrongAt = moment(state.lastWrongAt)
  return {
    id: `${entry.key}|${entry.firstAt ?? ''}`,
    item: Object.fromEntries(SHOWN.filter(part => entry.item[part] !== undefined).map(part => [part, entry.item[part]])),
    place,
    answered: responseText(entry.item, cleanResponse(entry.item, state.response)),
    wrong: state.wrong,
    wrongAt,
    resolved: Boolean(state.resolvedAt),
    createdAt: moment(entry.firstAt) ?? wrongAt,
    changedAt: Math.max(wrongAt ?? 0, moment(entry.item.fixed?.at) ?? 0) || null,
  }
}

export function createExports({ store, courses, mistakes, papers }) {
  const wanted = (entries, missed, placeOf) => (missed === 'none' ? [] : entries.map(entry => missedOf(entry, placeOf(entry))).filter(entry => entry && (missed === 'all' || !entry.resolved)))

  // Where a mistake was made: which kind of place, and its name.
  function placesIn(course, exams) {
    const concepts = conceptIndex(course)
    return ({ source, lessonId, unitId }) => {
      if (source?.kind === 'quiz') return { kind: 'quiz', name: course.units?.find(unit => unit.id === unitId)?.title ?? '' }
      if (source?.kind === 'drill') return { kind: 'drill', name: concepts.get(source.conceptId)?.name ?? '' }
      if (source?.kind === 'paper') return { kind: 'paper', name: exams.find(exam => exam.id === source.examId)?.title ?? '' }
      return { kind: ['check', 'original', 'variant'].includes(source?.kind) ? source.kind : 'practice', name: findLesson(course, lessonId)?.lesson.title ?? '' }
    }
  }

  const examList = async () => (await store.readJson(store.paths.plan(), null))?.exams ?? []

  // One of: a deck of the library (deckId), the mistakes of an exam without
  // a course (examId), or a course (courseId): the decks of all its units,
  // or of one (unitId). cards: whether its decks come; missed: which of its
  // mistakes come ('none', 'open' or 'all').
  // → { title, units: how many the course has, decks: [{ id, createdAt,
  //     cards, unit? }], mistakes }
  async function anki({ courseId, unitId, deckId, examId, cards = true, missed = 'none' }) {
    if (deckId) {
      const item = await store.readJson(store.paths.item('decks', deckId), null)
      if (!item?.cards?.length) throw new TutorError('not-found', 'Not found')
      return { title: item.title, units: 0, decks: [deckOf(item.id, item)], mistakes: [] }
    }
    if (examId) {
      const exam = (await examList()).find(entry => entry.id === examId)
      if (!exam) throw new TutorError('not-found', 'Not found')
      return { title: exam.title, units: 0, decks: [], mistakes: wanted(await papers.bookRead(examId), missed, () => ({ kind: 'paper', name: exam.title })) }
    }
    const course = await courses.readCourse(courseId)
    const units = course.units ?? []
    const decks = []
    if (cards) {
      for (const [index, unit] of units.entries()) {
        if (unitId && unit.id !== unitId) continue
        const deck = await store.readJson(store.paths.unitCards(courseId, unit.id), null)
        if (deck?.cards?.length) decks.push(deckOf(unit.id, deck, { unit: { n: index + 1, title: unit.title } }))
      }
      // The whole-course deck of versions before 1.10.
      const old = unitId ? null : await store.readJson(store.paths.cards(courseId), null)
      if (old?.cards?.length) decks.push(...oldDecks(courseId, old))
    }
    return { title: course.title, units: units.length, decks, mistakes: unitId ? [] : wanted(await mistakes.entries(course), missed, placesIn(course, await examList())) }
  }

  return Object.freeze({ anki })
}
