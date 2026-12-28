// Exam prep (备考): the structure of a school's paper (its sections, their
// questions and points, the time allowed, how hard it is, the topics it
// covers), the mock papers written to that structure, how a paper is
// scored, the clock it is written against, and the days a plan keeps for
// mock papers before the exam. Pure functions over plain data, shared by
// host and browser.

import { normalizeItem, text } from './course-model.js'
import { gradeObjective } from './grading.js'
import { addDays, daysBetween, parseDay } from './planner.js'
import { normalizePlot } from './plot.js'

export const EXAM_LIMITS = Object.freeze({
  sections: 12,
  // Questions in one section; a reading or cloze section counts the
  // questions on its passages.
  sectionQuestions: 40,
  // Questions in a whole paper, each part of a question counted.
  paperQuestions: 100,
  passages: 6,
  parts: 4,
  topics: 30,
  scoring: 8,
  points: 60,
  minutes: { min: 10, max: 300, fallback: 90 },
  stem: 6000,
  // What the learner gives as the exam's requirements.
  requirements: 6000,
  pictures: 8,
  samples: 3,
  // Papers kept per exam.
  papers: 20,
})

// What a section of a paper asks. Reading and cloze sections are passages
// with questions on them; a work section's questions may have parts.
export const SECTION_KINDS = Object.freeze(['choice', 'multi', 'judge', 'blank', 'short', 'work', 'reading', 'cloze', 'essay', 'listening', 'other'])
// Sections a mock paper lists but does not write: an essay needs a grader
// it can trust, listening needs audio, and what fits no kind is left to the
// real exam.
export const UNWRITTEN_KINDS = Object.freeze(['essay', 'listening', 'other'])
export const PASSAGE_KINDS = Object.freeze(['reading', 'cloze'])
export const LEVELS = Object.freeze(['easier', 'same', 'harder'])
// Part marks on a multi-select question: proportional to the right options
// picked, half the marks, or none; a wrong pick always scores 0.
export const MULTI_RULES = Object.freeze(['proportional', 'half', 'strict'])
// What the structure says it guessed rather than read.
export const GUESSABLE = Object.freeze(['minutes', 'sections', 'points', 'mix', 'rules', 'topics'])

const DEFAULT_MIX = Object.freeze({ easy: 70, medium: 20, hard: 10 })

// The kinds of question each kind of section holds.
const ITEM_KINDS_OF = Object.freeze({
  choice: ['choice'],
  multi: ['multi'],
  judge: ['choice'],
  blank: ['blank', 'number'],
  short: ['short'],
  work: ['work', 'short'],
  reading: ['choice', 'multi', 'blank', 'short'],
  cloze: ['choice', 'blank'],
})

// Words that name a kind of section, for a section named but not typed.
const KIND_WORDS = [
  ['listening', /听力|listening/iu],
  ['essay', /作文|写作|essay|composition|writing/iu],
  ['cloze', /完形|语法填空|cloze/iu],
  ['reading', /阅读|材料|reading|passage|source/iu],
  ['multi', /多选|不定项|multi|select all/iu],
  ['judge', /判断|是非|true.?false|judge/iu],
  ['choice', /选择|单选|choice/iu],
  ['blank', /填空|blank|fill/iu],
  ['work', /解答|计算|证明|应用|综合|实验|探究|作图|推断|work|solve|problem|proof|calculation/iu],
  ['short', /简答|问答|名词解释|论述|辨析|short|explain|define/iu],
]

export const roundHalf = value => Math.round((Number(value) || 0) * 2) / 2
const floorHalf = value => Math.floor((Number(value) || 0) * 2 + 1e-9) / 2
const sum = values => values.reduce((total, value) => total + (Number(value) || 0), 0)

function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

function clampPoints(value, fallback = 2) {
  const number = roundHalf(value)
  return number > 0 ? Math.min(EXAM_LIMITS.points, number) : fallback
}

// Text with its lines kept (a passage, a stem, the learner's notes).
export function longText(value, max) {
  return String(value ?? '')
    .replace(/\u0000/gu, '')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .slice(0, max)
}

