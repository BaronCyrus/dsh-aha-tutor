// 总导图 without its drawing (Overview.jsx does that): the learner's courses as
// a tree of subjects, courses, units and lessons, with what else the library
// has on each subject; what of it is unfolded, found by words or picked; and
// where else an idea is taught. Framework-free, so it can be tested without a
// browser.

import { pickOf } from '../core/course-cut.js'
import { subjectOf } from '../core/subjects.js'
import { ideaKey } from '../core/test-paper.js'
import { MAP_GAP, placeForest, textWidth } from './mindmap.js'
import { NONE, sortSubjects } from './subjects.js'

// The stages of mastery in the order a strip of them is read.
export const STAGES = Object.freeze(['mastered', 'proficient', 'learning', 'weak', 'none'])

// Two copies of a course have the same lessons: a lesson is known by its
// course as well.
const within = (courseId, id) => `${courseId}/${id}`

const sumOf = (list, of) => list.reduce((sum, entry) => sum + (of(entry) ?? 0), 0)
// How far some lessons are: how many there are and are done, and how many are
// at each stage of mastery.
function standing(lessons) {
  const stages = Object.fromEntries(STAGES.map(stage => [stage, 0]))
  for (const { stage } of lessons) stages[stage] += 1
  return { total: lessons.length, done: lessons.filter(lesson => lesson.status === 'done').length, stages }
}

// Whether lessons of a course can be picked: of one that is archived or still
// being made they cannot.
const open = course => course.status === 'ready' && !course.archived

function courseNode(course) {
  const pickable = open(course)
  const units = course.units.map(unit => ({
    key: within(course.id, unit.id),
    kind: 'unit',
    title: unit.title,
    item: unit,
    course,
    ...standing(unit.lessons),
    due: (unit.due ?? 0) + sumOf(unit.lessons, lesson => lesson.due),
    leaves: pickable ? unit.lessons.map(lesson => within(course.id, lesson.id)) : [],
    children: unit.lessons.map(lesson => ({
      key: within(course.id, lesson.id),
      kind: 'lesson',
      title: lesson.title,
      item: lesson,
      course,
      unit,
      due: lesson.due ?? 0,
      leaves: pickable ? [within(course.id, lesson.id)] : [],
      children: [],
    })),
  }))
  return {
    key: course.id,
    kind: 'course',
    title: course.title,
    item: course,
    course,
    ...standing(course.units.flatMap(unit => unit.lessons)),
    due: (course.due ?? 0) + sumOf(units, unit => unit.due),
    leaves: units.flatMap(unit => unit.leaves),
    children: units,
  }
}

// What the library has on a subject besides courses, in branches of their own.
// Only materials can be picked: a method is used by itself wherever its
// subject comes up, and a paper has its own way to become a course.
const GROUPS = [['materials', 'material'], ['papers', 'paper'], ['methods', 'method']]
function groupNode(subject, kind, one, items) {
  const pickable = kind === 'materials'
  return {
    key: `s:${subject}/${kind}`,
    kind: 'group',
    of: kind,
    subject,
    item: null,
    leaves: pickable ? items.map(item => item.id) : [],
    children: items.map(item => ({ key: `s:${subject}/${item.id}`, kind: one, title: item.title, item, leaves: pickable ? [item.id] : [], children: [] })),
  }
}

// Everything by subject, in the order subjects are listed anywhere; what has
// none comes last. courses: rows of course/map; the others as the library
// lists them.
export function overviewTree({ courses = [], materials = [], papers = [], methods = [] }) {
  const all = { courses, materials, papers, methods }
  const subjects = new Map()
  for (const [kind, items] of Object.entries(all)) {
    for (const item of items) {
      const subject = (kind === 'methods' ? item.subject : subjectOf(item)) ?? NONE
      if (!subjects.has(subject)) subjects.set(subject, { courses: [], materials: [], papers: [], methods: [] })
      subjects.get(subject)[kind].push(item)
    }
  }
  const order = [...sortSubjects([...subjects.keys()].filter(key => key !== NONE)), ...(subjects.has(NONE) ? [NONE] : [])]
  return order.map(subject => {
    const own = subjects.get(subject)
    const children = [...own.courses.map(courseNode), ...GROUPS.filter(([kind]) => own[kind].length).map(([kind, one]) => groupNode(subject, kind, one, own[kind]))]
    return {
      key: `s:${subject}`,
      kind: 'subject',
      subject,
      item: null,
      courses: own.courses.length,
      ...standing(own.courses.flatMap(course => course.units.flatMap(unit => unit.lessons))),
      due: sumOf(children, child => child.due),
      leaves: children.flatMap(child => child.leaves),
      children,
    }
  })
}

