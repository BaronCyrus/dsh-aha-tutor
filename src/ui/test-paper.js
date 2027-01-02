// What the page of a paper to learn from, its rounds and its courses say and
// offer (host/test-papers.js, core/test-paper.js). Framework-free so it can be
// tested without a browser.

import { flattenLessons } from '../core/course-model.js'
import { isAsked, readingParts } from '../core/test-paper.js'
import { isQuestionSource } from '../core/test-paper-material.js'
import { UPLOAD_EXTENSIONS } from './folders.js'

// Up to this many pages a paper is read as soon as it is opened; a longer one
// says first how many calls that takes.
export const READ_AT_ONCE = 12

// Numbers named before the rest is counted.
const NAMED = 6

// "第 3、9 题": some questions by their numbers.
export function questionNumbers(t, questions) {
  const numbers = questions.map(question => question.number ?? question)
  const named = numbers.slice(0, NAMED).join(t('tpNumberJoin'))
  if (numbers.length > NAMED) return t('tpNumbersMore', { numbers: named, count: numbers.length })
  return t(numbers.length === 1 ? 'tpNumber' : 'tpNumbers', { numbers: named })
}

// The calls it takes to read a paper: its pages, and the ideas.
export const readingCalls = paper => (paper.files ?? []).reduce((sum, file) => sum + (file.kind === 'text' ? 1 : readingParts(file.pages).length), 0) + 1

// The colour a question's state is shown in.
export const STATE_TONES = Object.freeze({ can: 'ok', done: 'ok', learn: 'warn', wrong: 'bad', back: 'brand', hinted: 'brand', variant: 'brand', planned: 'plain', open: 'plain', listed: 'plain' })

// How a paper stands: its questions by state, those to learn among them.
export function paperStanding(questions) {
  const asked = questions.filter(isAsked)
  const by = state => asked.filter(question => question.state === state)
  const back = asked.filter(question => ['back', 'wrong', 'hinted'].includes(question.state))
  return {
    asked: asked.length,
    open: by('open'),
    can: by('can'),
    learn: by('learn'),
    planned: by('planned'),
    back,
    variant: by('variant'),
    done: by('done'),
    // In no lesson of its course.
    left: asked.filter(question => ['learn', 'open'].includes(question.state)),
    // Everything the learner does not say they can do.
    todo: asked.filter(question => question.state !== 'can'),
  }
}

// What the page offers next:
// 'which'   nothing is said yet about which questions are to be learned;
// 'more'    of some it is, of others not;
// 'nothing' the learner can do all of them;
// 'course'  there is something to learn, and no course for it yet;
// 'draft'   a course is being made for it;
// 'finished' every question to learn is done;
// 'learn'   otherwise: go back to questions, do variants, or go on with lessons.
export function nextFor(questions, course) {
  const standing = paperStanding(questions)
  const learning = course?.status === 'ready'
  if (!learning && standing.open.length) return { kind: standing.open.length === standing.asked ? 'which' : 'more', ...standing }
  if (!standing.todo.length) return { kind: 'nothing', ...standing }
  if (standing.todo.every(question => question.state === 'done')) return { kind: 'finished', ...standing }
  if (!course) return { kind: 'course', ...standing }
  return { kind: learning ? 'learn' : 'draft', ...standing }
}

// The questions in the order of the paper, under the headings of its sections:
// [{ section, questions }].
export function bySection(paper) {
  const titled = new Map((paper.sections ?? []).map(section => [section.id, section]))
  const groups = []
  for (const question of paper.questions ?? []) {
    const section = titled.get(question.section) ?? null
    if (!groups.length || groups.at(-1).section !== section) groups.push({ section, questions: [] })
    groups.at(-1).questions.push(question)
  }
  return groups
}

// The ideas with the questions on each, those to learn first; and the questions
// nobody has named an idea of.
export function byIdea(paper) {
  const rows = (paper.ideas ?? []).map(idea => ({ idea, questions: paper.questions.filter(question => question.ideas?.includes(idea.id)) })).filter(({ questions }) => questions.length)
  const open = ({ questions }) => questions.some(question => !['can', 'done'].includes(question.state))
  return {
    rows: [...rows.filter(open), ...rows.filter(row => !open(row))],
    left: paper.questions.filter(question => isAsked(question) && !question.ideas?.length),
  }
}

// How many ideas the questions to learn are on.
export const ideasToLearn = questions => new Set(questions.flatMap(question => question.ideas ?? [])).size

// What the reading may have got wrong, a sentence each.
export function gapLines(t, gaps) {
  if (!gaps) return []
  return [
    gaps.pages.length ? t('tpGap_pages', { pages: gaps.pages.join(t('tpNumberJoin')) }) : '',
    gaps.missing.length ? t('tpGap_missing', { questions: questionNumbers(t, gaps.missing) }) : '',
    gaps.cut.length ? t('tpGap_cut', { questions: questionNumbers(t, gaps.cut) }) : '',
    gaps.count ? t('tpGap_count', gaps.count) : '',
    gaps.points && !gaps.missing.length && !gaps.count ? t('tpGap_points', gaps.points) : '',
  ].filter(Boolean)
}

