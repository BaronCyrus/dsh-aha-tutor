// Shared lookups for building prompts: the learner profile, mastery of the
// concepts at hand, and the material passages relevant to a lesson.

import { mentionedPages } from '../core/citations.js'
import { contentsShare, shownContents, unitContents } from '../core/contents.js'
import { isCourseMaterial } from '../core/course-cut.js'
import { conceptIndex, findLesson, LIMITS } from '../core/course-model.js'
import { courseSubjects } from '../core/course-parts.js'
import { paperOfMaterial } from '../core/test-paper-material.js'
import { boundChunks, sourceIndex } from '../core/lesson-sources.js'
import { summarizeForPrompt } from '../core/mastery.js'
import { cleanMethods, pickMethods } from '../core/methods.js'
import { chunksAt } from '../core/pages.js'
import { cleanProfile, profileForCourse } from '../core/profile.js'
import { buildIndex, fitPassages, formatPassages, samplePassages, search, selectPassages, spreadPassages } from '../core/retrieval.js'
import { subjectOf, titleSubject } from '../core/subjects.js'
import { styleFor } from '../core/teaching-style.js'
import { goesOnFrom } from '../core/upgrade.js'
import { clock, introOnly } from '../core/video.js'
import { writesVietnamese } from '../core/vietnamese.js'
import { readCourseMaterial, readCourseMeta } from './course-material.js'
import { readPaperMaterial, readPaperMeta } from './test-paper-material.js'

// The whole profile, in its current shape (see core/profile.js).
export async function readProfile(store) {
  return cleanProfile(await store.readJson(store.paths.profile(), null))
}

// What a prompt in a course (or, with no courseId, outside any course) is
// told about the learner: never what the tutor noted in another course.
export async function readLearner(store, courseId = null) {
  return profileForCourse(await readProfile(store), courseId)
}

export const readMethods = async store => cleanMethods(await store.readJson(store.paths.methods(), null)).methods

// Words longer than a title or a short request (a whole question pasted in)
// may name a subject they are not of: politics speaks of 历史唯物主义.
const TITLE_CHARS = 40

// What a prompt is told of the learner for what it is to teach, ask or mark:
// who they are (profile, as readLearner), how they want to be taught (style,
// core/teaching-style.js) and the methods they go by for what is at hand
// (methods, core/methods.js): { list, own }, own being the ids this course has
// as the material of a method, those of its parts and of the courses it goes on
// from (core/upgrade.js) among them. course: the one it is
// in, as the unit at hand is taught (courseFor). materials: the metas of what
// it is made from, which name the subject where no course does, and said the
// words that may, a title or a short request; without any, nobody can tell.
// query: what to pick methods by. few: for one question to mark.
export async function readTeaching(store, { course = null, materials = [], said = '', query = said, few = false } = {}) {
  const [profile, methods] = await Promise.all([readProfile(store), readMethods(store)])
  const filed = course ? courseSubjects(course) : []
  const named = filed.length ? filed : [...new Set([...materials.map(subjectOf), said.length > TITLE_CHARS ? null : titleSubject(said)].filter(Boolean))]
  return {
    profile: profileForCourse(profile, course?.id ?? null),
    style: styleFor(course, profile),
    methods: { list: pickMethods(methods, { subjects: course || named.length ? named : null, query, few }), own: course ? [course.id, ...(course.parts ?? []).map(part => part.courseId), ...goesOnFrom(course)] : [] },
  }
}

export function emptyProgress(courseId) {
  return { courseId, lessons: {}, concepts: {}, reviews: {}, practice: {}, projects: {}, events: [], lastLessonId: null }
}

export async function readProgress(store, courseId) {
  return { ...emptyProgress(courseId), ...((await store.readJson(store.paths.progress(courseId), null)) ?? {}) }
}

// Mastery rows for a lesson's concepts plus the lesson before it.
export function masteryFor(course, progress, lessonId) {
  const row = findLesson(course, lessonId)
  if (!row) return []
  const index = conceptIndex(course)
  const ids = new Set(row.lesson.concepts.map(concept => concept.id))
  const all = [...index.values()]
  const position = all.findIndex(concept => concept.lessonId === lessonId)
  for (const concept of all.slice(Math.max(0, position - 6), position)) ids.add(concept.id)
  const states = [...ids].map(id => progress.concepts?.[id]).filter(Boolean)
  return summarizeForPrompt(states)
}

