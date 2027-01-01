// 对照教材: the sections of its materials a course leaves out (found by
// core/coverage.js, without a model) and what the learner does about them:
// leave some out for good (这节不讲), have a lesson written on one (补一讲),
// or have all of them written at once (全部补上), proposed like any revision.

import { mentionedPages, readPages, scrubBlueprint } from '../core/citations.js'
import { contentsTree, isInside, namedEntry } from '../core/contents.js'
import { fillPlan, insertInBook, insertUnit, placeInBook, stillMissing } from '../core/coverage.js'
import { flattenLessons, lessonContext, LIMITS, normalizeBlueprint, normalizeLesson } from '../core/course-model.js'
import { newId } from '../core/ids.js'
import { bindLesson, resolveSource } from '../core/lesson-sources.js'
import { isSystemCourse, skeletonOf, writtenBefore } from '../core/syllabus.js'
import { designFrom, entryLine, readMaterials, sourcePassages } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { publicCode } from './jobs.js'
import { sectionLessonPrompt, sectionLessonsPrompt } from './prompts.js'

// Units and groups of sections written at the same time.
const WORKERS = 3
// Characters of the sections' own text a prompt holds, and how many for each
// of more than three: two or three pages are read whole.
const TEXT_ROOM = 9000
const SECTION_ROOM = 3000
// Titles of what is inside a section, named with it.
const INSIDE = 12
// Failures that are about one answer. After any other (no quota, no
// connection) the rest would only fail too.
const ONE_ANSWER = ['bad-output', 'llm-cut-off']

