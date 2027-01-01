// What the learner has begun of a course, kept when its outline is changed
// (host/courses.js): a lesson they have begun stays as it is, what goes deeper
// than it is a new lesson, and it is taken out only when they asked for that.
// A model is told which lessons those are and how well the learner knows them,
// and readChange reads its answer; settleOutline undoes whatever was done to
// them all the same, and is what the learner is shown and what is applied.
// Pure functions over plain data.

import { flattenLessons, lessonMark, LIMITS, text } from './course-model.js'
import { continued } from './coverage.js'
import { newId } from './ids.js'
import { weakConcepts } from './mastery.js'
import { squash } from './syllabus.js'

// The lessons the learner has begun, by id: those gone past the first step of,
// finished, asked about (asked: their ids) or ticked on the study plan
// (ticked), and those a question was answered on.
// Each: { level, weak, waits }.
//   level: how well they know what it teaches: 'well', 'partly' (not all of it
//     was asked about yet), 'shaky', or 'begun' while nothing was answered.
//   weak: its concepts they have yet to get, the weakest first.
//   waits: a remedial lesson not begun yet. It goes over what another lesson
//     taught, which was answered on, and stays like that one.
export function learnedLessons(course, progress, { asked = new Set(), ticked = new Set() } = {}) {
  const learned = new Map()
  for (const { lesson } of flattenLessons(course)) {
    const concepts = lesson.concepts ?? []
    const states = concepts.map(concept => progress?.concepts?.[concept.id])
    const answered = states.filter(state => state?.attempts > 0).length
    const begun = ['learning', 'done'].includes(progress?.lessons?.[lesson.id]?.status) || asked.has(lesson.id) || ticked.has(lesson.id)
    if (!begun && !answered) continue
    const weak = weakConcepts(concepts, progress)
    learned.set(lesson.id, {
      level: !answered ? 'begun' : weak.length ? 'shaky' : answered === concepts.length ? 'well' : 'partly',
      weak,
      waits: !begun && lesson.kind === 'remedial',
    })
  }
  return learned
}

// What the learner is told of them: how many lessons they have begun, and the
// concepts they have yet to get, the weakest first.
export function learnedSummary(progress, learned) {
  const begun = [...learned].filter(([, { waits }]) => !waits).map(([id]) => id)
  const weak = new Map([...learned.values()].flatMap(entry => entry.weak).map(concept => [concept.id, concept]))
  return { lessons: begun, weak: weakConcepts([...weak.values()], progress, weak.size).map(concept => concept.name) }
}

// Units for a prompt, each lesson begun with "learned", how well the learner
// knows it, and "shaky", what they have yet to get.
export function markLearned(units, learned) {
  return units.map(unit => ({ ...unit, lectures: unit.lectures.map(lecture => ({ ...lecture, lessons: lecture.lessons.map(lesson => {
    const known = learned.get(lesson.id)
    return known ? { ...lesson, learned: known.level, ...(known.weak.length ? { shaky: known.weak.map(concept => concept.name) } : {}) } : lesson
  }) })) }))
}

// The same behind a lesson's title in a list.
export const learnedNote = (learned, lesson) => (learned.has(lesson.id) ? ` [learned${learned.get(lesson.id).level === 'shaky' ? ', shaky' : ''}]` : '')

// ── a model's answer ────────────────────────────────────────────────────────

const list = value => (Array.isArray(value) ? value : [])
const namesOf = lesson => list(lesson?.concepts).map(concept => text(typeof concept === 'string' ? concept : concept?.name ?? concept?.title, 80)).filter(Boolean)
const saidAs = value => text(typeof value === 'object' ? value?.text ?? value?.title : value, 200)

// Whether an answer teaches something else under the id of a lesson than that
// lesson does, by its concepts and objectives. Another title, length or depth
// alone is no other lesson, and does not change one the learner has begun.
function rewrites(said, lesson) {
  const fresh = (values, known) => values.some(value => !known.map(squash).includes(squash(value)))
  return fresh(namesOf(said), namesOf(lesson)) || fresh(list(said.objectives).map(saidAs).filter(Boolean), lesson.objectives ?? [])
}

const FURTHER = Object.freeze({ zh: '（进阶）', vi: ' (nâng cao)', en: ' (further)' })

