// 按新目标升级: a course the learner has taken is taken on to another goal
// (host/upgrade.js), such as from passing a final to an entrance exam. What the
// goal demands comes as points, each with where that is from and the lessons of
// the course on it (readComparison). How the learner stands on a point is not
// the model's to say: it is worked out from what they did in those lessons
// (standOf), from a few questions on what that leaves open, and from their own
// word, which wins. The outline is then changed like any other (learned.js),
// for the points that want a lesson; each of those is in the "for" of one
// (takeFor, unseen). The change is made to the course, or to a copy of it, a
// 进阶版 (advancedCourse). Pure functions over plain data.

import { orderOptions } from './choice-order.js'
import { flattenLessons, normalizeItem, partLessons, text } from './course-model.js'
import { gradeObjective } from './grading.js'
import { isId, newId } from './ids.js'
import { normalizeSource, resolveSource } from './lesson-sources.js'
import { tokenize } from './retrieval.js'
import { sameIdea, squash } from './syllabus.js'

// How much is asked of a goal: the points it is taken apart into, the questions
// put to the learner, the lessons of the course a point may be on.
export const UPGRADE = Object.freeze({ points: 40, fewest: 3, questions: 8, lessons: 6, goal: 1000 })

// The questions the learner can be asked: none the model has to grade.
export const PLACEMENT_KINDS = Object.freeze(['choice', 'multi', 'blank', 'number'])

const list = value => (Array.isArray(value) ? value : [])
// Numbers and references, as a list or in one string.
const refsIn = value => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，、;；\s]+/u) : []).map(entry => String(entry ?? '').trim()).filter(Boolean)

// ── what the goal demands ───────────────────────────────────────────────────

// Whether a page or a snippet speaks of a point: most of its words are there.
// A model names a source now and then that says nothing of the kind.
export function speaksOf(title, words) {
  const wanted = [...new Set(tokenize(title))]
  const there = new Set(tokenize(words))
  return wanted.length > 0 && wanted.filter(token => there.has(token)).length * 2 >= wanted.length
}

// What a new goal demands, as a model sets it beside the course (raw: {
// points: [{ point, needs, from, lessons, reach, weight, ask }], beyond }):
//   lessons: by the numbers of the outline it was shown (numberedOutline); a
//     whole chapter or unit stands for what is in it.
//   from: "W2" for a web source (web: [{ url, title, text }], text being all
//     of it the model saw), "M1.3" for a place in the materials, "M1" for one
//     without contents (index, see lesson-sources.js). One that does not speak
//     of the point is left out.
//   reach: whether these lessons teach all the goal demands of it ('enough'),
//     less than that ('deeper'), or nothing ('none').
//   ask: a question that shows whether the learner can do it.
// Returns { points: [{ id, title, needs, weight, lessons, reach, web, sources
// }], questions: [{ …item, point }], beyond }.
export function readComparison(raw, { course, web = [], index = [] } = {}) {
  const parts = partLessons(course)
  const points = []
  const asked = []
  const seen = new Set()
  for (const entry of list(raw?.points)) {
    const title = text(entry?.point ?? entry?.title ?? entry?.name, 80)
    const key = squash(title)
    if (!key || seen.has(key) || points.length >= UPGRADE.points) continue
    seen.add(key)
    const lessons = [...new Set(refsIn(entry.lessons).flatMap(number => parts.get(number) ?? []))].slice(0, UPGRADE.lessons)
    const from = refsIn(entry.from ?? entry.src)
    const point = {
      id: `pt${points.length + 1}`,
      title,
      needs: text(entry.needs, 300),
      weight: [1, 2, 3].includes(Number(entry.weight)) ? Number(entry.weight) : 2,
      lessons: entry.reach === 'none' ? [] : lessons,
      reach: !lessons.length || entry.reach === 'none' ? 'none' : entry.reach === 'enough' ? 'enough' : 'deeper',
      web: [...new Set(from.map(ref => Number(/^\s*\[?\s*W(\d{1,2})\s*\]?\s*$/iu.exec(ref)?.[1])))].filter(n => web[n - 1] && speaksOf(title, `${web[n - 1].title} ${web[n - 1].text}`)),
      sources: [...new Map(from.map(ref => placeIn(ref, index, title)).filter(Boolean).map(source => [`${source.materialId}:${source.first}:${source.last}`, source])).values()].slice(0, 3),
    }
    points.push(point)
    const question = readQuestion(entry.ask, point.id)
    if (question) asked.push({ question, weight: point.weight })
  }
  // Of too many questions those go that least of the goal hangs on.
  const kept = new Set([...asked].sort((a, b) => b.weight - a.weight).slice(0, UPGRADE.questions).map(({ question }) => question))
  const questions = asked.map(({ question }) => question).filter(question => kept.has(question)).map((question, at) => ({ ...question, id: `q${at + 1}` }))
  return { points, questions, beyond: text(raw?.beyond, 200) }
}

