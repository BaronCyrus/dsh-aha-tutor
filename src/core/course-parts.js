// The parts of a merged course (merge.js): for each course it was made from,
// which of its units came from there and what that course was designed with.
// Its lessons go on being written as they would have been in that course:
// from its materials, in its language and at its level.
//
// A part: { courseId, title, emoji, goal, summary, level, language, scope?,
// assumed?, brought?, materialIds, units: [unit ids] }; brought: it was
// imported, with its boards.

export function partOf(course, unitId) {
  return course?.parts?.find(part => part.units.includes(unitId)) ?? null
}

// A course as one of its units is written from it: a merged one with what the
// part the unit is in was designed with. The units stay all of them, so that
// a lesson knows what the course taught before it. Not to be saved.
export function courseFor(course, unit) {
  if (!unit || !course.parts) return course
  const part = partOf(course, unit.id)
  // The unit's own books first (a lesson moved here from another part brings
  // its own), then the part's, then those the merged course was given since.
  // A unit it was given since has all of them.
  const divided = new Set(course.parts.flatMap(entry => entry.materialIds))
  const known = course.materialIds ?? []
  const own = unit.lectures.flatMap(lecture => lecture.lessons.flatMap(lesson => (lesson.sources ?? []).map(source => source.materialId))).filter(id => known.includes(id))
  const since = known.filter(id => !divided.has(id))
  if (!part) return { ...course, materialIds: [...new Set([...own, ...since, ...known])] }
  return {
    ...course,
    summary: part.summary,
    level: part.level,
    language: part.language,
    scope: part.scope,
    assumed: part.assumed,
    materialIds: [...new Set([...own, ...part.materialIds, ...since])],
  }
}

// A course's materials, those some of its units are written from first: only
// so many are read at once, and a merged course may have more.
export const materialsFor = (course, units) => [...new Set([...units.flatMap(unit => courseFor(course, unit).materialIds ?? []), ...(course.materialIds ?? [])])]

// How many more materials a course has room for, when a lesson reads `most`
// at once: in a merged one a lesson reads those of its part, and the ones the
// course was given since.
export function materialRoom(course, most) {
  const parts = (course?.parts ?? []).map(part => part.materialIds)
  const divided = new Set(parts.flat())
  const since = (course?.materialIds ?? []).filter(id => !divided.has(id)).length
  return Math.max(0, most - since - Math.max(0, ...parts.map(ids => ids.length)))
}

// How many materials the teacher had when planning lessons from this one: a
// part's own, where the course was merged.
export function plannedWith(course, materialId) {
  const counts = (course.parts ?? []).filter(part => part.materialIds.includes(materialId)).map(part => part.materialIds.length)
  return counts.length ? Math.min(...counts) : course.materialIds.length
}

// What a course is made of, as parts: its own when it is merged (with one
// more for the units it got since), else itself.
export function partsOf(course) {
  const units = course.units.map(unit => unit.id)
  const whole = {
    courseId: course.id,
    title: course.title,
    emoji: course.emoji ?? '',
    goal: course.goal ?? '',
    summary: course.summary ?? '',
    level: course.level ?? '',
    language: course.language,
    ...(course.scope === 'system' ? { scope: 'system', assumed: course.assumed ?? [] } : {}),
    ...(course.origin?.kind === 'pack' ? { brought: true } : {}),
    materialIds: course.materialIds ?? [],
  }
  const parts = (course.parts ?? []).map(part => ({ ...part, units: part.units.filter(id => units.includes(id)) })).filter(part => part.units.length)
  const rest = units.filter(id => !parts.some(part => part.units.includes(id)))
  return rest.length ? [...parts, { ...whole, units: rest }] : parts
}