// What was written under the id of a lesson the learner has begun, as the new
// lesson after it that it should have been.
function further(said, lesson, language) {
  const { id: _id, deepens: _deepens, learned: _learned, shaky: _shaky, ...rest } = said
  const title = text(said.title, 100)
  const taught = namesOf(lesson)
  return {
    ...rest,
    id: newId('les'),
    title: title && squash(title) !== squash(lesson.title) ? title : `${lesson.title.slice(0, 100)}${FURTHER[String(language ?? '').split('-')[0]] ?? FURTHER.en}`,
    // Without a name of its own it goes by its title (see normalizeLesson).
    concepts: namesOf(said).filter(name => !taught.some(known => squash(known) === squash(name))),
    requires: [...new Set([...taught, ...list(said.requires).map(saidAs).filter(Boolean)])],
  }
}

// An outline as a model changed it (raw: { units, removed }), before it is
// normalized: the lessons begun put in where it only names them, and what it
// left out of a unit, a lecture or a lesson it kept filled in from `before`,
// the units it was shown. A lesson that came back without its id is known by
// its title. In a new lesson, "deepens" names a lesson begun that it goes on
// from; "removed" names those the learner asked to take out.
// A lesson begun that was written anew, or is missing without a word, goes
// back to the model; in its last answer the one becomes a lesson of its own,
// the other is put back by settleOutline. removable: whether the learner can
// have asked for a lesson to go at all.
// Returns { units, removed, deeper }: removed, the ids of lessons begun that
// go; deeper, the lesson each new one goes on from, by ids.
export function readChange(raw, before, learned, { last = false, removable = true, language } = {}) {
  const rows = flattenLessons({ units: before })
  const saved = new Map(rows.map(({ lesson }) => [lesson.id, lesson]))
  const begun = rows.map(row => row.lesson).filter(lesson => learned.has(lesson.id))
  // By its id, or by its title where a model gives that.
  const named = value => begun.find(lesson => lesson.id === (value?.id ?? value) || lesson.title === saidAs(value))?.id
  // A whole unit or lecture stands for the lessons in it.
  const within = value => rows.filter(({ unit, lecture, lesson }) => learned.has(lesson.id) && [unit.id, lecture.id].includes(value?.id ?? value)).map(row => row.lesson.id)
  const wanted = new Set(removable ? list(raw?.removed).flatMap(entry => [named(entry), ...within(entry)]) : [])
  // The lessons the answer names nowhere by their id, by title.
  const given = new Set(list(raw?.units).flatMap(unit => list(unit?.lectures)).flatMap(lecture => list(lecture?.lessons)).map(lesson => lesson?.id ?? lesson))
  const nameless = new Map(rows.map(row => row.lesson).filter(lesson => !given.has(lesson.id) && !wanted.has(lesson.id)).map(lesson => [squash(lesson.title), lesson.id]))
  const placed = new Set()
  const rewritten = []
  const deeper = {}
  const fresh = (lesson, from) => {
    if (from) deeper[lesson.id] = from
    return lesson
  }

  const readLesson = entry => {
    if (typeof entry === 'string' ? !saved.has(entry) : !entry || typeof entry !== 'object') return [entry]
    const said = typeof entry === 'string' ? { id: entry } : saved.has(entry.id) ? entry : { ...entry, id: nameless.get(squash(entry.title)) }
    // Concepts keep their ids by their names (keepConcepts); an id copied from
    // another lesson would bring that one's mastery along.
    const spoken = said.concepts === undefined ? said : { ...said, concepts: namesOf(said) }
    const lesson = saved.get(said.id)
    const again = placed.has(said.id)
    const known = learned.has(said.id)
    // The same lesson twice is one; something else under its id is a new one.
    if (again && !rewrites(said, lesson)) return []
    if (!lesson || (again && !known)) {
      const { deepens, ...rest } = spoken
      return [fresh({ ...rest, id: newId('les') }, named(deepens))]
    }
    placed.add(lesson.id)
    if (!known) {
      const { sources: _sources, terms: _terms, ...was } = lesson
      return [{ ...was, concepts: namesOf(was), ...spoken }]
    }
    // Where it is in the materials may be said of it (bindBlueprint).
    if (!rewrites(said, lesson)) return [said.src ? { ...lesson, src: said.src } : lesson]
    if (!again) rewritten.push(lesson)
    return [...(again ? [] : [lesson]), fresh(further(said, lesson, language), lesson.id)]
  }
  const lectures = new Map(before.flatMap(unit => unit.lectures).map(lecture => [lecture.id, lecture]))
  const readLecture = lecture => {
    if (!lecture || typeof lecture !== 'object') return [lecture]
    const { lessons, ...known } = lectures.get(lecture.id) ?? { id: undefined }
    // A second one under the same id is a lecture of its own.
    lectures.delete(lecture.id)
    const said = list(lecture.lessons ?? lessons)
    const read = { ...known, ...lecture, id: known.id, lessons: said.flatMap(readLesson) }
    // One that was too long as it was written is the model's to divide.
    return said.length > LIMITS.lessonsPerLecture ? [read] : roomy(read)
  }
  const readUnit = unit => {
    if (!unit || typeof unit !== 'object') return unit
    const { lectures: were, ...known } = before.find(entry => entry.id === unit.id) ?? {}
    return { ...known, ...unit, lectures: list(unit.lectures ?? were).flatMap(readLecture) }
  }
  const units = keepUnits(list(raw?.units).map(readUnit), before, learned)

  const gone = begun.filter(lesson => !placed.has(lesson.id))
  const lost = gone.filter(lesson => !wanted.has(lesson.id))
  if (!last && (rewritten.length || lost.length)) throw new Error(problemOf(rewritten, lost, removable))
  return { units, removed: gone.filter(lesson => wanted.has(lesson.id)).map(lesson => lesson.id), deeper }
}

