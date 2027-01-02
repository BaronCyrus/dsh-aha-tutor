// Whiteboard lesson scripts. A script is a list of steps; each step has the
// narration the tutor speaks and the board operations written while speaking,
// optionally followed by a quick understanding check. The normalizer accepts
// loose model output and returns a strictly shaped, size-limited script.
// A picture it cannot draw keeps its place as a "missing" op, which says so
// on the board, and the normalizer reports what is wrong with it so the
// model can be asked to fix it (figure-fix.js).

import { normalizeItem, text } from './course-model.js'
import { normalizePlot, plotToSource, plotToText, rawFormulas } from './plot.js'
import { repairSvg, svgProblems } from './svg-check.js'
import { writesVietnamese } from './vietnamese.js'

export const BOARD_LIMITS = Object.freeze({
  steps: 48,
  opsPerStep: 14,
  say: 1200,
  opText: 1600,
  listItems: 12,
  tableRows: 16,
  tableCols: 8,
  svgBytes: 48 * 1024,
  animBytes: 64 * 1024,
  codeBytes: 12 * 1024,
  chartPoints: 400,
  chartSeries: 6,
})

export const OP_TYPES = Object.freeze(['title', 'h', 'p', 'math', 'list', 'svg', 'chart', 'plot', 'table', 'code', 'note', 'mark', 'anim', 'col', 'page', 'missing'])
// The kinds of picture a board draws.
export const FIGURES = Object.freeze(['svg', 'chart', 'plot', 'anim'])
const SVG_START = /^<svg[\s>/]/iu
const OP_ALIASES = Object.freeze({
  heading: 'h', header: 'h', subtitle: 'h', text: 'p', paragraph: 'p', write: 'p', formula: 'math', equation: 'math', latex: 'math',
  bullets: 'list', bullet: 'list', diagram: 'svg', drawing: 'svg', figure: 'svg', graph: 'chart', function: 'plot', curve: 'plot', callout: 'note',
  highlight: 'mark', underline: 'mark', animation: 'anim', interactive: 'anim', column: 'col', newcolumn: 'col', newpage: 'page', clear: 'page',
})
const CHART_KINDS = ['line', 'bar', 'scatter', 'pie', 'area']
const NOTE_TONES = ['tip', 'warn', 'key', 'example']
const MARK_STYLES = ['underline', 'circle', 'box']

function opType(raw) {
  const type = String(raw?.t ?? raw?.type ?? raw?.op ?? '').toLowerCase().replace(/[^a-z]/gu, '')
  return OP_TYPES.includes(type) ? type : OP_ALIASES[type]
}

function chartSeries(raw) {
  const series = (Array.isArray(raw?.series) ? raw.series : []).slice(0, BOARD_LIMITS.chartSeries).map(item => {
    const points = (Array.isArray(item?.points) ? item.points : [])
      .slice(0, BOARD_LIMITS.chartPoints)
      .map(point => (Array.isArray(point) ? [Number(point[0]), Number(point[1])] : [Number(point?.x), Number(point?.y)]))
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    return points.length ? { name: text(item?.name, 60), points } : null
  }).filter(Boolean)
  const data = (Array.isArray(raw?.data) ? raw.data : []).slice(0, 40).map(item => {
    const value = Number(item?.value ?? item?.y)
    const label = text(item?.label ?? item?.x ?? item?.name, 60)
    return label && Number.isFinite(value) ? { label, value } : null
  }).filter(Boolean)
  return { series, data }
}

// What is wrong with model-written SVG once the free fixes are made, as
// [markup, problems].
function checkedSvg(raw) {
  const svg = repairSvg(String(raw ?? '').trim())
  if (!svg) return [svg, ['the svg is empty']]
  if (!SVG_START.test(svg)) return [svg, ['the markup does not start with <svg']]
  if (svg.length > BOARD_LIMITS.svgBytes) return [svg, [`the svg is longer than ${BOARD_LIMITS.svgBytes} characters`]]
  return [svg, svgProblems(svg)]
}