// Where the materials speak of a point, by a reference.
function placeIn(ref, index, title) {
  const whole = index[Number(/^\[?M(\d{1,2})\]?$/iu.exec(ref)?.[1]) - 1]
  const source = resolveSource(ref, index) ?? (whole?.chunks.length ? normalizeSource({ materialId: whole.meta.id, first: 1, last: whole.chunks.length, title: whole.meta.title }) : null)
  const chunks = source ? index.find(({ meta }) => meta.id === source.materialId).chunks.slice(source.first - 1, source.last) : []
  return speaksOf(title, [source?.title, ...chunks.map(chunk => chunk.text)].join(' ')) ? source : null
}

// A question on a point, in the shape of any other, without hints: they would
// give away what it is to find out.
function readQuestion(raw, point) {
  const item = normalizeItem({ ...raw, hints: [] })
  return item && PLACEMENT_KINDS.includes(item.kind) ? { ...orderOptions(item), point } : null
}

// ── how the learner stands on it ────────────────────────────────────────────

// What the answers to a point's questions say: 'right' when all of them were
// answered right and none by guessing, 'wrong' as soon as one was not (or the
// learner said they cannot do it), null before that.
export function resultOf(pointId, questions, answers) {
  const own = list(questions).filter(question => question.point === pointId)
  const given = own.map(question => answers?.[question.id]).filter(Boolean)
  if (given.some(answer => !answer.correct || answer.guessed)) return 'wrong'
  return own.length && given.length === own.length ? 'right' : null
}

// An answer to one of the questions, as it is kept.
export function answerTo(question, { response, passed = false, guessed = false }, at) {
  const grade = passed ? { correct: false } : gradeObjective(question, response)
  return { ...(passed ? { passed: true } : { response }), correct: grade.correct, ...(guessed ? { guessed: true } : {}), at }
}

// How the learner stands on a point: { state, deeper, by }.
//   state: 'known'; of what they went through in the course 'shaky' (they got
//     it wrong lately), 'deeper' (the goal demands more than they were taught)
//     or 'unsure' (nobody asked them about it yet); else 'ahead' (a lesson on
//     it is still to come) or 'new' (the course has none).
//   deeper: the goal demands more of it than the course teaches. That goes for
//     what is shaky or still to come as well.
//   by: what says so where the record does not: 'test' or 'learner'.
// record: { lessons: the course's by id, learned (see core/learned.js),
// progress }; result: resultOf the point; mark: what the learner said, 'known'
// or 'learn'.
export function standOf({ title, lessons: on, reach, mark = null, result = null }, record) {
  if (mark === 'known') return { state: 'known', deeper: false, by: 'learner' }
  if (result === 'right' && mark !== 'learn') return { state: 'known', deeper: false, by: 'test' }
  const stand = fromRecord({ title, on, reach }, record)
  // Taught it, and cannot do what is demanded: that takes more than the lesson.
  if (['known', 'unsure'].includes(stand.state) && (mark === 'learn' || result === 'wrong')) return { state: 'deeper', deeper: true, by: mark === 'learn' ? 'learner' : 'test' }
  return stand
}

