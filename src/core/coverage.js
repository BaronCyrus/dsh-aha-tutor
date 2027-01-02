// 对照教材: which sections of its materials a course teaches. A material's
// contents (see contents.js) are compared with the pages the course's
// lessons are bound to (see lesson-sources.js); no model is asked. The same
// comparison tells which chapters a 系统课's skeleton leaves without a unit,
// and where in an outline a lesson on a section belongs.
// Pure logic, shared by host and browser.

import { contentsShare, contentsTree, covers, entrySource, isInside, namedEntry, overlapOf, sectionsOf, shownContents, takesAll, unitContents } from './contents.js'
import { flattenLessons, LIMITS } from './course-model.js'
import { plannedWith } from './course-parts.js'
import { SOURCE_LIMITS } from './lesson-sources.js'
import { isSystemCourse, UNIT_LESSONS } from './syllabus.js'

// A lesson whose pages take in this many sections or more teaches none of
// them in particular: a chapter run through in one lesson is what to look
// for. The ones a lesson names, it teaches, unless it names more than one
// lesson can (SOURCE_LIMITS.taught). When they are no more than SHORT pages
// together (passages, in a document without pages) it teaches them all: that
// much is one lesson, whatever headings it has.
const WIDE = 3
const SHORT = 6
// Sections a lesson is planned for, at most.
const PLANNED = 3
// Key points a new unit lists.
const POINTS = 16
// Pages of a book one lesson takes, about.
const PAGES = Object.freeze({ system: 4, other: 8 })
// Sections left out of one unit that are written in one go.
const TOGETHER = 10

// The materials with contents to teach. A course of the learner's used as a
// material (course-material.js) was taught already, and a paper's questions
// are looked after by themselves (unplanned in test-paper.js).
const booksOf = materials => (materials ?? []).filter(material => material.outline?.entries?.length && !['course', 'paper'].includes(material.kind))
const inMaterial = (sources, materialId) => (sources ?? []).filter(source => source.materialId === materialId)
const chapterOf = node => node.chapter ?? node
// The entry a source is from, or else the one its first passage is in.
const entryOf = (tree, source) => namedEntry(tree, source) ?? tree.nodes.findLast(node => node.first <= source.first && node.last >= source.first) ?? null

// How many pages some entries take together (passages, in a document without
// pages). One that several of them share counts once.
function pagesOf(nodes) {
  const pages = new Set()
  for (const node of nodes) for (let at = node.page ?? node.first; at <= (node.page ? node.end ?? node.page : node.last); at += 1) pages.add(at)
  return pages.size
}

// Whether a lesson on a set of sections only runs through them: more than
// `most`, and on more than a few pages.
const runsThrough = (sections, most) => sections.size > most && pagesOf(sections) > SHORT

// The section of a chapter (3.2) an entry is inside; null for one that is
// such a section itself, or a chapter.
function holderOf(node) {
  let at = node
  while (at.chapter && at.depth > at.chapter.depth + 1) at = at.parent
  return at === node ? null : at
}

// The entries a course is planned by, of those in `seen` (a set of n; all
// without it): a 系统课 goes down to the smallest headings (3.2.1), any other
// course by the sections of a chapter (3.2).
function plannedBy(course, tree, seen) {
  return new Set(tree.nodes.filter(node => (!seen || seen.has(node.n)) && (isSystemCourse(course) || !holderOf(node))).map(node => node.n))
}

// What there is to teach in a book, for a course.
const toTeach = (course, tree) => sectionsOf(tree, plannedBy(course, tree)).filter(node => !node.optional)

// The sections a list of sources takes in: `own`, those a source was made
// from, and `spanned`, those inside or half inside the pages of the others.
// A source on the few headings that make up one section is made from each of
// them. `ranges`: the pages that are not whole entries, with the section
// they are some pages of (`of`), if they are.
function reach(sources, tree, sections) {
  const own = new Set()
  const spanned = new Set()
  const ranges = []
  for (const source of sources) {
    const entry = namedEntry(tree, source)
    if (entry?.skip) continue
    const whole = entry && takesAll(source, entry)
    const section = entry && sections.find(item => item === entry || isInside(entry, item))
    if (section) {
      if ((whole && section === entry) || covers(source, section)) own.add(section)
      else ranges.push({ ...source, of: section })
      continue
    }
    if (!whole) ranges.push(source)
    const inside = sections.filter(item => (whole ? isInside(item, entry) : covers(source, item)))
    const holders = new Set(inside.map(holderOf))
    const few = inside.length <= WIDE && holders.size === 1 && !holders.has(null)
    for (const item of inside) (few ? own : spanned).add(item)
  }
  return { own, spanned, ranges }
}