// A course uses at most this many materials.
export const COURSE_MATERIALS = LIMITS.materials

// A material and its passages: { meta, chunks }, or null when there is none.
// Its id may name one of the learner's courses (core/course-material.js), a
// part of one (core/course-cut.js) or one of the papers they learn from
// (core/test-paper-material.js).
export async function readMaterial(store, id) {
  if (isCourseMaterial(id)) return readCourseMaterial(store, id)
  if (paperOfMaterial(id)) return readPaperMaterial(store, id)
  const meta = await store.readJson(store.paths.material(id), null)
  if (!meta) return null
  // A photo has text only when it was read (see recognize.js).
  return { meta, chunks: meta.kind === 'image' && !meta.chars ? [] : (await store.readJson(store.paths.materialChunks(id), [])) ?? [] }
}

// What a material is, without its passages; null when there is none.
export const materialMeta = (store, id) => (isCourseMaterial(id) ? readCourseMeta(store, id) : paperOfMaterial(id) ? readPaperMeta(store, id) : store.readJson(store.paths.material(id), null))

export async function readMaterials(store, materialIds = []) {
  const items = []
  for (const id of materialIds.slice(0, COURSE_MATERIALS)) {
    try {
      const item = await readMaterial(store, id)
      if (item) items.push(item)
    } catch {
      // a removed material is skipped
    }
  }
  return items
}

// The pages of an outline entry as the book prints them: "p.12–15".
export function entryPages(entry) {
  if (!entry?.page) return ''
  const from = entry.label ?? String(entry.page)
  const to = entry.endLabel ?? String(entry.end ?? entry.page)
  return from === to ? `p.${from}` : `p.${from}–${to}`
}

// One contents entry for a prompt: its reference ("[M1.3]"), title, pages.
// A unit of a course used as a material says how far it is, a lesson of it
// that is yet to come what it is on, and neither has anything to refer to
// before it is taught.
export function entryLine(entry, ref) {
  const said = entryPages(entry) || [entry.note, entry.about].filter(Boolean).join(': ')
  return `- ${ref && !(entry.key && !entry.first) ? `[${ref}.${entry.n}] ` : ''}${entry.title}${said ? ` (${said})` : ''}`
}

// A material's outline for a prompt, one entry a line, indented by level,
// with its pages. A long outline loses its deepest levels first (see
// shownContents). ref: the material's reference ("M1"), to number the
// entries by their place in the whole outline.
export function outlineText(outline, { maxChars = 2500, ref } = {}) {
  const value = shownContents(outline, { maxChars, ref: Boolean(ref) }).map(entry => `${'  '.repeat(entry.level - 1)}${entryLine(entry, ref)}`).join('\n')
  return value.length > maxChars ? `${value.slice(0, value.lastIndexOf('\n', maxChars))}\n…` : value
}

// What a material is, behind its title: how long, or that it is what is said
// in a video, or the page of a video nobody here has heard, or a course of
// the learner's.
export function materialKind(meta) {
  if (meta.kind === 'course') return meta.courseTitle
    ? `part of ${JSON.stringify(meta.courseTitle)}, another course the learner takes with you in this app; ${meta.taught} of the ${meta.total} lessons picked taught so far`
    : `another course the learner takes with you in this app; ${meta.taught} of its ${meta.total} lessons taught so far`
  if (meta.kind === 'paper') return `an exam paper the learner wants to be able to do: ${meta.questions} questions, ${meta.todo} of them to learn`
  const length = meta.video?.seconds ? `, ${clock(meta.video.seconds)} long` : ''
  if (introOnly(meta)) return `the web page of a video${length}: only its title and the few words about it were read, not what is said in the video`
  if (meta.transcript) return `transcript of a video${length}`
  if (meta.kind === 'subtitles') return 'transcript of a video or a talk'
  return meta.pages ? `${meta.pages} pages` : meta.slides ? `${meta.slides} slides` : meta.kind
}

const quoted = titles => titles.map(title => JSON.stringify(title)).join(', ')

// The courses some materials are of, by their titles: what the teacher calls
// them to the learner. A part of one is known by the name of its course.
const courseTitles = metas => [...new Set(metas.map(meta => meta.courseTitle ?? meta.title))]