function fromRecord({ title, on, reach }, { lessons, learned, progress }) {
  const own = on.filter(id => lessons.has(id))
  if (!own.length || reach === 'none') return { state: 'new', deeper: false }
  const deeper = reach === 'deeper'
  const begun = own.filter(id => learned.has(id) && !learned.get(id).waits)
  if (!begun.length) return { state: 'ahead', deeper }
  // A lesson on several ideas may be shaky for another one than this, or have
  // had its questions on another: where one of its ideas is the point, that one
  // tells.
  const wanted = squash(title)
  const tell = begun.map(id => {
    const ideas = lessons.get(id).concepts ?? []
    const named = ideas.filter(concept => sameIdea(squash(concept.name), wanted))
    const on = named.length ? named : ideas
    const weak = new Set(learned.get(id).weak.map(concept => concept.id))
    return { shaky: on.some(concept => weak.has(concept.id)), asked: on.some(concept => progress?.concepts?.[concept.id]?.attempts > 0) }
  })
  if (tell.some(({ shaky }) => shaky)) return { state: 'shaky', deeper }
  if (deeper) return { state: 'deeper', deeper }
  if (begun.length < own.length) return { state: 'ahead', deeper }
  return { state: tell.some(({ asked }) => asked) ? 'known' : 'unsure', deeper }
}

// The groups the learner sees the points in.
export const POINT_GROUPS = Object.freeze({ known: ['known'], short: ['shaky', 'deeper', 'unsure'], open: ['ahead', 'new'] })

const lessonsById = outline => new Map(flattenLessons(outline).map(({ lesson }) => [lesson.id, lesson]))

// The points with how the learner stands on each by now. upgrade: as kept,
// with its questions and answers; or as a proposal keeps it, whose points
// carry their `result`.
export function pointsNow(course, upgrade, { learned, progress }) {
  const lessons = lessonsById(course)
  return list(upgrade.points).map(point => {
    const result = upgrade.questions ? resultOf(point.id, upgrade.questions, upgrade.answers) : point.result ?? null
    return { ...point, lessons: point.lessons.filter(id => lessons.has(id)), mark: point.mark ?? null, result, ...standOf({ ...point, result }, { lessons, learned, progress }) }
  })
}

// The questions still worth asking: on points the learner has not spoken of
// themselves, and whose record does not tell already.
export function openQuestions(upgrade, points) {
  const wanted = new Set(points.filter(point => !point.mark && !['known', 'shaky'].includes(point.state)).map(point => point.id))
  return list(upgrade.questions).filter(question => wanted.has(question.point) && !upgrade.answers?.[question.id])
}

// Whether something has to be done in the outline for a point: what is shaky
// or unsure and taught as deep as it takes is for the reviews.
export const wantsLesson = ({ state, deeper }) => state === 'new' || state === 'ahead' || deeper

// ── the outline changed for it ──────────────────────────────────────────────

const quoted = titles => titles.map(title => JSON.stringify(title)).join(', ')

// Whether the lesson a point wants is there already, and deep enough.
const onlyKept = ({ state, deeper }) => state === 'ahead' && !deeper

// The points for a prompt, by what there is to do for them, one a line:
//   todo: what wants a lesson that is new or goes deeper, each with its number
//     ("R3") and where the course is with it; keep: what has its lesson still to
//     come, numbered on; lines: both by the ids of the points.
//   review: what is taught deep enough and not steady; known.
// refs: the points the numbers stand for. ids: whether the lessons are named by
// their ids as well, as an outline that is written back has them.
export function demands(course, points, { ids = false } = {}) {
  const lessons = lessonsById(course)
  const named = point => point.lessons.map(id => `${JSON.stringify(lessons.get(id).title)}${ids ? ` (${id})` : ''}`).join(', ')
  const where = point => {
    if (point.state === 'new') return 'not in the course'
    if (point.state === 'ahead') return `still to come in ${named(point)}, which does not go deep enough`
    return `learned in ${named(point)}, not deep enough${point.state === 'shaky' ? ', and the learner is shaky on it' : ''}`
  }
  const wanted = points.filter(wantsLesson)
  const [todo, keep] = [wanted.filter(point => !onlyKept(point)), wanted.filter(onlyKept)]
  const order = [...todo, ...keep]
  const lines = new Map(order.map((point, at) => [point.id, `R${at + 1} ${point.title}${onlyKept(point) ? `: ${named(point)} [weight ${point.weight}]` : `${point.needs ? `: ${point.needs}` : ''} [${where(point)}; weight ${point.weight}]`}`]))
  const linesOf = list => list.map(point => lines.get(point.id)).join('\n')
  return {
    refs: new Map(order.map((point, at) => [`R${at + 1}`, point.id])),
    lines,
    todo: linesOf(todo),
    keep: linesOf(keep),
    review: quoted(points.filter(point => !wantsLesson(point) && point.state !== 'known').map(point => point.title)),
    known: quoted(points.filter(point => point.state === 'known').map(point => point.title)),
  }
}