// The entries of a material's contents the teacher saw when the course was
// planned (a set of n): what the design prompt had room for, all of what a
// unit was written from, and, where a lesson is bound to a deeper entry,
// the entries beside it. What nobody saw is never called missing.
function seenEntries(course, material, materials, tree, bound) {
  const seen = new Set(shownContents(material.outline, { maxChars: contentsShare(plannedWith(course, material.id)), ref: true }).map(entry => entry.n))
  for (const unit of course.skeleton?.units ?? []) {
    if (!inMaterial(unit.sources, material.id).length) continue
    for (const entry of unitContents(materials, unit.sources).get(material.id) ?? []) if (entry.own) seen.add(entry.n)
  }
  for (const source of bound) {
    const entry = namedEntry(tree, source)
    if (!entry || seen.has(entry.n)) continue
    for (let at = entry.parent; at; at = at.parent) for (const child of at.children) seen.add(child.n)
  }
  return seen
}

// Whether the learner said not to teach a section (「这节不讲」).
const isSkipped = (course, materialId, section) => (course.tocSkips ?? []).some(skip => skip.materialId === materialId && skip.n === section.n && skip.title === section.title)

// How a course's lessons cover each of its materials that has contents.
// course: { units, materialIds, skeleton, tocSkips }, saved or being edited;
// materials: [{ id, title, outline }]. Each result: { id, title, checked,
// chapters, total, taught, missing, unread, sections }. checked is false
// when no lesson is bound to the material: there is nothing to compare then.
// chapters: whether the sections are whole chapters (the teacher saw no more
// of the contents). total leaves out optional sections and those the learner
// said not to teach; unread counts sections without text in the material.
// Each section: { n, title, page, end, label, endLabel, chapter, inside,
// optional, skipped, lessons }. chapter is null for a section that is a
// chapter itself, and inside then says how many sections it holds.
export function tocCoverage(course, materials) {
  const lessons = flattenLessons(course).map(row => row.lesson)
  const ids = new Set(course?.materialIds ?? [])
  return booksOf(materials).filter(material => ids.has(material.id)).map(material => {
    const tree = contentsTree(material.outline)
    const rows = lessons.map(lesson => ({ lesson, sources: inMaterial(lesson.sources, material.id) })).filter(row => row.sources.length)
    if (!rows.length) return { id: material.id, title: material.title, checked: false, chapters: false, total: 0, taught: 0, missing: 0, unread: 0, sections: [] }
    const seen = plannedBy(course, tree, seenEntries(course, material, materials, tree, rows.flatMap(row => row.sources)))
    const sections = sectionsOf(tree, seen)
    const found = new Map(sections.map(section => [section, { lessons: [], parts: [] }]))
    for (const { lesson, sources } of rows) {
      const { own, spanned, ranges } = reach(sources, tree, sections)
      const wide = runsThrough(spanned, WIDE - 1)
      const crowded = runsThrough(own, SOURCE_LIMITS.taught)
      for (const section of sections) {
        if ((!crowded && own.has(section)) || (!wide && spanned.has(section))) found.get(section).lessons.push(lesson)
        else for (const range of ranges) if (range.of ? range.of === section : !wide && overlapOf(range, section)) found.get(section).parts.push({ lesson, range })
      }
    }
    // Lessons that each take a few pages of a section teach it together.
    for (const [section, { lessons: teaching, parts }] of found) {
      if (teaching.length || parts.length < 2) continue
      const read = new Set(parts.flatMap(({ range }) => Array.from({ length: overlapOf(range, section) }, (_, index) => Math.max(range.first, section.first) + index)))
      if (read.size * 2 >= section.last - section.first + 1) teaching.push(...new Set(parts.map(part => part.lesson)))
    }
    const all = toTeach(course, tree)
    const list = sections.map(section => ({
      n: section.n,
      title: section.title,
      ...(section.page ? { page: section.page, end: section.end ?? section.page, label: section.label, endLabel: section.endLabel } : {}),
      ...(chapterOf(section) === section ? { chapter: null, inside: all.filter(node => isInside(node, section)).length } : { chapter: { n: section.chapter.n, title: section.chapter.title } }),
      optional: section.optional,
      skipped: isSkipped(course, material.id, section),
      lessons: found.get(section).lessons.map(({ id, title }) => ({ id, title })),
    }))
    const counted = list.filter(section => !section.optional && !section.skipped)
    const taught = counted.filter(section => section.lessons.length).length
    return {
      id: material.id,
      title: material.title,
      checked: true,
      chapters: list.every(section => !section.chapter),
      total: counted.length,
      taught,
      missing: counted.length - taught,
      unread: tree.nodes.filter(node => seen.has(node.n) && !node.skip && !node.first && !node.children.some(child => seen.has(child.n))).length,
      sections: list,
    }
  })
}