// An op as the board keeps it, or why a picture cannot be drawn:
// { op, figure, problems }. op is null when the board drops the op; figure
// names the kind of picture the model meant (svg, chart, plot, anim), and
// problems say what is wrong with it, also when part of it was kept (a plot
// that lost a curve).
export function readOp(raw, index) {
  const t = opType(raw)
  const kept = (op, figure = null, problems = []) => ({ op, figure, problems })
  if (!t) return kept(null)
  const id = typeof raw?.id === 'string' && /^[a-z0-9_-]{1,24}$/iu.test(raw.id) ? raw.id : `o${index + 1}`
  switch (t) {
    case 'title':
    case 'h':
    case 'p': {
      const value = text(raw?.text ?? raw?.content ?? raw?.value, t === 'p' ? BOARD_LIMITS.opText : 160)
      return kept(value ? { id, t, text: value } : null)
    }
    case 'math': {
      const tex = text(raw?.tex ?? raw?.latex ?? raw?.formula, 600)
      return kept(tex ? { id, t, tex, text: text(raw?.text ?? raw?.plain, 300) } : null)
    }
    case 'list': {
      const items = (Array.isArray(raw?.items) ? raw.items : []).slice(0, BOARD_LIMITS.listItems).map(item => text(item, 400)).filter(Boolean)
      return kept(items.length ? { id, t, items, ordered: raw?.ordered === true } : null)
    }
    case 'svg': {
      const [svg, problems] = checkedSvg(raw?.svg ?? raw?.content)
      if (problems.length) return kept(null, 'svg', problems)
      return kept({ id, t, svg, caption: text(raw?.caption, 200), wide: raw?.wide === true }, 'svg')
    }
    case 'chart':
    case 'plot': {
      // A curve given by formulas is a plot, whatever the model called it;
      // data points are a chart.
      const formulas = raw?.fns ?? raw?.functions ?? raw?.curves ?? (typeof raw?.y === 'string' || raw?.fn !== undefined || raw?.expr !== undefined ? raw : null)
      const problems = []
      if (formulas) {
        const plot = normalizePlot(raw, { problems })
        if (plot) return kept({ id, t: 'plot', ...plot }, 'plot', problems)
      }
      const kind = CHART_KINDS.includes(raw?.kind) ? raw.kind : 'line'
      const { series, data } = chartSeries(raw)
      if (!series.length && !data.length) {
        const plot = Boolean(formulas) || t === 'plot'
        return kept(null, plot ? 'plot' : 'chart', problems.length ? problems : [plot ? 'the plot has no curves ("fns")' : 'the chart has no data points ("series" or "data")'])
      }
      return kept({ id, t: 'chart', kind, title: text(raw?.title, 120), xLabel: text(raw?.xLabel ?? raw?.x?.label, 60), yLabel: text(raw?.yLabel ?? raw?.y?.label, 60), series, data }, 'chart')
    }
    case 'table': {
      const head = (Array.isArray(raw?.head ?? raw?.columns) ? raw.head ?? raw.columns : []).slice(0, BOARD_LIMITS.tableCols).map(cell => text(cell, 120))
      const rows = (Array.isArray(raw?.rows) ? raw.rows : []).slice(0, BOARD_LIMITS.tableRows)
        .map(row => (Array.isArray(row) ? row : []).slice(0, BOARD_LIMITS.tableCols).map(cell => text(cell, 200)))
        .filter(row => row.length)
      return kept(rows.length ? { id, t, head, rows } : null)
    }
    case 'code': {
      const code = String(raw?.code ?? raw?.content ?? '').replace(/\r\n/gu, '\n').slice(0, BOARD_LIMITS.codeBytes)
      return kept(code.trim() ? { id, t, lang: text(raw?.lang ?? raw?.language, 24).toLowerCase(), code, caption: text(raw?.caption, 200) } : null)
    }
    case 'note': {
      const value = text(raw?.text ?? raw?.content, 800)
      return kept(value ? { id, t, text: value, tone: NOTE_TONES.includes(raw?.tone) ? raw.tone : 'key' } : null)
    }
    case 'mark': {
      const ref = text(raw?.ref ?? raw?.target, 24)
      return kept(ref ? { id, t, ref, style: MARK_STYLES.includes(raw?.style) ? raw.style : 'underline' } : null)
    }
    case 'anim': {
      const html = String(raw?.html ?? raw?.content ?? '').trim()
      if (!html) return kept(null, 'anim', ['the animation has no "html"'])
      if (html.length > BOARD_LIMITS.animBytes) return kept(null, 'anim', [`the animation page is longer than ${BOARD_LIMITS.animBytes} characters`])
      const height = Math.round(Number(raw?.height))
      // A still frame for places scripts cannot run, such as exported
      // videos, or the board when the animation fails. One that cannot be
      // drawn is left out: the animation does not need it.
      const [poster, posterProblems] = checkedSvg(raw?.poster)
      return kept({
        id,
        t,
        html,
        height: Number.isFinite(height) ? Math.min(520, Math.max(160, height)) : 300,
        caption: text(raw?.caption, 200),
        poster: posterProblems.length ? '' : poster,
      }, 'anim')
    }
    case 'col':
      return kept({ id, t })
    case 'page':
      return kept({ id, t, title: text(raw?.title, 160) })
    case 'missing':
      return kept({ id, t, of: FIGURES.includes(raw?.of) ? raw.of : 'svg', caption: text(raw?.caption, 200), formula: text(raw?.formula, 240) })
    default:
      return kept(null)
  }
}

