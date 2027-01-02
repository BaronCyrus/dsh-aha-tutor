// Browser ↔ host contract. One channel, many endpoints; every payload is
// validated here before it reaches a service. Results use DSH's RPC shape:
// { ok: true, value } or { ok: false, error: { code, message, details } }.
// Only messages written for users leave the host.

import { ITEM_KINDS as QUESTION_KINDS, LIMITS } from '../core/course-model.js'
import { EXAM_LIMITS } from '../core/exam.js'
import { MATERIAL_REMOVE_BATCH } from '../core/library.js'
import { METHOD_LIMITS } from '../core/methods.js'
import { OUTLINE_LIMITS } from '../core/outline.js'
import { QUESTION_PICTURES } from '../core/pictures.js'
import { NOTE_CHARS, PROFILE_FIELDS } from '../core/profile.js'
import { cleanQuote } from '../core/quote.js'
import { TEST_PAPER } from '../core/test-paper.js'
import { UPGRADE } from '../core/upgrade.js'
import { TutorError } from './generate.js'
import { publicCode, publicMessage } from './jobs.js'
import { MAX_IMAGE_BYTES } from './materials.js'
import { MAX_SPEECH_BYTES } from './speech.js'

const ID = prefix => new RegExp(`^${prefix}_[a-z0-9]{6,40}$`, 'u')
const IDS = { crs: ID('crs'), les: ID('les'), unt: ID('unt'), prj: ID('prj'), mat: ID('mat'), job: ID('job'), thd: ID('thd'), sht: ID('sht'), chs: ID('chs'), dck: ID('dck'), exm: ID('exm'), nte: ID('nte'), asd: ID('asd'), evd: ID('evd'), cpt: ID('cpt'), fld: ID('fld'), pic: ID('pic'), ppr: ID('ppr'), mth: ID('mth'), epr: ID('epr'), qst: ID('qst') }

// A picture's base64, within the bytes a picture may have.
const PICTURE_BASE64_MAX = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8

function need(payload, key, prefix) {
  const value = payload?.[key]
  if (typeof value !== 'string' || !IDS[prefix].test(value)) throw new TutorError('invalid', `Invalid ${key}`)
  return value
}

function optional(payload, key, prefix) {
  return payload?.[key] === undefined || payload?.[key] === null ? undefined : need(payload, key, prefix)
}

// Entries of materials' contents, by their place in them (from 1).
function sectionList(value) {
  const sections = (Array.isArray(value) ? value : []).slice(0, OUTLINE_LIMITS.entries).map(sectionOf)
  if (!sections.length) throw new TutorError('invalid', 'Choose at least one section')
  return sections
}

function sectionOf(value) {
  if (!Number.isInteger(value?.n) || value.n < 1 || value.n > OUTLINE_LIMITS.entries) throw new TutorError('invalid', 'Invalid section')
  return { materialId: need(value, 'materialId', 'mat'), n: value.n }
}

// Lists of ids are material lists: as many as a course may use.
function idList(value, prefix, max = LIMITS.materials) {
  return (Array.isArray(value) ? value : []).filter(item => typeof item === 'string' && IDS[prefix].test(item)).slice(0, max)
}

// Silently dropping part of a written answer could change its grade.
function answerPictures({ pictureIds: ids }) {
  if (ids === undefined) return {}
  if (!Array.isArray(ids) || ids.length > QUESTION_PICTURES || new Set(ids).size !== ids.length || idList(ids, 'pic', QUESTION_PICTURES).length !== ids.length) throw new TutorError('invalid', 'Invalid answer pictures')
  return ids.length ? { pictureIds: ids } : {}
}

// Materials to delete: the whole list is refused when anything in it is not
// a material id or it is longer than one call takes, so none is dropped
// unsaid.
function removeList(value) {
  if (!Array.isArray(value) || !value.length || value.length > MATERIAL_REMOVE_BATCH || !value.every(item => typeof item === 'string' && IDS.mat.test(item))) throw new TutorError('invalid', 'Invalid ids')
  return value
}

// What the profile page saves: text fields as strings, lists as lists (the
// service keeps their strings).
function profilePatch(payload) {
  const string = value => (typeof value === 'string' ? value : undefined)
  const preferences = payload?.preferences && typeof payload.preferences === 'object' ? { style: string(payload.preferences.style), pace: string(payload.preferences.pace) } : undefined
  return {
    name: string(payload?.name),
    background: string(payload?.background),
    ...Object.fromEntries(['goals', 'strengths', 'weaknesses', 'notes'].map(field => [field, Array.isArray(payload?.[field]) ? payload[field] : undefined])),
    preferences: preferences && Object.fromEntries(Object.entries(preferences).filter(([, value]) => value !== undefined)),
  }
}

// One of the profile's entries: its kind and its words.
function profileEntry(payload) {
  const { field, entry } = payload ?? {}
  if (!PROFILE_FIELDS.includes(field) || typeof entry !== 'string' || !entry.trim() || entry.length > NOTE_CHARS) throw new TutorError('invalid', 'Invalid profile entry')
  return { field, entry }
}

// A board scope may name the job still writing that board (the one the
// classroom follows); the service checks that the job belongs to it.
function scopeOf(payload) {
  const scope = payload?.scope ?? {}
  const jobId = optional(scope, 'jobId', 'job')
  const writing = jobId ? { jobId } : {}
  if (scope.kind === 'lesson') return { kind: 'lesson', courseId: need(scope, 'courseId', 'crs'), lessonId: need(scope, 'lessonId', 'les'), ...writing }
  if (scope.kind === 'thread') return { kind: 'thread', id: need(scope, 'id', 'thd'), turn: Number(scope.turn) || 0, ...writing }
  if (scope.kind === 'short') return { kind: 'short', id: need(scope, 'id', 'sht'), ...writing }
  throw new TutorError('invalid', 'Invalid board scope')
}

// Whose materials a page is looked for in: a course's (with the pages one of
// its lessons teaches from first), an instant-help thread's, or some of the
// library's.
function pageScope(payload) {
  const scope = payload?.scope ?? {}
  if (scope.kind === 'thread') return { kind: 'thread', id: need(scope, 'id', 'thd'), ...(scope.jobId ? { jobId: need(scope, 'jobId', 'job') } : {}) }
  if (scope.kind === 'materials') return { kind: 'materials', ids: idList(scope.ids, 'mat') }
  if (scope.kind === 'course' || scope.kind === 'lesson') return { kind: 'course', courseId: need(scope, 'courseId', 'crs'), ...(scope.lessonId ? { lessonId: need(scope, 'lessonId', 'les') } : {}) }
  throw new TutorError('invalid', 'Invalid scope')
}

function placeNumber(value) {
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) throw new TutorError('invalid', 'Invalid page')
  return value
}