// Whether a section is still to be taught.
export function isMissing(section) {
  return !section.optional && !section.skipped && !section.lessons.length
}

// ── where a section goes in an outline ──────────────────────────────────────

const compare = (a, b) => a.first - b.first || a.n - b.n

// Where some sources stand in their book, in its order: each one's first
// passage, the entry it is from, that entry's place in the contents (for
// entries that start on the same passage) and its chapter. A lesson that
// names more sections than it can teach only stands where it starts.
function marksOf(sources, materialId, tree) {
  const marks = inMaterial(sources, materialId).map(source => {
    const entry = entryOf(tree, source)
    return { first: source.first, n: entry?.n ?? 0, entry, chapter: entry && chapterOf(entry) }
  }).sort(compare)
  return marks.length > SOURCE_LIMITS.taught ? marks.slice(0, 1) : marks
}

// The one of them a lesson belongs to: the last in the chapter most of them
// are in (a lesson on 8.1, 8.2 and 11.7 is one of chapter 8), and in the later
// chapter when it is on as many of two (an early page may only be recalled).
function homeOf(marks) {
  const beside = mark => marks.filter(other => other.chapter === mark.chapter).length
  return marks.reduce((best, mark) => (best && beside(mark) < beside(best) ? best : mark), null)
}

// How deep in the contents two entries are still together (in the same
// chapter, in the same section), 0 when they share nothing.
function together(entry, other) {
  for (let at = entry; at && other; at = at.parent) if (at === other || isInside(other, at)) return at.depth
  return 0
}

// The lessons of units (or, in a skeleton, what each unit is made from) in
// order: [{ unit, lecture, lesson, sources }], the places by index.
function spotsOf(units) {
  return units.flatMap((entry, unit) => (entry.lectures
    ? entry.lectures.flatMap(({ lessons }, lecture) => lessons.map(({ sources }, lesson) => ({ unit, lecture, lesson, sources })))
    : (entry.sources ?? []).map(source => ({ unit, sources: [source] }))))
}

// Where something on `sources` goes among units, in the book's order: after
// the spot on the closest pages before it, or before the one on the closest
// pages after it (`before`) when that one is closer in the contents (2.1
// goes before 2.2, not after 1.4). The lessons that belong to its chapter
// come first, then those with some of it, then all others. null when the
// units have nothing from that book.
export function placeInBook(units, sources, materialId, outline) {
  const tree = contentsTree(outline)
  const wanted = homeOf(marksOf(sources, materialId, tree))
  const spots = spotsOf(units).map(spot => {
    const marks = marksOf(spot.sources, materialId, tree)
    return { ...spot, marks, home: homeOf(marks) }
  })
  if (!wanted || !spots.some(spot => spot.home)) return null
  const beside = mark => Boolean(mark?.chapter) && mark.chapter === wanted.chapter
  const looked = [
    ({ marks, home }) => (beside(home) ? marks.filter(beside) : []),
    ({ marks }) => marks.filter(beside),
    ({ home }) => (home ? [home] : []),
  ].map(look => spots.map(look)).find(list => list.some(marks => marks.length))
  const earlier = looked.map(marks => marks.findLast(mark => compare(mark, wanted) <= 0))
  const later = looked.map((marks, index) => (earlier[index] ? undefined : marks[0]))
  const closest = (list, closer) => list.reduce((best, mark, index) => (mark && (best < 0 || closer(compare(mark, list[best]))) ? index : best), -1)
  let after = closest(earlier, order => order > 0)
  const next = closest(later, order => order < 0)
  const shared = mark => (mark ? together(wanted.entry, mark.entry) : -1)
  if (shared(later[next]) > shared(earlier[after])) return { ...spots[next], before: true }
  // On past the lessons right behind it that stand between the two in the
  // book, or on the same pages; not past a review that goes back.
  const from = [earlier[after], spots[after].home].sort(compare)[0]
  while (spots[after + 1]?.unit === spots[after].unit && spots[after + 1].home && compare(spots[after + 1].home, from) >= 0 && compare(spots[after + 1].home, wanted) <= 0) after += 1
  return { ...spots[after], before: false }
}

