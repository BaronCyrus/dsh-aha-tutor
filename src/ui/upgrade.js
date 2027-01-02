// 按新目标升级 without its page (screens/Upgrade.jsx): the points of a new goal
// in the groups they are shown in, what is said of each, and what the learner
// is asked next. Framework-free, so it can be tested without a browser.

import { flattenLessons, text } from '../core/course-model.js'
import { POINT_GROUPS, wantsLesson } from '../core/upgrade.js'

// The points by how the learner stands on them: [{ group: 'known' | 'short' |
// 'open', points }], what there is to do first.
export function pointGroups(points) {
  return ['short', 'open', 'known'].map(group => ({ group, points: points.filter(point => POINT_GROUPS[group].includes(point.state)) }))
}

// What a point is tagged with: how the learner stands on it, and that it goes
// not deep enough where that says something else. by: where that is known from,
// when it is not the record.
const TONES = { known: 'ok', shaky: 'warn', deeper: 'warn', unsure: undefined, ahead: undefined, new: 'brand' }
export function pointTags(t, point) {
  const tags = [{ key: point.state, text: t(point.by && point.state === 'known' ? `upBy_${point.by}` : `upState_${point.state}`), tone: TONES[point.state] }]
  if (point.deeper && point.state !== 'deeper') tags.push({ key: 'deeper', text: t('upState_deeper'), tone: 'warn' })
  if (point.weight === 3) tags.push({ key: 'heavy', text: t('upHeavy') })
  return tags
}

// What the learner says with a press on 会了 ('known') or 要学 ('learn'): a
// word of theirs, or null, which takes an earlier one back and leaves it to the
// record again.
export function markFor(point, pressed) {
  const shown = point.state === 'known' ? 'known' : 'learn'
  if (pressed === shown) return point.mark ?? null
  return point.mark ? null : pressed
}

// The titles of some lessons of an outline, in its order.
export function lessonTitles(outline, ids) {
  const wanted = new Set(ids)
  return flattenLessons(outline).filter(({ lesson }) => wanted.has(lesson.id)).map(({ lesson }) => lesson.title)
}

const TITLES_SHOWN = 3
// Some lessons by name, the first of many.
export const named = (t, titles) => titles.slice(0, TITLES_SHOWN).map(title => t('upQuoted', { title })).join(t('listJoin')) + (titles.length > TITLES_SHOWN ? t('upMoreLessons', { count: titles.length }) : '')

// What is done about a point in a planned upgrade: { text, lessons, missing }.
//   text: what to do where no lesson is planned for it; lessons: the titles of
//   those that see to it, new or still to come; missing: nothing does.
// left: the points there was no time for.
export function whatFor(t, point, { course, outline, left = [] }) {
  const taught = named(t, lessonTitles(course, point.lessons))
  if (point.state === 'known') return { text: t('upTodo_known'), lessons: [], missing: false }
  if (left.includes(point.id)) return { text: t('upTodo_left'), lessons: [], missing: true }
  const lessons = lessonTitles(outline, point.seen)
  const text = point.state === 'shaky' ? t('upTodo_shaky', { lessons: taught }) : point.state === 'unsure' ? t('upTodo_unsure', { lessons: taught }) : ''
  return { text, lessons, missing: !lessons.length && wantsLesson(point) }
}

// A name for the exam a goal is for, from how the goal begins.
export const examName = goal => text(String(goal ?? '').split(/[，,。；;：:！!\n]/u)[0], 24)