function problemOf(rewritten, lost, removable) {
  const names = lessons => `${lessons.slice(0, 30).map(lesson => `"${lesson.title}" (${lesson.id})`).join(', ')}${lessons.length > 30 ? ` and ${lessons.length - 30} more` : ''}`
  return [
    rewritten.length ? `The learner has begun these lessons, and they stay as they are: ${names(rewritten)}. Write each as {"id":"…"} alone, in its place, and what you changed in it as a new lesson right after it, with "deepens".` : '',
    lost.length ? `These lessons the learner has begun are missing: ${names(lost)}. Put each back in its place as {"id":"…"}${removable ? ', or name it in "removed" when the request itself asks to take it out' : ''}.` : '',
  ].filter(Boolean).join(' ')
}

// A lecture that got more lessons than it holds goes on in further ones.
function roomy(lecture) {
  const room = LIMITS.lessonsPerLecture
  const lectures = [{ ...lecture, lessons: lecture.lessons.slice(0, room) }]
  for (let at = room; at < lecture.lessons.length; at += room) lectures.push({ title: continued(text(lectures.at(-1).title, 120)), lessons: lecture.lessons.slice(at, at + room) })
  return lectures
}

// Units under the ids they had: a unit's flashcards, quiz and cheat sheet are
// kept by it. One with lessons begun that came back without its id gets it
// again, as the unit most of those lessons are in now.
function keepUnits(units, before, learned) {
  const ids = new Set(before.map(unit => unit.id))
  const seen = new Set()
  const next = units.map(unit => {
    if (!unit || typeof unit !== 'object') return unit
    const known = ids.has(unit.id) && !seen.has(unit.id)
    if (known) seen.add(unit.id)
    return known ? unit : { ...unit, id: undefined }
  })
  for (const was of before.filter(unit => !seen.has(unit.id))) {
    const begun = new Set(was.lectures.flatMap(lecture => lecture.lessons).map(lesson => lesson.id).filter(id => learned.has(id)))
    const held = unit => list(unit?.lectures).flatMap(lecture => list(lecture?.lessons)).filter(lesson => begun.has(lesson?.id)).length
    const home = next.filter(unit => unit && !unit.id).sort((a, b) => held(b) - held(a))[0]
    if (home && held(home)) home.id = was.id
  }
  return next
}

// ── for the course as it is ─────────────────────────────────────────────────

// A lesson begun as a change may leave it: as it is, with the pages the change
// found for it in the materials, unless it meant to teach something else.
const asBegun = (lesson, said) => (said.sources?.length && lessonMark(said) === lessonMark(lesson) ? { ...lesson, sources: said.sources, ...(said.terms?.length ? { terms: said.terms } : {}) } : lesson)