// `total` whole units shared out by weight (largest remainder); a weight of
// 0 gets none.
export function apportion(total, weights) {
  const safe = weights.map(weight => Math.max(0, Number(weight) || 0))
  const whole = sum(safe)
  if (!whole || !(total > 0)) return safe.map(() => 0)
  const exact = safe.map(weight => (weight / whole) * total)
  const shares = exact.map(value => Math.floor(value))
  let left = total - sum(shares)
  for (const [, index] of exact.map((value, index) => [value - shares[index], index]).sort((a, b) => b[0] - a[0] || a[1] - b[1])) {
    if (left <= 0) break
    shares[index] += 1
    left -= 1
  }
  return shares
}

// `total` points shared out over parts by weight (a part without a weight
// counts as 1), in half points, adding up to exactly `total`; every part
// gets something while another has more than half a point to spare.
export function splitPoints(total, weights) {
  if (!weights.length) return []
  const shares = apportion(Math.max(0, Math.round(total * 2)), weights.map(weight => (Number(weight) > 0 ? Number(weight) : 1)))
  for (let index = 0; index < shares.length; index += 1) {
    if (shares[index] > 0) continue
    const donor = shares.indexOf(Math.max(...shares))
    if (shares[donor] > 1) {
      shares[donor] -= 1
      shares[index] += 1
    }
  }
  return shares.map(value => value / 2)
}

function guessKind(named, title) {
  const words = `${named} ${title ?? ''}`
  return KIND_WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? 'other'
}

function defaultPoints(kind) {
  return { choice: 3, multi: 4, judge: 1, blank: 3, short: 6, work: 10, reading: 2, cloze: 1, essay: 30, listening: 1.5, other: 5 }[kind] ?? 2
}

function normalizeMix(raw) {
  const values = ['easy', 'medium', 'hard'].map(key => Math.max(0, Number(raw?.[key]) || 0))
  if (!sum(values)) return { ...DEFAULT_MIX }
  const [easy, medium, hard] = apportion(100, values)
  return { easy, medium, hard }
}

// A section's name without the paper's own numbering ("一、选择题", "第二
//部分", "Part II", "III."), since the mock paper numbers its sections.
export function sectionTitle(value) {
  return text(value, 80)
    .replace(/^(?:第\s*[一二三四五六七八九十\d]+\s*(?:部分|大题|节)\s*[、.．:：]?\s*|[（(][一二三四五六七八九十\d]+[)）]\s*[、.．:：]?\s*|[一二三四五六七八九十]+\s*[、.．:：]\s*|(?:part|section)\s+(?:[ivx]+|\d+)\b\s*[.．:：\-–—]?\s*|[ivx]+\s*[.．、]\s*|\d+\s*[.．、]\s*)/iu, '')
    .trim()
    .slice(0, 40)
}

// A section's own instructions (how to answer it), without what its heading
// says already: how many questions, and their points.
export function sectionNote(value) {
  return text(value, 240)
    .replace(/[（(][^（()）]*\d[^（()）]*[）)]/gu, ' ')
    .split(/[；;。]|\.\s+/u)
    .map(part => part.replace(/\s+(?=[，、：])/gu, '').trim())
    .filter(part => part && !/\d+(?:\.\d+)?\s*(?:小题|道题|题|分)|\d+(?:\.\d+)?\s*(?:questions?|points?|marks?)\b/iu.test(part))
    .join('；')
    .slice(0, 160)
}

function normalizeSection(raw, index) {
  const title = sectionTitle(raw?.title ?? raw?.name)
  const named = String(raw?.kind ?? raw?.type ?? '').trim().toLowerCase()
  const kind = SECTION_KINDS.includes(named) ? named : guessKind(named, title)
  const listed = Array.isArray(raw?.points) ? raw.points.map(Number).filter(value => value > 0) : []
  const count = clampInt(raw?.count ?? (listed.length || undefined), 1, EXAM_LIMITS.sectionQuestions, 1)
  const each = Number(raw?.each ?? (listed.length ? undefined : raw?.points))
  const subtotal = Number(raw?.subtotal ?? raw?.total)
  let points
  if (listed.length) points = Array.from({ length: count }, (_, at) => clampPoints(listed[at] ?? listed.at(-1), defaultPoints(kind)))
  else if (each > 0) points = Array(count).fill(clampPoints(each, defaultPoints(kind)))
  else if (subtotal > 0) points = splitPoints(Math.min(subtotal, EXAM_LIMITS.points * count), Array(count).fill(1)).map(value => clampPoints(value, 0.5))
  else points = Array(count).fill(defaultPoints(kind))
  const section = { id: `s${index + 1}`, title, kind, count, points }
  if (PASSAGE_KINDS.includes(kind)) section.passages = clampInt(raw?.passages, 1, Math.min(EXAM_LIMITS.passages, count), Math.min(count, Math.max(1, Math.round(count / 4))))
  const note = sectionNote(raw?.note ?? raw?.instructions)
  if (note) section.note = note
  if (raw?.guessed === true) section.guessed = true
  return section
}