// Said once of the videos among the materials that were never heard, before
// the words about them: without it a model tells what they surely explain, or
// takes what another video says for theirs.
const introNote = titles => `(Among the materials are web pages of videos: ${quoted(titles)}. Only their titles and the few words about them were read. You do not know what is said in these videos: never say or imply that they explain, show or recommend something, never quote them, and never take what another material says for what they say. If the learner asks what one of them says, tell them that you could not read it, and that they can add its transcript in the library.)`
// Said once before what the learner was taught in other courses of theirs:
// without it a model teaches it all again, or cites it like a book.
const taughtNote = titles => `(The passages below are what you taught the learner in ${quoted(titles)}, ${titles.length > 1 ? 'other courses' : 'another course'} of theirs in this app. They have been taught this: build on it, recall it in a sentence where you need it, and do not teach it again from the start. Keep to its methods, steps and terms, so that they meet what they know; where you first use one, say by the course's title that they know it from there. It was taught in that course and not in this one: never call it the last lesson. It is no authority: where another material says otherwise, that one is right.)`
// The same for planning a course, behind the list of its materials: of the
// courses that are materials of it as a whole.
const plannedNote = titles => `(${quoted(titles)} above ${titles.length > 1 ? 'are other courses' : 'is another course'} the learner takes with you in this app: what they know, not a syllabus for this course. Build on what was taught there: use its ideas, methods and terms by the names they have there. Do not plan lessons that teach it again, and do not try to cover its contents, unless the learning goal asks for that. What is marked "not taught yet" they do not know.)`
// Whether the learner picked the lessons of a course one by one or unit by
// unit, or all of a course not begun yet: a course made from them is where they
// learn those that are still to come. Of a course they are in the middle of,
// the rest is taught there.
const handPicked = meta => meta.kind === 'course' && (Boolean(meta.courseTitle) || !meta.taught)
// What is said of these, behind the list of a new course's materials.
const pickedNote = metas => {
  const ahead = metas.some(meta => meta.taught < meta.total)
  const known = metas.some(meta => meta.taught)
  return `(The learner picked ${metas.length > 1 ? 'these' : 'this'} for the course: ${quoted(metas.map(meta => meta.title))} above, lessons of ${courseTitles(metas).length > 1 ? 'other courses' : 'another course'} they take with you in this app. ${[
    known ? 'What was taught there they know: build on it, use its ideas, methods and terms by the names they have there, and do not plan lessons that teach it again, unless the learning goal asks for that.' : '',
    ahead ? 'The lessons marked "not taught yet" they have not had, and this course is where they learn them: plan lessons that teach what each of them is on, from the start and by the names it has there, in an order in which each builds on what came before. Small ones that belong together may share a lesson; leave none out.' : '',
    'The learning goal says what the course is for: where it wants something else of these lessons, it decides. Of the rest of those courses plan nothing.',
  ].filter(Boolean).join(' ')})`
}
// Said once before what the questions of a paper ask for (core/
// test-paper-material.js): the teacher gets the learner ready for questions it
// has not seen.
const paperNote = titles => `(The lines below say what questions of ${quoted(titles)}, ${titles.length > 1 ? 'exam papers' : 'an exam paper'} the learner is getting ready for, have them do. You are not shown the questions: after the lessons the learner does them alone. Teach what it takes, at that level and in that form, with examples and questions of your own, and never call one of yours a question of the paper.)`
// How many ideas the questions to learn of a course's papers are on.
export const questionIdeas = materials => new Set(materials.filter(({ meta }) => meta.kind === 'paper').flatMap(({ meta }) => meta.brief.topics)).size
// The same for planning a course, behind the list of its materials.
const paperPlan = (titles, ideas) => `(${quoted(titles)} above ${titles.length > 1 ? 'are exam papers' : 'is an exam paper'} the learner wants to be able to do. It is no syllabus and nothing to teach from: it shows what has to be taught.
- Plan lessons on the ideas the questions "to learn" are on, what they build on first: ${ideas === 1 ? 'one idea, so one lesson or two' : `${ideas} ideas, so about ${ideas} lessons`}. One lesson to an idea; two small ones that belong together share one, and only an idea that does not fit into 25 minutes gets a second. An idea several questions share is taught once. A lesson teaches what these questions take of its idea, not everything there is to it, and nothing else belongs in the course.
- Call each idea by the name it has with the questions, and have it by that name in "concepts" of the lesson that teaches it.
- Name every question "to learn" in the "src" of every lesson it takes, as many as there are: the learner goes back to a question once all of its lessons are done. Leave none of them out.
- Plan nothing for the questions the learner can do, and never name one.
- The learner does the questions alone, after the lessons: no lesson works them, and no lesson is called after the paper or a question of it.)`
// Said once before passages of a transcript. Told only that it may, a model
// never says where (DeepSeek-V4.1-Flash, 2026-12-30).
const TIMES_NOTE = '(A label such as 12:30–15:02 is a time in a video or recording, never a page. When you teach something from such a passage, tell the learner once where it is said, by the start of its label and in words, as "about twelve and a half minutes into the video", so that they can go back to it. Never name a time you were not given.)'
const timed = passages => passages.some(chunk => chunk.at !== undefined)