// A change to a course's outline (proposal) as it comes out for the course as
// it is by now: every lesson begun as it is, also one begun since the change
// was proposed, and every lesson the course was given since (a remedial one).
// Only a lesson begun that the change names in `removed` goes. `base`: the ids
// of the lessons there were when it was made; a change an older version
// proposed has none, and leaves out what it leaves out.
export function settleOutline(course, proposal, learned) {
  const rows = flattenLessons(course)
  const now = new Map(rows.map(({ lesson }) => [lesson.id, lesson]))
  const there = new Set()
  const units = (proposal.blueprint?.units ?? []).map(unit => ({ ...unit, lectures: unit.lectures.map(lecture => ({ ...lecture, lessons: lecture.lessons.flatMap(lesson => {
    if (there.has(lesson.id)) return []
    there.add(lesson.id)
    return [learned.has(lesson.id) && now.has(lesson.id) ? asBegun(now.get(lesson.id), lesson) : lesson]
  }) })) }))
  const base = Array.isArray(proposal.base) ? new Set(proposal.base) : null
  const removed = new Set(proposal.removed ?? [])
  const stays = id => !base?.has(id) || (learned.has(id) && !removed.has(id))
  const lost = base ? rows.filter(({ lesson }) => !there.has(lesson.id) && stays(lesson.id)) : []
  const settled = putBack(units, course, lost).map(unit => ({ ...unit, lectures: unit.lectures.filter(lecture => lecture.lessons.length) }))
  return { ...proposal.blueprint, units: settled.filter(unit => unit.lectures.length) }
}

// Lessons of a course put back into units made from it, each behind the lesson
// it stood behind, and behind what was added to that one since; before the one
// that followed it when none is left before it; else in its old lecture or
// unit, which come back with it. The units given are changed.
function putBack(units, course, rows) {
  const known = new Set(flattenLessons(course).map(({ lesson }) => lesson.id))
  const find = test => {
    for (const unit of units) for (const lecture of unit.lectures) {
      const at = test(lecture)
      if (at >= 0) return { unit, lecture, at }
    }
    return null
  }
  const nearest = lessons => lessons.map(({ id }) => find(lecture => lecture.lessons.findIndex(lesson => lesson.id === id))).find(Boolean)
  // The place right behind the last of `before` that is still among `entries`.
  const behind = (entries, before) => 1 + before.reduce((at, was) => { const found = entries.findIndex(entry => entry.id === was.id); return found < 0 ? at : found }, -1)
  // Where a lesson of `lecture`, in `unit`, goes now.
  const placeOf = (unit, lecture, lesson) => {
    const index = lecture.lessons.indexOf(lesson)
    const before = nearest(lecture.lessons.slice(0, index).reverse())
    if (before) {
      let at = before.at + 1
      while (before.lecture.lessons[at] && !known.has(before.lecture.lessons[at].id)) at += 1
      return { ...before, at }
    }
    const there = nearest(lecture.lessons.slice(index + 1)) ?? find(entry => (entry.id === lecture.id ? entry.lessons.length : -1))
    if (there) return there
    let home = units.find(entry => entry.id === unit.id)
    if (!home) {
      home = { ...unit, lectures: [] }
      units.splice(behind(units, course.units.slice(0, course.units.indexOf(unit))), 0, home)
    }
    const place = { ...lecture, lessons: [] }
    home.lectures.splice(behind(home.lectures, unit.lectures.slice(0, unit.lectures.indexOf(lecture))), 0, place)
    return { unit: home, lecture: place, at: 0 }
  }
  for (const row of rows) {
    const { unit, lecture, at } = placeOf(row.unit, row.lecture, row.lesson)
    lecture.lessons.splice(at, 0, row.lesson)
    if (lecture.lessons.length > LIMITS.lessonsPerLecture && unit.lectures.length < LIMITS.lecturesPerUnit) {
      const rest = lecture.lessons.splice(Math.ceil(lecture.lessons.length / 2))
      unit.lectures.splice(unit.lectures.indexOf(lecture) + 1, 0, { id: newId('lec'), title: continued(lecture.title), summary: '', lessons: rest })
    }
  }
  return units
}