// The structure of an exam's paper, from the model or from the learner's
// edits. concepts: the linked course's concepts ({ id, name }), which
// topics may name; parts: the concepts of each numbered part of its outline
// (see course-model.js partConcepts), which a topic's "covers" points at.
// Throws when no section of it can be written.
export function normalizeStructure(raw, { concepts = [], parts = new Map() } = {}) {
  const known = new Set(concepts.map(concept => concept?.id).filter(Boolean))
  const sections = (Array.isArray(raw?.sections) ? raw.sections : []).slice(0, EXAM_LIMITS.sections).map(normalizeSection)
  if (!sections.some(section => !UNWRITTEN_KINDS.includes(section.kind))) throw new Error('the structure has no section a mock paper can hold: list its sections, each with "kind", "count" and "points"')
  // A paper too long to write is cut from its last written sections.
  let room = EXAM_LIMITS.paperQuestions
  for (const section of sections) {
    if (UNWRITTEN_KINDS.includes(section.kind)) continue
    const fits = Math.max(0, Math.min(section.count, room))
    if (fits < section.count) {
      section.count = Math.max(1, fits)
      section.points = section.points.slice(0, section.count)
      if (section.passages) section.passages = Math.min(section.passages, section.count)
    }
    room -= section.count
  }
  const guessed = Array.isArray(raw?.guessed) ? new Set(raw.guessed) : new Set(Object.entries(raw?.guessed ?? {}).filter(([, value]) => value === true).map(([key]) => key))
  const rules = raw?.rules ?? {}
  const topics = (Array.isArray(raw?.topics) ? raw.topics : []).slice(0, EXAM_LIMITS.topics).map((topic, index) => {
    const name = text(typeof topic === 'string' ? topic : topic?.name ?? topic?.title, 60)
    if (!name) return null
    const ids = (Array.isArray(topic?.conceptIds) ? topic.conceptIds : []).map(id => String(id).split('=')[0].trim())
    const covered = partNumbers(topic?.covers).flatMap(number => parts.get(number) ?? [])
    return { id: `t${index + 1}`, name, weight: clampInt(topic?.weight, 1, 3, 1), conceptIds: [...new Set([...covered, ...ids])].filter(id => known.has(id)), ...(text(topic?.where ?? topic?.pages, 40) ? { where: text(topic?.where ?? topic?.pages, 40) } : {}) }
  }).filter(Boolean).map((topic, index) => ({ ...topic, id: `t${index + 1}` }))
  return {
    subject: text(raw?.subject, 40),
    grade: text(raw?.grade, 40),
    minutes: clampInt(raw?.minutes, EXAM_LIMITS.minutes.min, EXAM_LIMITS.minutes.max, EXAM_LIMITS.minutes.fallback),
    level: LEVELS.includes(raw?.level) ? raw.level : 'same',
    mix: normalizeMix(raw?.mix),
    rules: {
      multi: MULTI_RULES.includes(rules.multi) ? rules.multi : 'proportional',
      calculator: typeof rules.calculator === 'boolean' ? rules.calculator : null,
      notes: text(rules.notes, 300),
    },
    sections,
    topics,
    // Its topics point at whole parts of the course. Structures from 1.24 or
    // earlier name four concepts a topic at most (see exam-round.js).
    ...(raw?.mapped ?? (parts.size > 0 && topics.length > 0 && raw.topics.some(topic => partNumbers(topic?.covers).length > 0)) ? { mapped: true } : {}),
    style: text(raw?.style, 800),
    // The language the exam's questions are written in, when the model said:
    // an English exam is in English whatever the school's notice is in.
    language: paperLanguage(raw?.language),
    guessed: Object.fromEntries(GUESSABLE.map(key => [key, guessed.has(key)])),
  }
}

// The parts of an outline a topic covers: "3", "3.2", "3.2.1", and ranges of
// neighbours such as "1-4" or "3.1-3.3".
const PART = '\\d+(?:\\.\\d+){0,2}'
const PART_RANGE = new RegExp(`^\\D*(${PART})[^\\d.]*?(?:[-–—~～]|to|至|到)[^\\d.]*(${PART})\\D*$`, 'u')