// A full lecture goes on in a second one: "图（二）", "Graphs (2)".
export function continued(title) {
  const match = /^(.*?)\s*[（(]\s*(\d|[一二三四五六七八])\s*[）)]$/u.exec(title)
  const next = match ? (Number(match[2]) || '一二三四五六七八'.indexOf(match[2]) + 1) + 1 : 2
  const name = (match?.[1] || title).slice(0, 110)
  return /\p{Script=Han}/u.test(title) ? `${name}（${'一二三四五六七八九'[next - 1]}）` : `${name} (${next})`
}

// The units with a lesson from a book put in, in the book's order. Returns
// { units, unit }, unit being the index of the one it goes into; units is
// null when that one has no room for it. The units given are not changed.
export function insertInBook(units, lesson, materialId, outline) {
  if (!units.length) return { units: [{ title: lesson.title, objectives: [], lectures: [{ title: lesson.title, lessons: [lesson] }] }], unit: 0 }
  const last = units.length - 1
  const spot = placeInBook(units, lesson.sources, materialId, outline)
    ?? { unit: last, lecture: units[last].lectures.length - 1, lesson: units[last].lectures.at(-1).lessons.length - 1, before: false }
  const lectures = units[spot.unit].lectures.map(lecture => ({ ...lecture, lessons: [...lecture.lessons] }))
  const { lessons, title } = lectures[spot.lecture]
  lessons.splice(spot.lesson + (spot.before ? 0 : 1), 0, lesson)
  if (lessons.length > LIMITS.lessonsPerLecture) {
    if (lectures.length >= LIMITS.lecturesPerUnit) return { units: null, unit: spot.unit }
    lectures.splice(spot.lecture + 1, 0, { title: continued(title), lessons: lessons.splice(Math.ceil(lessons.length / 2)) })
  }
  return { units: units.map((unit, index) => (index === spot.unit ? { ...unit, lectures } : unit)), unit: spot.unit }
}

// The units (of a course, or of a skeleton) with a new one put in for a
// chapter of a book, in the book's order.
export function insertUnit(units, unit, sources, materialId, outline) {
  const spot = placeInBook(units, sources, materialId, outline) ?? { unit: units.length - 1, before: false }
  const at = spot.unit + (spot.before ? 0 : 1)
  return [...units.slice(0, at), unit, ...units.slice(at)]
}

// ── chapters and units ──────────────────────────────────────────────────────

// About how many lessons some sections take: by their pages, and none on
// more than PLANNED sections.
function lessonsFor(sections, pages) {
  const paged = sections.filter(section => section.page)
  return Math.max(1, Math.ceil(sections.length / PLANNED), Math.round(paged.length ? pagesOf(paged) / pages : sections.length * 1.5))
}
const unitLessons = count => Math.min(UNIT_LESSONS.max, Math.max(UNIT_LESSONS.min, count))

// The names of a chapter's sections, or, when they are too many, of the
// larger ones they are in.
function pointsOf(sections, chapter) {
  let list = sections
  while (list.length > POINTS) {
    const deepest = Math.max(...list.map(node => node.depth))
    if (deepest <= chapter.depth + 1) break
    list = [...new Set(list.map(node => (node.depth === deepest ? node.parent : node)))]
  }
  return [...new Set(list.map(node => node.bare || node.title))].slice(0, POINTS)
}

