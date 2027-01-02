// Models wrap JSON in prose or code fences, cut it off at the token limit, or
// leave trailing commas. These helpers recover the structure when possible
// and say clearly when they cannot.

export class JsonExtractError extends Error {
  constructor(message, { cause, text } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'JsonExtractError'
    this.preview = typeof text === 'string' ? text.slice(0, 200) : undefined
  }
}

const FENCE = /```(?:json|jsonl|javascript|js)?\s*\n?([\s\S]*?)```/giu

function stripTrailingCommas(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      continue
    }
    if (char === ',') {
      let next = index + 1
      while (next < text.length && /\s/u.test(text[next])) next += 1
      if (text[next] === '}' || text[next] === ']') continue
    }
    out += char
  }
  return out
}

// A key whose opening quote the model left out, as in
// {"text":"…",at":0} (DeepSeek-V4.1-Flash did that to every op of a board,
// 2026-12-21), quoted again: outside strings, right after { or , a name
// followed by ": gets its quote back. Text inside strings is left alone.
export function quoteBareKeys(text) {
  let out = ''
  let inString = false
  let escaped = false
  let keyNext = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (keyNext) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*(?=":)/u.exec(text.slice(index, index + 64))?.[0]
      if (name) {
        out += `"${name}"`
        index += name.length
        keyNext = false
        continue
      }
    }
    if (char === '"') inString = true
    if (!/\s/u.test(char)) keyNext = char === '{' || char === ','
    out += char
  }
  return out
}

// Backslashes a model forgot to double: "$\\Delta x$" written into a string as
// \Delta is no JSON, and cost a board its first step (DeepSeek-V4.1-Flash,
// 2026-12-31). What JSON knows as an escape stays, and \' is an apostrophe.
export function mendEscapes(text) {
  return text.replace(/\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})|\\'?/gu, match => ({ '\\': '\\\\', '\\\'': '\'' }[match] ?? match))
}

// The same slip where JSON does know the escape: \frac is read as a form feed
// and "rac", \theta as a tab and "heta". No text has a form feed or a
// backspace before a letter; a tab or a line break inside a formula is one of
// these commands when the letters after it say so.
const SWALLOWED = { '\t': 't', '\r': 'r', '\n': 'n' }
const COMMANDS = new Set([
  'tag', 'tan', 'tanh', 'tau', 'tbinom', 'text', 'textbf', 'textcolor', 'textit', 'textrm', 'textstyle', 'tfrac', 'therefore', 'theta', 'tilde', 'times', 'to', 'top', 'triangle', 'triangleq',
  'rangle', 'rbrace', 'rbrack', 'rceil', 'rfloor', 'rho', 'right', 'rightarrow', 'rightharpoonup', 'rightleftharpoons', 'rm', 'rvert', 'rVert',
  'nabla', 'ncong', 'ne', 'nearrow', 'neg', 'neq', 'nexists', 'ngeq', 'ngtr', 'ni', 'nleq', 'nless', 'nmid', 'nolimits', 'nonumber', 'not', 'notin', 'nparallel', 'nsim', 'nsubseteq', 'nu', 'nwarrow',
])

// A formula of its own may be written over several lines, and one of them may
// begin with e or u. That its breaks are breaks shows in any of them that no
// letter follows, or that stands behind \\ or \begin{…}. Nor does a \ne ever
// stand before e^x or e = 2. A formula within a sentence has no lines.
const IN_LINES = /[\r\n](?![A-Za-z])|(?:\\\\|\\begin\{[a-z]+\*?\}(?:\{[^{}]*\})?)[ \t]*\n/u
function mendFormula(formula, own) {
  const inLines = own && IN_LINES.test(formula)
  return formula.replace(/([\t\r\n])([A-Za-z]+)/gu, (whole, char, rest, at) => {
    const command = `${SWALLOWED[char]}${rest}`
    const isBreak = char === '\n' && (inLines || (own && rest === 'e' && /^\s*[\^_=&']/u.test(formula.slice(at + 2))))
    return COMMANDS.has(command) && !isBreak ? `\\${command}` : whole
  })
}

function mendText(value, key) {
  if (!/[\b\f\t\r\n]/u.test(value)) return value
  const text = value.replace(/\f(?=[a-z])/gu, '\\f').replace(/[\b](?=[a-z])/gu, '\\b')
  return key === 'tex' ? mendFormula(text, true) : text.replace(/(\$\$?)([^$]+)\1/gu, (whole, mark, formula) => `${mark}${mendFormula(formula, mark === '$$')}${mark}`)
}

// Every string of an answer so mended. Program code, drawings and the files
// of a project are left as they are.
const VERBATIM = new Set(['code', 'html', 'svg', 'content'])
function mended(value, key) {
  if (typeof value === 'string') return VERBATIM.has(key) ? value : mendText(value, key)
  if (Array.isArray(value)) return value.map(entry => mended(entry, key))
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, mended(entry, name)])) : value
}