function partNumbers(covers) {
  return (Array.isArray(covers) ? covers : [covers]).flatMap(value => {
    const said = String(value ?? '')
    const range = PART_RANGE.exec(said)
    if (!range) return new RegExp(PART, 'u').exec(said)?.[0] ?? []
    const [from, to] = [range[1], range[2]].map(number => number.split('.').map(Number))
    const neighbours = from.length === to.length && from.slice(0, -1).join('.') === to.slice(0, -1).join('.')
    if (!neighbours) return [range[1], range[2]]
    return Array.from({ length: Math.max(0, Math.min(99, to.at(-1) - from.at(-1) + 1)) }, (_, index) => [...from.slice(0, -1), from.at(-1) + index].join('.'))
  })
}

function paperLanguage(value) {
  const code = String(value ?? '').trim()
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/iu.test(code)) return ''
  const [base, region] = code.split('-')
  if (base.toLowerCase() === 'zh') return region?.toUpperCase() === 'TW' || region?.toUpperCase() === 'HK' ? `zh-${region.toUpperCase()}` : 'zh-CN'
  return region ? `${base.toLowerCase()}-${region.toUpperCase()}` : base.toLowerCase()
}

// Points and questions of a structure: in all, in the sections a mock
// paper writes, and in the ones it lists only.
export function structureTotals(structure) {
  const sections = structure?.sections ?? []
  const written = sections.filter(section => !UNWRITTEN_KINDS.includes(section.kind))
  const unwritten = sections.filter(section => UNWRITTEN_KINDS.includes(section.kind))
  return {
    total: roundHalf(sum(sections.map(section => sum(section.points)))),
    written: roundHalf(sum(written.map(section => sum(section.points)))),
    questions: sum(written.map(section => section.count)),
    unwritten: unwritten.map(section => ({ id: section.id, title: section.title, kind: section.kind, points: roundHalf(sum(section.points)) })),
  }
}

// The easy/medium/hard shares the paper is written to: the exam's own,
// moved ten points toward easy or hard by the level the learner chose.
export function effectiveMix(structure) {
  const mix = normalizeMix(structure?.mix)
  if (structure?.level === 'easier') {
    const take = Math.min(10, mix.hard + mix.medium)
    const fromHard = Math.min(mix.hard, take)
    return { easy: mix.easy + take, medium: mix.medium - (take - fromHard), hard: mix.hard - fromHard }
  }
  if (structure?.level === 'harder') {
    const take = Math.min(10, mix.easy)
    return { easy: mix.easy - take, medium: mix.medium + Math.floor(take / 2), hard: mix.hard + Math.ceil(take / 2) }
  }
  return mix
}

// How many of a section's questions are easy, medium and hard.
export function difficultyCounts(count, mix) {
  const [easy, medium, hard] = apportion(count, [mix?.easy, mix?.medium, mix?.hard])
  return { easy, medium, hard }
}

// ── writing a paper ────────────────────────────────────────────────────────

function figureOf(raw) {
  const figure = text(raw?.svg ?? raw?.figure, 16000)
  if (/^<svg[\s>]/iu.test(figure)) return { svg: figure }
  if (raw?.plot && typeof raw.plot === 'object') {
    const plot = normalizePlot(raw.plot)
    if (plot) return { plot }
  }
  return {}
}

export const isOpenItem = item => item?.kind === 'short' || item?.kind === 'work'

const scoringRows = raw => (Array.isArray(raw?.scoring) ? raw.scoring : Array.isArray(raw?.marks) ? raw.marks : [])
  .map(row => ({ text: text(typeof row === 'string' ? row : row?.text ?? row?.point ?? row?.criterion, 200), weight: Number(row?.points) }))
  .filter(row => row.text)

// An open question's scoring points (采分点), worth `points` together: the
// model's (raw.scoring), else the rubric's, else one for the whole answer.
// Any other question just gets its points.
export function withPoints(item, raw, points) {
  if (!isOpenItem(item)) return { ...item, points }
  let rows = scoringRows(raw).slice(0, EXAM_LIMITS.scoring)
  if (!rows.length) rows = (item.rubric?.length ? item.rubric : ['']).slice(0, EXAM_LIMITS.scoring).map(entry => ({ text: entry, weight: 1 }))
  const shares = splitPoints(points, rows.map(row => row.weight))
  return { ...item, points, scoring: rows.map((row, index) => ({ text: row.text, points: shares[index] })) }
}