// readCourse, saveCourse, writeUnit: the course service's (courses.js).
export function createToc({ store, llm, jobs, readCourse, saveCourse, writeUnit, stamp }) {
  // The course's materials that have contents, for the browser to compare
  // its lessons with.
  async function contents({ courseId }) {
    const course = await readCourse(courseId)
    const metas = await Promise.all((course.materialIds ?? []).map(id => store.readJson(store.paths.material(id), null).catch(() => null)))
    return { materials: metas.filter(meta => meta?.outline?.entries?.length).map(({ id, title, outline }) => ({ id, title, outline })) }
  }

  // 这节不讲: sections the learner does not want taught, kept with the course
  // (or taken back). Saved at once, apart from the outline being edited.
  async function skip({ courseId, sections, skipped }) {
    const { materials } = skipped ? await contents({ courseId }) : { materials: [] }
    const wanted = sections.map(({ materialId, n }) => {
      const entry = materials.find(material => material.id === materialId)?.outline.entries[n - 1]
      if (skipped && !entry) throw new TutorError('not-found', 'This section is not in the materials')
      return { materialId, n, ...(entry ? { title: entry.title } : {}) }
    })
    const course = await readCourse(courseId)
    const others = (course.tocSkips ?? []).filter(item => !wanted.some(entry => entry.materialId === item.materialId && entry.n === item.n))
    const tocSkips = skipped ? [...others, ...wanted] : others
    await saveCourse({ ...course, tocSkips })
    return { tocSkips }
  }

  // units: the outline as it is being edited, when it is not the saved one.
  // first: the materials it is about, of more than are read at once.
  async function outlinedCourse(courseId, units, first) {
    const saved = await readCourse(courseId)
    if (!saved.units?.length || saved.status === 'skeleton') throw new TutorError('no-blueprint', 'There is no outline to add to yet')
    const course = units ? { ...saved, units: normalizeBlueprint({ ...saved, units }, { language: saved.language }).units } : saved
    const ids = course.materialIds ?? []
    const design = designFrom(await readMaterials(store, [...new Set([...first.filter(id => ids.includes(id)), ...ids])]), course.language)
    return { course, design }
  }

  // A contents entry ({ materialId, n }) as prompts name it, with its pages
  // as a lesson's source and where a lesson on it goes in the course.
  function sectionAt(course, design, { materialId, n }) {
    const at = design.materials.findIndex(({ meta }) => meta.id === materialId)
    const meta = design.materials[at]?.meta
    const node = contentsTree(meta?.outline).nodes[n - 1]
    const source = node ? resolveSource(`M${at + 1}.${n}`, design.index) : null
    if (!source) throw new TutorError('not-found', 'This section is not in the materials')
    const units = course.units
    const spot = placeInBook(units, [source], materialId, meta.outline) ?? { unit: units.length - 1, lecture: units.at(-1).lectures.length - 1, lesson: units.at(-1).lectures.at(-1).lessons.length - 1, before: false }
    const unit = units[spot.unit]
    const lecture = unit.lectures[spot.lecture]
    const inside = contentsTree(meta.outline).nodes.filter(entry => isInside(entry, node) && !entry.skip).map(entry => entry.title)
    const listing = inside.length ? `\n  Inside it: ${inside.slice(0, INSIDE).join('; ')}${inside.length > INSIDE ? '; …' : ''}` : ''
    return { meta, node, source, spot, unit, lecture, lesson: lecture.lessons[spot.lesson], ref: `M${at + 1}`, listing }
  }

  // 补一讲: a lesson on one section, bound to its pages. Nothing is saved:
  // the editor puts it in place (see insertInBook) as an unsaved edit.
  function lesson({ courseId, materialId, n, units }) {
    return jobs.start('craft/section', async api => {
      const { course, design } = await outlinedCourse(courseId, units, [materialId])
      const section = sectionAt(course, design, { materialId, n })
      const { node, spot } = section
      const context = lessonContext(course, section.lesson.id)
      const neighbour = `- ${section.lesson.title} — ${section.lesson.concepts.map(concept => concept.name).join(', ')}`
      const read = sourcePassages(design.materials, [section.source], TEXT_ROOM)
      const allowed = new Set([...readPages(read.passages), ...mentionedPages(entryLine(node))])
      const written = await generateJson(llm, {
        purpose: 'teach',
        prompt: sectionLessonPrompt({
          course,
          system: isSystemCourse(course),
          section: `${entryLine(node).slice(2)}, in "${node.chapter && node.chapter !== node ? `${node.chapter.title}" of "` : ''}${section.meta.title}"${section.listing}`,
          place: `Unit ${spot.unit + 1}: ${section.unit.title}\nLecture: ${section.lecture.title}\nRight ${spot.before ? 'before' : 'after'} the lesson: ${section.lesson.title}`,
          before: [context.before, spot.before ? '' : neighbour].filter(Boolean).join('\n'),
          after: [spot.before ? neighbour : '', context.after].filter(Boolean).join('\n'),
          passages: read.text,
          sourcing: design.plan,
          language: course.language,
        }),
        maxTokens: 3000,
        signal: api.signal,
        normalize: raw => {
          const value = normalizeLesson({ ...bindLesson(raw?.lesson ?? raw, []), id: undefined, sources: [section.source] })
          if (!value) throw new Error('Return one lesson with a title.')
          return scrubLesson(value, allowed)
        },
      })
      return { lesson: written }
    }, { key: `section:${courseId}:${materialId}:${n}`, meta: { courseId } })
  }

  // 全部补上: every section left out (or some of them, `sections`) written at
  // once: a new unit for a chapter nothing teaches, and lessons for the
  // others in the units they belong to. The lessons there are stay as they
  // are. What could not be written is left for another try, and the proposal
  // says how much that is and why (`toc`).
  function fill({ courseId, sections }) {
    return jobs.start('craft/fill', async api => {
      const { course, design } = await outlinedCourse(courseId, undefined, (sections ?? (await contents({ courseId })).materials.map(({ id }) => ({ materialId: id }))).map(section => section.materialId))
      const metas = design.materials.map(({ meta }) => meta)
      const tasks = fillPlan(course, metas, sections)
      if (!tasks.length) throw new TutorError('toc-complete', 'Every section of the materials is taught already')
      const room = LIMITS.lessons - flattenLessons(course).length
      const planned = tasks.reduce((sum, task) => sum + task.lessons, 0)
      if (planned > room) throw new TutorError('outline-too-big', 'The course has no room for all of these sections')
      const spare = Math.floor((room - planned) / tasks.length)
      const capOf = task => task.lessons + Math.min(spare, Math.max(1, Math.ceil(task.lessons / 2)))
      const outlineOf = materialId => metas.find(meta => meta.id === materialId).outline

      // The course with the new units in place, as a skeleton to write them from.
      let order = course.units
      for (const task of tasks) {
        if (!task.unit) continue
        task.unit = { id: newId('unt'), ...task.unit }
        order = insertUnit(order, task.unit, task.unit.sources, task.materialId, outlineOf(task.materialId))
      }
      const derived = new Map(skeletonOf(course).units.map(unit => [unit.id, unit]))
      const working = { ...course, skeleton: { units: order.map(unit => derived.get(unit.id) ?? unit) } }

      let done = 0
      let failure = null
      api.progress(done, tasks.length, 'toc')
      const newUnits = new Map()
      const newLessons = []
      const queue = [...tasks]
      const worker = async () => {
        while (queue.length) {
          api.signal.throwIfAborted()
          const task = queue.shift()
          try {
            if (task.unit) newUnits.set(task.unit.id, (await writeUnit({ course: working, unit: task.unit, design, signal: api.signal, cap: capOf(task) })).unit)
            else newLessons.push(...await writeSections({ course, design, task, cap: capOf(task), signal: api.signal }))
          } catch (error) {
            if (api.signal.aborted) throw error
            failure ??= error
            if (!ONE_ANSWER.includes(error?.code)) queue.length = 0
          }
          done += 1
          api.progress(done, tasks.length, 'toc')
        }
      }
      await Promise.all(Array.from({ length: Math.min(WORKERS, tasks.length) }, worker))
      if (!newUnits.size && !newLessons.length) throw failure

      const placed = placeLessons(course.units, newLessons, outlineOf)
      const units = order.map(unit => newUnits.get(unit.id) ?? placed.find(entry => entry.id === unit.id)).filter(Boolean)
      const blueprint = normalizeBlueprint({ ...course, units }, { language: course.language })
      const wanted = tasks.flatMap(task => task.sections)
      const left = stillMissing({ ...course, units: blueprint.units }, metas, wanted).length
      const proposal = { instruction: '', toc: { filled: wanted.length - left, left, ...(failure ? { error: publicCode(failure) } : {}) }, at: stamp(), base: flattenLessons(course).map(row => row.lesson.id), blueprint }
      await store.writeJson(store.paths.proposal(courseId), proposal)
      return { course, proposal }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // The lessons for the sections one unit leaves out, each bound to those it
  // teaches. An answer that forgets a section is asked for once more; what
  // the second one still leaves out stays missing.
  async function writeSections({ course, design, task, cap, signal }) {
    const sections = task.sections.map(section => sectionAt(course, design, section))
    const unitIndex = course.units.findIndex(unit => unit.id === task.unitId)
    const unit = course.units[unitIndex]
    const read = sourcePassages(design.materials, sections.map(section => section.source), Math.max(TEXT_ROOM, sections.length * SECTION_ROOM))
    const lines = sections.map(section => `${entryLine(section.node, section.ref)} — goes right ${section.spot.before ? 'before' : 'after'} the lesson "${section.lesson.title}"${section.listing}`).join('\n')
    const allowed = new Set([...readPages(read.passages), ...mentionedPages(lines)])
    // The section of this task a source is from, itself or an entry inside it.
    const sectionOf = source => sections.find(({ meta, node }) => {
      const entry = meta.id === source.materialId ? namedEntry(contentsTree(meta.outline), source) : null
      return entry && (entry === node || isInside(entry, node))
    })
    return generateJson(llm, {
      purpose: 'teach',
      prompt: sectionLessonsPrompt({
        course,
        system: isSystemCourse(course),
        unit,
        unitIndex,
        lessons: unit.lectures.map(lecture => [`Lecture: ${lecture.title}`, ...lecture.lessons.map(entry => `- ${entry.title} — ${entry.concepts.map(concept => concept.name).join(', ')}`)].join('\n')).join('\n'),
        written: writtenBefore({ ...course, skeleton: undefined }, unit.id),
        sections: lines,
        passages: read.text,
        planned: task.lessons,
        cap,
        sourcing: design.plan,
        language: course.language,
      }),
      maxTokens: 12000,
      whole: true,
      signal,
      normalize: (raw, { last = false } = {}) => {
        const answers = Array.isArray(raw?.lessons) ? raw.lessons : (Array.isArray(raw?.lectures) ? raw.lectures : []).flatMap(lecture => lecture?.lessons ?? [])
        if (!last && answers.length > cap) throw new Error(`There are ${answers.length} lessons; write at most ${cap}.`)
        const written = answers.map(answer => {
          const value = normalizeLesson({ ...bindLesson(answer, design.index), id: undefined })
          if (!value) return null
          const sources = (value.sources ?? []).filter(sectionOf)
          return scrubLesson({ ...value, sources: sources.length ? sources : sections.length === 1 ? [sections[0].source] : [] }, allowed)
        }).filter(value => value?.sources.length).slice(0, cap)
        const taught = new Set(written.flatMap(value => value.sources.map(sectionOf)))
        const left = sections.filter(section => !taught.has(section))
        if (!written.length || (!last && left.length)) throw new Error(`These sections are in no lesson's "src": ${(written.length ? left : sections).map(section => `[${section.ref}.${section.node.n}] ${section.node.title}`).join('; ')}. Write lessons that teach them too.`)
        return written
      },
    })
  }

  return Object.freeze({ contents, skip, lesson, fill })
}

// Lessons put into the units they belong to, in the book's order; one whose
// unit is full is left out.
function placeLessons(units, lessons, outlineOf) {
  const inOrder = [...lessons].sort((a, b) => a.sources[0].first - b.sources[0].first)
  return inOrder.reduce((current, lesson) => {
    const { materialId } = lesson.sources[0]
    return insertInBook(current, lesson, materialId, outlineOf(materialId)).units ?? current
  }, units)
}

// A lesson's text with only the pages it was written from (see citations.js).
function scrubLesson(lesson, allowed) {
  return scrubBlueprint({ units: [{ lectures: [{ lessons: [lesson] }] }] }, allowed).units[0].lectures[0].lessons[0]
}