// Passages of several materials for a prompt ([{ meta, passages }]), with
// what has to be said about them; the words about videos come last. among: all
// of the materials, as a video none of whose few words fit the question has to
// be known of too.
export function passageText(blocks, among = blocks.map(({ meta }) => meta)) {
  const kept = blocks.filter(({ passages }) => passages.length)
  const words = ({ meta, passages }) => formatPassages(passages, meta.courseTitle ?? meta.title)
  const taught = kept.filter(({ meta }) => meta.kind === 'course')
  const papers = kept.filter(({ meta }) => meta.kind === 'paper')
  const heard = kept.filter(({ meta }) => !introOnly(meta) && !['course', 'paper'].includes(meta.kind))
  const unheard = kept.filter(({ meta }) => introOnly(meta))
  const titles = among.filter(introOnly).map(meta => meta.title)
  return [
    ...(heard.some(({ passages }) => timed(passages)) ? [TIMES_NOTE] : []),
    ...heard.map(words),
    ...(taught.length ? [taughtNote(courseTitles(taught.map(({ meta }) => meta))), ...taught.map(words)] : []),
    ...(papers.length ? [paperNote(papers.map(({ meta }) => meta.title)), ...papers.map(words)] : []),
    ...(titles.length ? [[introNote(titles), ...unheard.map(words)].join('\n\n')] : []),
  ].join('\n\n')
}

// Room for the lessons to come in a question, and how many of a course the
// learner is in the middle of.
const AHEAD_ROOM = 3000
const AHEAD_FIT = 6

// What the learner picked of their courses and has not been taught yet, for a
// teacher who is asked something: all of it where it is short, else the
// lessons that fit the question best. Of a course they are in the middle of,
// only those: the rest of it is not what they picked. '' when there is none.
export function aheadText(materials, query) {
  const rows = materials.flatMap(({ meta }) => (meta.kind === 'course' ? meta.ahead ?? [] : []).map(lesson => ({
    picked: handPicked(meta),
    course: meta.courseTitle ?? meta.title,
    text: `- ${JSON.stringify(lesson.title)} in ${JSON.stringify(lesson.unit)}${[lesson.summary, lesson.ideas.join('; ')].filter(Boolean).map(words => ` — ${words}`).join('')}`,
  })))
  const hits = search(buildIndex(rows), query, { limit: rows.length }).map(({ chunk }) => chunk).filter((row, rank) => row.picked || rank < AHEAD_FIT)
  const shown = new Set()
  let room = AHEAD_ROOM
  for (const row of [...hits, ...rows.filter(row => row.picked && !hits.includes(row))]) {
    if (row.text.length > room) continue
    shown.add(row)
    room -= row.text.length + 1
  }
  if (!shown.size) return ''
  const courses = [...new Set(rows.filter(row => shown.has(row)).map(row => row.course))]
  const left = rows.filter(row => row.picked && !shown.has(row)).length
  return [
    `(The lessons below are in ${quoted(courses)}, ${courses.length > 1 ? 'courses' : 'a course'} of the learner's in this app, and are still to come: they have NOT been taught them. Whatever your answer uses from one of them is new to the learner, also where it is only a step on the way to something else: explain it from the start before you use it. Of ${courses.length > 1 ? 'these courses' : 'this course'} they know only what the passages above say, nothing when there are none. Never say or imply that they have learned anything else there, and never credit a word, a rule or a method to ${courses.length > 1 ? 'one of them' : 'it'} that is not in those passages. You may tell them in which lesson something comes.)`,
    ...rows.filter(row => shown.has(row)).map(row => `${row.text}${courses.length > 1 ? ` (${JSON.stringify(row.course)})` : ''}`),
    ...(left ? [`- … and ${left} more`] : []),
  ].join('\n')
}