const partsOf = value => [value?.parts, value?.questions, value?.items].find(Array.isArray) ?? null

// A worked question the model wrote as parts, as one question: its parts
// numbered (1), (2) in the prompt and the answer, its scoring points
// labelled by part and weighted by each part's points.
function mergedParts(entry) {
  const parts = partsOf(entry).filter(part => part && typeof part === 'object' && text(part.prompt ?? part.question, 10)).slice(0, EXAM_LIMITS.parts)
  if (!parts.length) return entry
  const stem = longText(entry.stem ?? entry.prompt ?? entry.material, 2000)
  const labelled = (part, index, value) => `(${index + 1}) ${String(value ?? '').trim()}`
  const scoring = parts.flatMap((part, index) => {
    const rows = scoringRows(part)
    const weight = Number(part.points) > 0 ? Number(part.points) : 1
    if (!rows.length) return [{ text: labelled(part, index, text(part.answer ?? part.reference, 160)), points: weight }]
    const shares = rows.map(row => (row.weight > 0 ? row.weight : 1))
    const whole = shares.reduce((a, b) => a + b, 0)
    return rows.map((row, at) => ({ text: labelled(part, index, row.text), points: (weight * shares[at]) / whole }))
  })
  return {
    ...entry,
    kind: 'work',
    prompt: [stem, ...parts.map((part, index) => labelled(part, index, part.prompt ?? part.question))].filter(Boolean).join('\n\n'),
    answer: parts.map((part, index) => labelled(part, index, part.answer ?? part.reference)).join('\n\n'),
    explanation: [entry.explanation, ...parts.map(part => part.explanation)].filter(Boolean).join('\n\n'),
    difficulty: entry.difficulty ?? Math.max(...parts.map(part => Number(part.difficulty) || 2)),
    scoring: scoring.slice(0, EXAM_LIMITS.scoring),
  }
}

const byDifficulty = (a, b) => (a.item.difficulty ?? 2) - (b.item.difficulty ?? 2) || a.index - b.index

// A gap passage's questions may share up to eight options (seven sentences
// for five gaps).
const BANK_OPTIONS = 8
// A question on a gap that says nothing but the gap's number.
const GAP_ONLY = /^\s*[（(]?\s*\d{1,2}\s*[)）]?\s*[.．、:：]?\s*$/u

// Whether a passage's questions are gaps that share one list of options:
// two or more single-choice questions whose options are the same, in the
// same order. Their options are shown once, with the passage.
export function sharesBank(items) {
  if (items.length < 2 || !items.every(item => item.kind === 'choice')) return false
  const first = JSON.stringify(items[0].options.map(option => option.text))
  return items.every(item => JSON.stringify(item.options.map(option => option.text)) === first)
}

// Gap marks in a passage, numbered from 1 by the model ("(3)____",
// "（3）____", "___3___", "____(3)"), written so that Markdown keeps their
// line; numbers: the paper's numbers of its gaps' questions, for a passage
// whose questions are its gaps (others keep the model's numbers, which
// their questions name).
const GAP_MARK = /[（(]\s*(\d{1,2})\s*[)）]\s*_{2,}|_{2,}\s*[（(]?\s*(\d{1,2})\s*[)）]?\s*_{2,}|_{2,}\s*[（(]\s*(\d{1,2})\s*[)）]/gu
export function renumberGaps(stem, numbers = null) {
  return String(stem ?? '').replace(GAP_MARK, (whole, a, b, c) => {
    const own = Number(a ?? b ?? c)
    const number = numbers ? numbers[own - 1] : own
    return number ? `(${number})\\_\\_\\_\\_\\_\\_` : whole
  })
}

// How alike two questions read, 0 to 1: the share of character pairs they
// have in common, formulas and punctuation aside.
function questionText(prompt) {
  return String(prompt ?? '').toLowerCase().replace(/\\[a-z]+/gu, ' ').replace(/[^\p{L}\p{N}]+/gu, '')
}
function pairs(value) {
  const out = new Set()
  for (let at = 0; at < value.length - 1; at += 1) out.add(value.slice(at, at + 2))
  return out
}
export function likeness(a, b) {
  const one = pairs(questionText(a))
  const two = pairs(questionText(b))
  if (!one.size || !two.size) return 0
  let shared = 0
  for (const pair of one) if (two.has(pair)) shared += 1
  return shared / (one.size + two.size - shared)
}