// Find the first balanced {...} or [...] starting at or after `from`.
function balancedSlice(text, from = 0) {
  const start = text.slice(from).search(/[{[]/u)
  if (start < 0) return undefined
  const begin = from + start
  const stack = []
  let inString = false
  let escaped = false
  for (let index = begin; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{' || char === '[') stack.push(char)
    else if (char === '}' || char === ']') {
      const open = stack.pop()
      if ((char === '}' && open !== '{') || (char === ']' && open !== '[')) return undefined
      if (stack.length === 0) return { begin, end: index + 1, text: text.slice(begin, index + 1) }
    }
  }
  return { begin, end: text.length, text: text.slice(begin), truncated: true, stack }
}

// Close an object/array cut off by the token limit: drop the dangling
// partial member, then close every open bracket.
export function repairTruncated(text) {
  let body = text
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const closed = closeOpen(body)
    if (closed !== undefined) {
      try {
        return JSON.parse(stripTrailingCommas(closed))
      } catch {
        // fall through and trim further
      }
    }
    const cut = Math.max(body.lastIndexOf(','), body.lastIndexOf('{'), body.lastIndexOf('['))
    if (cut <= 0) break
    body = body.slice(0, body[cut] === ',' ? cut : cut + 1)
  }
  throw new JsonExtractError('model output was truncated beyond repair', { text })
}

function closeOpen(text) {
  const stack = []
  let inString = false
  let escaped = false
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{' || char === '[') stack.push(char)
    else if (char === '}' || char === ']') stack.pop()
  }
  if (inString) return undefined
  return text + stack.reverse().map(open => (open === '{' ? '}' : ']')).join('')
}

export function extractJson(raw, { allowTruncated = true } = {}) {
  if (raw !== null && typeof raw === 'object') return raw
  const text = String(raw ?? '').replace(/^﻿/u, '').trim()
  if (!text) throw new JsonExtractError('model returned an empty response', { text })

  const candidates = []
  for (const match of text.matchAll(FENCE)) candidates.push(match[1].trim())
  candidates.push(text)
  // Keys that lost their opening quote are mended first, before a broken
  // string could make the rest look cut off. Valid JSON never changes.
  // So are backslashes left single, which valid JSON has none of.
  for (const [index, candidate] of candidates.entries()) candidates[index] = mendEscapes(quoteBareKeys(candidate))

  let lastError
  for (const candidate of candidates) {
    try {
      return mended(JSON.parse(candidate))
    } catch (error) {
      lastError = error
    }
    const slice = balancedSlice(candidate)
    if (slice === undefined) continue
    if (!slice.truncated) {
      try {
        return mended(JSON.parse(stripTrailingCommas(slice.text)))
      } catch (error) {
        lastError = error
      }
    } else if (allowTruncated) {
      try {
        return mended(repairTruncated(slice.text))
      } catch (error) {
        lastError = error
      }
    }
  }
  throw new JsonExtractError('model output did not contain valid JSON', { cause: lastError, text })
}

// The objects of a line that holds more than one, as their texts: others right
// behind the first, or brackets closed once too often, which a model did at the
// end of every step and so lost the whole board (DeepSeek-V4.1-Flash,
// 2027-01-02). null when anything else is between them or behind the last.
const BETWEEN = /^[\s,\]}]*$/u
function objectsIn(line) {
  const found = []
  let at = 0
  while (!BETWEEN.test(line.slice(at))) {
    const slice = balancedSlice(line, at)
    if (!slice || slice.truncated || !BETWEEN.test(line.slice(at, slice.begin))) return null
    found.push(slice.text)
    at = slice.end
  }
  return found
}

function parseLine(line) {
  let first
  for (const mend of [text => text, quoteBareKeys, text => mendEscapes(quoteBareKeys(text))]) {
    try {
      return [mended(JSON.parse(stripTrailingCommas(mend(line))))]
    } catch (error) {
      first ??= error
    }
  }
  // Two steps on one line (DeepSeek-V4.1-Flash, 2026-12-31), or one and more.
  const within = objectsIn(line)
  if (within?.length && within[0] !== line) return within.flatMap(parseLine)
  throw first
}

// JSON Lines: one object per line. Lines that fail to parse are reported so a
// streaming consumer can keep the good ones. `final` marks the end of the
// stream, so a last line without a newline still counts.
export function parseJsonLines(raw, { final = true } = {}) {
  const text = String(raw ?? '').replace(/```(?:jsonl|json)?/giu, '')
  const lines = text.split(/\r?\n/u)
  const rest = final ? '' : lines.pop() ?? ''
  const items = []
  const errors = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || !/^[{[]/u.test(trimmed)) continue
    try {
      items.push(...parseLine(trimmed))
    } catch (error) {
      errors.push({ line: trimmed.slice(0, 120), message: error.message })
    }
  }
  return { items, errors, rest }
}