const refOf = value => /^\s*\[?\s*(R\d{1,2})\s*\]?\s*$/iu.exec(String(value ?? ''))?.[1].toUpperCase()
// The points some references stand for, each once.
export const pointsOf = (value, refs) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).map(entry => refs.get(refOf(entry))).filter(Boolean))]

// What the lessons of an outline see to, as a model says in their "for": {
// units: the outline without it, sees: { [lessonId]: [pointIds] } }. units: as
// the model wrote them, or as readChange (learned.js) read them; a lesson
// without an id gets the one it will have.
export function takeFor(units, refs) {
  const sees = {}
  const clean = units.map(unit => (Array.isArray(unit?.lectures) ? { ...unit, lectures: unit.lectures.map(lecture => (Array.isArray(lecture?.lessons) ? { ...lecture, lessons: lecture.lessons.map(lesson => {
    if (!lesson || typeof lesson !== 'object') return lesson
    const { for: said, ...rest } = lesson
    const own = pointsOf(said, refs)
    if (!own.length) return rest
    const id = isId(rest.id, 'les') ? rest.id : newId('les')
    sees[id] = own
    return { ...rest, id }
  }) } : lecture)) } : unit))
  return { units: clean, sees }
}

// The lessons of an outline that see to a point: those that say so, and those
// still to come that teach it as deep as it takes already.
export function seenBy(point, outline, { sees = {}, learned = new Map() } = {}) {
  return flattenLessons(outline).map(({ lesson }) => lesson.id).filter(id => sees[id]?.includes(point.id) || (onlyKept(point) && point.lessons.includes(id) && !learned.has(id)))
}

// The points that want a lesson and have none in an outline, but for those
// left out on purpose.
export function unseen(points, outline, { sees, learned, left = [] }) {
  return points.filter(point => wantsLesson(point) && !left.includes(point.id) && !seenBy(point, outline, { sees, learned }).length)
}

// What the model is told of them, to see to them after all.
export function unseenProblem(missing, refs, { fits = false } = {}) {
  const numbers = new Map([...refs].map(([ref, id]) => [id, ref]))
  return `No lesson sees to ${missing.slice(0, 20).map(point => `${numbers.get(point.id)} (${point.title})`).join(', ')}${missing.length > 20 ? ` and ${missing.length - 20} more` : ''}. Add a lesson for each, or take it up in one that is still to come, and name its number in the "for" of that lesson; keep the lessons of to_keep${fits ? '. What there is no time for goes into "left"' : ''}.`
}

// The course's outline for the comparison: its parts numbered, each lesson with
// what it aims at, the ideas it teaches, how deep it goes and how well the
// learner knows it. Longer than maxChars it loses the aims, then the ideas.
export function outlineToCompare(course, learned, { maxChars = 30_000 } = {}) {
  const note = lesson => {
    const known = learned.get(lesson.id)
    const said = !known || known.waits ? 'still to come' : `learned: ${known.level}${known.weak.length ? ` (${known.weak.map(concept => concept.name).join('; ')})` : ''}`
    return ` [${[lesson.depth, said].filter(Boolean).join(', ')}]`
  }
  const lines = detail => (course.units ?? []).flatMap((unit, u) => [`${u + 1} ${unit.title}`, ...unit.lectures.flatMap((lecture, l) => [
    `${u + 1}.${l + 1} ${lecture.title}`,
    ...lecture.lessons.map((lesson, s) => `${u + 1}.${l + 1}.${s + 1} ${lesson.title}${detail > 1 && lesson.objectives?.length ? ` — ${lesson.objectives.join('; ')}` : ''}${detail ? ` (${(lesson.concepts ?? []).map(concept => concept.name).join('; ')})` : ''}${note(lesson)}`),
  ])]).join('\n')
  const outline = [2, 1, 0].map(lines).find(value => value.length <= maxChars) ?? lines(0)
  return outline.length > maxChars ? `${outline.slice(0, outline.lastIndexOf('\n', maxChars))}\n…` : outline
}

