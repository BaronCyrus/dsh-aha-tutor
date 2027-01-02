// Joining several courses into one: the course made of them, the learner's
// work in them as one, and what the plan keeps of them pointed at the new
// course. Units, lessons and concepts keep their ids, so everything kept by
// those goes along unchanged; the files are host/merge.js's. Also 让老师整理:
// what a model says about the order and the overlaps of a merged course,
// turned into an outline. Pure functions over plain data.

import { COURSE_SCHEMA_VERSION, flattenLessons, LIMITS, numberedOutline, text } from './course-model.js'
import { partOf, partsOf } from './course-parts.js'
import { EVIDENCE_KEPT } from './evidence-log.js'
import { skeletonOf } from './syllabus.js'
import { goesOnFrom } from './upgrade.js'

// How much of what the courses keep a list of (web sources) the new one shows.
const SOURCES_KEPT = 60
const EVENTS_KEPT = 200

const unique = values => [...new Set(values)]

// How big the courses are together.
export const mergedSize = courses => ({ units: courses.reduce((sum, course) => sum + course.units.length, 0), lessons: courses.reduce((sum, course) => sum + flattenLessons(course).length, 0) })

// Why some courses cannot be joined, or null: { kind: 'too-big', units,
// lessons }, or { kind: 'overlap', titles } for two that hold the same units
// or lessons, whose work would be kept under the same ids: a merged course
// and one it was made from, or a course and its copy (a pack imported twice).
export function mergeProblem(courses) {
  const owners = new Map()
  for (const course of courses) {
    for (const { id } of [...course.units, ...flattenLessons(course).map(row => row.lesson)]) {
      const owner = owners.get(id) ?? course
      if (owner !== course) return { kind: 'overlap', titles: [owner.title, course.title] }
      owners.set(id, course)
    }
  }
  const { units, lessons } = mergedSize(courses)
  return units > LIMITS.units || lessons > LIMITS.lessons ? { kind: 'too-big', units, lessons } : null
}

const shared = values => (unique(values).length === 1 ? values[0] : null)

// "A 和 B 合并而成", in the language of the courses.
function madeOf(titles, language) {
  const code = String(language ?? '')
  if (code.startsWith('zh')) return `由${titles.map(title => `《${title}》`).join('')}合并而成。`
  if (code.startsWith('vi')) return `Gộp từ ${titles.map(title => `"${title}"`).join(', ')}.`
  return `Made of ${titles.map(title => `"${title}"`).join(', ')}.`
}

// The course made of some others, one after another. exams: which of them
// each exam that goes along was linked to, { [examId]: courseId }, to put it
// back (see host/merge.js split).
export function mergedCourse(courses, { id, title, filing, exams = {}, at }) {
  const language = courses[0].language
  const system = courses.every(course => course.scope === 'system')
  const assumed = new Map(courses.flatMap(course => (course.scope === 'system' ? course.assumed ?? [] : [])).map(item => [item.name, item]))
  const deadlines = courses.map(course => course.settings?.deadline ?? null)
  const planned = courses.some(course => course.skeleton?.units?.length)
  const all = key => courses.flatMap(course => course[key] ?? [])
  const sources = new Map(all('sources').map(source => [source.url, source]))
  const pages = new Map(all('pages').map(page => [page.url, page]))
  const skips = all('tocSkips')
  const requires = Object.assign({}, ...courses.map(course => course.requires ?? {}))
  const after = unique(courses.flatMap(goesOnFrom))
  return {
    id,
    schemaVersion: COURSE_SCHEMA_VERSION,
    status: 'ready',
    title: text(title, 120) || courses[0].title,
    subtitle: '',
    emoji: courses[0].emoji ?? '📘',
    summary: text(madeOf(courses.map(course => course.title), language), 1200),
    level: shared(courses.map(course => course.level ?? '')) ?? '',
    language,
    goal: text(unique(courses.map(course => course.goal ?? '').filter(Boolean)).join('; '), 2000),
    units: courses.flatMap(course => course.units),
    projects: all('projects'),
    materialIds: unique(all('materialIds')),
    ...(system ? { scope: 'system', assumed: [...assumed.values()] } : {}),
    ...(planned ? { skeleton: { units: courses.flatMap(course => (course.skeleton?.units?.length ? course.skeleton.units : skeletonOf(course).units)) } } : {}),
    ...(Object.keys(requires).length ? { requires } : {}),
    // Every one of them was asked what its lessons build on, or needs no asking.
    ...(courses.every(course => course.requiresAt) ? { requiresAt: at } : {}),
    ...(skips.length ? { tocSkips: skips } : {}),
    ...(sources.size ? { sources: [...sources.values()].slice(0, SOURCES_KEPT) } : {}),
    ...(pages.size ? { pages: [...pages.values()].slice(0, SOURCES_KEPT) } : {}),
    settings: {
      ...courses[0].settings,
      // How each was to be taught goes with its part.
      style: undefined,
      // A day to be done by, when all of them have one: the last.
      deadline: deadlines.every(Boolean) ? [...deadlines].sort().at(-1) : null,
    },
    ...(filing ? { filing } : {}),
    parts: courses.flatMap(partsOf),
    origin: { kind: 'merged', courses: courses.map(course => ({ id: course.id, title: course.title, emoji: course.emoji ?? '' })), exams, ...(after.length ? { after } : {}), at },
    createdAt: at,
    confirmedAt: at,
  }
}