// The questions of a paper being written that repeat an earlier one: by
// section (sectionId → indexes of its entries), each against every question
// before it in the paper. A question on a passage is never counted.
export function repeatedQuestions(sections, written, { threshold = 0.6 } = {}) {
  const seen = []
  const repeats = new Map()
  for (const section of sections) {
    const entries = (written instanceof Map ? written.get(section.id) : written?.[section.id]) ?? []
    entries.forEach((entry, index) => {
      if (entry.kind === 'group') return
      if (seen.some(prompt => likeness(prompt, entry.prompt) >= threshold)) repeats.set(section.id, [...(repeats.get(section.id) ?? []), index])
      else seen.push(entry.prompt)
    })
  }
  return repeats
}

// One section of a mock paper as the model wrote it ({ items: [...] }),
// fitted to the structure: as many questions as the section has, of the
// kinds it holds, each with its points (an open question with its scoring
// points too), easiest first. On a reading or cloze section the items are
// passages ({ kind: "group", stem, parts }) whose questions add up to the
// section's; a worked question written as parts becomes one question.
// Throws, saying what is missing, when too few usable questions came back.
export function writtenSection(raw, section, { concepts = [], topics = [] } = {}) {
  const entries = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : []
  const allowed = ITEM_KINDS_OF[section.kind] ?? []
  const topicIds = new Set(topics.map(topic => topic.id))
  const topicOf = value => (topicIds.has(value?.topic) ? { topic: value.topic } : {})
  const name = section.title || section.kind
  const asItem = (value, index) => {
    const item = normalizeItem(value, index, concepts)
    if (!item || !allowed.includes(item.kind)) return null
    if (section.kind === 'judge' && item.options.length !== 2) return null
    return { item: { ...item, ...topicOf(value) }, raw: value, index }
  }
  const points = section.points

  if (PASSAGE_KINDS.includes(section.kind)) {
    const asPart = (value, index) => {
      const item = normalizeItem(value, index, concepts, { maxOptions: BANK_OPTIONS })
      if (!item || !allowed.includes(item.kind)) return null
      return { item: { ...item, ...topicOf(value), ...(GAP_ONLY.test(item.prompt) ? { prompt: '' } : {}) }, raw: value, index }
    }
    const groups = entries
      .map(entry => ({ entry, parts: (partsOf(entry) ?? []).slice(0, EXAM_LIMITS.sectionQuestions).map(asPart).filter(Boolean) }))
      .map(({ entry, parts }) => ({ kind: 'group', stem: longText(entry?.stem ?? entry?.passage ?? entry?.material ?? entry?.prompt, EXAM_LIMITS.stem), ...figureOf(entry), ...topicOf(entry), parts, ...(sharesBank(parts.map(part => part.item)) ? { bank: true } : {}) }))
      .filter(group => group.stem && group.parts.length)
    const found = sum(groups.map(group => group.parts.length))
    if (found < section.count) throw new Error(`Write ${section.count} questions on the passages of "${name}" in all, on ${section.passages ?? 1} passage(s), each {"kind":"group","stem":"…","parts":[…]}; ${found} usable came back.`)
    let at = 0
    const kept = []
    for (const group of groups) {
      const room = section.count - at
      if (room <= 0) break
      kept.push({ ...group, parts: group.parts.slice(0, room).map(({ item, raw: part }) => withPoints(item, part, points[at++])) })
    }
    return kept
  }

  const items = entries
    .map(entry => (section.kind === 'work' && entry && typeof entry === 'object' && partsOf(entry) ? mergedParts(entry) : entry))
    .map(asItem)
    .filter(Boolean)
  if (items.length < section.count) throw new Error(`Write ${section.count} questions for "${name}"; ${items.length} usable came back.`)
  return items.slice(0, section.count).sort(byDifficulty).map(({ item, raw: entry }, at) => withPoints(item, entry, points[at]))
}