// Every node, parents before what is in them.
export function* nodesOf(nodes) {
  for (const node of nodes) {
    yield node
    yield* nodesOf(node.children)
  }
}

// The way to a node from its subject down, itself included; [] when it is not
// there.
export function wayTo(roots, key) {
  for (const node of roots) {
    if (node.key === key) return [node]
    const rest = wayTo(node.children, key)
    if (rest.length) return [node, ...rest]
  }
  return []
}

// ── folding ─────────────────────────────────────────────────────────────────

// The course the learner is in the middle of: the one they were in last, of
// those begun and not finished.
export function currentCourse(courses) {
  return courses
    .filter(course => open(course) && course.lastAt && course.units.some(unit => unit.lessons.some(lesson => lesson.status !== 'done')))
    .sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)))[0]?.id ?? null
}

// Whether a node is unfolded: as the learner left it (folds, by key), else the
// subjects are, and the course they are in.
export const isOpen = (node, folds, current) => node.children.length > 0 && (folds[node.key] ?? (node.kind === 'subject' || node.key === current))

// What the learner left, once they fold or unfold a node. What is as it would
// be anyway is not kept, so that the course they are in later opens by itself.
export function folded(folds, node, unfold, current) {
  const { [node.key]: _was, ...rest } = folds
  return isOpen(node, {}, current) === unfold ? rest : { ...rest, [node.key]: unfold }
}

// ── finding ─────────────────────────────────────────────────────────────────

const plain = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

// What some words are in: { hits, ways }, the keys of the nodes whose title has
// them (a lesson also by the ideas it is on), and of those on the way to one.
// null without any words. names: what subjects and branches are called.
export function findNodes(roots, query, nameOf = node => node.title) {
  const wanted = plain(query)
  if (!wanted) return null
  const hits = new Set()
  const ways = new Set()
  const look = node => {
    if (plain(nameOf(node)).includes(wanted) || (node.kind === 'lesson' && node.item.ideas.some(idea => plain(idea.name).includes(wanted)))) hits.add(node.key)
    const inside = node.children.filter(look).length > 0
    if (inside) ways.add(node.key)
    return inside || hits.has(node.key)
  }
  roots.forEach(look)
  return { hits, ways }
}

// The tree as it is shown: { key, node, open, children }. With found, only what
// the words are in and what leads there, which is unfolded; what is in a hit
// that leads to no other can be unfolded as ever.
export function shownTree(roots, { folds = {}, current = null, found = null } = {}) {
  const matches = node => found.hits.has(node.key) || found.ways.has(node.key)
  const show = (node, inside) => {
    const way = Boolean(found) && !inside && found.ways.has(node.key)
    const unfolded = found ? node.children.length > 0 && (folds[node.key] ?? way) : isOpen(node, folds, current)
    const children = way ? node.children.filter(matches) : node.children
    return { key: node.key, node, open: unfolded, children: unfolded ? children.map(child => show(child, !way)) : [] }
  }
  return roots.filter(node => !found || matches(node)).map(node => show(node, false))
}

// ── picking ─────────────────────────────────────────────────────────────────

// How much of each node is picked, by its key: 'all' or 'some'. picked: the
// lessons and materials, a Set of leaves.
export function pickStates(roots, picked) {
  const states = new Map()
  if (!picked.size) return states
  for (const node of nodesOf(roots)) {
    const count = node.leaves.filter(leaf => picked.has(leaf)).length
    if (count) states.set(node.key, count === node.leaves.length ? 'all' : 'some')
  }
  return states
}

// A node ticked, or unticked when all of it was.
export function togglePick(picked, node) {
  const next = new Set(picked)
  const all = node.leaves.every(leaf => picked.has(leaf))
  for (const leaf of node.leaves) if (all) next.delete(leaf); else next.add(leaf)
  return next
}

// What was picked, for what is to be done with it: picks, a part of a course
// each ({ courseId, keys }, see pickOf in core/course-cut.js), the ids of the
// materials, and what that comes to, for the learner to read: how many courses
// were picked whole, how many units, and how many lessons besides; lessons, how
// many in all, and ahead, how many of those were not taught yet.
export function pickedOf({ courses = [], materials = [] }, picked) {
  const picks = []
  const count = { whole: 0, units: 0, single: 0, lessons: 0, ahead: 0 }
  for (const course of courses.filter(open)) {
    const own = course.units.flatMap(unit => unit.lessons).filter(lesson => picked.has(within(course.id, lesson.id)))
    if (!own.length) continue
    const keys = pickOf(course, own.map(lesson => lesson.id))
    picks.push({ courseId: course.id, keys })
    if (!keys) count.whole += 1
    count.units += (keys ?? []).filter(key => course.units.some(unit => unit.id === key)).length
    count.single += (keys ?? []).filter(key => !course.units.some(unit => unit.id === key)).length
    count.lessons += own.length
    count.ahead += own.filter(lesson => !lesson.taught).length
  }
  return { picks, materialIds: materials.filter(({ id }) => picked.has(id)).map(({ id }) => id), count: { ...count, courses: picks.length } }
}

