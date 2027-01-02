// A paper the learner wants to be able to do (卷子): a real exam or a test,
// read question by question (host/test-papers.js), with the ideas its
// questions are on, which of them the learner has to learn, and how far each
// question is. It can be a material of a course like any other
// (test-paper-material.js), its questions being the contents lessons are
// planned from. Not to be confused with the mock papers the app writes itself
// (exam.js). Pure functions over plain data.

import { fixCjkRadicals } from './cjk.js'
import { normalizeItem, text } from './course-model.js'
import { longText } from './exam.js'
import { newId } from './ids.js'
import { responseText } from './item-fix.js'

export const TEST_PAPER = Object.freeze({
  files: 12,
  pages: 40,
  questions: 120,
  groups: 30,
  sections: 20,
  ideas: 60,
  // Ideas one question is on.
  ideasEach: 3,
  prompt: 4000,
  stem: 6000,
  options: 8,
  option: 600,
  answer: 3000,
  explanation: 3000,
  // Questions in one round of doing them.
  round: 6,
  // Questions worked out in one call.
  keysAtOnce: 3,
  variants: 3,
  // Answers kept per question.
  tries: 30,
})

// What a question asks for. The last three are listed and never asked: an
// essay needs a marker it can trust, listening its recording.
export const QUESTION_KINDS = Object.freeze(['choice', 'multi', 'blank', 'number', 'short', 'work', 'essay', 'listening', 'other'])
const UNASKED = Object.freeze(['essay', 'listening', 'other'])
export const isAsked = question => !UNASKED.includes(question?.kind)

// ── reading ─────────────────────────────────────────────────────────────────

// The pages read in one call, two at a time. What runs over onto the pages of
// the next one is written there, and put together again (joinReading).
export function readingParts(count, { together = 2 } = {}) {
  return Array.from({ length: Math.ceil(count / together) }, (_, part) => Array.from({ length: Math.min(together, count - part * together) }, (__, index) => part * together + index + 1))
}

// Brackets a model escaped inside a formula ("$f(x)\\(a>0)$"), which KaTeX
// cannot draw.
const mended = value => String(value ?? '').replace(/\$[^$\n]+\$/gu, formula => formula.replace(/\\([()])/gu, ' $1'))
const words = (value, max) => longText(mended(value), max)
const strings = (value, most, max) => (Array.isArray(value) ? value : []).map(entry => words(typeof entry === 'string' || typeof entry === 'number' ? entry : entry?.text, max)).filter(Boolean).slice(0, most)

// "7", "７．", "第7题", "(7)", "Question 7": the number alone.
export function questionNumber(value) {
  const said = String(value ?? '').normalize('NFKC').trim()
  const digits = /\d{1,3}(?:\s*[-.]\s*\d{1,2})?/u.exec(said)?.[0]
  return digits ? digits.replace(/\s+/gu, '') : text(said.replace(/^第\s*|\s*题$|[.、:：()]/gu, ''), 8)
}

const KIND_WORDS = [
  ['listening', /listen|听力/iu],
  ['essay', /essay|composition|writing|作文|写作/iu],
  ['multi', /multi|select.?all|多选|不定项/iu],
  ['choice', /choice|judge|true.?false|单选|选择|判断/iu],
  ['number', /^num/iu],
  ['blank', /blank|fill|填空/iu],
  ['work', /work|solve|proof|calculation|解答|计算|证明|实验/iu],
  ['short', /short|answer|explain|简答|问答|论述|材料/iu],
]
const MANY = /多选|不定项|选出所有|多项符合|有多项|select all|all that apply|more than one/iu

function kindOf(raw, { options, section }) {
  const named = String(raw?.kind ?? '').trim().toLowerCase()
  const known = QUESTION_KINDS.includes(named) ? named : KIND_WORDS.find(([, pattern]) => pattern.test(named))?.[0]
  if (known === 'listening' || known === 'essay') return known
  // With options it is picked from them, whatever it was called.
  if (options.length >= 2) return known === 'multi' || MANY.test(`${section} ${raw?.text ?? ''}`) ? 'multi' : 'choice'
  if (known && known !== 'choice' && known !== 'multi') return known
  return KIND_WORDS.slice(5).find(([, pattern]) => pattern.test(section))?.[0] ?? 'short'
}

// Options lettered by the model ("A. …") lose their letters: the card shows
// its own, which are the paper's.
function bareOptions(options) {
  const marks = options.map((option, index) => new RegExp(`^[(（]?${String.fromCharCode(97 + index)}[)）.．、:：]\\s*(?=\\S)`, 'iu').exec(option))
  return options.length && marks.every(Boolean) ? options.map((option, index) => option.slice(marks[index][0].length)) : options
}

const points = value => {
  const number = Math.round(Number(/\d+(?:\.\d+)?/u.exec(String(value ?? ''))?.[0]) * 2) / 2
  return number > 0 && number <= 200 ? number : null
}

// Where on its page a question was said to be: shares of its height.
function spanOf(raw) {
  const [top, bottom] = [raw?.top, raw?.bottom].map(value => Number(value) / 100)
  return top >= 0 && bottom > top && bottom <= 1.02 ? { top, bottom: Math.min(1, bottom) } : null
}

// "（8 分）" in front of a question, whose points are kept apart.
const WORTH = /^\s*[（(]\s*(?:本(?:小)?题(?:满分)?\s*)?\d+(?:\.\d+)?\s*分\s*[)）]\s*/u