// ── once it is settled ──────────────────────────────────────────────────────

// Web sources a course keeps to show.
const SOURCES_KEPT = 60

// What an upgrade sets of a course besides its outline: its goal, the day and
// the pace, and what was read for it. The parts of a merged course were each
// designed for a goal and a level of their own, and their lessons are written
// for the new one from now on. `upgraded` tells the lessons to come that the
// goal changed: what the learner answered when the course was designed was
// said for the old one.
export function upgradedFields(course, outline, { goal, deadline = null, weeklyMinutes = null, sources = [] }, at) {
  const shown = new Map([...(course.sources ?? []), ...sources].map(source => [source.url, source]))
  return {
    goal,
    settings: { ...course.settings, deadline, ...(weeklyMinutes ? { weeklyMinutes } : {}) },
    ...(shown.size ? { sources: [...shown.values()].slice(-SOURCES_KEPT) } : {}),
    ...(course.parts ? { parts: course.parts.map(part => ({ ...part, goal, summary: outline.summary ?? course.summary ?? '', level: outline.level ?? course.level ?? '', upgraded: { goal, was: part.upgraded?.was ?? part.goal ?? '' } })) } : {}),
    upgraded: { goal, was: course.upgraded?.was ?? course.goal ?? '', at },
  }
}

// What the board of a lesson is told of the learner's answers to the questions
// asked when its course was designed: after an upgrade they were given for
// another goal.
export function answersSince(course, answers) {
  if (!course.upgraded) return answers
  const { goal, was } = course.upgraded
  return [`The learner's goal now: ${goal}`, answers ? `What they said earlier, when the course was designed${was ? ` for "${was}"` : ''} (where it speaks of their goal or how deep to go, the goal now counts):\n${answers}` : ''].filter(Boolean).join('\n')
}

// A 进阶版: the upgraded course (next) as a course of its own, with the units,
// lessons and concepts under the ids they have in the one it was made from, so
// that what is kept by those goes along unchanged. exams: the ids of the exams
// that came over with it, to put them back (host/upgrade.js goBack).
export function advancedCourse(course, next, { id, title, at, exams = [] }) {
  const { mergedInto: _merged, continuedIn: _continued, archived: _archived, ...rest } = next
  return {
    ...rest,
    id,
    title: text(title, 120) || next.title,
    origin: {
      kind: 'advanced',
      from: { id: course.id, title: course.title, emoji: course.emoji ?? '' },
      // It came with its boards, and so do those copied from it.
      ...(course.origin?.kind === 'pack' || course.origin?.brought ? { brought: true } : {}),
      // The courses that one goes on from in its turn.
      ...(goesOnFrom(course).length ? { line: goesOnFrom(course) } : {}),
      exams,
      at,
    },
    createdAt: at,
    confirmedAt: at,
  }
}

// The courses a course goes on from, by their ids: the one it is a 进阶版 of
// and those that one goes on from in its turn; of courses that were joined
// (merge.js), what each of them goes on from.
export const goesOnFrom = course => (course?.origin?.kind === 'advanced' ? [course.origin.from.id, ...(course.origin.line ?? [])] : course?.origin?.after ?? [])

// A course, the 进阶版 made from it and the course it was joined into have the
// same lessons and ideas, under the same ids. Where several are taken side by
// side, reviews and the study plan take each of them in one course only, or it
// would come up twice: in the one made last, and nothing at all in a course
// that another one goes on from. Returns what each course leaves to the
// others, by its id: the ids of units, lessons and concepts.
export function leftToOthers(courses) {
  const from = new Set(courses.flatMap(goesOnFrom))
  const made = course => String(course.createdAt ?? '')
  const taken = new Set()
  const left = new Map()
  for (const course of [...courses].sort((a, b) => made(b).localeCompare(made(a)))) {
    const ids = [...(course.units ?? []).map(unit => unit.id), ...flattenLessons(course).flatMap(({ lesson }) => [lesson.id, ...(lesson.concepts ?? []).map(concept => concept.id)])]
    const gone = from.has(course.id)
    left.set(course.id, new Set(ids.filter(id => gone || taken.has(id))))
    if (!gone) for (const id of ids) taken.add(id)
  }
  return left
}