const byTime = (a, b) => String(a?.at ?? '').localeCompare(String(b?.at ?? ''))

// The progress in some courses as the progress in the one made of them. What
// is kept by lesson, concept or project is put side by side; the lists are
// joined in time order, as long as one course keeps them.
export function mergeProgress(list, courseId) {
  const given = list.filter(Boolean)
  const merged = {}
  for (const key of unique(given.flatMap(progress => Object.keys(progress)))) {
    const values = given.map(progress => progress[key]).filter(value => value !== null && value !== undefined)
    if (!values.length) merged[key] = null
    else if (values.every(Array.isArray)) merged[key] = values.flat().sort(byTime)
    else merged[key] = values.every(value => typeof value === 'object' && !Array.isArray(value)) ? Object.assign({}, ...values) : values.at(-1)
  }
  // The lesson the learner was last in, whichever course it was of.
  const last = Object.entries(merged.lessons ?? {}).sort((a, b) => String(a[1]?.lastAt ?? '').localeCompare(String(b[1]?.lastAt ?? ''))).at(-1)
  return {
    ...merged,
    courseId,
    ...(merged.events ? { events: merged.events.slice(-EVENTS_KEPT) } : {}),
    ...(merged.evidenceLog ? { evidenceLog: merged.evidenceLog.slice(-EVIDENCE_KEPT) } : {}),
    lastLessonId: last?.[1]?.lastAt ? last[0] : merged.lastLessonId ?? null,
  }
}

// The whole-course decks of versions before 1.10 as one, or null when there
// is none. Their cards are numbered anew; `was` is what a card was called
// before, which an export to Anki goes on calling it (host/exports.js).
export function mergeDecks(decks) {
  const cards = []
  const srs = {}
  for (const { courseId, deck } of decks) {
    for (const card of deck?.cards ?? []) {
      const id = `c${cards.length + 1}`
      cards.push({ ...card, id, was: card.was ?? { deck: courseId, id: card.id, createdAt: deck.createdAt ?? null } })
      if (deck.srs?.[card.id]) srs[id] = deck.srs[card.id]
    }
  }
  return cards.length ? { cards, srs } : null
}

// What the plan file keeps (the exams, what was planned, the ticks) with each
// thing moved to the course courseOf(thing) names. thing: { kind, courseId,
// refId, conceptId?, examId? }; a review is kept by its course and concept.
export function movePlan(plan, courseOf) {
  const move = item => {
    if (!item?.courseId) return item
    const conceptId = item.kind === 'review' ? String(item.refId).slice(item.courseId.length + 1) : undefined
    const courseId = courseOf({ ...item, conceptId })
    return courseId === item.courseId ? item : { ...item, courseId, ...(conceptId ? { refId: `${courseId}:${conceptId}` } : {}) }
  }
  return {
    ...plan,
    ...(Array.isArray(plan?.exams) ? { exams: plan.exams.map(exam => (exam.courseId ? { ...exam, courseId: courseOf({ kind: 'exam', courseId: exam.courseId, refId: exam.id, examId: exam.id }) } : exam)) } : {}),
    ...(plan?.agenda ? { agenda: Object.fromEntries(Object.entries(plan.agenda).map(([day, items]) => [day, Array.isArray(items) ? items.map(move) : items])) } : {}),
    ...(Array.isArray(plan?.checks) ? { checks: plan.checks.map(check => {
      const item = move(check.item)
      return item === check.item ? check : { ...check, item, refId: item.refId }
    }) } : {}),
  }
}