// A unit on a chapter, as a skeleton plans one: its key points are the names
// of its sections. sections: the ones to teach, all of the chapter's by
// default. pages: how many pages of the book a lesson takes.
export function chapterUnit(materialId, outline, chapter, { sections, pages = PAGES.system } = {}) {
  const inside = sectionsOf(contentsTree(outline)).filter(node => node === chapter || isInside(node, chapter))
  const taught = sections ?? inside.filter(node => !node.optional)
  const all = inside.every(node => node.optional || taught.some(section => section === node || isInside(node, section)))
  return {
    title: chapter.bare || chapter.title,
    summary: '',
    objectives: [],
    points: pointsOf(taught, chapter),
    lessons: unitLessons(lessonsFor(taught, pages)),
    sources: (all ? [chapter] : taught).slice(0, SOURCE_LIMITS.perUnit).map(node => entrySource(node, materialId)),
  }
}

// The part of the materials a unit covers, as a skeleton's unit names it:
// what its skeleton gave it, or else the chapters its lessons are on.
export function unitSources(course, unit, materials) {
  const planned = course.skeleton?.units?.find(entry => entry.id === unit.id)?.sources
  if (planned?.length) return planned
  const sources = unit.lectures.flatMap(lecture => lecture.lessons.flatMap(lesson => lesson.sources ?? []))
  return (materials ?? []).flatMap(material => {
    const tree = contentsTree(material.outline)
    const chapters = new Set(inMaterial(sources, material.id).map(source => namedEntry(tree, source)).filter(entry => entry && !entry.skip).map(chapterOf))
    return tree.nodes.filter(node => chapters.has(node)).map(node => entrySource(node, material.id))
  }).slice(0, SOURCE_LIMITS.perUnit)
}

// The chapters of its materials a skeleton leaves out, from the contents the
// teacher saw when planning it: [{ materialId, material, chapter, whole,
// sections }], where whole says that no unit is on any of the chapter. Only
// materials some unit is made from are looked at. count: how many materials
// the course has in all.
export function skeletonGaps(units, materials, count) {
  return booksOf(materials).flatMap(material => {
    const sources = (units ?? []).flatMap(unit => inMaterial(unit.sources, material.id))
    if (!sources.length) return []
    const tree = contentsTree(material.outline)
    const sections = sectionsOf(tree, new Set(shownContents(material.outline, { maxChars: contentsShare(count), ref: true }).map(entry => entry.n)))
    const { own, spanned } = reach(sources, tree, sections)
    // A unit on part of a section is on it.
    const named = sources.map(source => namedEntry(tree, source)).filter(Boolean)
    const planned = section => own.has(section) || spanned.has(section) || named.some(entry => entry === section || isInside(entry, section))
    const missing = sections.filter(section => !section.optional && !planned(section))
    return [...new Set(missing.map(chapterOf))].map(chapter => ({
      materialId: material.id,
      material: material.title,
      chapter: { n: chapter.n, title: chapter.title },
      whole: !sections.some(section => chapterOf(section) === chapter && planned(section)),
      sections: missing.filter(section => chapterOf(section) === chapter).map(section => ({ n: section.n, title: section.title })),
    }))
  })
}

// A skeleton's units with a gap (see skeletonGaps) filled: a new unit for a
// chapter none is on, else its sections given to the unit that has most of
// the chapter.
export function fillSkeletonGap(units, gap, outline) {
  const { nodes } = contentsTree(outline)
  const chapter = nodes[gap.chapter.n - 1]
  if (gap.whole) return insertUnit(units, chapterUnit(gap.materialId, outline, chapter), [entrySource(chapter, gap.materialId)], gap.materialId, outline)
  const sections = gap.sections.map(section => nodes[section.n - 1])
  const added = chapterUnit(gap.materialId, outline, chapter, { sections })
  const shared = unit => inMaterial(unit.sources, gap.materialId).reduce((sum, source) => sum + overlapOf(source, chapter), 0)
  const target = units.reduce((best, unit) => (shared(unit) > shared(best) ? unit : best))
  return units.map(unit => (unit === target ? {
    ...unit,
    points: [...new Set([...(unit.points ?? []), ...added.points])].slice(0, POINTS),
    lessons: unitLessons(unit.lessons + lessonsFor(sections, PAGES.system)),
    sources: [...(unit.sources ?? []), ...sections.map(section => entrySource(section, gap.materialId))].slice(0, SOURCE_LIMITS.perUnit),
  } : unit))
}