export function normalizeOp(raw, index) {
  return readOp(raw, index).op
}

// The op standing in for a picture that cannot be drawn: what it was meant
// to show (its caption; a plot's formulas as written), without an id yet.
export function missingFigure(raw, of) {
  return { t: 'missing', of, caption: text(raw?.caption ?? raw?.title, 200), formula: of === 'plot' ? rawFormulas(raw) : '' }
}

// Synced steps: an op's "at" is the sentence of the narration it is written
// during. Once any op of a step has one, every op gets one, never going back
// (a missing one repeats the previous). Steps without any stay unsynced.
function syncOps(ops, rawAts) {
  if (!rawAts.some(value => value !== null)) return
  let current = 0
  ops.forEach((op, index) => {
    current = Math.max(current, rawAts[index] ?? current)
    op.at = current
  })
}

function sentenceIndex(value) {
  const number = Number(value)
  return value !== null && value !== '' && Number.isInteger(number) && number >= 0 ? Math.min(19, number) : null
}

// Having worked a question by one of the learner's methods, the teacher looks
// back, in a line the learner does not see: { look_back: { method,
// word_for_word, lacks } } (host/prompts.js). Where the method lacks something
// the last step says so, which stays on screen once all is said: misfit, its
// name, and lacks, what.
const misfitOf = ({ misfit, lacks } = {}) => (typeof misfit === 'string' && misfit.trim() ? { misfit: text(misfit, 60), ...(typeof lacks === 'string' && lacks.trim() ? { lacks: text(lacks, 400) } : {}) } : {})
const lookedBack = ({ method, lacks } = {}) => (typeof lacks === 'string' && lacks.trim() ? misfitOf({ misfit: method, lacks }) : {})

