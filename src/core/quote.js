// What a learner selected to ask about: words on the board, on a page of a
// textbook, in a cheat sheet, in a question… Tidied and cut the same way for
// the screen, for the teacher and for what is kept.

import { fixCjkRadicals } from './cjk.js'

// text: the selection, a page of a textbook at most; around: what stands
// before it, and after it; figure: how a selected picture is drawn; title:
// what it was selected in.
export const QUOTE_LIMITS = Object.freeze({ text: 2400, around: 700, figure: 12_000, title: 160 })

// Where it can be selected. The teacher is told in words (host/prompts.js).
export const QUOTE_PLACES = Object.freeze(['board', 'transcript', 'caption', 'goals', 'page', 'question', 'mistake', 'paper', 'sheet', 'handout', 'notes', 'digest', 'card', 'method'])

// Text read off the page: no invisible characters, one space where there
// were several, no empty lines.
export function tidyQuote(value) {
  return fixCjkRadicals(value)
    .replace(/[\u200b-\u200d\u2060\ufeff]/gu, '')
    .split(/\r\n|\r|\n/u)
    .map(line => line.replace(/[\t\u00a0\u2000-\u200a\u3000 ]+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

// Cut at a formula's edge, never inside one: a half formula cannot be read.
const FORMULA = /(\$\$[^$]+\$\$|\$[^$\n]+\$)/u
// A formula is written longer than it looks.
const lengthOf = part => (FORMULA.test(part) ? Math.max(2, Math.min(24, Math.round(part.length / 3))) : [...part].length)

// The first `max` characters of a text, or the last with fromEnd; `measure`
// says how long a formula counts.
export function clipWords(value, max, { fromEnd = false, measure = part => part.length } = {}) {
  const parts = value.split(FORMULA).filter(Boolean)
  if (parts.reduce((sum, part) => sum + measure(part), 0) <= max) return value
  const kept = []
  let left = max
  for (const part of fromEnd ? parts.reverse() : parts) {
    if (measure(part) <= left) {
      kept.push(part)
      left -= measure(part)
      continue
    }
    if (!FORMULA.test(part) && left > 0) kept.push(fromEnd ? [...part].slice(-left).join('') : [...part].slice(0, left).join(''))
    break
  }
  return fromEnd ? `…${kept.reverse().join('').trimStart()}` : `${kept.join('').trimEnd()}…`
}

// A selection in one line: beside the question it goes with, in the
// transcript, as a title.
export function quoteLine(value, max = 48) {
  return clipWords(tidyQuote(value).replace(/\n/gu, ' '), max, { measure: lengthOf })
}

// A picture on the board: its caption, and how it is drawn (figure), since
// there is nothing else to read in it. null for what is written in words.
const PICTURES = new Set(['svg', 'chart', 'plot', 'anim', 'missing'])
export function pictureQuote(op) {
  if (!PICTURES.has(op?.t)) return null
  const { id, at, fixed, redraw, poster, ...drawn } = op
  // The markup itself, not a string of it in JSON: shorter, and easier to read.
  const figure = op.t === 'svg' ? op.svg : JSON.stringify(drawn)
  return { text: tidyQuote(op.caption || op.title || op.formula || ''), figure: String(figure ?? '').slice(0, QUOTE_LIMITS.figure) }
}

// A selection as the browser sends it, checked; null when nothing is left to
// ask about. (A picture without a caption comes with words for it.)
export function cleanQuote(raw) {
  const words = (key, max, options) => (typeof raw?.[key] === 'string' ? clipWords(tidyQuote(raw[key].slice(0, max * 8)), max, options) : '')
  const text = words('text', QUOTE_LIMITS.text)
  const figure = typeof raw?.figure === 'string' ? raw.figure.trim().slice(0, QUOTE_LIMITS.figure) : ''
  if (!text) return null
  const title = quoteLine(words('title', QUOTE_LIMITS.title), QUOTE_LIMITS.title)
  const before = words('before', QUOTE_LIMITS.around, { fromEnd: true })
  const after = words('after', QUOTE_LIMITS.around)
  return {
    text,
    from: QUOTE_PLACES.includes(raw.from) ? raw.from : null,
    ...(title ? { title } : {}),
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
    ...(figure ? { figure } : {}),
  }
}

// What the learner asked, with what they asked it about, in one line: how a
// kept question is named.
export function quotedQuestion(quote, question = '') {
  const about = quote?.text ? `“${quoteLine(quote.text, 80)}”` : ''
  return [about, String(question ?? '').trim()].filter(Boolean).join(' ')
}