// What a material covers, briefly: its outline's chapter titles, else the
// topics its brief found.
export function materialTopics(meta) {
  if (introOnly(meta)) return ''
  const entries = meta?.kind === 'paper' ? [] : meta?.outline?.entries ?? []
  const top = entries.filter(entry => entry.level <= Math.min(2, Math.max(...entries.map(item => item.level))) && !(entry.key && !entry.first))
  return top.length ? top.map(entry => entry.title).slice(0, 60).join('; ') : (meta?.brief?.topics ?? []).join('; ')
}

// Room for the questions of a paper, and for the lessons the learner picked of
// their courses, all of these together.
const PAPER_ROOM = 12_000
const PICKED_ROOM = 10_000

// The materials for course design: what each is, and its contents with
// pages. refs: number the materials and their contents entries (see
// lesson-sources.js), the first one as M<offset + 1>. own: the sources one
// unit covers: their contents are shown whole, what there is to teach in
// them marked ">>".
export function materialsSummary(materials, { refs = false, offset = 0, own } = {}) {
  const share = contentsShare(materials.length)
  const whole = own?.length ? unitContents(materials.map(({ meta }) => meta), own) : new Map()
  // A brief is up to 800 characters; more than ten materials shorten theirs.
  const about = Math.max(200, Math.floor(8000 / Math.max(1, materials.length)))
  const metas = materials.map(({ meta }) => meta)
  const picked = metas.filter(handPicked)
  const courses = metas.filter(meta => meta.kind === 'course' && !picked.includes(meta))
  const papers = metas.filter(meta => meta.kind === 'paper').map(meta => meta.title)
  const list = materials.map(({ meta, chunks }, index) => {
    const ref = refs ? `M${offset + index + 1}` : ''
    const lines = [`- ${ref ? `[${ref}] ` : ''}${meta.title} (${materialKind(meta)})`]
    if (introOnly(meta)) {
      // A brief written from so little (older versions had one) guesses.
      const words = (chunks ?? []).map(chunk => chunk.text).join(' ').replace(/\s+/gu, ' ')
      if (words && words !== meta.title) lines.push(`  Words about it: ${words.length > about ? `${words.slice(0, about)}…` : words}`)
      return lines.join('\n')
    }
    if (meta.brief?.summary) lines.push(`  ${meta.brief.summary.length > about ? `${meta.brief.summary.slice(0, about)}…` : meta.brief.summary}`)
    if (meta.outline?.entries?.length) {
      const entries = whole.get(meta.id)
      // Every question of a paper is listed, however many materials there are.
      const paper = meta.kind === 'paper'
      lines.push(paper ? `  Its questions, each with the ideas it is on${entries ? ', those this unit is for marked >>' : ''}:` : `  Contents${meta.printed ? ' (pages as printed in it)' : ''}${entries ? ', what this unit covers marked >>' : ''}:`)
      lines.push(...(entries
        ? entries.map(entry => `${entry.own && !entry.skip ? '>>' : '  '}  ${'  '.repeat(entry.level - 1)}${entryLine(entry, ref)}`)
        : outlineText(meta.outline, { maxChars: paper ? PAPER_ROOM : picked.includes(meta) ? Math.max(share, Math.floor(PICKED_ROOM / picked.length)) : share, ref }).split('\n').map(line => `    ${line}`)))
    } else if (meta.brief?.topics?.length) {
      lines.push(`  Topics: ${meta.brief.topics.slice(0, 24).join('; ')}`)
    }
    return lines.join('\n')
  }).join('\n')
  return [list, courses.length ? plannedNote(courses.map(meta => meta.title)) : '', picked.length ? pickedNote(picked) : '', papers.length ? paperPlan(papers, questionIdeas(materials)) : ''].filter(Boolean).join('\n')
}

// The language a material is written in, from a sample of its text: the
// script most of its letters are in.
export function materialLanguage(chunks) {
  const sample = (chunks ?? []).filter((chunk, index, all) => index < 4 || index === Math.floor(all.length / 2)).map(chunk => chunk.text).join(' ').slice(0, 20000)
  const han = (sample.match(/[\u4e00-\u9fff]/gu) ?? []).length
  const kana = (sample.match(/[\u3040-\u30ff]/gu) ?? []).length
  const hangul = (sample.match(/[\uac00-\ud7af]/gu) ?? []).length
  const latin = (sample.match(/[a-z]/giu) ?? []).length
  const top = Math.max(han, kana, hangul, latin)
  if (!top) return null
  if (top === latin) return writesVietnamese(sample) ? 'vi' : 'en'
  if (top === hangul) return 'ko'
  return kana > han / 4 ? 'ja' : 'zh-CN'
}