// Whether a unit is there for a chapter: planned for it, or on nothing else
// in that book.
function isUnitFor(course, unit, chapter, materialId, tree) {
  const chapters = sources => new Set(inMaterial(sources, materialId).map(source => entryOf(tree, source)).filter(Boolean).map(chapterOf))
  if (chapters(course.skeleton?.units?.find(entry => entry.id === unit.id)?.sources).has(chapter)) return true
  const taught = chapters(unit.lectures.flatMap(lecture => lecture.lessons.flatMap(lesson => lesson.sources ?? [])))
  return taught.size === 1 && taught.has(chapter)
}

// What it takes to teach the sections a course leaves out, as tasks, each
// with the `sections` ({ materialId, n }) it is for and about how many
// `lessons` it takes: { unit, materialId, … } is a new unit for a chapter
// nothing teaches and no unit is there for (while the course has room for
// units), and { unitId, … } lessons for the unit they go into, a few
// sections at a time. only: some of the missing sections, all by default.
export function fillPlan(course, materials, only) {
  const pages = isSystemCourse(course) ? PAGES.system : PAGES.other
  const chapters = []
  const groups = new Map()
  for (const coverage of tocCoverage(course, materials)) {
    const { outline } = materials.find(material => material.id === coverage.id)
    const tree = contentsTree(outline)
    const { nodes } = tree
    const chapterNumber = section => section.chapter?.n ?? section.n
    const missing = coverage.sections.filter(section => isMissing(section) && (!only || only.some(item => item.materialId === coverage.id && item.n === section.n)))
    for (const n of new Set(missing.map(chapterNumber))) {
      const chapter = nodes[n - 1]
      const wanted = missing.filter(section => chapterNumber(section) === n).map(section => nodes[section.n - 1])
      const untouched = coverage.sections.every(section => chapterNumber(section) !== n || !section.lessons.length) && !course.units.some(unit => isUnitFor(course, unit, chapter, coverage.id, tree))
      // A chapter seen only as a chapter is taught section by section.
      const inside = wanted[0] === chapter ? toTeach(course, tree).filter(node => isInside(node, chapter)) : wanted
      // The units of a 系统课 are its chapters. Those of another course are on
      // several: a chapter that is no more than a lesson goes into one of them.
      const enough = inside.length >= 2 && (isSystemCourse(course) || lessonsFor(inside, pages) >= 2)
      if (untouched && enough && course.units.length + chapters.length < LIMITS.units) {
        const unit = chapterUnit(coverage.id, outline, chapter, { sections: inside, pages })
        chapters.push({ unit, materialId: coverage.id, sections: wanted.map(node => ({ materialId: coverage.id, n: node.n })), lessons: unit.lessons })
        continue
      }
      for (const node of wanted) {
        const { unit } = placeInBook(course.units, [entrySource(node, coverage.id)], coverage.id, outline)
        const { id } = course.units[unit]
        groups.set(id, [...(groups.get(id) ?? []), { materialId: coverage.id, node }])
      }
    }
  }
  const lessons = [...groups].flatMap(([unitId, list]) => Array.from({ length: Math.ceil(list.length / TOGETHER) }, (_, index) => {
    const part = list.slice(index * TOGETHER, (index + 1) * TOGETHER)
    return { unitId, sections: part.map(({ materialId, node }) => ({ materialId, n: node.n })), lessons: lessonsFor(part.map(({ node }) => node), pages) }
  }))
  return [...lessons, ...chapters]
}

// Which of some sections ({ materialId, n }) a course teaches nothing of. The
// teacher may have planned deeper inside one since: any part of it counts.
export function stillMissing(course, materials, sections) {
  const coverages = new Map(tocCoverage(course, materials).map(coverage => [coverage.id, coverage]))
  return sections.filter(({ materialId, n }) => {
    const { nodes } = contentsTree(materials.find(material => material.id === materialId)?.outline)
    const within = node => node.n === n || isInside(node, nodes[n - 1])
    return !coverages.get(materialId)?.sections.some(section => section.lessons.length && within(nodes[section.n - 1]))
  })
}