// What one call read, a line after another ({ paper }, { section }, { group },
// { q }, { more }, { a }), from `pages`: { said, rows }, each row a section, a
// passage, a question, an answer of the paper's own key or the rest of what
// began on the page before, in the order they are printed.
export function readLines(lines, pages) {
  const said = {}
  const rows = []
  const pageOf = raw => {
    const page = Math.round(Number(raw?.page))
    return pages.includes(page) ? page : pages[0]
  }
  let section = ''
  for (const line of lines ?? []) {
    if (!line || typeof line !== 'object') continue
    if (line.paper && typeof line.paper === 'object') {
      for (const [key, max] of [['title', 120], ['subject', 40]]) if (text(line.paper[key], max)) said[key] = text(line.paper[key], max)
      for (const key of ['questions', 'points', 'minutes']) if (Number(line.paper[key]) > 0) said[key] = Math.round(Number(line.paper[key]) * 2) / 2
      continue
    }
    if (line.a !== undefined) {
      const answer = words(Array.isArray(line.answer) ? line.answer.join(', ') : line.answer, TEST_PAPER.answer)
      const why = words(line.why, TEST_PAPER.explanation)
      if (answer || why) rows.push({ a: questionNumber(line.a), answer, why })
      continue
    }
    if (line.section !== undefined && line.q === undefined && line.group === undefined) {
      section = text(line.section, 80)
      if (section) rows.push({ section, note: text(line.note, 300), page: pageOf(line) })
      continue
    }
    const figure = text(mended(typeof line.figure === 'string' ? line.figure : ''), 600)
    const where = { page: pageOf(line), ...(spanOf(line) ? { span: spanOf(line) } : {}), ...(figure || line.figure === true ? { figure: true, ...(figure ? { about: figure } : {}) } : {}) }
    if (line.more !== undefined && line.q === undefined) {
      // Only what stands first can go on from the page before.
      const more = words(line.more, TEST_PAPER.prompt)
      const options = bareOptions(strings(line.options, TEST_PAPER.options, TEST_PAPER.option))
      if (!rows.length && (more || options.length)) rows.push({ more, options, ...where })
      continue
    }
    if (line.group !== undefined) {
      const stem = words(line.group, TEST_PAPER.stem)
      if (stem) rows.push({ group: stem, for: numbersIn(line.for), ...where })
      continue
    }
    if (line.q === undefined) continue
    const options = bareOptions(strings(line.options, TEST_PAPER.options, TEST_PAPER.option))
    const worth = points(line.points)
    const prompt = words(worth ? String(line.text ?? '').replace(WORTH, '') : line.text, TEST_PAPER.prompt)
    if (!prompt && !options.length) continue
    rows.push({ q: questionNumber(line.q), kind: kindOf(line, { options, section }), prompt, options, ...(worth ? { points: worth } : {}), ...(line.cut === true ? { cut: true } : {}), ...where })
  }
  return { said, rows }
}

// "12-14", "12、13", ["12","13"]: the numbers named.
function numbersIn(value) {
  const list = (Array.isArray(value) ? value : String(value ?? '').split(/[,，、;；\s]+/u)).map(entry => String(entry).normalize('NFKC').trim()).filter(Boolean)
  return list.flatMap(entry => {
    const range = /^(\d{1,3})\s*[-–—~～至到]\s*(\d{1,3})$/u.exec(entry)
    if (!range) return /\d/u.test(entry) ? [questionNumber(entry)] : []
    const [from, to] = [Number(range[1]), Number(range[2])]
    return to >= from && to - from < 40 ? Array.from({ length: to - from + 1 }, (_, index) => String(from + index)) : []
  }).slice(0, 40)
}

const letters = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

// How alike two texts are, from 0 to 1, by the pairs of letters they share. Two
// readings of one question are seldom the same to the letter: a formula can be
// written in several ways.
function likeness(one, other) {
  const [a, b] = [one, other].map(value => letters(String(value ?? '').replace(/\\[a-z]+/giu, ' ')).slice(0, 600))
  if (a === b) return 1
  const pairs = new Map()
  for (let at = 0; at + 1 < a.length; at += 1) pairs.set(a.slice(at, at + 2), (pairs.get(a.slice(at, at + 2)) ?? 0) + 1)
  let shared = 0
  for (let at = 0; at + 1 < b.length; at += 1) {
    const left = pairs.get(b.slice(at, at + 2)) ?? 0
    if (left) { shared += 1; pairs.set(b.slice(at, at + 2), left - 1) }
  }
  return a.length + b.length > 2 ? (2 * shared) / (a.length + b.length - 2) : 0
}

// Text that goes on from the page before: in the same line when a sentence was
// cut, else in one of its own.
const goOn = (before, rest) => (!before || !rest ? before || rest : `${before}${/[。．.！？!?；;：:]\s*$/u.test(before) || /^\s*[（(]\s*\d/u.test(rest) ? '\n' : ''}${rest}`)

