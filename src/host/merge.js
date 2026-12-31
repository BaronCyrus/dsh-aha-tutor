// 合并课程: several courses joined into one new course (core/merge.js), and
// put back. No model is asked: the boards, exercises, cards and sheets are
// copied, and so are the learner's progress, mistakes and answer photos. The
// courses it was made from are archived as they were, so that the learner can
// go back to them (split). 让老师整理 then proposes an order for its units and
// which lessons say the same twice, as a change to apply or not.

import { flattenLessons, LIMITS, normalizeBlueprint } from '../core/course-model.js'
import { assertId, newId } from '../core/ids.js'
import { mergeDecks, mergedCourse, mergeProblem, mergeProgress, movePlan, tidyOutline, tidyUnits } from '../core/merge.js'
import { cleanSubject, commonSubject, unfiled } from '../core/subjects.js'
import { readProgress } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { tidyPrompt } from './prompts.js'

// What a course keeps by lesson, unit or concept, whose ids go along.
const FOLDERS = ['boardsDir', 'practiceDir', 'asidesDir', 'handoutsDir', 'sheetsDir', 'quizzesDir', 'unitCardsDir', 'drillsDir']
// The outline 让老师整理 reads, in characters.
const TIDY_CHARS = 40_000

export function createMerger({ store, llm, jobs, courses, learner, pictures, now = () => new Date() }) {
  const stamp = () => now().toISOString()

  // The answers a course keeps, with their photos copied for the new course:
  // deleting either course then leaves the other its own.
  async function answersOf(courseId, to) {
    const progress = await store.readJson(store.paths.progress(courseId), null)
    const mistakes = (await store.readJson(store.paths.mistakes(courseId), null))?.items ?? []
    const refs = [...(progress?.evidenceLog ?? []).map(entry => entry.item), ...mistakes.flatMap(entry => entry.attempts ?? [])].filter(holder => holder?.pictures?.length)
    const copies = await pictures.copyAnswers(refs.flatMap(holder => holder.pictures.map(ref => ref.id)), to)
    for (const holder of refs) holder.pictures = holder.pictures.map(ref => (copies.has(ref.id) ? { ...ref, id: copies.get(ref.id) } : ref))
    return { progress, mistakes }
  }

  // Everything of the new course but its outline, without which it is not
  // there yet for anyone.
  async function writeFiles(list, id, api) {
    const answers = []
    for (const [index, course] of list.entries()) {
      api.signal.throwIfAborted()
      for (const folder of FOLDERS) await store.copyFiles(store.paths[folder](course.id), store.paths[folder](id))
      answers.push(await answersOf(course.id, id))
      api.progress(index + 1, list.length + 1, 'merging')
    }
    await store.writeJson(store.paths.progress(id), mergeProgress(answers.map(answer => answer.progress), id))
    const items = answers.flatMap(answer => answer.mistakes)
    if (items.length) await store.writeJson(store.paths.mistakes(id), { items })
    const decks = await Promise.all(list.map(async course => ({ courseId: course.id, deck: await store.readJson(store.paths.cards(course.id), null) })))
    const old = mergeDecks(decks)
    if (old) await store.writeJson(store.paths.cards(id), old)
    // What the learner said when each course was designed, for its lessons. A
    // merged course has it by part already.
    const parts = {}
    for (const course of list) {
      const intake = await store.readJson(store.paths.intake(course.id), null)
      if (intake) Object.assign(parts, intake.parts ?? { [course.id]: { questionnaire: intake.questionnaire ?? null, answers: intake.answers ?? {} } })
    }
    if (Object.keys(parts).length) await store.writeJson(store.paths.intake(id), { questionnaire: null, answers: {}, parts })
  }

  // Joins some courses, in the order given. title: the new course's name;
  // subject: what it is filed under (left out: the one all of them are of;
  // none when they are of several).
  function merge({ courseIds, title, subject }) {
    const ids = [...new Set(courseIds)].map(id => assertId(id, 'crs'))
    if (ids.length < 2) throw new TutorError('merge-two', 'Pick at least two courses')
    return jobs.start('course/merge', async api => {
      api.progress(0, ids.length + 1, 'merging')
      const list = []
      for (const id of ids) {
        const course = await courses.readCourse(id)
        if (course.status !== 'ready' || !course.units?.length) throw new TutorError('merge-not-ready', 'Only courses that are ready can be joined')
        list.push(course)
      }
      const problem = mergeProblem(list)
      if (problem) throw new TutorError(`merge-${problem.kind}`, problem.kind === 'overlap' ? 'Two of these courses hold the same lessons' : `Together they have ${problem.lessons} lessons in ${problem.units} units, and a course holds ${LIMITS.lessons} in ${LIMITS.units}`)
      const id = newId('crs')
      const at = stamp()
      const chosen = subject === undefined ? commonSubject(list) : subject === null ? null : cleanSubject(subject)
      const plan = await store.readJson(store.paths.plan(), null)
      const course = mergedCourse(list, {
        id,
        title,
        at,
        filing: chosen || subject !== undefined || !list.some(unfiled) ? { subject: chosen, ...(subject === undefined ? {} : { own: ['subject'] }) } : undefined,
        exams: Object.fromEntries((plan?.exams ?? []).filter(exam => ids.includes(exam.courseId)).map(exam => [exam.id, exam.courseId])),
      })
      try {
        await writeFiles(list, id, api)
        api.signal.throwIfAborted()
        await store.writeJson(store.paths.course(id), { ...course, updatedAt: at })
        // From here on it is not stopped half way: the plan, the exams and the
        // tutor's notes go over, and the courses it was made from step back.
        await learner.changePlan(current => movePlan(current, ({ courseId }) => (ids.includes(courseId) ? id : courseId)))
        await learner.joinNotes(ids, id, course.title)
        for (const from of ids) await store.updateJson(store.paths.course(from), null, value => {
          if (!value) throw new TutorError('not-found', 'Course not found')
          return { ...value, archived: true, mergedInto: id }
        })
      } catch (error) {
        if (await store.exists(store.paths.course(id))) await putBack(course, list).catch(() => undefined)
        await store.removeDir(store.paths.courseDir(id)).catch(() => undefined)
        await pictures.removeCourse(id).catch(() => undefined)
        await learner.forgetCourse(id).catch(() => undefined)
        throw error
      }
      api.progress(ids.length + 1, ids.length + 1, 'merging')
      return { courseId: id, title: course.title, courses: list.length, exams: Object.keys(course.origin.exams).length }
    }, { key: 'course/merge' })
  }

  // The plan and the archive as before a merge. What the merged course has got
  // since (a lesson added to it, an exam) has nowhere to go back to and stays.
  async function putBack(course, from) {
    const places = new Map(from.flatMap(was => flattenLessons(was).flatMap(({ lesson }) => [lesson.id, ...(lesson.concepts ?? []).map(concept => concept.id)].map(key => [key, was.id]))))
    await learner.changePlan(current => movePlan(current, ({ courseId, kind, refId, conceptId, examId }) => (courseId !== course.id ? courseId : (kind === 'exam' || kind === 'mock' ? course.origin.exams?.[examId] : places.get(conceptId ?? refId)) ?? courseId)))
    for (const was of from) await store.updateJson(store.paths.course(was.id), null, value => {
      if (!value || value.mergedInto !== course.id) return value ?? was
      const { mergedInto: _gone, ...rest } = value
      return { ...rest, archived: false }
    })
  }

  // 拆回原来的课: the courses it was made from come back as they were when it
  // was made, and the merged one is archived with what was learned in it since.
  async function split({ courseId }) {
    const course = await courses.readCourse(courseId)
    if (course.origin?.kind !== 'merged') throw new TutorError('invalid', 'This course was not made of others')
    // Its courses would then stand beside the one it is part of itself.
    if (course.archived && course.mergedInto) throw new TutorError('merge-joined', 'This course is part of another one now')
    const from = []
    for (const { id } of course.origin.courses) {
      const was = await store.readJson(store.paths.course(id), null)
      if (!was) throw new TutorError('merge-gone', 'A course it was made of has been deleted')
      from.push(was)
    }
    await putBack(course, from)
    await store.updateJson(store.paths.course(course.id), null, value => ({ ...value, archived: true, origin: { ...value.origin, splitAt: stamp() } }))
    return { courses: from.map(({ id, title }) => ({ id, title })) }
  }

  // 让老师整理: one look at the whole outline for a better order and for
  // lessons that teach the same, proposed like any change to a course.
  function tidy({ courseId }) {
    return jobs.start('craft/tidy', async api => {
      const course = await courses.readCourse(courseId)
      if (course.status !== 'ready' || !course.units?.length) throw new TutorError('no-blueprint', 'There is no outline to tidy yet')
      api.progress(0, 0, 'tidy')
      const progress = await readProgress(store, courseId)
      // A lesson begun, or answered on, has something to lose.
      const begun = new Set(flattenLessons(course).filter(({ lesson }) => ['learning', 'done'].includes(progress.lessons?.[lesson.id]?.status) || (lesson.concepts ?? []).some(concept => progress.concepts?.[concept.id]?.attempts > 0)).map(({ lesson }) => lesson.id))
      const kept = new Set((await Promise.all(['sheetsDir', 'quizzesDir', 'unitCardsDir'].map(folder => store.listIds(store.paths[folder](courseId), 'unt')))).flat())
      const tidied = await generateJson(llm, {
        purpose: 'teach',
        prompt: tidyPrompt({ title: course.title, outline: tidyOutline(course, begun, { maxChars: TIDY_CHARS }), units: course.units.length, language: course.language }),
        maxTokens: 8000,
        signal: api.signal,
        normalize: (raw, { last = false } = {}) => {
          const value = tidyUnits(course, raw, { begun, kept })
          if (!last && value.missing) throw new Error(`"order" leaves out ${value.missing} of the ${course.units.length} units. Name every unit once.`)
          return value
        },
      })
      const blueprint = normalizeBlueprint({ ...course, units: tidied.units }, { language: course.language })
      blueprint.projects = blueprint.projects.map(project => (blueprint.units.some(unit => unit.id === project.unitId) ? project : { ...project, unitId: blueprint.units.at(-1).id }))
      const proposal = { instruction: '', tidy: { dropped: tidied.dropped, why: tidied.why }, at: stamp(), blueprint }
      await store.writeJson(store.paths.proposal(courseId), proposal)
      return { course, proposal }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  return Object.freeze({ merge, split, tidy })
}
