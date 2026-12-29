// What a lesson builds on: the ideas it names (`requires`, see
// course-model.js), found among the concepts of the lessons before it, and
// which of them the learner has yet to get. The learner hears of those before
// the lesson starts (ui/BeforeLesson.jsx), can answer a few questions on them,
// and the lesson's board recaps them. Pure logic, shared by host and browser.

import { flattenLessons, lessonStatus, LIMITS, text } from './course-model.js'
import { recommendNext } from './mastery.js'
import { sameIdea, squash } from './syllabus.js'

// Questions asked before a lesson: on each shaky concept, and in all.
export const WARM_UP = Object.freeze({ each: 2, most: 6 })

// Letters written with spaces between words, unlike Chinese or Japanese ones.
const spaced = char => char !== undefined && /[\p{L}\p{N}]/u.test(char) && !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(char)

// A name for comparing: case, width and spacing aside, its punctuation kept.
const plain = name => String(name ?? '').normalize('NFKC').toLowerCase().trim()
  .replace(/\s+/gu, (space, at, all) => (spaced(all[at - 1]) && spaced(all[at + space.length]) ? ' ' : ''))

// The same without the marks that only join or set off its words.
const loose = name => plain(name).replace(/[\s\p{Pd}\p{Ps}\p{Pe}\p{Pi}\p{Pf}_"'.,:;!?、。·…]/gu, '')

// Whether a name occurs in another one, not inside a word of it ("AC" is not
// in "MAC address"), nor pieced together across its marks (与或非 is not in
// 与、或、非).
function within(part, whole) {
  if (part.length < 2) return false
  for (let at = whole.indexOf(part); at >= 0; at = whole.indexOf(part, at + 1)) {
    const cut = (spaced(whole[at - 1]) && spaced(part[0])) || (spaced(part.at(-1)) && spaced(whole[at + part.length]))
    if (!cut) return true
  }
  return false
}

// Whether a name is one of the things another one lists: 引用语义 in
// 引用语义、可变对象与 None, but not 时间复杂度 in 图遍历的时间复杂度, which
// is a narrower idea.
function listed(part, whole) {
  const items = whole.split(/[\p{P}\p{S}]/u)
  return [...items, ...items.flatMap(item => item.split(/以及|[与和及]|\s(?:and|và)\s/u))].some(item => item.trim() === part)
}

// The ideas a name stands for among the lessons before `at`: a concept by
// that name (in every lesson that teaches one), a lesson by that title
// (`title`: all it teaches), or else the concepts it mentions, or that list
// it, from the (first) lesson with most of it. Each idea: its concepts, [{ id,
// name, index }] with the place of their lesson.
function ideasOf(rows, at, name) {
  const wanted = plain(name)
  if (!loose(name)) return []
  const before = rows.slice(0, at)
  const taught = before.flatMap(({ lesson, index }) => (lesson.concepts ?? []).map(concept => ({ id: concept.id, name: concept.name, index })))
  for (const form of [plain, loose]) {
    const same = value => form(value) === form(name)
    const named = taught.filter(concept => same(concept.name))
    if (named.length) return [{ concepts: named }]
    const titled = before.findLast(row => same(row.lesson.title))
    if (titled) return [{ title: titled.lesson.title, concepts: taught.filter(concept => concept.index === titled.index) }]
  }
  const found = taught.map(concept => ({ ...concept, key: plain(concept.name) })).filter(({ key }) => within(key, wanted) || listed(wanted, key))
  // Not 数组 as well when 动态数组 is what the name mentions.
  const whole = found.filter(one => !found.some(other => other.key.length > one.key.length && within(one.key, other.key) && within(other.key, wanted)))
  const weight = new Map()
  for (const { key, index } of whole) weight.set(index, (weight.get(index) ?? 0) + Math.min(key.length, wanted.length))
  const best = [...weight].reduce((most, entry) => (!most || entry[1] > most[1] ? entry : most), null)?.[0]
  return whole.filter(({ index }) => index === best).map(({ key: _key, ...concept }) => ({ concepts: [concept] }))
}

const answered = (progress, id) => (progress?.concepts?.[id]?.attempts ?? 0) > 0

// What a lesson says it builds on, else what the course was told since (see
// lacksRequires). That is kept apart from the outline, so that saving an
// outline that has never seen it, from the editor or a proposal, loses nothing.
const requiresOf = (course, lesson) => (lesson.requires?.length ? lesson.requires : course.requires?.[lesson.id] ?? [])

// What a lesson builds on that the learner has yet to get, in the order the
// course teaches it: [{ ids, name, kind, lessonId, misconceptions }].
//   kind 'weak': a concept answered wrongly lately, or with a misconception
//     still to be corrected (what would get a lesson a remedial one, see
//     recommendNext); lessonId: the remedial lesson on it still to take, else
//     the lesson that taught it.
//   kind 'new': never learned here; lessonId: the lesson that teaches it. A
//     whole lesson goes by its title, with the ids of what it teaches.
// learned: the ids of lessons gone through. What a 系统课's learner ticked as
// known is not 'new', nor what is in progress.takenAsKnown, by concept: the
// lesson started without having learned it, or true when the learner said they
// know all that comes before a lesson. own: except what was passed over for
// this lesson itself.
export function shakyIdeas(course, progress, lessonId, { learned = new Set(), own = false } = {}) {
  const rows = flattenLessons(course)
  const here = rows.find(row => row.lesson.id === lessonId)
  const requires = here ? requiresOf(course, here.lesson) : []
  if (!requires.length) return []
  const teaches = (here.lesson.concepts ?? []).map(concept => plain(concept.name))
  const known = (course.assumed ?? []).filter(item => item.known !== false).map(item => squash(item.name))
  const passed = id => progress?.takenAsKnown?.[id] !== undefined && !(own && progress.takenAsKnown[id] === lessonId)
  const lessonOf = concept => rows[concept.index].lesson
  const seenAt = ({ id }) => Date.parse(progress.concepts[id].lastSeenAt) || 0
  const weak = new Map()
  const fresh = new Map()
  // One idea, taught in one lesson or several: how the latest answers went.
  const judge = tried => {
    const concept = tried.reduce((last, one) => (seenAt(one) > seenAt(last) ? one : last))
    const state = progress.concepts[concept.id]
    if (recommendNext([state]).action !== 'remediate') return
    const again = rows.slice(0, here.index).find(({ lesson }) => lesson.kind === 'remedial' && !learned.has(lesson.id) && lesson.concepts.some(one => one.id === concept.id))
    weak.set(concept.id, { ids: [concept.id], name: concept.name, kind: 'weak', lessonId: (again?.lesson ?? lessonOf(concept)).id, misconceptions: state.misconceptions ?? [] })
  }
  for (const name of requires) {
    if (teaches.includes(plain(name))) continue
    for (const { concepts, title } of ideasOf(rows, here.index, name)) {
      const tried = concepts.filter(concept => answered(progress, concept.id))
      if (title) for (const concept of tried) judge([concept])
      else if (tried.length) judge(tried)
      const untried = title ? concepts.filter(concept => !tried.includes(concept)) : tried.length ? [] : concepts
      if (!untried.length || untried.some(concept => learned.has(lessonOf(concept).id) || passed(concept.id)) || known.some(item => sameIdea(item, squash(name)))) continue
      const { id } = lessonOf(untried[0])
      const idea = { ids: untried.map(concept => concept.id), name: title ?? untried[0].name, kind: 'new', lessonId: id, misconceptions: [] }
      // A whole lesson takes in what else is wanted of it.
      if (title) fresh.set(id, [idea])
      else if (!(fresh.get(id) ?? []).some(other => other.ids.includes(idea.ids[0]))) fresh.set(id, [...(fresh.get(id) ?? []), idea])
    }
  }
  const place = new Map(rows.map(row => [row.lesson.id, row.index]))
  return [...weak.values(), ...[...fresh.values()].flat()].sort((a, b) => place.get(a.lessonId) - place.get(b.lessonId))
}

// The concepts of the lessons before one that were never answered on: what the
// learner who says they know all that takes as known.
export function untriedBefore(course, progress, lessonId) {
  const rows = flattenLessons(course)
  const at = rows.findIndex(row => row.lesson.id === lessonId)
  return rows.slice(0, Math.max(0, at)).flatMap(({ lesson }) => (lesson.concepts ?? []).map(concept => concept.id)).filter(id => !answered(progress, id))
}

// The lessons those ideas are from, each once, as the card before a lesson
// lists them. status: how far the learner is with it ('new', 'learning' or
// 'done').
export function shakyLessons(course, progress, ideas) {
  const rows = new Map(flattenLessons(course).map(row => [row.lesson.id, row]))
  return [...new Set(ideas.map(idea => idea.lessonId))].map(lessonId => {
    const { lesson, unit } = rows.get(lessonId)
    return {
      lessonId,
      title: lesson.title,
      unit: course.units.indexOf(unit) + 1,
      status: lessonStatus(progress, lessonId),
      ideas: ideas.filter(idea => idea.lessonId === lessonId).map(({ name, kind, misconceptions }) => ({ name, kind, ...(misconceptions.length ? { misconception: true } : {}) })),
    }
  })
}

// ── courses whose lessons do not say yet ───────────────────────────────────

// Whether a course's lessons were designed before they named what they build
// on, and it has not been asked for since (requiresAt; the answer is in
// course.requires, by lesson).
export function lacksRequires(course) {
  if (course?.requiresAt) return false
  const later = flattenLessons(course).slice(1).filter(row => (row.lesson.kind ?? 'lesson') === 'lesson')
  return later.length > 1 && later.filter(row => row.lesson.requires?.length).length < later.length / 2
}

// What the model says each lesson builds on, by the numbers of the outline
// (see numberedOutline): { lessons: { '2.1.3': ['1.2.1 name', …] } }, each name
// with the earlier lesson that teaches it; a name that lesson does not have
// stands for all of it. Returns { named: { [lessonId]: names }, wrong }: the
// names earlier lessons have, and how many had to be left out (a lesson's own
// ideas, a later lesson's, or no idea of the course).
export function namedRequires(course, raw) {
  const rows = flattenLessons(course)
  const byNumber = new Map(rows.map(row => [`${course.units.indexOf(row.unit) + 1}.${row.unit.lectures.indexOf(row.lecture) + 1}.${row.lecture.lessons.indexOf(row.lesson) + 1}`, row]))
  const named = {}
  let wrong = 0
  for (const [number, entries] of Object.entries(raw?.lessons ?? {})) {
    const row = byNumber.get(number.trim())
    if (!row || !Array.isArray(entries)) continue
    const own = new Set(row.lesson.concepts.map(concept => loose(concept.name)))
    const nameOf = entry => {
      const [, from, name] = /^\s*(\d+\.\d+\.\d+)?[\s:：]*(.*)$/su.exec(String(entry))
      const source = from ? byNumber.get(from) : null
      if (own.has(loose(name)) || (from && !(source?.index < row.index))) return null
      const known = source ? [...source.lesson.concepts.map(concept => concept.name), source.lesson.title] : []
      const options = [known.find(one => loose(one) === loose(name)), name, source?.lesson.title].map(option => text(option, 80))
      return options.find(option => ideasOf(rows, row.index, option).length) ?? null
    }
    const names = entries.map(nameOf)
    wrong += names.filter(name => !name).length
    const kept = [...new Set(names.filter(Boolean))].slice(0, LIMITS.requires)
    if (kept.length) named[row.lesson.id] = kept
  }
  return { named, wrong }
}