// The parts read one after the other (null for one nobody could read), put
// together as a paper: its sections, the passages questions share, the
// questions in order, and the paper's own key by question. A question two parts
// give is the same one: it has the same number and begins alike.
export function joinReading(parts) {
  const said = {}
  const sections = []
  const groups = []
  const questions = []
  const answers = []
  let section = null
  let group = null
  // What was written last, which the next part may go on with.
  let last = null
  for (const part of parts) {
    if (!part) last = null
    for (const [key, value] of Object.entries(part?.said ?? {})) said[key] ??= value
    for (const row of part?.rows ?? []) {
      if (row.more !== undefined) {
        if (last) goesOn(last, row)
        continue
      }
      if (row.a !== undefined) {
        last = { number: row.a, answer: row.answer, why: row.why }
        answers.push(last)
        continue
      }
      if (row.section) {
        group = null
        const same = sections.at(-1)
        if (same && letters(same.title) === letters(row.section)) continue
        if (sections.length >= TEST_PAPER.sections) continue
        section = { id: `s${sections.length + 1}`, title: row.section, ...(row.note ? { note: row.note } : {}) }
        sections.push(section)
        continue
      }
      if (row.group) {
        if (groups.length >= TEST_PAPER.groups) continue
        const { group: stem, for: wanted, ...where } = row
        group = { id: `g${groups.length + 1}`, stem, wanted, ...where }
        groups.push(group)
        last = group
        continue
      }
      const { q: number, ...rest } = row
      if (questions.length >= TEST_PAPER.questions || questions.slice(-12).some(old => old.number === number && letters(old.prompt).slice(0, 24) === letters(rest.prompt).slice(0, 24))) continue
      // A passage is for the questions it names, or else the ones behind it.
      const shared = groups.findLast(entry => entry.wanted.includes(number)) ?? (group && !group.wanted.length ? group : null)
      last = { id: newId('qst'), number, ...(section ? { section: section.id } : {}), ...(shared ? { group: shared.id } : {}), ...rest }
      questions.push(last)
    }
  }
  const used = new Set(questions.map(question => question.group))
  return {
    said,
    sections: sections.filter(entry => questions.some(question => question.section === entry.id)),
    groups: groups.filter(entry => used.has(entry.id)).map(({ wanted, ...entry }) => entry),
    questions,
    printed: printedKey(questions, answers),
  }
}

// What was cut at the foot of a page goes on with what the next page begins
// with: a question, a passage, or an answer of the key.
function goesOn(entry, { more, options, page, span, figure, about }) {
  if (entry.stem !== undefined) entry.stem = goOn(entry.stem, more)
  else if (entry.why !== undefined || entry.answer !== undefined) {
    if (entry.why) entry.why = goOn(entry.why, more)
    else entry.answer = goOn(entry.answer, more)
    return
  } else {
    entry.prompt = goOn(entry.prompt, more)
    entry.options = [...entry.options, ...options].slice(0, TEST_PAPER.options)
    if (entry.options.length >= 2 && !['choice', 'multi'].includes(entry.kind)) entry.kind = 'choice'
    delete entry.cut
  }
  entry.also = [...(entry.also ?? []), { page, ...(span ? { span } : {}) }]
  if (figure) entry.figure = true
  if (about) entry.about = [entry.about, about].filter(Boolean).join(' ')
}

// Runs of numbers that go up: a paper may begin again at 1 in each section.
function runs(rows) {
  const out = []
  for (const row of rows) {
    const number = Number.parseFloat(row.number)
    const last = Number.parseFloat(out.at(-1)?.at(-1)?.number)
    if (!out.length || (Number.isFinite(number) && Number.isFinite(last) && number <= last && row.number !== out.at(-1).at(-1).number)) out.push([])
    out.at(-1).push(row)
  }
  return out
}

// The paper's own answers, by question id.
function printedKey(questions, answers) {
  const [asked, given] = [runs(questions), runs(answers)]
  const key = {}
  const put = (pool, row) => {
    const question = pool.find(entry => entry.number === row.number && (!key[entry.id] || (!key[entry.id].why && row.why && !row.answer)))
    if (question) key[question.id] = { answer: row.answer || key[question.id]?.answer || '', ...(row.why ? { why: row.why } : {}) }
  }
  if (asked.length === given.length) given.forEach((run, index) => run.forEach(row => put(asked[index], row)))
  else answers.forEach(row => put(questions, row))
  return key
}

// What the reading may have missed, found without a model: numbers left out
// between those that were read, how many questions and points the paper says it
// has, questions cut off, and pages nobody could read.
export function readingGaps(paper) {
  const missing = runs(paper.questions ?? []).flatMap(run => {
    const numbers = run.map(question => question.number).filter(number => /^\d+$/u.test(number)).map(Number)
    if (!numbers.length) return []
    const has = new Set(numbers)
    // One that starts high up (an answer sheet's second page) says nothing of
    // what comes before it.
    const from = numbers[0] <= 3 ? 1 : numbers[0]
    return Array.from({ length: Math.max(0, numbers.at(-1) - from + 1) }, (_, index) => String(from + index)).filter(number => !has.has(Number(number)))
  })
  const total = (paper.questions ?? []).reduce((sum, question) => sum + (question.points ?? 0), 0)
  const whole = (paper.questions ?? []).length > 0 && paper.questions.every(question => question.points)
  const { said = {} } = paper
  return {
    missing: missing.slice(0, 40),
    ...(said.questions && said.questions !== paper.questions.length ? { count: { said: said.questions, read: paper.questions.length } } : {}),
    ...(said.points && whole && said.points !== total ? { points: { said: said.points, read: total } } : {}),
    cut: (paper.questions ?? []).filter(question => question.cut).map(question => question.number),
    pages: paper.unread ?? [],
  }
}

export const hasGaps = gaps => Boolean(gaps.missing.length || gaps.count || gaps.points || gaps.cut.length || gaps.pages.length)

// ── a question ──────────────────────────────────────────────────────────────

export const groupOf = (paper, question) => (question.group ? paper.groups?.find(group => group.id === question.group) ?? null : null)
const sectionOf = (paper, question) => (question.section ? paper.sections?.find(section => section.id === question.section) ?? null : null)