// A picture of the page the learner is looking at, as base64 JPEG. One that
// is too large or not a JPEG is left out: the page's text still goes along.
const PAGE_PICTURE_MAX = 4_000_000
const isPagePicture = value => typeof value === 'string' && value.startsWith('/9j/') && value.length <= PAGE_PICTURE_MAX && /^[a-z0-9+/]+={0,2}$/iu.test(value)
const pagePicture = value => (isPagePicture(value) ? { image: value } : {})

// The page beside the board when a hand is raised.
function openPage(payload) {
  const page = payload?.page
  if (page === undefined || page === null) return undefined
  return { materialId: need(page, 'materialId', 'mat'), place: placeNumber(page.place), ...pagePicture(page.image) }
}

// What the learner selected to ask about. One that comes to nothing once
// tidied is refused rather than left out: the question is about it.
function selection(payload) {
  if (payload?.quote === undefined || payload.quote === null) return undefined
  const quote = cleanQuote(payload.quote)
  if (!quote) throw new TutorError('invalid', 'Invalid selection')
  return quote
}

// What something selected outside a class belongs to.
function quoteScope(payload) {
  const scope = payload?.scope && typeof payload.scope === 'object' ? payload.scope : {}
  return { courseId: optional(scope, 'courseId', 'crs'), lessonId: optional(scope, 'lessonId', 'les'), unitId: optional(scope, 'unitId', 'unt'), materialIds: idList(scope.materialIds, 'mat') }
}

// The step a learner challenges: one of the board's own steps, a step of an
// answer kept with the lesson, or a step the classroom holds itself (checked
// op by op by the service).
function challengeTarget(payload) {
  const target = payload?.target && typeof payload.target === 'object' ? payload.target : {}
  if (target.step && typeof target.step === 'object') return { step: target.step }
  if (typeof target.stepId !== 'string' || !/^s\d{1,4}$/u.test(target.stepId)) throw new TutorError('invalid', 'Invalid step')
  return { stepId: target.stepId, ...(target.asideId === undefined ? {} : { asideId: need(target, 'asideId', 'asd') }) }
}

// A practice or quiz question the learner challenges, named by where it is
// kept: a lesson's practice, a unit quiz, a quiz from the library, the
// check of a lesson step, a set on one concept, or a paper.
function itemSource(payload) {
  const source = payload?.source && typeof payload.source === 'object' ? payload.source : {}
  const itemId = () => {
    if (typeof source.itemId !== 'string' || !/^[a-z0-9_-]{1,24}$/iu.test(source.itemId)) throw new TutorError('invalid', 'Invalid question')
    return source.itemId
  }
  if (source.kind === 'practice') return { kind: 'practice', courseId: need(source, 'courseId', 'crs'), lessonId: need(source, 'lessonId', 'les'), itemId: itemId() }
  if (source.kind === 'quiz') return { kind: 'quiz', courseId: need(source, 'courseId', 'crs'), unitId: need(source, 'unitId', 'unt'), itemId: itemId() }
  if (source.kind === 'deck') return { kind: 'deck', deckId: need(source, 'deckId', 'dck'), itemId: itemId() }
  if (source.kind === 'drill') return { kind: 'drill', courseId: need(source, 'courseId', 'crs'), conceptId: need(source, 'conceptId', 'cpt'), itemId: itemId() }
  // A question of a mock paper; courseId when its exam belongs to a course.
  if (source.kind === 'paper') return { kind: 'paper', examId: need(source, 'examId', 'exm'), paperId: need(source, 'paperId', 'ppr'), itemId: itemId(), ...(source.courseId ? { courseId: need(source, 'courseId', 'crs') } : {}) }
  // One of a paper the learner learns from, or a variant of it; courseId when
  // the paper is taken in a course.
  if (source.kind === 'original' || source.kind === 'variant') return { kind: source.kind, paperId: need(source, 'paperId', 'epr'), questionId: need(source, 'questionId', 'qst'), ...(source.kind === 'variant' ? { itemId: itemId() } : {}), ...(source.courseId ? { courseId: need(source, 'courseId', 'crs') } : {}) }
  if (source.kind === 'check') {
    if (typeof source.stepId !== 'string' || !/^s\d{1,4}$/u.test(source.stepId)) throw new TutorError('invalid', 'Invalid step')
    return { kind: 'check', courseId: need(source, 'courseId', 'crs'), lessonId: need(source, 'lessonId', 'les'), stepId: source.stepId }
  }
  throw new TutorError('invalid', 'Invalid question')
}

// The learner's answer to a challenged question (an option id, a list of
// them, or text) and the grade they were shown.
function answerOf(value) {
  if (typeof value === 'string') return value.slice(0, 4000)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return Array.isArray(value) ? value.filter(id => typeof id === 'string' && /^[a-z]$/u.test(id)).slice(0, 12) : ''
}

// Which question the learner answered there (see core/mistakes.js itemSig).
function sigOf(payload) {
  return typeof payload?.sig === 'string' && /^[0-9a-z]{1,13}$/u.test(payload.sig) ? { sig: payload.sig } : {}
}

// The question a recorded answer was given to, where its course keeps it,
// and the answer, so that a fix of the question can grade it again and the
// mistake book can take it. Null for anything else: the answer is recorded
// without them.
function answeredItem(payload, courseId) {
  if (!payload?.source || payload.source.kind === 'deck') return null
  const pictures = answerPictures(payload)
  try {
    const source = itemSource(payload)
    return source.courseId === courseId ? { source, response: answerOf(payload.response), ...sigOf(payload), ...pictures } : null
  } catch {
    return null
  }
}

function shownGrade(value) {
  const grade = value && typeof value === 'object' ? value : {}
  const words = (key, max) => (typeof grade[key] === 'string' ? grade[key].slice(0, max) : '')
  return { score: Math.min(1, Math.max(0, Number(grade.score) || 0)), correct: grade.correct === true, partial: grade.partial === true, feedback: words('feedback', 1200), wrongStep: words('wrongStep', 400), fix: words('fix', 400), ...(grade.unscored === true ? { unscored: true, doubt: words('doubt', 300) } : {}), ...(grade.unanswered === true ? { unanswered: true } : {}) }
}

// ── papers to learn from (host/test-papers.js) ──────────────────────────────

const paperOf = payload => need(payload, 'paperId', 'epr')
const printedQuestion = payload => ({ paperId: paperOf(payload), questionId: need(payload, 'questionId', 'qst') })
const questionList = value => (Array.isArray(value) ? value : []).filter(id => typeof id === 'string' && IDS.qst.test(id)).slice(0, TEST_PAPER.questions)
const share = value => (Number.isFinite(value) && value > 0 && value <= 20_000 ? Math.round(value) : undefined)

// Which pages of a file are the paper, by the file: { [materialId]: { from, to } }.
function pageRanges(value) {
  const ranges = {}
  for (const [id, range] of Object.entries(value && typeof value === 'object' ? value : {}).slice(0, TEST_PAPER.files)) {
    if (!IDS.mat.test(id) || !Number.isInteger(range?.from) || !Number.isInteger(range?.to) || range.from < 1 || range.to < range.from) throw new TutorError('invalid', 'Invalid pages')
    ranges[id] = { from: range.from, to: range.to }
  }
  return ranges
}