// What course design is asked for when lessons are bound to materials: the
// contents references, when a material has contents; words in a material's
// own language, when it is not the course's; and whether some of the entries
// are the questions of an exam paper, which a lesson names all of.
export function sourcing(materials, language) {
  const base = code => String(code ?? '').split('-')[0]
  const outlined = materials.some(({ meta }) => meta.outline?.entries?.length && !(meta.kind === 'course' && !meta.taught))
  // The questions of a paper are found by their numbers, and read by what is
  // written between their formulas they would pass for English.
  const other = materials.filter(({ meta }) => meta.kind !== 'paper').map(({ chunks }) => materialLanguage(chunks)).find(code => code && base(code) !== base(language)) ?? null
  return { refs: outlined, termsLanguage: other, ...(materials.some(({ meta }) => meta.kind === 'paper') ? { questions: true } : {}) }
}

// What a course is designed from: its materials, what to ask of lessons
// bound to them (`plan`, see sourcing), the references answers may use
// (`index`), and the materials as a prompt shows them (`summary`, and the
// pages it names, `listed`; empty without contents to refer to).
export function designFrom(materials, language) {
  const plan = sourcing(materials, language)
  const summary = plan.refs ? materialsSummary(materials, { refs: true }) : ''
  return { materials, plan, index: sourceIndex(materials), summary, listed: new Set(mentionedPages(summary)) }
}

// The text of some pages of the materials, within maxChars: spread over all
// of a stretch too long to give whole, each source its share.
export function sourcePassages(materials, sources, maxChars) {
  const share = Math.floor(maxChars / Math.max(1, sources.length))
  const picked = sources.map(source => {
    const material = materials.find(({ meta }) => meta.id === source.materialId)
    const chunks = boundChunks([source], source.materialId, material?.chunks ?? [], material?.meta.outline)
    return { title: material?.meta.title, passages: fitPassages(spreadPassages(chunks, { maxChars: share, samples: Math.max(2, Math.floor(share / 600)) }), share) }
  }).filter(item => item.passages.length)
  return { text: picked.map(item => formatPassages(item.passages, item.title)).join('\n\n'), passages: picked.flatMap(item => item.passages) }
}

// Said before excerpts that were sampled because no passage matched.
export const SAMPLED_NOTE = '(No passage of the materials matched these words. The excerpts below come from the part of each material where this most likely is, or are spread across it: use only what is relevant.)'

// Where a passage is in its material, as the learner would name it: the
// page number printed on it, else its place in the file.
const pageOf = chunk => chunk.label ?? (chunk.page ? String(chunk.page) : null)

// The least room worth giving one material's matching passages.
const MIN_SHARE = 600