// A paper from its sections as written (sectionId → entries), numbered
// through: each question gets the next number, a question on a passage
// too. Sections the paper does not write are listed with their points.
export function assemblePaper(structure, written) {
  const of = id => (written instanceof Map ? written.get(id) : written?.[id]) ?? []
  let number = 0
  let groups = 0
  const numbered = item => {
    number += 1
    return { ...item, id: `q${number}`, number: String(number) }
  }
  const sections = structure.sections.map(section => {
    const base = { id: section.id, title: section.title, kind: section.kind, ...(section.note ? { note: section.note } : {}) }
    if (UNWRITTEN_KINDS.includes(section.kind)) return { ...base, unwritten: true, count: section.count, points: roundHalf(sum(section.points)), entries: [] }
    const entries = of(section.id).map(entry => {
      if (entry.kind !== 'group') return numbered(entry)
      groups += 1
      const parts = entry.parts.map(numbered)
      // A passage whose questions are its gaps (a cloze, shared options,
      // questions that say only their gap) numbers its gaps as the paper.
      const gaps = section.kind === 'cloze' || entry.bank || parts.every(part => !part.prompt)
      return { ...entry, id: `g${groups}`, stem: renumberGaps(entry.stem, gaps ? parts.map(part => part.number) : null), parts }
    })
    return { ...base, points: roundHalf(sum(entries.flatMap(entry => (entry.kind === 'group' ? entry.parts : [entry])).map(item => item.points))), entries }
  })
  const questions = paperQuestions({ sections })
  return { sections, total: roundHalf(sum(questions.map(({ item }) => item.points))), fullTotal: structureTotals(structure).total, questions: questions.length }
}

// The questions of a paper in order, each with its section and the
// passage it is on (null for none).
export function paperQuestions(paper) {
  const out = []
  for (const section of paper?.sections ?? []) {
    for (const entry of section.entries ?? []) {
      if (entry.kind === 'group') for (const part of entry.parts) out.push({ item: part, sectionId: section.id, group: entry })
      else out.push({ item: entry, sectionId: section.id, group: null })
    }
  }
  return out
}

// A question of a paper by id, with where it sits; null when it has none.
export function findPaperItem(paper, itemId) {
  return paperQuestions(paper).find(({ item }) => item.id === itemId) ?? null
}

// A question as it is asked on its own (to check it, explain it, keep it
// in a mistake book): one on a passage with its passage, and its figure
// when it has none.
export function askedItem(found) {
  if (!found?.group) return found?.item ?? null
  const { group, item } = found
  const figure = !item.svg && !item.plot ? { ...(group.svg ? { svg: group.svg } : {}), ...(group.plot ? { plot: group.plot } : {}) } : {}
  // A gap's question says only which gap it is.
  const own = item.prompt || (item.number ? `(${item.number})` : '')
  return { ...item, prompt: [group.stem, own].filter(Boolean).join('\n\n'), ...figure }
}

// ── scoring ────────────────────────────────────────────────────────────────

// Points for an answer to a question graded by its key, under the paper's
// rules. A multi-select question with a wrong pick scores 0; one with only
// right picks, short of all, scores by the rule.
export function objectivePoints(item, response, rules = {}) {
  const max = Number(item?.points) || 0
  if (item?.kind === 'multi') {
    const expected = new Set(item.answer ?? [])
    const given = new Set(Array.isArray(response) ? response : [])
    if (!given.size || !expected.size || [...given].some(id => !expected.has(id))) return 0
    if (given.size === expected.size) return max
    if (rules.multi === 'strict') return 0
    if (rules.multi === 'half') return floorHalf(max / 2)
    return floorHalf((max * given.size) / expected.size)
  }
  return gradeObjective(item, response).correct ? max : 0
}

// Points for an open answer from the points given for each scoring point.
export function openPoints(item, awarded) {
  const rows = item?.scoring ?? []
  const given = Array.isArray(awarded) ? awarded : []
  const points = rows.reduce((total, row, index) => total + Math.min(row.points, Math.max(0, roundHalf(given[index]))), 0)
  return Math.min(Number(item?.points) || 0, roundHalf(points))
}

// A graded answer: its points and what the learner sees of them.
export function gradeOf(item, points, extra = {}) {
  const max = Number(item?.points) || 0
  const got = Math.min(max, Math.max(0, roundHalf(points)))
  return { ...extra, points: got, max, correct: max > 0 && got >= max, partial: got > 0 && got < max }
}