// The leaves a part of a course is, to tick it again; keys null for all of it.
export function leavesOf(course, keys) {
  const wanted = keys && new Set(keys)
  return course.units.flatMap(unit => unit.lessons.filter(lesson => !wanted || wanted.has(unit.id) || wanted.has(lesson.id)).map(lesson => within(course.id, lesson.id)))
}

// ── the same idea elsewhere ─────────────────────────────────────────────────

// Where every idea is taught, by its name: for lessonsLike.
export function ideaIndex(courses) {
  const index = new Map()
  for (const course of courses.filter(open)) {
    for (const unit of course.units) {
      for (const lesson of unit.lessons) {
        for (const { name } of lesson.ideas) {
          const key = ideaKey(name)
          if (key) index.set(key, [...(index.get(key) ?? []), { key: within(course.id, lesson.id), course, unit, lesson, idea: name }])
        }
      }
    }
  }
  return index
}

// The lessons of other courses on an idea this one is on as well, those that
// share the most first: [{ key, course, unit, lesson, ideas }]. Only ideas of
// the same name are found.
export function lessonsLike(index, courseId, lesson) {
  const found = new Map()
  for (const { name } of lesson.ideas) {
    for (const { idea, ...place } of index.get(ideaKey(name)) ?? []) {
      if (place.course.id === courseId) continue
      const entry = found.get(place.key) ?? { ...place, ideas: [] }
      if (!entry.ideas.includes(idea)) entry.ideas.push(idea)
      found.set(place.key, entry)
    }
  }
  return [...found.values()].sort((a, b) => b.ideas.length - a.ideas.length)
}

// ── on the map ──────────────────────────────────────────────────────────────

// How each kind of node is set, in pixels: its widest box, the font and line
// of its title, and what stands beside the title (a box to tick, an emoji, a
// lesson's meter). The styles of .aha-overNode match.
const BOXES = Object.freeze({
  subject: { min: 150, max: 260, font: 16, line: 22, padX: 14, padY: 9, beside: 26 },
  course: { min: 180, max: 290, font: 14.5, line: 20, padX: 12, padY: 8, beside: 74 },
  group: { min: 110, max: 200, font: 13.5, line: 19, padX: 12, padY: 7, beside: 26 },
  unit: { min: 150, max: 270, font: 13.5, line: 19, padX: 12, padY: 7, beside: 26 },
  lesson: { min: 150, max: 300, font: 13.5, line: 19, padX: 10, padY: 6, beside: 92 },
  leaf: { min: 120, max: 300, font: 13.5, line: 19, padX: 10, padY: 6, beside: 50 },
})
// The line under a title, its font, and the strip under that.
const UNDER = Object.freeze({ line: 20, font: 12, strip: 8 })
// Boxes are measured a little wide, for bold type and wider fonts.
const SLACK = 10

// Where everything shown goes. nameOf: what a node is called on the map;
// wordsOf: what stands under that, '' for nothing.
export function layoutOverview(shown, nameOf = node => node.title, wordsOf = () => '') {
  const sizeOf = ({ node }) => {
    const box = BOXES[node.kind] ?? BOXES.leaf
    const around = box.padX * 2 + SLACK
    const title = textWidth(nameOf(node), box.font)
    const words = wordsOf(node)
    const lines = Math.max(1, Math.ceil(title / (box.max - around - box.beside)))
    return {
      w: Math.ceil(Math.min(box.max, Math.max(box.min, title + around + box.beside, textWidth(words, UNDER.font) + around))),
      h: box.padY * 2 + lines * box.line + (words ? UNDER.line : 0) + (node.total ? UNDER.strip : 0),
    }
  }
  // Subjects and courses are set apart.
  const { places, ...map } = placeForest(shown, { sizeOf, gap: { x: MAP_GAP.x, y: 8 }, room: level => [22, 6][level] ?? 0 })
  return { ...map, nodes: places.map(({ node: { key, node, open: unfolded }, ...spot }) => ({ key, node, open: unfolded, ...spot })) }
}
