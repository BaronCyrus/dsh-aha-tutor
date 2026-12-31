// How a lesson is taught: in the learner's own words (授课风格), and how it
// opens. The words are written in the settings for everything (kept in the
// profile, core/profile.js) or for one course; they go into every prompt that
// speaks to the learner. Without them the tutor teaches as it always does.

import { flattenLessons, text } from './course-model.js'
import { partOf } from './course-parts.js'
import { fingerprint } from './ids.js'

// The longest style a learner may write, and what the tutor may note of how
// they like things explained while they have written none.
export const STYLE_CHARS = 600
export const GUESS_CHARS = 120

export const cleanStyle = value => text(typeof value === 'string' ? value.replace(/\r\n?/gu, '\n').replace(/\n{3,}/gu, '\n\n') : '', STYLE_CHARS)

// The style a course is taught in: its own, that of the course a unit came
// from (partStyle, see course-parts.js courseFor), or the learner's for
// everything. '' when they have written none.
export function styleFor(course, profile) {
  return cleanStyle(course?.settings?.style) || cleanStyle(course?.partStyle) || (profile?.own?.style ? cleanStyle(profile.preferences?.style) : '')
}

// What a board keeps of the style it was written in, to tell whether that has
// changed since. '' for none. Never the words: course packs carry the boards.
export const styleMark = style => (style ? fingerprint(style) : '')

// The ways a lesson can open (their words are in host/prompts.js), those that
// suit a lesson's depth in the order they are tried.
const BY_DEPTH = Object.freeze({
  intuition: ['everyday', 'mistake', 'link', 'problem', 'question'],
  definition: ['problem', 'link', 'everyday', 'result', 'mistake'],
  derivation: ['result', 'link', 'problem', 'exercise'],
  application: ['exercise', 'mistake', 'problem', 'link'],
  extension: ['link', 'result', 'question', 'mistake'],
})
const ANY = ['problem', 'everyday', 'result', 'link', 'exercise', 'mistake', 'question']

// How a lesson opens: the way its course has not opened one for longest, so
// that no lesson opens like the one before it. The first of a course has
// nothing to link to, nor has the first of one it was joined with. A lesson
// the course does not have opens the first way there is.
export function openingFor(course, lessonId) {
  const last = new Map()
  let before = null
  for (const [index, { unit, lesson }] of flattenLessons(course).entries()) {
    const linked = before !== null && partOf(course, unit.id) === partOf(course, before.id)
    const ways = (BY_DEPTH[lesson.depth] ?? ANY).filter(way => linked || way !== 'link')
    const way = ways.reduce((best, next) => ((last.get(next) ?? -1) < (last.get(best) ?? -1) ? next : best))
    if (lesson.id === lessonId) return way
    last.set(way, index)
    before = unit
  }
  return ANY[0]
}