// A page of a paper as the browser drew it.
function drawnPage(payload) {
  if (!Number.isInteger(payload.n) || payload.n < 1 || payload.n > TEST_PAPER.pages * 2) throw new TutorError('invalid', 'Invalid page')
  if (!isPagePicture(payload.image)) throw new TutorError('invalid', 'Invalid picture')
  return { n: payload.n, image: payload.image, width: share(payload.width), height: share(payload.height), lines: payload.lines }
}

// What the learner says of its questions: 'can' or 'learn', by their ids.
function questionMarks(value) {
  const marks = {}
  for (const [id, mark] of Object.entries(value && typeof value === 'object' ? value : {}).slice(0, TEST_PAPER.questions)) {
    if (!IDS.qst.test(id) || !['can', 'learn'].includes(mark)) throw new TutorError('invalid', 'Invalid marks')
    marks[id] = mark
  }
  return marks
}

// A question as the learner mended or wrote it; the service checks its words.
function writtenQuestion(value) {
  if (!value || typeof value !== 'object') throw new TutorError('invalid', 'Invalid question')
  return { id: optional(value, 'id', 'qst'), number: value.number, kind: value.kind, prompt: value.prompt, options: Array.isArray(value.options) ? value.options.slice(0, TEST_PAPER.options) : [], points: value.points, ...(value.answer === undefined ? {} : { answer: value.answer }) }
}

const ROUNDS = ['first', 'back']

// What the learner has put down on a mock paper so far: by question, the
// answer (an option id, a list of them, or text), up to QUESTION_PICTURES
// photos, and whether they flagged it to come back to.
function paperAnswers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out = {}
  for (const [itemId, answer] of Object.entries(value).slice(0, EXAM_LIMITS.paperQuestions)) {
    if (!/^[a-z0-9_-]{1,24}$/iu.test(itemId) || !answer || typeof answer !== 'object') continue
    const response = answer.response
    out[itemId] = {
      response: typeof response === 'string' ? response.slice(0, 8000) : typeof response === 'number' && Number.isFinite(response) ? String(response) : Array.isArray(response) ? response.filter(id => typeof id === 'string' && /^[a-z]$/u.test(id)).slice(0, 12) : null,
      pictures: Array.isArray(answer.pictures) ? answer.pictures.filter(id => typeof id === 'string' && IDS.pic.test(id)).slice(0, QUESTION_PICTURES + 1) : [],
      flagged: answer.flagged === true,
    }
  }
  return out
}

function questionId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9_-]{1,24}$/iu.test(value)) throw new TutorError('invalid', 'Invalid question')
  return value
}

const ITEM_KINDS = { sheets: 'chs', decks: 'dck', assist: 'thd', shorts: 'sht' }
const GRADES = ['again', 'hard', 'good', 'easy']
const STYLES = ['analogy', 'visual', 'example', 'simpler', 'deeper']

// A folder to file under: a folder id, or null for none.
function folderOf(payload, key = 'folderId') {
  return payload?.[key] === null || payload?.[key] === undefined ? null : need(payload, key, 'fld')
}

// What was picked of some courses: [{ courseId, keys }], keys being ids of its
// units and lessons, or null for all of it. Refused whole when anything in it
// is something else.
function pickList(value, max = LIMITS.materials) {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new TutorError('invalid', 'Invalid picks')
  return value.map(pick => {
    const courseId = need(pick, 'courseId', 'crs')
    const keys = pick.keys ?? null
    if (keys && (!Array.isArray(keys) || !keys.length || keys.length > LIMITS.units + LIMITS.lessons || !keys.every(key => typeof key === 'string' && (IDS.unt.test(key) || IDS.les.test(key))))) throw new TutorError('invalid', 'Invalid picks')
    return { courseId, keys }
  })
}

// Courses to join: the whole list is refused when anything in it is not a
// course id, so that none is left out unsaid.
function courseList(value) {
  if (!Array.isArray(value) || !value.length || value.length > LIMITS.units || !value.every(item => typeof item === 'string' && IDS.crs.test(item))) throw new TutorError('invalid', 'Invalid courses')
  return value
}

// What the learner says of the points of a new goal (core/upgrade.js), by
// their ids: 'known', 'learn', or null for what the record says.
function pointMarks(value) {
  const marks = {}
  for (const [id, mark] of Object.entries(value && typeof value === 'object' ? value : {}).slice(0, UPGRADE.points)) {
    if (!/^pt\d{1,2}$/u.test(id) || !['known', 'learn', null].includes(mark)) throw new TutorError('invalid', 'Invalid marks')
    marks[id] = mark
  }
  return marks
}

// What something is filed under, as the browser sends it: null for none, left
// out where it says nothing. The filing service checks the names.
function filingOf(payload, fields = ['subject', 'genre']) {
  const set = {}
  for (const field of fields) {
    const value = payload?.[field]
    if (value === undefined) continue
    if (value !== null && (typeof value !== 'string' || value.length > 200)) throw new TutorError('invalid', `Invalid ${field}`)
    set[field] = value
  }
  if (!Object.keys(set).length) throw new TutorError('invalid', 'Nothing to file under')
  return set
}

// A method in the learner's words: strings and lists of strings, which the
// service cuts to size, and its subject, null for every one.
function methodOf(value) {
  if (!value || typeof value !== 'object') throw new TutorError('invalid', 'Invalid method')
  const words = entry => (typeof entry === 'string' ? entry : '')
  const list = entry => (Array.isArray(entry) ? entry.filter(item => typeof item === 'string').slice(0, 100) : [])
  const { subject = null } = value
  if (subject !== null && (typeof subject !== 'string' || subject.length > 200)) throw new TutorError('invalid', 'Invalid subject')
  return { title: words(value.title), when: words(value.when), steps: list(value.steps), phrases: list(value.phrases), pitfalls: list(value.pitfalls), subject }
}

// What a change to a method that a question led to was made from: the version
// of the method, what the teacher said of it, and the question.
function triedOf({ id, tried }) {
  if (!id || !tried || typeof tried !== 'object' || typeof tried.mark !== 'string' || !/^[a-z0-9]{1,16}$/u.test(tried.mark)) throw new TutorError('invalid', 'Invalid change')
  const words = key => (typeof tried[key] === 'string' ? tried[key].slice(0, 4000) : '')
  return { mark: tried.mark, why: words('why'), question: words('question') }
}

// Suggestions of a distilling, by their keys.
const suggestionKey = value => {
  if (typeof value !== 'string' || !/^s\d{1,3}$/u.test(value)) throw new TutorError('invalid', 'Invalid suggestion')
  return value
}
function suggestionKeys(value) {
  if (!Array.isArray(value) || !value.length || value.length > METHOD_LIMITS.found) throw new TutorError('invalid', 'Pick at least one method')
  return value.map(suggestionKey)
}