// Ops get globally unique ids ("o1".."oN") so marks can point at earlier ops.
// A step's "goal" names the lesson objective it serves (0-based); "misfit", one
// of the learner's methods that is not enough for its question (lookedBack).
// problems, when given, collects each picture with something wrong with it:
// { op (its id on the board), kind, reasons, say (its step's narration),
// raw (the op as the model wrote it) }.
export function normalizeBoard(raw, { conceptIds = [], problems } = {}) {
  const sourceSteps = Array.isArray(raw) ? raw : Array.isArray(raw?.steps) ? raw.steps : []
  const steps = []
  let opCounter = 0
  let worked = false
  const idMap = new Map()
  let review = {}
  for (const rawStep of sourceSteps.slice(0, BOARD_LIMITS.steps + 1)) {
    if (rawStep?.look_back) {
      review = lookedBack(rawStep.look_back)
      continue
    }
    if (steps.length === BOARD_LIMITS.steps) break
    const say = text(rawStep?.say ?? rawStep?.narration ?? rawStep?.speech, BOARD_LIMITS.say)
    const ops = []
    const ats = []
    for (const rawOp of (Array.isArray(rawStep?.ops ?? rawStep?.board) ? rawStep.ops ?? rawStep.board : []).slice(0, BOARD_LIMITS.opsPerStep)) {
      const read = readOp(rawOp, opCounter)
      const op = read.op ?? (read.figure ? missingFigure(rawOp, read.figure) : null)
      if (!op) continue
      const originalId = typeof rawOp?.id === 'string' ? rawOp.id : null
      op.id = `o${++opCounter}`
      if (originalId) idMap.set(originalId, op.id)
      ops.push(op)
      ats.push(sentenceIndex(rawOp?.at))
      if (problems && read.problems.length) problems.push({ op: op.id, kind: read.figure, reasons: read.problems, say, raw: rawOp })
    }
    syncOps(ops, ats)
    let check = rawStep?.check ? normalizeItem(rawStep.check, steps.length, conceptIds) : null
    // One "show your working" check per board; later ones ask for the answer only.
    if (check?.kind === 'work') {
      if (worked) check = { ...check, kind: 'short' }
      else worked = true
    }
    if (!say && !ops.length && !check) continue
    const goal = sentenceIndex(rawStep?.goal)
    steps.push({ id: `s${steps.length + 1}`, say, ops, ...(goal !== null && goal < 12 ? { goal } : {}), ...misfitOf(rawStep), ...(check && check.kind !== 'order' ? { check: { ...check, id: `k${steps.length + 1}` } } : {}) })
  }
  // Point marks at the renumbered ops; drop marks that point nowhere.
  const known = new Set(steps.flatMap(step => step.ops.map(op => op.id)))
  for (const step of steps) {
    step.ops = step.ops.filter(op => {
      if (op.t !== 'mark') return true
      op.ref = idMap.get(op.ref) ?? op.ref
      return known.has(op.ref)
    })
  }
  if (!steps.length) throw new Error('lesson script has no steps')
  Object.assign(steps.at(-1), review)
  return { title: text(raw?.title, 160), steps }
}

// ── timing ──────────────────────────────────────────────────────────────────

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/gu
// A number as a voice reads it: digits with a decimal part, and a sign that
// is not the minus of "x-1".
const NUMBER = /(?:(?<![\p{L}\p{N}.])[-−])?\d+(?:\.\d+)?/gu
// A hyphen standing alone ("x - 1", "1-2" once its numbers are read) is
// read out; the one in "well-known" is not.
const LONE_HYPHEN = /(?<=^|\s)-|-(?=\s|$)/gu
// Symbols read out as words, by their syllables in Chinese: "×" 乘,
// "≈" 约等于, "%" 百分之, "²" 的平方. Greek letters take two, other
// superscripts and subscripts one.
const SYMBOL_SYLLABLES = Object.freeze({
  '×': 1, '·': 1, '⋅': 1, '÷': 2, '/': 1, '+': 1, '−': 1, '±': 2, '=': 2, '≈': 3, '≠': 3, '≡': 3, '∝': 3, '<': 2, '>': 2, '≤': 4, '≥': 4,
  '→': 1, '←': 1, '⇒': 2, '↔': 2, '⇔': 2, '%': 3, '‰': 3, '°': 1, '√': 2, '∛': 3, '∞': 3, '∫': 2, '∑': 2, '∏': 2, '∂': 2, '∇': 2,
  '∈': 2, '∉': 3, '⊂': 2, '∪': 1, '∩': 1, '∠': 1, '⊥': 2, '∥': 2, '△': 3, '′': 1, '″': 1, '²': 2, '³': 2,
})
const GREEK = /[Α-Ωα-ω]/u
const SCRIPT = /[¹⁰-₟]/u
// Pauses within a sentence (commas, colons, a dash) and at its end.
const MID_PAUSE = /[，、：；,;:]|[—–]+|…+/gu
const END_PAUSE = /[。！？!?]+|\.(?=\s|$)/gu
// Weighed against system and cloud voices reading numbers, formulas, units
// and the samples' narration.
const SYLLABLE_MS = 1000 / 4.4
// Digits are read a little quicker than other syllables.
const DIGIT_MS = SYLLABLE_MS * 0.85
const WORD_MS = 1000 / 2.6
// Short capitals and words without a vowel are spelled out: DNA, kJ, ln.
const LETTER_MS = 350
// A vowel with a mark (é, ư, ộ) is a vowel: "từ" and "vận" are words.
const spelled = word => [...word].length <= 4 && (word === word.toUpperCase() || !/[aeiouy]/iu.test(word.normalize('NFD')))
const MID_PAUSE_MS = 300
const END_PAUSE_MS = 400