// The passages of some materials a prompt needs, within maxChars: the place
// the learner has open first (`open`: { materialId, place }, see
// core/pages.js), the pages they named (`pages`, page numbers as printed), then the
// pages the lesson is bound to (`sources`, see lesson-sources.js; the parts
// matching `query` when they do not all fit), then the passages matching
// `query` anywhere, best first, each material its share (with too many
// materials for shares of MIN_SHARE, the best of all of them). When nothing in
// any material matches, excerpts from `around` (see samplePassages) stand
// in, introduced by SAMPLED_NOTE. whole: a material that fits in its share
// is given whole (a study aid on all of it). Returns the text for the
// prompt and the passages in it.
export function materialPassages(materials, { query = '', maxChars = 9000, around, open, pages = [], sources = [], whole = false } = {}) {
  const usable = materials.filter(({ chunks }) => chunks?.length)
  if (!usable.length) return { text: '', passages: [], sampled: false }
  const own = usable.map(({ meta, chunks }) => ({ meta, chunks: chunks.map(chunk => ({ ...chunk, source: meta.title, materialId: meta.id })) }))
  const keyOf = chunk => `${chunk.materialId}:${chunk.id}`
  const sizeOf = list => list.reduce((sum, chunk) => sum + chunk.text.length, 0)
  const picked = own.map(() => [])
  // The passages taken, and how far: a page a section ends on only up to the
  // next title (`until`, see boundChunks), so the rest can still be found.
  const taken = new Map()
  const untaken = list => list.flatMap(chunk => {
    const until = taken.get(keyOf(chunk)) ?? 0
    return until < chunk.text.length ? [until ? { ...chunk, text: chunk.text.slice(until).trim() } : chunk] : []
  })
  let left = maxChars
  const take = (list, room) => {
    const fitted = fitPassages(list, Math.min(room, left))
    for (const chunk of fitted) {
      picked[own.findIndex(material => material.meta.id === chunk.materialId)].push(chunk)
      taken.set(keyOf(chunk), chunk.until ?? Infinity)
    }
    left -= sizeOf(fitted)
  }
  if (whole) {
    const share = Math.floor(maxChars / own.length)
    for (const material of own) if (sizeOf(material.chunks) <= share) take(material.chunks, share)
  }
  const shown = open ? own.find(material => material.meta.id === open.materialId) : null
  if (shown) take(untaken(chunksAt(shown.meta, shown.chunks, open.place)), Math.floor(maxChars * 0.6))
  const named = new Set(pages.map(String))
  if (named.size) take(untaken(own.flatMap(material => material.chunks.filter(chunk => named.has(pageOf(chunk))))), Math.floor(maxChars * 0.4))
  if (sources?.length) {
    const bound = untaken(own.flatMap(material => boundChunks(sources, material.meta.id, material.chunks, material.meta.outline)))
    const room = Math.floor(maxChars * 0.6)
    if (sizeOf(bound) <= room || !query) {
      take(bound, room)
    } else {
      // The parts of a long stretch that match best, in the book's order.
      const best = new Set(fitPassages(search(buildIndex(bound), query, { limit: bound.length }).map(entry => entry.chunk), room).map(keyOf))
      take(bound.filter(chunk => best.has(keyOf(chunk))), room)
    }
  }
  if (left >= 300) {
    const nothingYet = picked.every(list => !list.length)
    if (query && left / own.length < MIN_SHARE) {
      // Too many materials for each to get a share worth reading: the
      // passages that match best, whichever material they are in.
      const rest = untaken(own.flatMap(material => material.chunks))
      take(selectPassages(rest, query, { maxChars: left, limit: Math.ceil(left / 400), fallback: 'none' }), left)
    } else {
      const share = Math.max(MIN_SHARE, Math.floor(left / own.length))
      for (const material of own) {
        if (!query && !nothingYet) break
        take(selectPassages(untaken(material.chunks), query, { maxChars: share, fallback: 'none' }), share)
      }
    }
  }
  const sampled = Boolean(query) && picked.every(list => !list.length)
  if (sampled) {
    const share = Math.max(600, Math.floor(maxChars / own.length))
    left = maxChars
    own.forEach((material, index) => {
      picked[index] = fitPassages(samplePassages(material.chunks, { maxChars: Math.min(share, left), around }), Math.max(0, left)).map(chunk => ({ ...chunk, sampled: true }))
      left -= sizeOf(picked[index])
    })
  }
  const kept = own.map((material, index) => ({ meta: material.meta, picked: picked[index] })).filter(block => block.picked.length)
  const text = passageText(kept.map(block => ({ meta: block.meta, passages: block.picked })), usable.map(({ meta }) => meta))
  return { text: text && sampled ? `${SAMPLED_NOTE}\n\n${text}` : text, passages: kept.flatMap(block => block.picked), sampled }
}

// Every chunk of some materials, each knowing its material: where a quote
// is looked for when it is not in the passages a call was given.
export function allChunks(materials) {
  return materials.flatMap(({ meta, chunks }) => (chunks ?? []).map(chunk => ({ ...chunk, source: meta.title, materialId: meta.id })))
}

export function passagesFor(materials, query, maxChars = 9000, options = {}) {
  return materialPassages(materials, { ...options, query, maxChars }).text
}

// Images from uploaded materials, for vision-capable models only.
export async function materialImages(store, materials) {
  const images = []
  for (const { meta } of materials) {
    if (meta.kind !== 'image' || images.length >= 4) continue
    const blob = await store.readBlob(store.paths.materialBlob(meta.id))
    if (blob) images.push({ mime: meta.mime ?? 'image/png', base64: blob.toString('base64') })
  }
  return images
}
