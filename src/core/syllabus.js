// 系统课: a course the size of a university course or a textbook (about
// 60–200 lessons), designed in two stages. First a skeleton: the units, what
// each covers and about how many lessons it needs, and what the course takes
// for granted (`assumed`), which the learner ticks or unticks. Then each unit
// is written out on its own (host/courses.js), so no answer has to hold the
// whole course. What the learner unticks is taught in a 先修 unit first.
// Pure logic, shared by host and browser.

import { courseEmoji, DESIGN, flattenLessons, keepId, LIMITS, normalizeAssumed, normalizeProject, stringList, text } from './course-model.js'
import { normalizeSources, SOURCE_LIMITS } from './lesson-sources.js'
import { daysBetween } from './planner.js'

// Lessons in a 系统课, as the skeleton plans them.
export const SYSTEM_LESSONS = Object.freeze({ min: 60, max: 200 })
// Lessons one unit may plan: it is written in one answer, in lectures of at
// most LIMITS.lessonsPerLecture lessons.
export const UNIT_LESSONS = Object.freeze({ min: 2, max: 24 })
// Minutes a 系统课 lesson takes, for estimates before it is written.
export const SYSTEM_MINUTES = 25
// Key points one unit of a skeleton lists.
const UNIT_POINTS = 16

export function isSystemCourse(course) {
  return course?.scope === 'system'
}