// An integer read the Chinese way: 298 is 二百九十八 (five syllables), 10 is
// 十 and 2024 二千零二十四. Longer ones are mostly read digit by digit.
function integerSyllables(digits) {
  const value = digits.replace(/^0+(?=\d)/u, '')
  if (value.length > 4) return value.length
  let count = 0
  let gap = false
  for (let index = 0; index < value.length; index += 1) {
    const place = value.length - 1 - index
    if (value[index] === '0') {
      gap = count > 0
      continue
    }
    // 零 for the zeros before this digit.
    if (gap) count += 1
    gap = false
    count += place === 0 || (place === 1 && index === 0 && value[index] === '1') ? 1 : 2
  }
  return Math.max(1, count)
}

// 负, the integer, 点 and one syllable for each decimal digit.
function numberSyllables(token) {
  const unsigned = token.replace(/^[-−]/u, '')
  const [whole, fraction = ''] = unsigned.split('.')
  return (unsigned === token ? 0 : 1) + integerSyllables(whole) + (fraction ? 1 + fraction.length : 0)
}

// How long a narration takes to say at this rate: Chinese characters, words
// in other scripts, numbers, symbols and abbreviations as they are read out
// ("298" is five syllables, "ln10≈2.303" is not one word, DNA is three
// letters) and the pauses at punctuation. Vietnamese writes one syllable per
// word and is spoken about as fast as Chinese, so its words are timed as
// syllables, not as English words.
export function estimateSpeechMs(value, rate = 1) {
  let rest = String(value ?? '').normalize('NFC')
  const wordMs = writesVietnamese(rest) ? SYLLABLE_MS : WORD_MS
  let digits = 0
  rest = rest.replace(NUMBER, token => {
    digits += numberSyllables(token)
    return ' '
  })
  const pauses = (rest.match(MID_PAUSE) ?? []).length * MID_PAUSE_MS + (rest.match(END_PAUSE) ?? []).length * END_PAUSE_MS
  const cjk = (rest.match(CJK) ?? []).length
  let symbols = 0
  rest = rest.replace(CJK, ' ').replace(LONE_HYPHEN, () => {
    symbols += 1
    return ' '
  })
  let others = ''
  for (const char of rest) {
    const spoken = SYMBOL_SYLLABLES[char] ?? (GREEK.test(char) ? 2 : SCRIPT.test(char) ? 1 : 0)
    symbols += spoken
    others += spoken ? ' ' : char
  }
  let words = 0
  let letters = 0
  for (const word of others.replace(/[^\p{L}\p{M}'’]+/gu, ' ').split(' ')) {
    if (!word) continue
    if (spelled(word)) letters += [...word].length
    else words += 1
  }
  const ms = (cjk + symbols) * SYLLABLE_MS + digits * DIGIT_MS + words * wordMs + letters * LETTER_MS + pauses
  return Math.round(ms / Math.max(0.5, Math.min(2, rate || 1)))
}

export function opVisibleLength(op) {
  switch (op.t) {
    case 'title':
    case 'h':
    case 'p':
    case 'note':
      return op.text.length
    case 'math':
      return Math.min(80, op.tex.length)
    case 'list':
      return op.items.join(' ').length
    case 'table':
      return op.rows.flat().join(' ').length / 2
    case 'code':
      return Math.min(400, op.code.length / 2)
    default:
      return 60
  }
}

// How long writing an op takes on the board, before speed adjustments.
export function estimateWriteMs(op) {
  if (op.t === 'col' || op.t === 'page') return 0
  if (op.t === 'mark' || op.t === 'missing') return 600
  if (op.t === 'svg' || op.t === 'chart' || op.t === 'plot' || op.t === 'anim') return 2200
  return Math.min(7000, Math.max(450, opVisibleLength(op) * 55))
}

const sum = values => values.reduce((total, value) => total + value, 0)

// Writing should finish a little before the narration it goes with, so the
// last words land on a complete board. It speeds up at most to 0.35 of its
// natural time and slows down at most to 1.6 times it.
const WRITE_LEAD = 0.85
const writeScale = (target, total) => (total > 0 ? Math.min(1.6, Math.max(0.35, target / total)) : 1)

// The sentence of the narration each op of a synced step is written during,
// given how many sentences there are; null for an unsynced step.
export function opSentences(step, count) {
  if (!step?.say || !step.ops?.some(op => Number.isInteger(op.at))) return null
  const last = Math.max(0, count - 1)
  return step.ops.map(op => Math.min(Number.isInteger(op.at) ? op.at : 0, last))
}

// The sentence being spoken a fraction (0–1) of the way through a narration,
// given how long each sentence takes.
export function sentenceAtFraction(lengths, fraction) {
  const total = sum(lengths)
  if (lengths.length < 2 || !(total > 0)) return 0
  let passed = 0
  for (let index = 0; index < lengths.length; index += 1) {
    passed += lengths[index]
    if (fraction * total < passed) return index
  }
  return lengths.length - 1
}

// sentenceMs: how long each spoken sentence takes (at this rate). With it, a
// synced step gives each sentence's ops the time until the next sentence
// that has ops of its own, so a figure drawn during a short sentence does not
// hold back the sentences after it. speechMs, when also given (the length of
// real audio), stretches the sentences to it.
export function stepTiming(step, { rate = 1, speechMs, sentenceMs } = {}) {
  const sentences = Array.isArray(sentenceMs) && sentenceMs.length ? sentenceMs : null
  const speak = speechMs ?? (sentences ? sum(sentences) : estimateSpeechMs(step.say, rate))
  const writes = step.ops.map(estimateWriteMs)
  const owners = sentences ? opSentences(step, sentences.length) : null
  let scaled
  if (owners) {
    const stretch = sum(sentences) > 0 ? speak / sum(sentences) : 1
    const starts = []
    let passed = 0
    for (const length of sentences) {
      starts.push(passed * stretch)
      passed += length
    }
    scaled = writes.slice()
    for (let first = 0; first < owners.length;) {
      let end = first
      while (end < owners.length && owners[end] === owners[first]) end += 1
      const until = end < owners.length ? starts[owners[end]] : speak
      const scale = writeScale(Math.max(1, until - starts[owners[first]]) * WRITE_LEAD, sum(writes.slice(first, end)))
      for (let index = first; index < end; index += 1) scaled[index] = Math.round(writes[index] * scale)
      first = end
    }
  } else {
    const writeTotal = sum(writes)
    const target = speak > 0 ? speak * WRITE_LEAD : writeTotal
    const scale = target > 0 ? writeScale(target, writeTotal) : 1
    scaled = writes.map(value => Math.round(value * scale))
  }
  return { speechMs: speak, writeMs: scaled, durationMs: Math.max(speak, sum(scaled)) + 350 }
}

// What an op writes on the board, as lines of plain text; none for a mark or
// a turn of the page.
function opLines(op) {
  if (op.t === 'math') return [`$${op.tex}$`]
  if (op.t === 'list') return op.items.map(item => `• ${item}`)
  if (op.t === 'table') return [`| ${op.head.join(' | ')} |`, ...op.rows.map(row => `| ${row.join(' | ')} |`)]
  if (op.t === 'code') return [`\`\`\`${op.lang}\n${op.code}\n  \`\`\``]
  if (op.t === 'plot') return [`(plot: ${plotToSource(op)})`]
  if (op.t === 'missing') return [`(a ${op.of} that could not be drawn${op.caption || op.formula ? `: ${[op.caption, op.formula].filter(Boolean).join(' — ')}` : ''})`]
  if (op.text) return [op.text]
  return op.caption ? [`(${op.t}: ${op.caption})`] : []
}

// What a lesson taught, to read somewhere else (core/course-material.js): of
// each step what is on the board, then what was said to it.
export function taughtText(board) {
  return (board?.steps ?? []).map(step => [...(step.ops ?? []).flatMap(opLines), step.say].filter(Boolean).join('\n')).filter(Boolean).join('\n\n')
}

// Plain text of a script for prompts (Q&A context) and notes export. One
// longer than maxChars loses its end; with fromEnd, its start: where a
// lesson is now matters more than how it began.
export function boardToPlainText(board, { maxChars = 8000, uptoStep, fromEnd = false } = {}) {
  const lines = []
  for (const [index, step] of board.steps.entries()) {
    if (uptoStep !== undefined && index > uptoStep) break
    if (step.say) lines.push(`[${step.id}] ${step.say}`)
    for (const op of step.ops) lines.push(...opLines(op).map(line => `  ${line}`))
  }
  const output = lines.join('\n')
  if (output.length <= maxChars) return output
  if (!fromEnd) return `${output.slice(0, maxChars)}\n…`
  const last = output.slice(-maxChars)
  return `…\n${last.slice(last.indexOf('\n') + 1)}`
}

// missing: what a picture that could not be drawn is called, in the
// learner's language.
export function boardToMarkdown(board, { missing = 'Figure not drawn' } = {}) {
  const out = []
  if (board.title) out.push(`# ${board.title}`, '')
  for (const step of board.steps) {
    for (const op of step.ops) {
      if (op.t === 'missing') out.push(`> ⚠ ${missing}${op.caption ? ` · ${op.caption}` : ''}${op.formula ? ` · \`${op.formula.replace(/`/gu, '\'')}\`` : ''}`, '')
      else if (op.t === 'title') out.push(`## ${op.text}`, '')
      else if (op.t === 'h') out.push(`### ${op.text}`, '')
      else if (op.t === 'p') out.push(op.text, '')
      else if (op.t === 'math') out.push(`$$${op.tex}$$`, '')
      else if (op.t === 'list') out.push(...op.items.map((item, index) => (op.ordered ? `${index + 1}. ${item}` : `- ${item}`)), '')
      else if (op.t === 'note') out.push(`> ${op.text}`, '')
      else if (op.t === 'code') out.push(`\`\`\`${op.lang}`, op.code, '```', '')
      else if (op.t === 'plot') out.push(...plotToText(op).split('\n').map(line => `> 📈 ${line}`), '')
      else if (op.t === 'table') {
        const head = op.head.length ? op.head : op.rows[0].map(() => ' ')
        out.push(`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...op.rows.map(row => `| ${row.join(' | ')} |`), '')
      } else if (op.caption) out.push(`*${op.caption}*`, '')
    }
    if (step.say) out.push(`<!-- ${step.say.replace(/--/gu, '—')} -->`, '')
  }
  return out.join('\n').replace(/\n{3,}/gu, '\n\n').trim() + '\n'
}
