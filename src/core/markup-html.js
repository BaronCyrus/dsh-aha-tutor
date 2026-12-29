// Markdown with formulas, as cards and questions are written, turned into
// the HTML a field of an Anki note holds. Formulas become \(…\) and \[…\],
// which Anki typesets itself. All other text is escaped: markup written by a
// model or a book shows as text and never works as markup.

const HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>]/gu, char => HTML[char])
}

const attribute = value => String(value).replace(/[&<>"]/gu, char => HTML[char])

// What Anki itself reads in a field, in code and formulas as well: sounds,
// spoken text and its old LaTeX.
const ANKI_TAG = /\[(?=\/?(?:sound:|anki:|latex\]|\${1,2}\]))/giu
const plain = value => escapeHtml(value).replace(ANKI_TAG, '&#91;')

// Pieces taken out of a line before its styles are read, each standing in
// it as one private character pair around its number.
const HELD = /\uE000(\d+)\uE001/gu
const PRIVATE = /[\uE000\uE001]/gu

const PIECE = new RegExp([
  '(`+)(?!`)([\\s\\S]*?[^`])\\1(?!`)', // `code`
  '\\$\\$([^$]+?)\\$\\$', // $$formula$$
  '\\\\\\[([\\s\\S]+?)\\\\\\]', // \[formula\]
  '\\\\\\(([\\s\\S]+?)\\\\\\)', // \(formula\)
  '\\$((?:\\\\[\\s\\S]|[^$\\\\\\n])+?)\\$', // $formula$
  '\\\\([\\\\`*_{}[\\]()#+\\-.!$~|<>&])', // \* and the like
  '!\\[([^\\]\\n]*)\\]\\([^()\\s]*(?:\\s+"[^"\\n]*")?\\)', // ![picture](…)
  '\\[([^\\]\\n]+)\\]\\((https?://[^()\\s]+)\\)', // [link](https://…)
].join('|'), 'gu')

// "$5 and $10" holds no formula: one starts and ends with something, and no
// number follows it, unless it reads like a formula all the same.
function isFormula(body, next) {
  if (/[\\^_=]/u.test(body)) return true
  return !/^\s|\s$/u.test(body) && !(/\d/u.test(next) && /\s/u.test(body))
}

// Shorthands KaTeX has for the pages here and Anki's MathJax does not.
const SHORTHAND = { R: '\\mathbb{R}', N: '\\mathbb{N}', Z: '\\mathbb{Z}', argmax: '\\operatorname*{arg\\,max}', argmin: '\\operatorname*{arg\\,min}', bm: '\\boldsymbol', degree: '{}^{\\circ}' }
const spelled = tex => tex.replace(/\\\\|\\(R|N|Z|argmax|argmin|bm|degree)(?![A-Za-z])/gu, (all, name) => (name ? SHORTHAND[name] : all))

// The mark that begins a formula must not make one of Anki's tags with what
// follows it, hence the space.
const typeset = (tex, [open, close]) => {
  const body = plain(spelled(tex).replace(/\s*\n\s*/gu, ' ').trim())
  return `${open}${/^(?:sound:|anki:|latex\])/iu.test(body) ? ' ' : ''}${body}${close}`
}
const DISPLAY = ['\\[', '\\]']
const INLINE = ['\\(', '\\)']

// Takes code, formulas, links and escaped characters out of a text, so that
// a "*" or a "|" in one of them means nothing. Returns [the text, put back].
function holding(value) {
  const held = []
  const hold = html => `\uE000${held.push(html) - 1}\uE001`
  const standIn = ([, , code, block, bracketed, parenthesized, inline, escaped, picture, label, address]) => {
    if (code !== undefined) return hold(`<code>${plain(code.replace(/^ (.*\S.*) $/su, '$1'))}</code>`)
    if (block !== undefined) return hold(typeset(block, DISPLAY))
    if (bracketed !== undefined) return hold(typeset(bracketed, DISPLAY))
    if (parenthesized !== undefined) return hold(typeset(parenthesized, INLINE))
    if (inline !== undefined) return hold(typeset(inline, INLINE))
    if (escaped !== undefined) return hold(escaped === '[' ? '&#91;' : escapeHtml(escaped))
    if (picture !== undefined) return picture
    return hold(`<a href="${attribute(address)}">${plain(label)}</a>`)
  }
  const scan = new RegExp(PIECE, 'gu')
  let text = ''
  let from = 0
  for (let match = scan.exec(value); match; match = scan.exec(value)) {
    // A "$" that begins no formula stands alone, and the next one may begin
    // one: "$5, and $x$".
    const alone = match[6] !== undefined && !isFormula(match[6], value.charAt(scan.lastIndex))
    if (alone) scan.lastIndex = match.index + 1
    text += value.slice(from, match.index) + (alone ? '$' : standIn(match))
    from = scan.lastIndex
  }
  text += value.slice(from)
  const back = html => html.replace(HELD, (all, index) => held[index])
  return [text, back]
}

// A "*" between Latin letters or digits is a times sign ("2*3*4"); beside
// Chinese, which has no spaces, it can still open a style. "&lt;" is a sign
// written out, as in any Markdown, and still no markup.
function styled(text) {
  const signs = plain(text).replace(/&amp;(lt|gt|amp|quot|nbsp|#39);/gu, '&$1;')
  const html = signs
    .replace(/\*\*(?=[^\s*])([^\n]+?)(?<=[^\s*])\*\*/gu, '<b>$1</b>')
    .replace(/(?<![\p{L}\p{N}_])__(?=[^\s_])([^\n]+?)(?<=[^\s_])__(?![\p{L}\p{N}_])/gu, '<b>$1</b>')
    .replace(/(?<![*A-Za-z0-9])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![*A-Za-z0-9])/gu, '<i>$1</i>')
    .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, '<i>$1</i>')
    .replace(/~~(?=\S)([^\n]+?)(?<=\S)~~/gu, '<s>$1</s>')
  // Styles that overlap ("*a **b* c**") say nothing: the text stays as it is.
  const open = []
  const nested = [...html.matchAll(/<(\/?)([bis])>/gu)].every(([, end, name]) => (end ? open.pop() === name : open.push(name)))
  return nested ? html : signs
}

function inlineHtml(value) {
  const [text, back] = holding(value)
  return back(styled(text)).replace(/[ \t]*\n[ \t]*/gu, '<br>')
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})[^`]*$/u
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/u
const RULE = /^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$/u
const QUOTE = /^\s{0,3}>\s?/u
const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(?=\S)/u
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/u
const DISPLAYS = [['$$', '$$'], ['\\[', '\\]']]

// The cells of a table's row; a "|" inside a formula or code is not a border.
function cellsOf(line) {
  const [text, back] = holding(line.trim())
  return text.replace(/^\||\|$/gu, '').split('|').map(cell => back(styled(cell.trim())))
}

const tableAt = (lines, index) => lines[index].includes('|') && lines[index + 1]?.includes('-') && TABLE_RULE.test(lines[index + 1]) && (lines[index + 1].includes('|') || !lines[index].trim().slice(1, -1).includes('|'))
const displayAt = line => DISPLAYS.find(([open]) => line.trimStart().startsWith(open))
const starts = (lines, index) => FENCE.test(lines[index]) || HEADING.test(lines[index]) || RULE.test(lines[index]) || QUOTE.test(lines[index]) || ITEM.test(lines[index]) || tableAt(lines, index)

function blocks(lines) {
  const out = []
  let index = 0
  const take = keep => {
    const from = index
    while (index < lines.length && keep(lines[index], index)) index += 1
    return lines.slice(from, index)
  }
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }
    const fence = FENCE.exec(line)
    if (fence) {
      index += 1
      const code = take(next => !(next.trim().startsWith(fence[1]) && !next.trim().slice(fence[1].length).trim()))
      index += 1
      out.push(`<pre><code>${plain(code.join('\n')).replace(/\n/gu, '<br>')}</code></pre>`)
      continue
    }
    const display = displayAt(line)
    if (display) {
      // A formula on lines of its own, up to the line that ends it.
      const rest = lines.slice(index).join('\n').trimStart()
      const end = rest.indexOf(display[1], display[0].length)
      const after = end < 0 ? null : rest.slice(end + display[1].length).split('\n')[0]
      if (end > display[0].length && !after.trim()) {
        const body = rest.slice(display[0].length, end)
        out.push(typeset(body, DISPLAY))
        index += body.split('\n').length
        continue
      }
    }
    const heading = HEADING.exec(line)
    if (heading) {
      out.push(`<div><b>${inlineHtml(heading[1])}</b></div>`)
      index += 1
      continue
    }
    if (RULE.test(line)) {
      out.push('<hr>')
      index += 1
      continue
    }
    if (QUOTE.test(line)) {
      out.push(`<blockquote>${wrapped(blocks(take(next => QUOTE.test(next)).map(next => next.replace(QUOTE, ''))))}</blockquote>`)
      continue
    }
    if (tableAt(lines, index)) {
      const head = cellsOf(line)
      index += 2
      const rows = take(next => next.trim() && next.includes('|')).map(cellsOf)
      const row = (cells, tag) => `<tr>${head.map((_, column) => `<${tag}>${cells[column] ?? ''}</${tag}>`).join('')}</tr>`
      out.push(`<table>${row(head, 'th')}${rows.map(cells => row(cells, 'td')).join('')}</table>`)
      continue
    }
    const item = ITEM.exec(line)
    if (item) {
      out.push(list(item))
      continue
    }
    const first = index
    out.push(`<p>${inlineHtml(take((next, at) => next.trim() && (at === first || (!starts(lines, at) && !displayAt(next)))).join('\n').trim())}</p>`)
  }
  return out

  // Items at the same depth, each with what is indented under it.
  function list([, indent, marker]) {
    const ordered = /\d/u.test(marker)
    const sibling = next => {
      const found = ITEM.exec(next)
      return found && found[1].length <= indent.length + 1 && /\d/u.test(found[2]) === ordered
    }
    const items = []
    while (index < lines.length && sibling(lines[index]) && !RULE.test(lines[index])) {
      const [lead] = ITEM.exec(lines[index])
      const own = [lines[index].slice(lead.length)]
      index += 1
      own.push(...take((next, at) => {
        if (next.trim()) return /^\s*/u.exec(next)[0].length > indent.length + 1 || (lines[at - 1].trim() && !starts(lines, at))
        const later = lines.slice(at).find(entry => entry.trim())
        return Boolean(later) && /^\s*/u.exec(later)[0].length > indent.length + 1
      }))
      const under = Math.min(...own.slice(1).filter(entry => entry.trim()).map(entry => /^\s*/u.exec(entry)[0].length), lead.length)
      items.push(`<li>${wrapped(blocks([own[0], ...own.slice(1).map(entry => entry.slice(Math.min(under, /^\s*/u.exec(entry)[0].length)))]))}</li>`)
      // A blank line between two items of one list.
      const next = lines.findIndex((entry, at) => at >= index && entry.trim())
      if (next > index && sibling(lines[next])) index = next
    }
    const start = Number.parseInt(marker, 10)
    return ordered ? `<ol${start === 1 ? '' : ` start="${start}"`}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`
  }
}

// A single paragraph needs no element of its own; nor does the first of an
// item, before its sublist.
function wrapped(parts) {
  return parts.length && parts[0].startsWith('<p>') && parts.filter(part => part.startsWith('<p>')).length === 1 ? [parts[0].slice(3, -4), ...parts.slice(1)].join('') : parts.join('')
}

export function markupHtml(value) {
  return wrapped(blocks(String(value ?? '').replace(PRIVATE, '').replace(/\r\n?/gu, '\n').replace(/\t/gu, '    ').split('\n')))
}
