// Subjects and genres (core/subjects.js) as lists show them: their names, the
// ones the things at hand have, in what order, and what choosing one shows.

import { compareNames } from '../core/library.js'
import { genreOf, GENRES, isOwnSubject, SUBJECTS, subjectOf } from '../core/subjects.js'

// No filter, and the things without a subject or a genre (neither can be the
// name of one, see cleanSubject).
export const ANY = ''
export const NONE = '-'

export const subjectName = (t, subject) => (isOwnSubject(subject) ? subject : t(`subject_${subject}`))
export const genreName = (t, genre) => t(`genre_${genre}`)

// The app's subjects in their order, then the learner's own by name.
export function sortSubjects(subjects) {
  const known = SUBJECTS.filter(subject => subjects.includes(subject))
  return [...known, ...subjects.filter(isOwnSubject).sort(compareNames)]
}

function groups(items, of, sort) {
  const counts = new Map()
  for (const item of items ?? []) counts.set(of(item) ?? NONE, (counts.get(of(item) ?? NONE) ?? 0) + 1)
  return [...sort([...counts.keys()].filter(key => key !== NONE)), ...(counts.has(NONE) ? [NONE] : [])].map(key => ({ key, count: counts.get(key) }))
}

// What the things at hand are filed under, with how many each: those without
// a subject (or a genre) last.
export const subjectGroups = items => groups(items, subjectOf, sortSubjects)
export const genreGroups = items => groups(items, genreOf, keys => GENRES.filter(genre => keys.includes(genre)))

const within = (items, view, of) => (view === ANY ? items ?? [] : (items ?? []).filter(item => (of(item) ?? NONE) === view))
export const inSubject = (items, view) => within(items, view, subjectOf)
export const inGenre = (items, view) => within(items, view, genreOf)

// The filter to show: one that nothing is filed under any more is dropped.
export const knownGroup = (view, found) => (found.some(({ key }) => key === view) ? view : ANY)

// What is left to file, for a sentence: "3 份资料和 2 门课程".
export function pendingText(t, { materials = 0, courses = 0 } = {}) {
  return [materials ? t('filingMaterials', { count: materials }) : '', courses ? t('filingCourses', { count: courses }) : ''].filter(Boolean).join(t('filingAnd'))
}

// How a run of 自动分学科 went, in one line.
export function filingReport(t, { filed = 0, unclear = 0, left = 0 } = {}) {
  return [t('filingDone', { count: filed }), unclear ? t('filingUnclear', { count: unclear }) : '', left ? t('filingLeft', { count: left }) : ''].filter(Boolean).join(t('sentenceJoin'))
}