export function createRoutes({ courses, merger, upgrades, lessons, learner, studio, folders, filing, methods, pictures, originals, projects, jobs, settings, tts, plugin, info, speechInput, exams, exporter, testPapers }) {
  return {
    'app/info': () => info(),

    'job/get': payload => jobs.get(need(payload, 'id', 'job'), { since: Math.max(0, Number(payload.since) || 0) }) ?? { status: 'missing' },
    'job/cancel': payload => jobs.cancel(need(payload, 'id', 'job')),

    'course/list': () => courses.list(),
    // All of them, lesson by lesson, for 总导图 (core/overview.js).
    'course/map': () => courses.map(),
    'course/get': payload => courses.get({ courseId: need(payload, 'courseId', 'crs') }),
    'course/start': payload => ({ job: courses.startCraft({ goal: payload.goal, materialIds: idList(payload.materialIds, 'mat'), quick: payload.quick === true, web: payload.web === true, language: typeof payload.language === 'string' ? payload.language.slice(0, 12) : undefined }) }),
    'course/proposal-apply': payload => courses.applyProposal({ courseId: need(payload, 'courseId', 'crs') }),
    'course/proposal-discard': payload => courses.discardProposal({ courseId: need(payload, 'courseId', 'crs') }),
    'course/rework-lesson': payload => ({ job: courses.reworkLesson({ courseId: need(payload, 'courseId', 'crs'), lesson: payload.lesson, unitTitle: payload.unitTitle, lectureTitle: payload.lectureTitle, mode: payload.mode === 'split' ? 'split' : 'deepen' }) }),
    'course/intake': payload => ({ job: courses.submitIntake({ courseId: need(payload, 'courseId', 'crs'), answers: payload.answers, timeline: payload.timeline, size: payload.size, weeklyMinutes: payload.weeklyMinutes, deadline: payload.deadline }) }),
    'course/revise': payload => ({ job: courses.revise({ courseId: need(payload, 'courseId', 'crs'), instruction: payload.instruction }) }),
    'course/skeleton-save': payload => courses.saveSkeleton({ courseId: need(payload, 'courseId', 'crs'), skeleton: payload.skeleton }),
    'course/skeleton-revise': payload => ({ job: courses.reviseSkeleton({ courseId: need(payload, 'courseId', 'crs'), instruction: payload.instruction }) }),
    'course/expand': payload => ({ job: courses.expand({ courseId: need(payload, 'courseId', 'crs') }) }),
    'course/bridge-lesson': payload => ({ job: courses.bridgeLesson({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), idea: typeof payload.idea === 'string' ? payload.idea : '' }) }),
    'course/add-materials': payload => ({ job: courses.addMaterials({ courseId: need(payload, 'courseId', 'crs'), materialIds: idList(payload.materialIds, 'mat'), instruction: payload.instruction }) }),
    'course/toc': payload => courses.toc.contents({ courseId: need(payload, 'courseId', 'crs') }),
    'course/toc-skip': payload => courses.toc.skip({ courseId: need(payload, 'courseId', 'crs'), sections: sectionList(payload.sections), skipped: payload.skipped === true }),
    'course/toc-lesson': payload => ({ job: courses.toc.lesson({ courseId: need(payload, 'courseId', 'crs'), ...sectionOf(payload), units: Array.isArray(payload.units) ? payload.units : undefined }) }),
    'course/toc-fill': payload => ({ job: courses.toc.fill({ courseId: need(payload, 'courseId', 'crs'), sections: payload.sections === undefined ? undefined : sectionList(payload.sections) }) }),
    'course/save-blueprint': payload => courses.saveBlueprint({ courseId: need(payload, 'courseId', 'crs'), blueprint: payload.blueprint }),
    'course/confirm': payload => ({ job: courses.confirm({ courseId: need(payload, 'courseId', 'crs') }) }),
    'course/update': payload => courses.update({ courseId: need(payload, 'courseId', 'crs'), title: payload.title, archived: payload.archived, settings: payload.settings }),
    // Several courses joined into one, put back, and tidied up by the teacher
    // (host/merge.js).
    'course/merge': payload => ({ job: merger.merge({ courseIds: courseList(payload.courseIds), title: typeof payload.title === 'string' ? payload.title : '', ...(payload.subject === undefined ? {} : filingOf(payload, ['subject'])) }) }),
    'course/split': payload => merger.split({ courseId: need(payload, 'courseId', 'crs') }),
    'course/tidy': payload => ({ job: merger.tidy({ courseId: need(payload, 'courseId', 'crs') }) }),
    // 按新目标升级 (host/upgrade.js): what a new goal demands beside what the
    // learner knows, the outline changed for it, and the course or a 进阶版 of
    // it with that outline; applied to the course itself it is any other change
    // (course/proposal-apply).
    'course/upgrade': payload => ({ job: upgrades.compare({
      courseId: need(payload, 'courseId', 'crs'),
      goal: payload.goal,
      deadline: payload.deadline,
      weeklyMinutes: payload.weeklyMinutes,
      exam: typeof payload.exam?.title === 'string' ? { title: payload.exam.title } : null,
      materialIds: idList(payload.materialIds, 'mat'),
      web: payload.web !== false,
    }) }),
    'course/upgrade-mark': payload => upgrades.mark({ courseId: need(payload, 'courseId', 'crs'), marks: pointMarks(payload.marks) }),
    'course/upgrade-answer': payload => upgrades.answer({ courseId: need(payload, 'courseId', 'crs'), questionId: questionId(payload.questionId), response: answerOf(payload.response), passed: payload.passed === true, guessed: payload.guessed === true }),
    'course/upgrade-plan': payload => ({ job: upgrades.plan({ courseId: need(payload, 'courseId', 'crs'), fit: payload.fit === true }) }),
    'course/upgrade-drop': payload => upgrades.drop({ courseId: need(payload, 'courseId', 'crs') }),
    'course/derive': payload => ({ job: upgrades.derive({ courseId: need(payload, 'courseId', 'crs'), title: typeof payload.title === 'string' ? payload.title : '', archive: payload.archive !== false }) }),
    'course/upgrade-undo': payload => courses.undoUpgrade({ courseId: need(payload, 'courseId', 'crs') }),
    'course/go-back': payload => upgrades.goBack({ courseId: need(payload, 'courseId', 'crs') }),
    'course/file': payload => filing.setCourse({ courseId: need(payload, 'courseId', 'crs'), ...filingOf(payload, ['subject']) }),
    'course/remove': payload => courses.remove({ courseId: need(payload, 'courseId', 'crs') }),
    'course/export': async payload => courses.exportPack({ courseId: need(payload, 'courseId', 'crs'), includeProgress: payload.includeProgress === true, appVersion: (await info()).version }),
    'course/import': payload => {
      if (typeof payload.json !== 'string') throw new TutorError('invalid', 'Choose a course pack file')
      return courses.importPack({ json: payload.json })
    },
    'course/card-session': payload => lessons.cardSession({ courseId: need(payload, 'courseId', 'crs') }),
    'course/card-review': payload => {
      if (!GRADES.includes(payload.grade)) throw new TutorError('invalid', 'Invalid grade')
      return lessons.reviewCard({ courseId: need(payload, 'courseId', 'crs'), unitId: optional(payload, 'unitId', 'unt'), cardId: String(payload.cardId ?? '').slice(0, 12), grade: payload.grade })
    },
    'course/card-take-back': payload => lessons.reviewCard({ courseId: need(payload, 'courseId', 'crs'), unitId: optional(payload, 'unitId', 'unt'), cardId: String(payload.cardId ?? '').slice(0, 12), undo: true }),

    'lesson/get': payload => lessons.get({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les') }),
    // Start a lesson although it builds on something never learned here (all:
    // the learner knows everything before it).
    'lesson/start-anyway': payload => lessons.startAnyway({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), all: payload.all === true }),
    'lesson/prepare': payload => lessons.prepare({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), force: payload.force === true, style: payload.style }),
    'lesson/ask': payload => ({ job: lessons.ask({ scope: scopeOf(payload), stepIndex: payload.stepIndex, question: payload.question, anchorStepId: payload.anchorStepId, page: openPage(payload), quote: selection(payload) }) }),
    'lesson/reexplain': payload => ({ job: lessons.reexplain({ scope: scopeOf(payload), stepIndex: payload.stepIndex, style: STYLES.includes(payload.style) ? payload.style : 'example', anchorStepId: payload.anchorStepId }) }),
    'lesson/challenge': payload => ({ job: lessons.challenge({ scope: scopeOf(payload), stepIndex: payload.stepIndex, anchorStepId: payload.anchorStepId, target: challengeTarget(payload), note: typeof payload.note === 'string' ? payload.note : '' }) }),
    'lesson/record': payload => lessons.record({
      courseId: need(payload, 'courseId', 'crs'),
      lessonId: optional(payload, 'lessonId', 'les'),
      item: answeredItem(payload, need(payload, 'courseId', 'crs')),
      conceptIds: (Array.isArray(payload.conceptIds) ? payload.conceptIds : []).filter(id => /^cpt_[a-z0-9]{6,40}$/u.test(String(id))).slice(0, 8),
      evidence: {
        kind: payload.evidence?.kind,
        score: payload.evidence?.score,
        confidence: payload.evidence?.confidence,
        hintsUsed: payload.evidence?.hintsUsed,
        timeMs: payload.evidence?.timeMs,
        expectedMs: payload.evidence?.expectedMs,
        errorTag: typeof payload.evidence?.errorTag === 'string' ? payload.evidence.errorTag.slice(0, 80) : undefined,
        rating: payload.evidence?.rating,
        // Whether the learner was told the answer is right.
        correct: typeof payload.evidence?.correct === 'boolean' ? payload.evidence.correct : undefined,
        partial: typeof payload.evidence?.partial === 'boolean' ? payload.evidence.partial : undefined,
        // Which question it was, so that one counts once a day toward mastery.
        question: sigOf(payload).sig,
        // Its kind: 掌握 takes one the learner answers without options.
        itemKind: QUESTION_KINDS.includes(payload.evidence?.itemKind) ? payload.evidence.itemKind : undefined,
      },
    }),
    'lesson/grade': payload => lessons.grade({ item: payload.item, response: answerOf(payload.response), ...answerPictures(payload), scope: quoteScope(payload), language: typeof payload.language === 'string' ? payload.language.slice(0, 12) : undefined, doubt: typeof payload.doubt === 'string' ? payload.doubt.slice(0, 300) : '' }),
    // An answer given by mistake (evidenceId: what recording it returned), in a
    // course or in a round of an exam's own mistakes.
    'item/take-back': payload => {
      const evidenceId = need(payload, 'evidenceId', 'evd')
      if (payload.examId !== undefined) return exams.takeBack({ examId: need(payload, 'examId', 'exm'), evidenceId })
      return lessons.takeBack({ courseId: need(payload, 'courseId', 'crs'), evidenceId, ...(payload.source === undefined ? {} : { source: itemSource(payload) }) })
    },
    'item/challenge': payload => ({ job: lessons.challengeItem({ source: itemSource(payload), response: answerOf(payload.response), ...answerPictures(payload), shown: shownGrade(payload.shown), evidenceId: optional(payload, 'evidenceId', 'evd'), note: typeof payload.note === 'string' ? payload.note : '', ...sigOf(payload) }) }),
    'item/explain': payload => ({ job: lessons.explainItem({ source: itemSource(payload), response: answerOf(payload.response), ...answerPictures(payload), shown: shownGrade(payload.shown), book: payload.book === true, newThreadId: optional(payload, 'newThreadId', 'thd'), ...sigOf(payload) }) }),
    'quote/explain': payload => ({ job: lessons.explainQuote({ quote: selection(payload), question: payload.question, scope: quoteScope(payload), page: openPage(payload), newThreadId: optional(payload, 'newThreadId', 'thd') }) }),
    'lesson/correct': payload => ({ job: lessons.correct({ scope: scopeOf(payload), stepIndex: payload.stepIndex, anchorStepId: payload.anchorStepId, item: payload.item, response: payload.response, ...answerPictures(payload), grade: payload.grade }) }),
    'lesson/position': payload => lessons.savePosition({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), stepIndex: payload.stepIndex }),
    'lesson/complete': payload => lessons.complete({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), selfRating: Number(payload.selfRating) || undefined, backTo: optional(payload, 'backTo', 'les') }),
    'lesson/handout': payload => lessons.handout({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les'), force: payload.force === true }),
    'lesson/practice': payload => lessons.practice({ courseId: need(payload, 'courseId', 'crs'), lessonId: need(payload, 'lessonId', 'les') }),
    'unit/sheet': payload => lessons.unitSheet({ courseId: need(payload, 'courseId', 'crs'), unitId: need(payload, 'unitId', 'unt'), force: payload.force === true }),
    'unit/sheet-layout': payload => lessons.saveSheetLayout({ courseId: need(payload, 'courseId', 'crs'), unitId: need(payload, 'unitId', 'unt'), layout: payload.layout }),
    'unit/quiz': payload => lessons.unitQuiz({ courseId: need(payload, 'courseId', 'crs'), unitId: need(payload, 'unitId', 'unt'), force: payload.force === true }),
    'unit/cards': payload => lessons.unitCards({ courseId: need(payload, 'courseId', 'crs'), unitId: need(payload, 'unitId', 'unt') }),
    'concept/drill': payload => lessons.conceptDrill({ courseId: need(payload, 'courseId', 'crs'), conceptId: need(payload, 'conceptId', 'cpt'), fresh: payload.fresh === true }),

    'profile/get': () => learner.getProfile(),
    'profile/save': payload => learner.saveProfile(profilePatch(payload)),
    'profile/clear': () => learner.clearProfile(),
    // An entry the tutor noted in a course (courseId), or before courses had their own.
    'profile/forget': payload => learner.forget({ courseId: optional(payload, 'courseId', 'crs') ?? null, ...profileEntry(payload) }),
    'profile/keep': payload => learner.keep(profileEntry(payload)),
    'plan/get': payload => learner.plan({ today: payload.today }),
    'plan/check': payload => learner.check({ today: payload.today, day: payload.day, item: payload.item }),
    'plan/uncheck': payload => learner.uncheck({ today: payload.today, day: String(payload.day ?? '').slice(0, 10), refId: String(payload.refId ?? '').slice(0, 80) }),
    'plan/settings': payload => learner.savePlanSettings({ weeklyMinutes: payload.weeklyMinutes, studyDays: payload.studyDays }),
    'plan/add-exam': payload => learner.addExam({ title: payload.title, day: payload.day, courseId: payload.courseId }),
    'plan/remove-exam': payload => learner.removeExam({ id: need(payload, 'id', 'exm') }),
    'plan/calendar-export': payload => learner.calendarExport({ today: payload.today, time: payload.time, weeks: payload.weeks }),
    // What an Anki deck is made of: a course's cards (of one unit with
    // unitId) and mistakes, a deck of the library, or an exam's own mistakes.
    'export/anki': payload => {
      const from = { courseId: optional(payload, 'courseId', 'crs'), unitId: optional(payload, 'unitId', 'unt'), deckId: optional(payload, 'deckId', 'dck'), examId: optional(payload, 'examId', 'exm') }
      if (!from.deckId && !from.examId) need(payload, 'courseId', 'crs')
      return exporter.anki({ ...from, cards: payload.cards !== false, missed: ['open', 'all'].includes(payload.missed) ? payload.missed : 'none' })
    },
    'review/session': payload => learner.reviewSession({ courseId: optional(payload, 'courseId', 'crs'), examId: optional(payload, 'examId', 'exm'), before: optional(payload, 'before', 'les'), ...(payload.picks === undefined ? {} : { picks: pickList(payload.picks, 200) }), mistakes: payload.mistakes === true, today: payload.today }),

    // Exam prep: an exam's requirements and paper structure, its mock
    // papers, the learner's attempt at each and its marking.
    'exam/get': payload => exams.get({ examId: need(payload, 'examId', 'exm') }),
    'exam/requirements': payload => exams.saveRequirements({
      examId: need(payload, 'examId', 'exm'),
      text: typeof payload.text === 'string' ? payload.text : '',
      pictureIds: idList(payload.pictureIds, 'pic', EXAM_LIMITS.pictures),
      materialIds: idList(payload.materialIds, 'mat'),
      sampleIds: idList(payload.sampleIds, 'mat', EXAM_LIMITS.samples),
    }),
    'exam/structure': payload => ({ job: exams.structure({ examId: need(payload, 'examId', 'exm') }) }),
    'exam/save-structure': payload => exams.saveStructure({ examId: need(payload, 'examId', 'exm'), structure: payload.structure && typeof payload.structure === 'object' ? payload.structure : {} }),
    'exam/revise': payload => ({ job: exams.revise({ examId: need(payload, 'examId', 'exm'), instruction: typeof payload.instruction === 'string' ? payload.instruction : '' }) }),
    'exam/proposal-apply': payload => exams.applyProposal({ examId: need(payload, 'examId', 'exm') }),
    'exam/proposal-discard': payload => exams.discardProposal({ examId: need(payload, 'examId', 'exm') }),
    'exam/paper': payload => ({ job: exams.createPaper({ examId: need(payload, 'examId', 'exm') }) }),
    'exam/mistake-round': payload => exams.mistakeRound({ examId: need(payload, 'examId', 'exm') }),
    'exam/mistake-answer': payload => exams.mistakeAnswer({ examId: need(payload, 'examId', 'exm'), source: itemSource(payload), response: answerOf(payload.response), ...answerPictures(payload), score: payload.score, correct: payload.correct === true, ...sigOf(payload) }),
    'exam/for-course': async payload => {
      const { exams: ahead } = await exams.forCourse({ courseId: need(payload, 'courseId', 'crs'), today: payload.today })
      const rounds = ahead.length ? (await learner.plan({ today: payload.today })).rounds : []
      return { exams: ahead.map(exam => ({ ...exam, round: rounds.find(round => round.examId === exam.id) ?? null })) }
    },
    'paper/get': payload => exams.getPaper({ examId: need(payload, 'examId', 'exm'), paperId: need(payload, 'paperId', 'ppr') }),
    'paper/save': payload => exams.saveAttempt({ examId: need(payload, 'examId', 'exm'), paperId: need(payload, 'paperId', 'ppr'), mode: payload.mode, clockMs: payload.clockMs, running: payload.running === true, answers: paperAnswers(payload.answers), timeUp: payload.timeUp === true }),
    'paper/hand-in': payload => ({ job: exams.handIn({ examId: need(payload, 'examId', 'exm'), paperId: need(payload, 'paperId', 'ppr') }) }),
    'paper/regrade': payload => ({ job: exams.regrade({ examId: need(payload, 'examId', 'exm'), paperId: need(payload, 'paperId', 'ppr'), itemId: questionId(payload.itemId), ...(payload.pictureIds === undefined ? {} : { pictureIds: answerPictures(payload).pictureIds ?? [] }) }) }),

    // 从卷子学: papers made of files of the library, read question by question,
    // and what the learner does with their questions.
    'testpaper/list': () => testPapers.list(),
    'testpaper/get': payload => testPapers.get({ paperId: paperOf(payload) }),
    'testpaper/create': payload => testPapers.create({ materialIds: idList(payload.materialIds, 'mat', TEST_PAPER.files), ranges: pageRanges(payload.ranges) }),
    'testpaper/add-files': payload => testPapers.addFiles({ paperId: paperOf(payload), materialIds: idList(payload.materialIds, 'mat', TEST_PAPER.files), ranges: pageRanges(payload.ranges) }),
    'testpaper/page': payload => testPapers.savePage({ paperId: paperOf(payload), ...drawnPage(payload) }),
    'testpaper/read': payload => ({ job: testPapers.read({ paperId: paperOf(payload), again: payload.again === true }) }),
    'testpaper/ideas': payload => ({ job: testPapers.sortQuestions({ paperId: paperOf(payload) }) }),
    'testpaper/rename': payload => testPapers.rename({ paperId: paperOf(payload), title: payload.title }),
    'testpaper/mark': payload => testPapers.mark({ paperId: paperOf(payload), marks: questionMarks(payload.marks), all: payload.all === true }),
    'testpaper/question': payload => testPapers.saveQuestion({ paperId: paperOf(payload), question: writtenQuestion(payload.question), after: optional(payload, 'after', 'qst') }),
    'testpaper/question-remove': payload => testPapers.removeQuestion(printedQuestion(payload)),
    'testpaper/answer-of': payload => ({ job: testPapers.answerOf({ ...printedQuestion(payload), again: payload.again === true }) }),
    'testpaper/course': payload => testPapers.startCourse({ paperId: paperOf(payload) }),
    'testpaper/plan-rest': payload => testPapers.planRest({ paperId: paperOf(payload) }),
    'testpaper/for-course': payload => testPapers.forCourse({ courseId: need(payload, 'courseId', 'crs') }),
    'testpaper/round': payload => testPapers.round({ paperId: paperOf(payload), run: ROUNDS.includes(payload.run) ? payload.run : 'back', questionIds: payload.questionIds === undefined ? undefined : questionList(payload.questionIds), skip: questionList(payload.skip) }),
    'testpaper/variants': payload => testPapers.variants({ ...printedQuestion(payload), fresh: payload.fresh === true }),
    // An answer a paper keeps itself: given before learning (first), or on a
    // paper without a course. The others go through lesson/record.
    'testpaper/answer': payload => testPapers.answer({ source: itemSource(payload), first: payload.run === 'first', score: Math.min(1, Math.max(0, Number(payload.score) || 0)), correct: payload.correct === true, hinted: payload.hinted === true, guessed: payload.guessed === true, skipped: payload.skipped === true }),
    'testpaper/take-back': payload => testPapers.takeBack({ source: itemSource(payload), evidenceId: need(payload, 'evidenceId', 'evd') }),
    'testpaper/remove': payload => testPapers.remove({ paperId: paperOf(payload) }),

    'material/upload': payload => ({ job: studio.upload({ name: payload.name, base64: payload.base64, ...(payload.paper === true ? { paper: true } : { folderId: folderOf(payload) }) }) }),
    'material/url': payload => ({ job: studio.addUrl({ url: payload.url, folderId: folderOf(payload), skipKnown: payload.skipKnown === true }) }),
    'material/transcript': payload => ({ job: studio.addTranscript({ id: need(payload, 'id', 'mat'), name: payload.name, base64: payload.base64, text: payload.text }) }),
    'material/list': () => studio.listMaterials(),
    'material/search': payload => studio.searchMaterials({ query: typeof payload.query === 'string' ? payload.query : '', folder: payload.folder === 'none' ? 'none' : payload.folder === undefined || payload.folder === null ? undefined : need(payload, 'folder', 'fld'), ...(payload.subject === undefined && payload.genre === undefined ? {} : filingOf(payload)) }),
    'material/get': payload => studio.getMaterial({ id: need(payload, 'id', 'mat') }),
    'material/rename': payload => studio.renameMaterial({ id: need(payload, 'id', 'mat'), title: payload.title }),
    'material/remove': payload => studio.removeMaterial({ id: need(payload, 'id', 'mat') }),
    'material/remove-many': payload => studio.removeMaterials({ ids: removeList(payload.ids) }),
    'material/usage': () => courses.materialUsage(),
    // The learner's courses, to be used as materials (core/course-material.js).
    'library/courses': () => courses.asMaterials(),
    // Parts of them, picked by their units and lessons, as materials too
    // (core/course-cut.js).
    'library/cut': payload => courses.pickParts({ picks: pickList(payload.picks) }),
    // Looking at the pages of a material (see host/originals.js): the books
    // to look in, the page a lesson names, what there is to turn to, the
    // text of a place, and the file itself, given back or deleted. base64
    // here only on hosts without the HTTP upload route.
    'material/books': payload => originals.books({ scope: pageScope(payload) }),
    'material/locate': payload => originals.locate({ scope: pageScope(payload), name: String(payload.name ?? '').slice(0, 16) }),
    'material/places': payload => originals.places({ id: need(payload, 'id', 'mat') }),
    'material/place-text': payload => originals.placeText({ id: need(payload, 'id', 'mat'), place: placeNumber(payload.place) }),
    'material/attach-original': payload => ({ job: originals.attach({ id: need(payload, 'id', 'mat'), base64: payload.base64 }) }),
    'material/drop-original': payload => originals.drop({ id: need(payload, 'id', 'mat') }),
    'material/move': payload => folders.move({ id: need(payload, 'id', 'mat'), folderId: folderOf(payload) }),
    // What the library and the courses are filed under (see host/filing.js):
    // by hand, or everything nobody has filed yet with the model.
    'material/file': payload => filing.setMaterial({ id: need(payload, 'id', 'mat'), ...filingOf(payload) }),
    'library/filing': () => filing.state(),
    'library/file-all': () => ({ job: filing.fileAll() }),
    // The learner's own methods (see host/methods.js): distilled from
    // materials, looked over, kept, and written or changed by hand.
    'method/list': () => methods.list(),
    'method/get': payload => methods.get({ id: need(payload, 'id', 'mth') }),
    'method/used': payload => methods.usedIn({ courseId: optional(payload, 'courseId', 'crs'), lessonId: optional(payload, 'lessonId', 'les'), unitId: optional(payload, 'unitId', 'unt') }),
    'method/save': payload => methods.save({ id: optional(payload, 'id', 'mth'), method: methodOf(payload.method), ...(payload.tried === undefined ? {} : { tried: triedOf(payload) }) }),
    'method/on': payload => methods.setOn({ id: need(payload, 'id', 'mth'), on: payload.on === true }),
    'method/remove': payload => methods.remove({ id: need(payload, 'id', 'mth') }),
    'method/back': payload => {
      if (!Number.isInteger(payload.n) || payload.n < 1) throw new TutorError('invalid', 'Invalid change')
      return methods.goBack({ id: need(payload, 'id', 'mth'), n: payload.n })
    },
    // source, sig: a question of a mistake book, of which the browser has only
    // the beginning.
    'method/try': async payload => {
      const id = need(payload, 'id', 'mth')
      const words = key => (typeof payload[key] === 'string' ? payload[key] : '')
      const said = { question: words('question'), answer: words('answer'), response: words('response'), board: words('board'), note: words('note'), pictureIds: idList(payload.pictureIds, 'pic', QUESTION_PICTURES) }
      return { job: methods.tryOn({ id, ...said, ...(payload.source === undefined ? {} : await lessons.mistakeWords({ source: itemSource(payload), ...sigOf(payload) })) }) }
    },
    'method/estimate': payload => methods.estimate({ materialIds: idList(payload.materialIds, 'mat', METHOD_LIMITS.materials) }),
    'method/distill': payload => ({ job: methods.distill({ materialIds: idList(payload.materialIds, 'mat', METHOD_LIMITS.materials), focus: payload.focus }) }),
    'method/found-edit': payload => methods.editFound({ key: suggestionKey(payload.key), method: methodOf(payload.method) }),
    'method/found-apply': payload => methods.apply({ keys: suggestionKeys(payload.keys) }),
    'method/found-discard': () => methods.discard(),
    'folder/list': () => folders.list(),
    'folder/create': payload => folders.create({ name: typeof payload.name === 'string' ? payload.name : '', reuse: payload.reuse === true }),
    'folder/rename': payload => folders.rename({ id: need(payload, 'id', 'fld'), name: typeof payload.name === 'string' ? payload.name : '' }),
    'folder/remove': payload => folders.remove({ id: need(payload, 'id', 'fld') }),
    'material/digest': payload => ({ job: studio.digest({ id: need(payload, 'id', 'mat') }) }),
    'studio/sheet': payload => ({ job: studio.makeSheet({ materialIds: idList(payload.materialIds, 'mat'), focus: payload.focus }) }),
    'studio/notes': payload => ({ job: studio.makeNotes({ materialIds: idList(payload.materialIds, 'mat'), focus: payload.focus }) }),
    'studio/cards': payload => ({ job: studio.makeCards({ materialIds: idList(payload.materialIds, 'mat'), focus: payload.focus }) }),
    'studio/quiz': payload => ({ job: studio.makeQuiz({ materialIds: idList(payload.materialIds, 'mat'), focus: payload.focus }) }),
    'items/list': payload => {
      if (!ITEM_KINDS[payload.kind]) throw new TutorError('invalid', 'Unknown collection')
      return studio.listItems({ kind: payload.kind })
    },
    'items/get': payload => {
      const prefix = ITEM_KINDS[payload.kind]
      if (!prefix) throw new TutorError('invalid', 'Unknown collection')
      return studio.getItem({ kind: payload.kind, id: need(payload, 'id', prefix) })
    },
    'items/remove': payload => {
      const prefix = ITEM_KINDS[payload.kind]
      if (!prefix) throw new TutorError('invalid', 'Unknown collection')
      return studio.removeItem({ kind: payload.kind, id: need(payload, 'id', prefix) })
    },
    'items/sheet-layout': payload => studio.saveStandaloneLayout({ id: need(payload, 'id', 'chs'), layout: payload.layout }),
    'items/card-review': payload => {
      if (!GRADES.includes(payload.grade)) throw new TutorError('invalid', 'Invalid grade')
      return studio.reviewDeckCard({ id: need(payload, 'id', 'dck'), cardId: String(payload.cardId ?? '').slice(0, 12), grade: payload.grade })
    },
    'items/card-take-back': payload => studio.reviewDeckCard({ id: need(payload, 'id', 'dck'), cardId: String(payload.cardId ?? '').slice(0, 12), undo: true }),
    'assist/ask': payload => ({ job: studio.assist({ mode: payload.mode, request: payload.request, materialIds: idList(payload.materialIds, 'mat'), pictureIds: idList(payload.pictureIds, 'pic', QUESTION_PICTURES), threadId: optional(payload, 'threadId', 'thd'), newThreadId: optional(payload, 'newThreadId', 'thd') }) }),
    // Pictures pasted into a question: base64 here only on hosts without the
    // HTTP upload route.
    'picture/upload': payload => {
      if (typeof payload.base64 !== 'string' || payload.base64.length > PICTURE_BASE64_MAX) throw new TutorError('image-too-large', 'Pictures must be smaller than 10 MB')
      return { job: pictures.upload({ name: typeof payload.name === 'string' ? payload.name : '', base64: payload.base64, answer: payload.answer === true }) }
    },
    'picture/discard': payload => pictures.discard(need(payload, 'id', 'pic')),
    'picture/get': payload => pictures.list(idList(payload.ids, 'pic', QUESTION_PICTURES)),
    'picture/keep': payload => ({ job: studio.keepPicture({ id: need(payload, 'id', 'pic') }) }),
    'short/make': payload => ({ job: studio.makeShort({ topic: payload.topic, url: typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim().slice(0, 2000) : undefined, newId: optional(payload, 'newId', 'sht') }) }),

    'project/get': payload => projects.get({ courseId: need(payload, 'courseId', 'crs'), projectId: need(payload, 'projectId', 'prj') }),
    'project/open': payload => projects.openWorkspace({ courseId: need(payload, 'courseId', 'crs'), projectId: need(payload, 'projectId', 'prj') }),
    'project/submit': payload => ({ job: projects.submit({ courseId: need(payload, 'courseId', 'crs'), projectId: need(payload, 'projectId', 'prj'), notes: payload.notes, includeWorkspace: payload.includeWorkspace !== false }) }),

    'tts/speak': async payload => {
      const textValue = typeof payload.text === 'string' ? payload.text.slice(0, 4000) : ''
      const result = await tts.speak({ text: textValue, provider: payload.provider })
      return { base64: result.audio.toString('base64'), mime: result.mime, cached: result.cached === true }
    },

    // Voice questions: whether DSH's Voice Input can transcribe now, and the
    // base64 route for hosts without HTTP routes.
    'speech/status': () => speechInput.status(),
    'speech/transcribe': async payload => {
      const encoded = typeof payload.base64 === 'string' ? payload.base64 : ''
      if (encoded.length > Math.ceil(MAX_SPEECH_BYTES / 3) * 4) throw new TutorError('speech-too-long', 'The recording is too long')
      const audio = Buffer.from(encoded, 'base64')
      if (!encoded || audio.toString('base64') !== encoded) throw new TutorError('speech-audio', 'The recording could not be read')
      return speechInput.transcribe({ audio: new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength) })
    },

    'settings/get': () => settings.get(),
    'settings/save': payload => settings.save(payload.settings ?? {}),
    'settings/set-key': payload => settings.setKey({ provider: payload.provider, key: payload.key }),
    'settings/clear-key': payload => settings.clearKey({ provider: payload.provider }),
    'models/list': () => settings.models(),

    'plugin/version': payload => plugin.read({ force: payload.force === true }),
    'plugin/update': () => plugin.update(),
  }
}

export const isOwner = peer => peer === undefined || peer?.principal?.kind === 'owner' || peer?.kind === 'owner'

export function createRpcHandler(routes, { logger, checkPeer = isOwner } = {}) {
  return async (endpoint, payload, signal, peer) => {
    if (!checkPeer(peer)) return failure('forbidden', 'Not allowed')
    const route = Object.hasOwn(routes, endpoint) ? routes[endpoint] : undefined
    if (!route) return failure('unknown-endpoint', 'Unknown request')
    try {
      const value = await route(payload && typeof payload === 'object' ? payload : {}, signal)
      return { ok: true, value: value ?? null }
    } catch (error) {
      if (signal?.aborted) throw error
      const known = ['TutorError', 'MaterialError', 'TtsError'].includes(error?.name)
      if (!known) logger?.warn?.('aha-tutor %s failed: %s', endpoint, error?.message)
      return failure(publicCode(error), publicMessage(error))
    }
  }
}

function failure(code, message) {
  return { ok: false, error: { code: `aha-tutor/${code}`, message, details: {} } }
}