const clampInt = (value, min, max, fallback) => {
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

// One unit of a skeleton: what it covers (`points`, the key ideas by name, and
// `sources`, the contents entries of the course's materials) and how many
// lessons it plans. `prerequisite` marks the 先修 unit.
function normalizeSkeletonUnit(raw) {
  const title = text(raw?.title, 120)
  if (!title) return null
  const sources = normalizeSources(raw?.sources, SOURCE_LIMITS.perUnit)
  return {
    id: keepId(raw?.id, 'unt'),
    title,
    summary: text(raw?.summary ?? raw?.description, 400),
    objectives: stringList(raw?.objectives, LIMITS.objectives),
    points: [...new Set(stringList(raw?.points ?? raw?.concepts ?? raw?.keyPoints, UNIT_POINTS, 80))],
    lessons: clampInt(raw?.lessons ?? raw?.plannedLessons ?? raw?.lessonCount, UNIT_LESSONS.min, UNIT_LESSONS.max, 6),
    ...(sources.length ? { sources } : {}),
    ...(raw?.prerequisite === true ? { prerequisite: true } : {}),
  }
}

// The skeleton a model wrote, or the learner edited. Projects keep the unit
// they follow (`unitId`, or `unitIndex` as the model gives it).
export function normalizeSkeleton(raw, { language } = {}) {
  const units = (Array.isArray(raw?.units) ? raw.units : []).slice(0, LIMITS.units).map(normalizeSkeletonUnit).filter(Boolean)
  if (!units.length) throw new Error('skeleton has no usable units')
  const rawProjects = Array.isArray(raw?.projects) ? raw.projects.slice(0, DESIGN.projects) : []
  const projects = rawProjects.map(project => {
    const normalized = normalizeProject(project)
    if (!normalized) return null
    const index = Math.round(Number(project?.unitIndex))
    const unitId = units.some(unit => unit.id === project?.unitId) ? project.unitId : units[Number.isFinite(index) ? Math.min(units.length - 1, Math.max(0, index)) : units.length - 1].id
    return { ...normalized, unitId }
  }).filter(Boolean)
  return {
    title: text(raw?.title, 120) || units[0].title,
    subtitle: text(raw?.subtitle ?? raw?.tagline, 200),
    emoji: courseEmoji(raw?.emoji),
    summary: text(raw?.summary ?? raw?.description, 1200),
    level: text(raw?.level, 40),
    language: text(raw?.language ?? language, 20) || 'zh-CN',
    assumed: normalizeAssumed(raw?.assumed),
    units,
    projects,
  }
}

// What the learner unticked: taught in the 先修 unit.
export function untickedAssumed(skeleton) {
  return (skeleton?.assumed ?? []).filter(item => item.known === false)
}

const PREREQUISITE_TITLE = Object.freeze({ zh: '先修知识', vi: 'Kiến thức nền tảng', en: 'Prerequisites' })

function languageKey(language) {
  if (/^zh/iu.test(String(language))) return 'zh'
  if (/^vi/iu.test(String(language))) return 'vi'
  return 'en'
}

// The 先修 unit a skeleton would get for what the learner unticked: first,
// about a lesson and a half for each item. Null when nothing is unticked.
export function prerequisiteUnit(skeleton) {
  const items = untickedAssumed(skeleton)
  if (!items.length) return null
  const existing = skeleton.units.find(unit => unit.prerequisite)
  const names = items.map(item => item.name)
  const key = languageKey(skeleton.language)
  return {
    id: existing?.id ?? keepId(undefined, 'unt'),
    title: existing?.title ?? PREREQUISITE_TITLE[key],
    summary: key === 'zh' ? `开讲之前先补上：${names.join('、')}。` : key === 'vi' ? `Bổ sung trước khi vào khóa học: ${names.join(', ')}.` : `Covered before the course starts: ${names.join(', ')}.`,
    objectives: [],
    points: names.slice(0, UNIT_POINTS),
    lessons: clampInt(Math.round(items.length * 1.5), UNIT_LESSONS.min, 12, 2),
    prerequisite: true,
  }
}

// The skeleton as it is written out: the 先修 unit first when something is
// unticked (and none is there yet), else as it is.
export function withPrerequisites(skeleton) {
  const unit = prerequisiteUnit(skeleton)
  const rest = skeleton.units.filter(entry => !entry.prerequisite)
  return { ...skeleton, units: unit ? [unit, ...rest] : rest }
}

// Lessons the skeleton plans, the 先修 unit included.
export function plannedLessons(skeleton) {
  return withPrerequisites(skeleton).units.reduce((sum, unit) => sum + unit.lessons, 0)
}

// Whether the skeleton fits what a course is planned with, the 先修 unit included:
// null when it does, else { units, lessons } as planned.
export function skeletonOverflow(skeleton) {
  const full = withPrerequisites(skeleton)
  const lessons = full.units.reduce((sum, unit) => sum + unit.lessons, 0)
  return full.units.length > DESIGN.units || lessons > DESIGN.lessons ? { units: full.units.length, lessons } : null
}

// What a unit covers, as one string to compare it by.
const contentOf = unit => JSON.stringify([unit.summary, unit.points, unit.objectives, (unit.sources ?? []).map(source => [source.materialId, source.first, source.last])])

// What a change to the skeleton does, unit by unit (units keep their ids),
// and to what the course takes for granted.
export function skeletonDiff(before, after) {
  const old = new Map((before?.units ?? []).map(unit => [unit.id, unit]))
  const next = new Set((after?.units ?? []).map(unit => unit.id))
  const diff = { title: null, added: [], removed: [], renamed: [], resized: [], changed: [], assumedAdded: [], assumedRemoved: [] }
  if ((before?.title ?? '') !== (after?.title ?? '')) diff.title = { from: before?.title ?? '', to: after?.title ?? '' }
  for (const unit of after?.units ?? []) {
    const was = old.get(unit.id)
    if (!was) {
      diff.added.push({ title: unit.title, lessons: unit.lessons })
      continue
    }
    if (was.title !== unit.title) diff.renamed.push({ from: was.title, to: unit.title })
    if (was.lessons !== unit.lessons) diff.resized.push({ title: unit.title, from: was.lessons, to: unit.lessons })
    if (contentOf(was) !== contentOf(unit)) diff.changed.push(unit.title)
  }
  for (const unit of before?.units ?? []) if (!next.has(unit.id)) diff.removed.push(unit.title)
  const names = list => (list ?? []).map(item => item.name)
  diff.assumedAdded = names(after?.assumed).filter(name => !names(before?.assumed).includes(name))
  diff.assumedRemoved = names(before?.assumed).filter(name => !names(after?.assumed).includes(name))
  return diff
}

export function skeletonDiffIsEmpty(diff) {
  return !diff.title && ['added', 'removed', 'renamed', 'resized', 'changed', 'assumedAdded', 'assumedRemoved'].every(key => !diff[key].length)
}

// The units of a skeleton not written out yet, in order: a unit is written
// once course.units holds one with its id.
export function pendingUnits(course) {
  const done = new Set((course?.units ?? []).map(unit => unit.id))
  return (course?.skeleton?.units ?? []).filter(unit => !done.has(unit.id))
}

// The most lessons one unit may be written with: what it plans and a little
// more, never past a unit's room (lectures × lessons) or what the course
// still holds once the other units have what they plan or have.
export function unitLessonCap(course, unitId) {
  const units = course?.skeleton?.units ?? []
  const unit = units.find(entry => entry.id === unitId)
  if (!unit) return 0
  const written = new Map((course?.units ?? []).map(entry => [entry.id, entry.lectures.reduce((sum, lecture) => sum + lecture.lessons.length, 0)]))
  const others = units.filter(entry => entry.id !== unitId).reduce((sum, entry) => sum + (written.get(entry.id) ?? entry.lessons), 0)
  const room = LIMITS.lecturesPerUnit * LIMITS.lessonsPerLecture
  return Math.max(1, Math.min(unit.lessons + Math.max(2, Math.round(unit.lessons * 0.25)), room, LIMITS.lessons - others))
}

// Names compared without case, spaces or punctuation; one containing the
// other counts ("补码" is taught by a lesson on "二进制补码").
export const squash = name => String(name ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
export const sameIdea = (known, wanted) => known === wanted || (known.length >= 2 && wanted.length >= 2 && (known.includes(wanted) || wanted.includes(known)))

// The ideas each lesson builds on (`requires`) that nothing before it taught
// and the learner did not say they know (assumed items left ticked), nor the
// lesson teaches itself. Taught before: an earlier lesson's concepts or
// title, and once a unit is over, the key points its skeleton gave it (units
// are written side by side, so a later one may name an idea as the skeleton
// does); after the 先修 unit, what the learner unticked.
// Returns { [lessonId]: [names] } for the lessons with gaps.
export function prerequisiteGaps(course) {
  const known = (course?.assumed ?? []).filter(item => item.known !== false).map(item => squash(item.name)).filter(Boolean)
  const unticked = (course?.assumed ?? []).filter(item => item.known === false).map(item => squash(item.name)).filter(Boolean)
  const points = new Map((course?.skeleton?.units ?? []).map(unit => [unit.id, (unit.points ?? []).map(squash).filter(Boolean)]))
  const gaps = {}
  for (const unit of course?.units ?? []) {
    for (const lecture of unit.lectures ?? []) {
      for (const lesson of lecture.lessons ?? []) {
        const own = (lesson.concepts ?? []).map(concept => squash(concept.name)).filter(Boolean)
        const missing = (lesson.requires ?? []).filter(name => {
          const wanted = squash(name)
          return wanted && ![...known, ...own].some(entry => sameIdea(entry, wanted))
        })
        if (missing.length) gaps[lesson.id] = missing
        known.push(...own, squash(lesson.title))
      }
    }
    known.push(...(points.get(unit.id) ?? []), ...(unit.prerequisite ? unticked : []))
  }
  return gaps
}

// How long a course takes at the learner's pace: the minutes of its lessons,
// the weeks they fill at `weeklyMinutes`, and, with a deadline, whether that
// is too late and the weekly minutes that would make it. today: 'YYYY-MM-DD'.
export function courseEstimate({ minutes, weeklyMinutes, deadline, today }) {
  const total = Math.max(0, Math.round(Number(minutes) || 0))
  const weekly = clampInt(weeklyMinutes, 30, 6000, 180)
  const weeks = Math.max(1, Math.ceil(total / weekly))
  const estimate = { minutes: total, hours: Math.round(total / 30) / 2, weekly, weeks, late: false, neededWeekly: null }
  if (deadline && today) {
    const days = daysBetween(today, deadline) + 1
    if (days <= 0) return { ...estimate, late: true }
    const weeksLeft = days / 7
    if (weeks > weeksLeft) return { ...estimate, late: true, neededWeekly: Math.ceil(total / weeksLeft / 10) * 10 }
  }
  return estimate
}

// The minutes of a course's lessons, with progress of those not finished yet;
// while a 系统课 is still a skeleton, of the units written out so far and what
// the others plan.
export function courseMinutes(course, progress) {
  const written = flattenLessons(course).filter(row => progress?.lessons?.[row.lesson.id]?.status !== 'done').reduce((sum, row) => sum + (row.lesson.estMinutes || 15), 0)
  if (course?.status !== 'skeleton' || !course?.skeleton) return written
  const done = new Set((course.units ?? []).map(unit => unit.id))
  const skeleton = { ...course.skeleton, assumed: course.assumed ?? course.skeleton.assumed ?? [], language: course.language }
  return written + withPrerequisites(skeleton).units.filter(unit => !done.has(unit.id)).reduce((sum, unit) => sum + unit.lessons * SYSTEM_MINUTES, 0)
}

// A 系统课's skeleton as the screens and prompts see it: the course's title
// and what it assumes, with the skeleton's units and the projects.
export function courseSkeleton(course) {
  return {
    title: course?.title ?? '',
    subtitle: course?.subtitle ?? '',
    emoji: course?.emoji ?? '📘',
    summary: course?.summary ?? '',
    level: course?.level ?? '',
    language: course?.language ?? 'zh-CN',
    assumed: course?.assumed ?? [],
    units: course?.skeleton?.units ?? [],
    projects: course?.projects ?? [],
  }
}

// The course fields a skeleton sets (the reverse of courseSkeleton).
export function skeletonFields(skeleton) {
  return {
    title: skeleton.title,
    subtitle: skeleton.subtitle,
    emoji: skeleton.emoji,
    summary: skeleton.summary,
    level: skeleton.level,
    assumed: skeleton.assumed,
    skeleton: { units: skeleton.units },
    projects: skeleton.projects,
  }
}

// A skeleton read off a course's units as they are: each unit's key points
// are the concepts its lessons teach, and its lessons how many it has. Used
// to rewrite a unit of a course that is already written out.
export function skeletonOf(course) {
  return {
    ...courseSkeleton(course),
    units: (course?.units ?? []).map(unit => {
      const lessons = unit.lectures.flatMap(lecture => lecture.lessons)
      return {
        id: unit.id,
        title: unit.title,
        summary: unit.summary ?? '',
        objectives: unit.objectives ?? [],
        points: [...new Set(lessons.flatMap(lesson => lesson.concepts.map(concept => concept.name)))].slice(0, UNIT_POINTS),
        lessons: lessons.length,
        ...(unit.prerequisite ? { prerequisite: true } : {}),
      }
    }),
  }
}

// What the units before `unitId` teach, for the prompt that writes it out:
// each written unit with its lessons and their concepts. Past maxChars the
// oldest units shrink to their concepts, then to their titles.
export function writtenBefore(course, unitId, { maxChars = 6000 } = {}) {
  const order = (course?.skeleton?.units ?? course?.units ?? []).map(unit => unit.id)
  const at = order.indexOf(unitId)
  const units = (course?.units ?? []).filter(unit => order.indexOf(unit.id) < (at < 0 ? order.length : at))
  const blocks = units.map(unit => {
    const lessons = unit.lectures.flatMap(lecture => lecture.lessons)
    const concepts = [...new Set(lessons.flatMap(lesson => lesson.concepts.map(concept => concept.name)))]
    return {
      full: [`Unit ${order.indexOf(unit.id) + 1}: ${unit.title}`, ...lessons.map(lesson => `- ${lesson.title}${lesson.concepts.length ? ` — ${lesson.concepts.map(concept => concept.name).join(', ')}` : ''}`)].join('\n'),
      concepts: `Unit ${order.indexOf(unit.id) + 1}: ${unit.title} — ${concepts.join(', ')}`,
      title: `Unit ${order.indexOf(unit.id) + 1}: ${unit.title}`,
    }
  })
  const joined = () => blocks.map(entry => entry.line ?? entry.full).join('\n')
  for (const level of ['concepts', 'title']) {
    for (const entry of blocks) {
      if (joined().length <= maxChars) return joined()
      entry.line = entry[level]
    }
  }
  return joined().slice(-maxChars)
}

// A revised skeleton with what the learner ticked or unticked kept: an
// assumed item the revision keeps (by id, or by name) keeps its id and tick.
export function keepTicks(before, after) {
  const byId = new Map((before?.assumed ?? []).map(item => [item.id, item]))
  const byName = new Map((before?.assumed ?? []).map(item => [item.name, item]))
  return { ...after, assumed: (after?.assumed ?? []).map(item => {
    const was = byId.get(item.id) ?? byName.get(item.name)
    return was ? { ...item, id: was.id, known: was.known } : item
  }) }
}