// A question in words, with its passage and its options, as it is printed.
export function questionText(paper, question, { stem = true, maxStem = TEST_PAPER.stem } = {}) {
  const passage = stem ? groupOf(paper, question)?.stem ?? '' : ''
  return [
    passage.length > maxStem ? `${passage.slice(0, maxStem)}…` : passage,
    question.prompt,
    ...(question.options ?? []).map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`),
  ].filter(Boolean).join('\n')
}

// A question as the learner writes or mends it ({ number, kind, prompt,
// options, points, answer }), checked; null when it asks nothing.
export function cleanQuestion(raw, before = null) {
  const prompt = longText(raw?.prompt, TEST_PAPER.prompt)
  const options = bareOptions(strings(raw?.options, TEST_PAPER.options, TEST_PAPER.option))
  const number = questionNumber(raw?.number ?? before?.number)
  if ((!prompt && options.length < 2 && !before?.group) || !number) return null
  const kind = kindOf({ kind: raw?.kind ?? before?.kind, text: prompt }, { options, section: '' })
  const { cut, points: _points, ...kept } = before ?? { id: newId('qst') }
  return { ...kept, number, kind, prompt, options, ...(points(raw?.points) ? { points: points(raw.points) } : {}), edited: true }
}

// Whether a mended question asks something else, so that its worked-out key
// is none of its own any more.
export const asksElse = (before, after) => before.kind !== after.kind || letters(before.prompt) !== letters(after.prompt) || letters((before.options ?? []).join('|')) !== letters((after.options ?? []).join('|'))

// ── ideas ───────────────────────────────────────────────────────────────────

// An idea by its name, whatever case, spaces and marks it is written with.
export const ideaKey = name => letters(name)
const sameName = (a, b) => ideaKey(a) === ideaKey(b)

// The ideas the questions are on, as the model named them ({ ideas: [{ name,
// module, questions: [1-based places] }], asks: [{ q, task }] }): { ideas, of,
// asks }, of being the ideas of each question by its id, and asks what it has one
// do, in a sentence without the question's own numbers and words. Questions
// nobody named an idea for are in `left`. known: the ideas the paper has already,
// which keep their ids.
export function readIdeas(raw, questions, known = []) {
  const ideas = [...known]
  const of = Object.fromEntries(questions.map(question => [question.id, []]))
  for (const entry of Array.isArray(raw?.ideas) ? raw.ideas : []) {
    const name = text(entry?.name, 60)
    const places = [...new Set((Array.isArray(entry?.questions) ? entry.questions : []).map(value => Number(/\d+/u.exec(String(value))?.[0]) - 1))].filter(index => questions[index] && of[questions[index].id].length < TEST_PAPER.ideasEach)
    if (!name || !places.length) continue
    let idea = ideas.find(entry => sameName(entry.name, name))
    if (!idea) {
      if (ideas.length >= TEST_PAPER.ideas) continue
      const last = ideas.reduce((most, entry) => Math.max(most, Number(entry.id.slice(1)) || 0), 0)
      idea = { id: `k${last + 1}`, name, ...(text(entry.module, 40) ? { module: text(entry.module, 40) } : {}) }
      ideas.push(idea)
    }
    for (const index of places) if (!of[questions[index].id].includes(idea.id)) of[questions[index].id].push(idea.id)
  }
  const asks = {}
  for (const entry of Array.isArray(raw?.asks) ? raw.asks : []) {
    const question = questions[Number(/\d+/u.exec(String(entry?.q))?.[0]) - 1]
    const task = text(entry?.task, 160)
    if (question && task) asks[question.id] = task
  }
  return { ideas, of, asks, left: questions.filter(question => isAsked(question) && !of[question.id].length) }
}

export const ideasOf = (paper, question) => (question.ideas ?? []).map(id => paper.ideas?.find(idea => idea.id === id)).filter(Boolean)

// ── keys ────────────────────────────────────────────────────────────────────

const OPEN = Object.freeze(['short', 'work'])
// What a question may turn out to ask for once it is worked out: a blank whose
// answer is a formula that can be written in many ways is marked by the model.
const TURNS = Object.freeze({ blank: ['blank', 'number', 'short'], number: ['number', 'blank', 'short'], short: ['short', 'work', 'number', 'blank'], work: ['work', 'short'], choice: ['choice', 'multi'], multi: ['multi', 'choice'] })

// The key of a question as the model worked it out (or explained the printed
// one): { kind, answer, explanation, hints, … }, null when it is none.
export function readKey(raw, question) {
  const named = String(raw?.kind ?? '').trim().toLowerCase()
  const kind = TURNS[question.kind]?.includes(named) ? named : question.kind
  const item = normalizeItem({ ...raw, id: undefined, kind, prompt: question.prompt || `(${question.number})`, options: question.options, svg: undefined, plot: undefined }, 0, [], { maxOptions: TEST_PAPER.options })
  if (!item || (OPEN.includes(item.kind) && !item.answer)) return null
  return {
    kind: item.kind,
    answer: item.answer,
    explanation: longText(raw?.explanation, TEST_PAPER.explanation),
    hints: item.hints,
    difficulty: item.difficulty,
    ...(item.rubric?.length ? { rubric: item.rubric } : {}),
    ...(item.tolerance !== undefined ? { tolerance: item.tolerance } : {}),
    ...(item.unit ? { unit: item.unit } : {}),
  }
}

// The printed answer to a question picked from options, or a number, as a key
// of its own, for when nobody can explain it: null when it takes reading.
export function printedAlone(question, printed) {
  const answer = String(printed?.answer ?? '').normalize('NFKC').trim()
  if (!answer || !['choice', 'multi', 'number'].includes(question.kind)) return null
  const picked = question.kind === 'number' ? answer : [...answer.toUpperCase().matchAll(/[A-H]/gu)].map(([letter]) => letter)
  if (question.kind !== 'number' && (!picked.length || /[^A-H\s,、.;和与]/iu.test(answer))) return null
  return readKey({ answer: picked, explanation: printed.why ?? '' }, question)
}

// How much taller than wide a page is whose size nobody kept.
const A4 = 1.414

// Where the figures of a question and of its passage are on the paper, as they
// are shown with it: { paperId, areas, about }, `tall` being the shape of the
// page an area is on. null without one.
export function scanOf(paper, question) {
  const entries = [groupOf(paper, question), question].filter(entry => entry?.figure)
  const tall = page => { const { width, height } = paper.pages?.find(({ n }) => n === page) ?? {}; return width && height ? Math.round((height / width) * 1000) / 1000 : A4 }
  const areas = entries.flatMap(areasOf).map(area => ({ ...area, tall: tall(area.page) }))
  return areas.length ? { paperId: paper.id, areas, about: entries.map(entry => entry.about).filter(Boolean).join(' ') } : null
}

// A question with its key as the question card asks it: with the passage it is
// on, in the order it was printed, and `scan`, where its figure is on the paper
// (`tall`: the shape of that page). null while it has no key.
export function askedQuestion(paper, question, { conceptIds = [] } = {}) {
  const key = paper.keys?.[question.id]
  if (!key || !isAsked(question)) return null
  const group = groupOf(paper, question)
  const { from, printed, differs, at, kind, ...rest } = key
  const scan = scanOf(paper, question)
  return {
    id: question.id,
    kind,
    prompt: [group?.stem, question.prompt || (question.number ? `(${question.number})` : '')].filter(Boolean).join('\n\n'),
    ...(question.options?.length ? { options: question.options.map((option, index) => ({ id: String.fromCharCode(97 + index), text: option })) } : {}),
    ...rest,
    conceptIds,
    ...(scan ? { scan } : {}),
    // Whose answer it is: the paper's own, or one the teacher worked out.
    key: { from, ...(differs ? { differs } : {}) },
  }
}

// A question fixed by a check (fix(item) as it is asked), taken apart again
// into what the paper keeps of it and its key.
export function takeFix(paper, question, item) {
  const stem = groupOf(paper, question)?.stem ?? ''
  // A passage that came back changed is no part of the fix.
  const own = !stem ? item.prompt : item.prompt.startsWith(stem) ? item.prompt.slice(stem.length).trim() : question.prompt
  const key = paper.keys[question.id]
  const next = { ...question, prompt: question.prompt ? own : question.prompt, ...(item.options ? { options: item.options.map(option => option.text) } : {}) }
  return {
    // One that reads otherwise now is known by its place from here on, like one
    // the learner mended (keepKnown).
    question: asksElse(question, next) ? { ...next, edited: true } : next,
    key: {
      ...key,
      kind: item.kind,
      answer: item.answer,
      explanation: item.explanation ?? '',
      hints: item.hints ?? [],
      ...(item.rubric ? { rubric: item.rubric } : {}),
      ...(item.tolerance !== undefined ? { tolerance: item.tolerance } : {}),
      ...(item.unit !== undefined ? { unit: item.unit } : {}),
      ...(item.fixed ? { fixed: item.fixed } : {}),
      // A fixed answer is the teacher's, even where the paper gave one.
      ...(JSON.stringify(item.answer) === JSON.stringify(key?.answer) ? {} : { from: 'teacher' }),
    },
  }
}

// The key in words, for a page that shows it.
export function keyText(question, key) {
  if (!key) return ''
  const item = { kind: key.kind, options: (question.options ?? []).map((option, index) => ({ id: String.fromCharCode(97 + index), text: option })), unit: key.unit }
  if (key.kind === 'blank') return [key.answer].flat().join(' / ')
  return responseText(item, key.answer)
}

// ── what would give it away ─────────────────────────────────────────────────

// A formula without the ways it can be written, the name of what it defines and
// where its letters are from: "f(x)=\\left(x^{2}-3\\right)\\mathrm{e}^{x}\\ (x\\in\\mathbf{R})" is (x^2-3)e^x.
const bareFormula = formula => formula.normalize('NFKC')
  .replace(/\\(?:left|right|displaystyle|quad|qquad|math[a-z]+|text|operatorname)(?![a-z])|\\[,;:! ]/giu, '')
  .replace(/\\[dt]frac/gu, '\\frac')
  .replace(/[\s{}\\]/gu, '')
  .replace(/\([a-zA-Z]+(?:in|[<>≤≥≠]|neq?|geq?|leq?)[^()]*\)$/u, '')
  .replace(/^(?:[a-zA-Z]\([a-z]\)|[yA-Z])=/u, '')
// One with numbers of its own. A general form, such as y=kx+b or the equation of
// any ellipse, is in every text on its subject.
const ownNumbers = formula => bareFormula(formula).length >= 8 && /\d/u.test(formula.replace(/[\^_]\s*(?:\{[^{}]*\}|\w)/gu, '').replace(/=\s*[01]\s*$/u, ''))
const formulasIn = value => [...String(value ?? '').matchAll(/\$\$?([^$]+)\$\$?/gu)].map(([, formula]) => formula)

// Whether a text works with the very formula a question is about: whoever wrote
// it was never shown the question, and hit on the same well-known example. Of a
// question with a figure, or without such a formula, nobody can tell.
export function givesAway(value, question) {
  if (question?.figure) return false
  const [own] = formulasIn(question?.prompt).filter(ownNumbers).map(bareFormula).sort((a, b) => b.length - a.length)
  return Boolean(own) && formulasIn(value).some(formula => bareFormula(formula) === own)
}

// ── where it is printed ─────────────────────────────────────────────────────

const WHOLE = Object.freeze({ left: 0, top: 0, right: 1, bottom: 1 })
// Room left around a stretch of a page that was only estimated.
const LOOSE = 0.03

// The stretches of the paper a question (or a passage) is printed on: those
// its text was found on, else about where the reading said, else its page.
export function areasOf(entry) {
  if (entry.areas?.length) return entry.areas
  if (!entry.page) return []
  return [entry, ...(entry.also ?? [])].map(({ page, span }) => (span ? { page, left: 0, top: Math.max(0, span.top - LOOSE), right: 1, bottom: Math.min(1, span.bottom + LOOSE) } : { page, ...WHOLE }))
}

// A page's text as it lies on it: [{ text, left, top, right, bottom }] in
// shares of the page, as the browser sends it.
export function cleanPageLines(value, most = 600) {
  const share = entry => Math.round(Math.min(1, Math.max(0, Number(entry) || 0)) * 1000) / 1000
  return (Array.isArray(value) ? value : []).slice(0, most).map(line => ({ text: text(fixCjkRadicals(line?.text), 200), left: share(line?.left), top: share(line?.top), right: share(line?.right), bottom: share(line?.bottom) })).filter(line => line.text && line.right > line.left && line.bottom > line.top)
}

// The half of a page a line is in.
const sideOf = line => ((line.left + line.right) / 2 < 0.5 ? 0 : 1)

// The columns a page is set in: one, or two when there is running text on both
// sides and hardly a line goes across the middle. Options side by side stand
// below questions that do.
const RUNNING = 0.24
function columnsOf(lines) {
  const across = lines.filter(line => line.left < 0.47 && line.right > 0.53).length
  const running = side => inRows(lines.filter(line => sideOf(line) === side)).filter(row => row.right - row.left >= RUNNING).length
  const two = across <= Math.max(2, lines.length * 0.03) && running(0) >= 5 && running(1) >= 5
  return two ? [{ left: 0, right: 0.5 }, { left: 0.5, right: 1 }] : [{ left: 0, right: 1 }]
}

// What stands on one line of a page, put together from left to right: a PDF has
// a formula apart from the words around it, and often behind all of them.
function inRows(lines) {
  const rows = []
  for (const line of [...lines].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const row = rows.at(-1)
    const middle = (line.top + line.bottom) / 2
    if (row && middle < row.bottom) {
      row.parts.push(line)
      row.bottom = Math.max(row.bottom, line.bottom)
    } else rows.push({ parts: [line], top: line.top, bottom: line.bottom })
  }
  return rows.map(({ parts, top, bottom }) => {
    parts.sort((a, b) => a.left - b.left)
    return { text: parts.map(part => part.text).join(' '), left: parts[0].left, right: Math.max(...parts.map(part => part.right)), top, bottom }
  })
}

// Page numbers and what is printed at the head or the foot of every page.
const PAGE_MARK = /第\s*\d+\s*页|共\s*\d+\s*页|\bpage\s*\d+|^[^\p{L}\p{N}]*\d+[^\p{L}\p{N}]*$/iu
const inMargin = line => line.top > 0.945 || line.bottom < 0.05
const unnumbered = line => letters(line.text.replace(/\d+/gu, ''))
function withoutMargins(lines, others) {
  const elsewhere = new Set(others.flat().filter(inMargin).map(unnumbered).filter(Boolean))
  return lines.filter(line => !inMargin(line) || !(PAGE_MARK.test(line.text) || elsewhere.has(unnumbered(line))))
}

// Room left beside what is printed.
const PAD = 0.025

// The lines of each page in the order they are read: { [n]: [{ text, left, top,
// right, bottom, column, edges }] }.
function readingOrder(pages) {
  return Object.fromEntries(Object.entries(pages).map(([n, lines]) => {
    const own = withoutMargins(lines, Object.entries(pages).filter(([other]) => other !== n).map(([, others]) => others))
    const columns = columnsOf(own)
    return [n, columns.flatMap((whole, column) => {
      const inside = own.filter(line => columns.length === 1 || sideOf(line) === column)
      // What is printed in it, without the margins of the page.
      const edges = { left: Math.max(whole.left, Math.min(...inside.map(line => line.left)) - PAD), right: Math.min(whole.right, Math.max(...inside.map(line => line.right)) + PAD) }
      return inRows(inside).map(row => ({ ...row, column, edges }))
    })]
  }))
}

// The text of some pages as it is read, for the model that looks at them.
export const pagesText = pages => Object.values(readingOrder(pages)).map(rows => rows.map(row => row.text).join('\n')).filter(Boolean).join('\n\n')

// Finds the line each question begins on in the text of its pages, and with it
// where the one before it ends. pages: { [n]: lines }. Questions whose line is
// not there keep what the reading said. Returns { [id]: areas } for questions and
// passages.
export function placeOnPages(paper, pages) {
  const rows = readingOrder(pages)
  const stream = Object.keys(rows).map(Number).sort((a, b) => a - b).flatMap(page => rows[page].map(row => ({ ...row, page })))
  const found = new Map()
  let from = 0
  const seek = (page, matches) => {
    for (let index = from; index < stream.length; index += 1) {
      if (stream[index].page < page - 1) continue
      if (stream[index].page > page + 1) break
      if (matches(stream[index], index)) return index
    }
    return -1
  }
  // Whether a line begins as a question does, by the first words of it outside
  // formulas, which a PDF spells in its own way. A letter or two read wrongly
  // further on does no harm.
  const begins = (value, start) => {
    const said = letters(value).slice(0, 80)
    const words = String(start ?? '').split(/\$[^$]*\$/u).map(letters)
    const first = words.find(run => run.length >= 2)
    if (first) return said.includes(first.slice(0, 4))
    return !words[0] || said.startsWith(words[0])
  }
  const entries = (paper.questions ?? []).flatMap(question => {
    const group = groupOf(paper, question)
    const first = group && !(paper.questions ?? []).some(other => other.group === group.id && other !== question && paper.questions.indexOf(other) < paper.questions.indexOf(question))
    return [...(first ? [{ entry: group, prompt: group.stem }] : []), { entry: question, number: question.number, prompt: question.prompt }]
  })
  for (const { entry, number, prompt } of entries) {
    const head = number ? new RegExp(`^\\s*(?:第\\s*)?[(（]?\\s*${number.replace(/[.-]/gu, '\\$&')}\\s*(?:[.．、)）:：题]|\\s)`, 'u') : null
    const at = seek(entry.page, (row, index) => {
      if (!head) return begins(row.text, prompt)
      const line = row.text.normalize('NFKC')
      // What follows the number is the question's, here or on the next line.
      return head.test(line) && begins(`${line.replace(head, '')} ${stream[index + 1]?.text ?? ''}`, prompt)
    })
    if (at < 0) continue
    found.set(entry, at)
    from = at + 1
  }
  const starts = [...found].sort((a, b) => a[1] - b[1])
  const heads = new Set(starts.map(([, at]) => at))
  const titles = (paper.sections ?? []).map(section => letters(section.title)).filter(title => title.length >= 2)
  return Object.fromEntries(starts.map(([entry, at], index) => {
    let to = (starts[index + 1]?.[1] ?? stream.length) - 1
    let after = starts[index + 1]?.[1]
    // A heading in front of the next question is not this one's.
    for (let row = at + 1; row <= to; row += 1) if (!heads.has(row) && titles.some(title => letters(stream[row].text).startsWith(title.slice(0, 8)))) { [to, after] = [row - 1, row]; break }
    return [entry.id, stretches(stream, at, to, after, entry)]
  }))
}

// The stretches of columns from line `at` to line `to`, one for each column they
// are in. Each reaches down to its last line, or further to where the reading
// saw the question end (a figure under the text has no lines of its own), but not
// into what comes after it.
function stretches(stream, at, to, after, entry) {
  const areas = []
  for (let index = at; index <= to; index += 1) {
    const { page, column, edges, top, bottom } = stream[index]
    const last = areas.at(-1)
    if (last?.page === page && last.column === column) last.bottom = Math.max(last.bottom, bottom)
    else areas.push({ page, column, left: edges.left, right: edges.right, top, bottom })
  }
  const next = after === undefined ? null : stream[after]
  const round = value => Math.round(value * 1000) / 1000
  return areas.slice(0, 3).map(({ column, ...area }) => {
    const said = [entry, ...(entry.also ?? [])].filter(({ page, span }) => page === area.page && span).map(({ span }) => span.bottom)
    const limit = next && next.page === area.page && next.column === column ? next.top - 0.004 : 0.97
    // Without a word on where it ends, all the room there is belongs to it.
    const wanted = said.length ? Math.max(...said) + LOOSE : limit
    return { ...area, left: round(area.left), right: round(area.right), top: round(Math.max(0, area.top - 0.006)), bottom: round(Math.min(1, Math.max(area.bottom + 0.004, Math.min(limit, wanted)))) }
  })
}

// ── how far each question is ────────────────────────────────────────────────

// An answer to a question of the paper or to a variant of it (item: which), as
// it is kept: { id, at, run: 'first' | 'back' | 'variant', item, correct, score,
// hinted, guessed, skipped }.
export function keepTry(tries, entry) {
  const list = (tries ?? []).filter(known => known.id !== entry.id)
  return [...list, entry].slice(-TEST_PAPER.tries)
}

// Whether an answer shows that the learner can do it: right, without a hint and
// without guessing, as for mastery (mastery.js).
const shows = entry => entry.correct && !entry.hinted && !entry.guessed

// What an answer given before learning says of its question.
const markBy = entry => (shows(entry) ? 'can' : 'learn')

// What the answers given after learning come to: solid: the question itself was
// done right, without a hint or a guess, and not wrong since; varied: a variant
// of it was done like that as well; wrong: the last answer to the question was
// wrong.
export function standingOf(tries) {
  let [solid, varied, wrong, tried] = [false, false, false, false]
  for (const entry of tries ?? []) {
    if (entry.run === 'first') continue
    tried = true
    if (entry.run === 'variant') {
      if (shows(entry)) varied = true
      continue
    }
    wrong = !entry.correct
    if (!entry.correct) [solid, varied] = [false, false]
    else if (shows(entry)) solid = true
  }
  return { solid, varied: solid && varied, wrong, tried }
}

// Where a question is, in the order it goes through: 'listed' (never asked),
// 'can' (the learner can do it), 'open' (they have not said so yet), 'learn' (to
// learn, in no lesson yet),
// 'planned' (a lesson on it is still to come), 'back' (its lessons are done:
// the question again), 'wrong' (wrong again), 'hinted' (right, with a hint or by
// a guess), 'variant' (right, a variant of it still to do) and 'done'. lessons: those
// that teach it, each { done }.
export function stateOf(paper, question, lessons = []) {
  if (!isAsked(question)) return 'listed'
  if (question.mark === 'can') return 'can'
  const { solid, varied, wrong, tried } = standingOf(paper.tries?.[question.id])
  if (varied) return 'done'
  if (solid) return 'variant'
  if (wrong) return 'wrong'
  if (tried) return 'hinted'
  if (!lessons.length) return question.mark ? 'learn' : 'open'
  return lessons.every(lesson => lesson.done) ? 'back' : 'planned'
}

// The states in which there is something to do with the question itself.
export const BACK_STATES = Object.freeze(['back', 'wrong', 'hinted'])

export const toLearn = paper => (paper.questions ?? []).filter(question => isAsked(question) && question.mark !== 'can')

// Marks set by the learner. marks: { [id]: 'can' | 'learn' }, all: every
// question they have not said they can do is one to learn. What they say stands
// over what an answer of theirs said (byHand).
export function setMarks(paper, { marks = {}, all = false } = {}) {
  return { ...paper, questions: paper.questions.map(question => {
    const mark = marks[question.id] ?? (all && question.mark !== 'can' ? 'learn' : undefined)
    return isAsked(question) && (mark === 'can' || mark === 'learn') ? { ...question, mark, byHand: true } : question
  }) }
}

// The mark of a question after its answers have changed: what the last one
// given before learning says, unless the learner has said so themselves.
export function marked(question, tries, { anew = false } = {}) {
  if (question.byHand && !anew) return question
  const last = (tries ?? []).findLast(entry => entry.run === 'first')
  const { mark: _mark, byHand: _byHand, ...rest } = question
  return last ? { ...rest, mark: markBy(last) } : rest
}

// The questions of a run, in the paper's order: 'first', those the learner has
// not said anything about; 'back', those to do again now.
export function questionsFor(paper, run, { only = null, states = {} } = {}) {
  const wanted = only && new Set(only)
  return (paper.questions ?? []).filter(question => isAsked(question) && (!wanted || wanted.has(question.id)) && (run === 'first' ? !question.mark : wanted ? true : BACK_STATES.includes(states[question.id])))
}

// ── in a course ─────────────────────────────────────────────────────────────

// The lessons of a course that teach each question of a paper, by its id. A
// lesson names a question as one of its sources (see test-paper-material.js).
export function lessonsByQuestion(course, materialId) {
  const of = new Map()
  for (const unit of course?.units ?? []) {
    for (const lecture of unit.lectures ?? []) {
      for (const lesson of lecture.lessons ?? []) {
        for (const source of lesson.sources ?? []) {
          if (source.materialId !== materialId || !source.key) continue
          const list = of.get(source.key) ?? []
          if (!list.includes(lesson)) of.set(source.key, [...list, lesson])
        }
      }
    }
  }
  return of
}

// What an answer to a question is evidence of: the ideas of the lessons that
// teach it by the names the paper has for them, else each lesson's first one.
export function conceptsFor(paper, question, lessons) {
  const names = ideasOf(paper, question).map(idea => idea.name)
  const concepts = lessons.flatMap(lesson => lesson.concepts ?? [])
  const named = concepts.filter(concept => names.some(name => sameName(name, concept.name)))
  const picked = named.length ? named : lessons.map(lesson => lesson.concepts?.[0]).filter(Boolean)
  return [...new Set(picked.map(concept => concept.id))].slice(0, 4)
}

// The questions to learn that no lesson of the course is on.
export function unplanned(paper, course, materialId) {
  const of = lessonsByQuestion(course, materialId)
  return toLearn(paper).filter(question => !of.get(question.id)?.length)
}

export { sectionOf as paperSection }

// Where each question is by now, with the lessons that teach it: { [id]: {
// state, lessons: [{ id, title, done }] } }. course and progress: of the course
// the paper is taken in, if any.
export function positionsOf(paper, course = null, progress = null, materialId = '') {
  const of = lessonsByQuestion(course, materialId)
  return Object.fromEntries((paper.questions ?? []).map(question => {
    const lessons = (of.get(question.id) ?? []).map(lesson => ({ id: lesson.id, title: lesson.title, done: progress?.lessons?.[lesson.id]?.status === 'done' }))
    return [question.id, { state: stateOf(paper, question, lessons), lessons }]
  }))
}

// How many questions are in each state, for a list of papers.
export function countStates(positions) {
  const counts = {}
  for (const { state } of Object.values(positions)) counts[state] = (counts[state] ?? 0) + 1
  return counts
}

// A paper read again (or with its answers added) keeps what is known of each
// question that is still there: its id, and with it what it is bound to, what
// the learner said and did, its ideas and its key. A question is the one of its
// number that reads like it; one the learner mended, which may read otherwise,
// the one of its number in its section. That stays as they left it, and one they
// added stays in its place.
const ALIKE = 0.5
export function keepKnown(before, after) {
  const left = [...(before.questions ?? [])]
  const sectionIn = (paper, question) => paper.sections?.find(section => section.id === question.section)?.title ?? ''
  const take = question => {
    const same = left.filter(old => old.number === question.number)
    const best = (list, value) => list.map(old => ({ old, value: value(old) })).filter(entry => entry.value >= ALIKE).sort((a, b) => b.value - a.value)[0]?.old
    const where = sectionIn(after, question)
    const found = best(same, old => likeness(old.prompt, question.prompt)) ?? best(same.filter(old => old.edited), old => (where && sectionIn(before, old) ? likeness(sectionIn(before, old), where) : same.length === 1 ? 1 : 0))
    if (found) left.splice(left.indexOf(found), 1)
    return found ?? null
  }
  const questions = after.questions.map(question => {
    const old = take(question)
    if (!old) return question
    if (old.edited) return { ...old, ...(question.section ? { section: question.section } : {}), ...(question.group ? { group: question.group } : {}) }
    return { ...question, id: old.id, ...(old.mark ? { mark: old.mark } : {}), ...(old.byHand ? { byHand: true } : {}), ...(old.ideas ? { ideas: old.ideas } : {}), ...(old.asks ? { asks: old.asks } : {}) }
  })
  for (const old of left.filter(question => question.edited)) {
    const index = before.questions.indexOf(old)
    const behind = before.questions.slice(0, index).reverse().map(question => questions.findIndex(entry => entry.id === question.id)).find(at => at >= 0) ?? -1
    const { group, section, ...rest } = old
    questions.splice(behind + 1, 0, { ...rest, ...(after.sections.some(entry => entry.id === section) ? { section } : {}) })
  }
  const ids = new Map(after.questions.map((question, index) => [question.id, questions.find(entry => entry.number === question.number && (entry.id === question.id || entry === questions[index]))?.id ?? question.id]))
  const printed = Object.fromEntries(Object.entries(after.printed).map(([id, key]) => [ids.get(id) ?? id, key]))
  return { ...after, questions, printed }
}