// How far a paper is, for a list of them, from how many of its questions are in
// each state: what there is, a few words each.
export function standingWords(t, states) {
  const sum = (...names) => names.reduce((count, name) => count + (states?.[name] ?? 0), 0)
  return [['tpCount_done', sum('done')], ['tpCount_back', sum('back', 'wrong', 'hinted')], ['tpCount_variant', sum('variant')], ['tpCount_planned', sum('planned')], ['tpCount_learn', sum('learn')], ['tpCount_can', sum('can')], ['tpCount_open', sum('open')]]
    .filter(([, count]) => count)
    .map(([key, count]) => t(key, { count }))
}

// What an outline, as it is being edited, does with the questions of a paper the
// course is for: how many there are to learn, and those in none of its lessons.
// paper: a row of testpaper/for-course.
export function outlineCheck(paper, units, materialId) {
  const bound = new Set((units ?? []).flatMap(unit => unit.lectures ?? []).flatMap(lecture => lecture.lessons ?? []).flatMap(lesson => lesson.sources ?? []).filter(source => source.materialId === materialId).map(source => source.key))
  const wanted = paper.questions.filter(question => !['can', 'listed'].includes(question.state))
  return { wanted, left: wanted.filter(question => !bound.has(question.id) && question.state !== 'done') }
}

// The questions a change to an outline gives lessons, by lesson: [{ lesson,
// questions }], questions being its sources that are questions of a paper.
export function questionsGained(before, after) {
  const had = new Map(flattenLessons(before).map(({ lesson }) => [lesson.id, new Set((lesson.sources ?? []).filter(isQuestionSource).map(source => source.key))]))
  return flattenLessons(after)
    .map(({ lesson }) => ({ lesson, questions: (lesson.sources ?? []).filter(source => isQuestionSource(source) && !had.get(lesson.id)?.has(source.key)) }))
    .filter(({ questions }) => questions.length)
}

// How a round of going back to questions went, a line each: 'variant' (right:
// a variant is next), 'hinted', 'wrong' or nothing for one that was skipped.
export function backOutcomes(items, results) {
  return items.map((item, index) => {
    const result = results.find(entry => entry.index === index && !entry.takenBack && !entry.unscored)
    if (!result) return null
    return { id: item.context.source.questionId, number: item.context.number, outcome: !result.correct ? 'wrong' : result.hintsUsed || result.confidence === 'guess' ? 'hinted' : 'variant' }
  }).filter(Boolean)
}

// The files of a paper the learner is asked about, which of their pages it is
// on: a long one may hold more than this paper. materials: as the library lists
// them.
export const pagesIn = materials => materials.reduce((sum, material) => sum + (material.kind === 'image' ? 1 : material.pages ?? 0), 0)
export const longFiles = materials => (pagesIn(materials) > READ_AT_ONCE ? materials.filter(material => material.pages > 1) : [])

// A text whose lines stay lines: Markdown runs them together. The rows of a table
// are its own, and stand apart from the words before them.
const isRow = line => /^\s*\|/u.test(line)
export function keepLines(text) {
  const lines = String(text ?? '').split('\n')
  return lines.map((line, index) => {
    const next = lines[index + 1]
    if (!line.trim() || !next?.trim() || (isRow(line) && isRow(next))) return line
    return isRow(line) || isRow(next) ? `${line}\n` : `${line.trimEnd()}  `
  }).join('\n')
}

// Gaps to fill in (____), when there are several: Markdown takes two of them for
// the ends of something bold, so they are drawn with another sign. Formulas, code
// and a line across the page are left alone.
const GAP = /(?<![\\_])_{3,}/gu
export function showGaps(text) {
  const value = String(text ?? '')
  const parts = value.split(/(\$\$?[^$]*\$\$?|`[^`]*`|^[ \t]*_{3,}[ \t]*$)/mu)
  const gaps = parts.reduce((count, part, index) => count + (index % 2 ? 0 : part.match(GAP)?.length ?? 0), 0)
  return gaps < 2 ? value : parts.map((part, index) => (index % 2 ? part : part.replace(GAP, run => '＿'.repeat(Math.min(8, Math.ceil(run.length / 2) + 1))))).join('')
}

// Photos dropped together come in any order: by name, as the camera counted.
export const inPageOrder = files => [...files].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))

// The files among these a paper can be read from; what a computer leaves in
// folders is none.
export const paperFiles = files => files.filter(file => !/^(?:\.|~\$)/u.test(file.name) && UPLOAD_EXTENSIONS.includes(/\.([^.]+)$/u.exec(file.name)?.[1]?.toLowerCase()))