// ── 让老师整理 ──────────────────────────────────────────────────────────────

// The outline a merged course is shown with: numbered, each unit with the
// course it came from and the lessons the learner has begun marked.
export function tidyOutline(course, begun, options) {
  return numberedOutline(course, {
    ...options,
    unitNote: unit => { const part = partOf(course, unit.id); return part ? ` [from ${JSON.stringify(part.title)}]` : '' },
    lessonNote: lesson => (begun.has(lesson.id) ? ' [begun]' : ''),
  })
}

// The units of a course as a model put them in order (raw: { order, drop,
// rename, why }, by the numbers of tidyOutline). What it may not do is left
// undone: a lesson the learner has begun is never dropped, nor one whose
// double goes too, nor the last lesson of a unit in `kept` (its cards, quiz or
// cheat sheet are there). Returns { units, order, dropped, renamed, why,
// missing }: order lists the units' titles when they moved, else null;
// missing, how many units its order forgot.
export function tidyUnits(course, raw, { begun = new Set(), kept = new Set() } = {}) {
  const { units } = course
  const unitAt = value => { const at = Math.round(Number(value)) - 1; return units[at] ? at : -1 }
  const named = unique((Array.isArray(raw?.order) ? raw.order : []).map(unitAt)).filter(at => at >= 0)
  const order = [...named, ...units.map((unit, at) => at).filter(at => !named.includes(at))]
  const rows = flattenLessons(course)
  const byNumber = new Map(rows.map(row => [`${units.indexOf(row.unit) + 1}.${row.unit.lectures.indexOf(row.lecture) + 1}.${row.lecture.lessons.indexOf(row.lesson) + 1}`, row]))
  const rowAt = value => byNumber.get(String(value ?? '').trim()) ?? null
  const doubles = new Map()
  for (const entry of Array.isArray(raw?.drop) ? raw.drop : []) {
    const [row, same] = [rowAt(entry?.lesson), rowAt(entry?.same)]
    if (row && same && row !== same && !begun.has(row.lesson.id) && !doubles.has(row) && !doubles.has(same) && ![...doubles.values()].includes(row)) doubles.set(row, same)
  }
  for (const unit of units) if (kept.has(unit.id) && rows.every(row => row.unit !== unit || doubles.has(row))) for (const row of rows) if (row.unit === unit) doubles.delete(row)
  const renamed = new Map()
  for (const entry of Array.isArray(raw?.rename) ? raw.rename : []) {
    const at = unitAt(entry?.unit)
    const title = text(entry?.title, 120)
    if (at >= 0 && title && title !== units[at].title) renamed.set(at, title)
  }
  const left = order.map(at => ({
    ...units[at],
    ...(renamed.has(at) ? { title: renamed.get(at) } : {}),
    lectures: units[at].lectures.map(lecture => ({ ...lecture, lessons: lecture.lessons.filter(lesson => ![...doubles.keys()].some(row => row.lesson === lesson)) })).filter(lecture => lecture.lessons.length),
  })).filter(unit => unit.lectures.length)
  const moved = order.some((at, index) => at !== index)
  return {
    units: left,
    order: moved ? left.map(unit => unit.title) : null,
    dropped: [...doubles].map(([row, same]) => ({ title: row.lesson.title, unit: row.unit.title, same: same.lesson.title, sameUnit: same.unit.title })),
    renamed: [...renamed].map(([at, title]) => ({ from: units[at].title, to: title })),
    why: text(raw?.why, 600),
    missing: units.length - named.length,
  }
}