// A paper's score from its grades (itemId → grade): in all, per section,
// and the points lost per topic, the most lost first.
export function paperScore(paper, grades = {}) {
  const topics = new Map((paper?.structure?.topics ?? []).map(topic => [topic.id, { id: topic.id, name: topic.name, lost: 0, max: 0 }]))
  const sections = new Map((paper?.sections ?? []).filter(section => !section.unwritten).map(section => [section.id, { id: section.id, title: section.title, kind: section.kind, points: 0, max: 0 }]))
  let points = 0
  let max = 0
  let graded = 0
  let right = 0
  for (const { item, sectionId, group } of paperQuestions(paper)) {
    const grade = grades?.[item.id]
    const got = Number(grade?.points) || 0
    if (grade) graded += 1
    if (grade?.correct) right += 1
    points += got
    max += item.points
    const section = sections.get(sectionId)
    if (section) {
      section.points += got
      section.max += item.points
    }
    const topic = topics.get(item.topic ?? group?.topic)
    if (topic) {
      topic.lost += item.points - got
      topic.max += item.points
    }
  }
  const tidy = entry => ({ ...entry, ...(entry.points !== undefined ? { points: roundHalf(entry.points) } : {}), ...(entry.lost !== undefined ? { lost: roundHalf(entry.lost) } : {}), max: roundHalf(entry.max) })
  return {
    points: roundHalf(points),
    max: roundHalf(max),
    graded,
    right,
    sections: [...sections.values()].map(tidy),
    topics: [...topics.values()].filter(topic => topic.max > 0).map(tidy).sort((a, b) => b.lost - a.lost || b.max - a.max),
  }
}

// ── answers and the clock ──────────────────────────────────────────────────

// What the learner put down for a question, as its kind takes it: an option
// id, a list of them, or text. Null when nothing is.
export function cleanAnswer(item, value) {
  const ids = (item?.options ?? []).map(option => option.id)
  if (item?.kind === 'choice') return ids.includes(value) ? value : null
  if (item?.kind === 'multi' || item?.kind === 'order') {
    const picked = [...new Set((Array.isArray(value) ? value : []).filter(id => ids.includes(id)))]
    return picked.length ? (item.kind === 'multi' ? picked.sort() : picked) : null
  }
  if (typeof value !== 'string' && typeof value !== 'number') return null
  return longText(value, isOpenItem(item) ? 8000 : 300) || null
}

export function sameAnswer(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

// The clock a paper is written against: ms run so far, and since when it
// runs (null while paused).
export function clockElapsed(clock, now) {
  const run = Math.max(0, Number(clock?.ms) || 0)
  return clock?.since ? run + Math.max(0, now - clock.since) : run
}

export function pauseClock(clock, now) {
  return { ms: clockElapsed(clock, now), since: null }
}

export function runClock(clock, now) {
  return clock?.since ? clock : { ms: Math.max(0, Number(clock?.ms) || 0), since: now }
}

export function clockLeft(clock, minutes, now) {
  return minutes * 60_000 - clockElapsed(clock, now)
}

// ── the plan ───────────────────────────────────────────────────────────────

// The days a plan keeps for an exam's mock papers: about a week and two
// days before it, each on the nearest study day (that day, else the closest
// before it, else after it), from today and before the exam day. An exam
// three days away or closer gets one. done: papers handed in so far, which
// fill the first of them. Returns [{ n, day }].
export function mockSlots({ examDay, today, studyDays, done = 0, offsets = [7, 2] }) {
  if (!examDay || !today || !(examDay > today)) return []
  const days = Array.isArray(studyDays) && studyDays.length ? studyDays : [0, 1, 2, 3, 4, 5, 6]
  const last = addDays(examDay, -1)
  const study = day => days.includes(parseDay(day).getDay())
  const nearest = (target, from) => {
    if (from > last) return null
    const start = target < from ? from : target > last ? last : target
    for (let day = start; day >= from; day = addDays(day, -1)) if (study(day)) return day
    for (let day = addDays(start, 1); day <= last; day = addDays(day, 1)) if (study(day)) return day
    return null
  }
  const close = daysBetween(today, examDay) <= 3
  const wanted = offsets.map((offset, index) => ({ n: index + 1, offset })).filter(({ n }) => n > done)
  const slots = []
  let from = today
  for (const { n, offset } of close ? wanted.slice(-1).map(slot => ({ ...slot, n: wanted[0].n })) : wanted) {
    const day = nearest(addDays(examDay, -offset), from)
    if (!day) continue
    slots.push({ n, day })
    from = addDays(day, 1)
  }
  return slots
}

export const mockRef = (examId, n) => `${examId}:m${n}`
