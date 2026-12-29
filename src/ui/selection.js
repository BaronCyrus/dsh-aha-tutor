// Reading what is selected on the page: which words, in the form the teacher
// should get them, and where to put the buttons beside them. Works on DOM
// nodes but needs no browser, so it can be tested without one.

import { clipWords, tidyQuote } from '../core/quote.js'

const BLOCKS = /^(?:address|article|aside|blockquote|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|tfoot|thead|tr|ul)$/iu
// What is on the page without being part of the text: controls, pictures. A
// control made of the text itself says so: a page number that opens its page,
// an option of a question (data-quote).
const LEFT_OUT = /^(?:audio|button|canvas|iframe|input|noscript|script|select|style|svg|template|textarea|video)$/iu

const isElement = node => node?.nodeType === 1
const classed = (node, name) => (node.getAttribute?.('class') ?? '').split(/\s+/u).includes(name)
const indexOf = node => Array.prototype.indexOf.call(node.parentNode.childNodes, node)

// The whole formula a node is in (the display box around it, when it has
// one), or null. KaTeX lays a formula out twice, for the eye and for screen
// readers, so its text is of no use: the TeX it was written in is.
function formulaAround(node, root) {
  let found = null
  for (let at = node; at && at !== root; at = at.parentNode) if (isElement(at) && (classed(at, 'katex') || classed(at, 'katex-display'))) found = at
  return found
}
function texOf(formula) {
  const annotation = formula.querySelector?.('annotation')
  return String(annotation?.textContent ?? '').trim()
}

// Two points of the page ({ node, offset }, as a Range has them) moved out
// to the edges of the formulas they are in: half a formula cannot be asked
// about.
export function wholeFormulas(root, { start, end }) {
  const first = start && formulaAround(start.node, root)
  const last = end && formulaAround(end.node, root)
  return {
    start: first ? { node: first.parentNode, offset: indexOf(first) } : start,
    end: last ? { node: last.parentNode, offset: indexOf(last) + 1 } : end,
  }
}

// The words of `root` from one point to another (null: from its start, to
// its end), as they read: blocks and list items on lines of their own, table
// cells apart, an option on one line, formulas as $…$. raw: as read, before
// it is tidied.
export function wordsBetween(root, { start = null, end = null, raw = false } = {}) {
  let inside = !start
  let past = false
  let out = ''
  let option = false
  // A formula has the spacing of the text around it; only a letter or a digit
  // right beside its $ is set apart.
  let formula = false
  const line = () => {
    if (!inside || !out || out.endsWith('\n')) return
    out += option ? ' ' : '\n'
  }
  const visit = node => {
    if (past) return
    if (node.nodeType === 3) {
      const text = node.data ?? node.nodeValue ?? ''
      if (node === start?.node) inside = true
      const from = node === start?.node ? start.offset : 0
      const to = node === end?.node ? end.offset : text.length
      const words = inside ? text.slice(from, to) : ''
      if (words) {
        out += formula && /^[a-z\d$]/iu.test(words) ? ` ${words}` : words
        formula = false
      }
      if (node === end?.node) past = true
      return
    }
    if (!isElement(node)) return
    const tag = node.localName ?? node.tagName
    if (classed(node, 'katex') || classed(node, 'katex-display')) {
      const tex = inside ? texOf(node) : ''
      if (tex) {
        out += `${/[a-z\d$]$/iu.test(out) ? ' ' : ''}$${tex.replace(/\s+/gu, ' ')}$`
        formula = true
      }
      return
    }
    if (/^br$/iu.test(tag)) {
      if (inside) out += '\n'
      return
    }
    const has = name => node.getAttribute(name) !== null
    const skipped = (LEFT_OUT.test(tag) && !has('data-page-link') && !has('data-quote')) || node.getAttribute('aria-hidden') === 'true' || has('data-no-quote')
    const block = node !== root && (BLOCKS.test(tag) || has('data-quote'))
    if (block && !skipped) line()
    const outer = option
    option ||= has('data-quote')
    if (inside && block && !skipped && /^li$/iu.test(tag)) out += '• '
    const children = node.childNodes
    for (let index = 0; index < children.length && !past; index += 1) {
      if (start?.node === node && start.offset === index) inside = true
      if (end?.node === node && end.offset === index) past = true
      // The points may lie in what is left out.
      if (!past && (!skipped || holds(children[index], start) || holds(children[index], end))) {
        const before = out
        visit(children[index])
        if (skipped) out = before
      }
    }
    if (start?.node === node && start.offset >= children.length) inside = true
    if (end?.node === node && end.offset >= children.length) past = true
    option = outer
    // Cut off inside a block, the line it is on goes on.
    if (block && !skipped && !past) line()
    else if (/^t[dh]$/iu.test(tag) && inside && !past && node.nextSibling) out += ' | '
  }
  visit(root)
  return raw ? out : tidyQuote(out)
}
const holds = (node, point) => Boolean(point) && (node === point.node || Boolean(node.contains?.(point.node)))

// What is selected inside `element`, when some of it is: its words with what
// stands around them (up to `around` characters on each side), or null when
// there is nothing to ask about in it. range: { startContainer, … }, clipped
// to the element, since a drag often ends just outside it. flow: for text
// broken into printed lines, what joins them again (it needs the whole page
// to tell a full line from a short one).
const FROM = '\ue000'
const TO = '\ue001'
export function selectedWords(element, range, { around = 240, flow = null } = {}) {
  const inside = node => node === element || element.contains(node)
  const points = wholeFormulas(element, {
    start: inside(range.startContainer) ? { node: range.startContainer, offset: range.startOffset } : null,
    end: inside(range.endContainer) ? { node: range.endContainer, offset: range.endOffset } : null,
  })
  const read = part => wordsBetween(element, { ...part, raw: true })
  const parts = [points.start ? read({ end: points.start }) : '', read(points), points.end ? read({ start: points.end }) : '']
  const [before, text, after] = flow ? flow(`${parts[0]}${FROM}${parts[1]}${TO}${parts[2]}`).split(/[\ue000\ue001]/u) : parts
  if (!/[\p{L}\p{N}]/u.test(text)) return null
  return { text: tidyQuote(text), ...beside(before, after, around) }
}

// The same for a whole block of the element (a formula, a line on the board).
export function wordsAround(element, block, around = 240) {
  const at = indexOf(block)
  return beside(wordsBetween(element, { end: { node: block.parentNode, offset: at } }), wordsBetween(element, { start: { node: block.parentNode, offset: at + 1 } }), around)
}

function beside(first, last, around) {
  const before = clipWords(tidyQuote(first), around, { fromEnd: true })
  const after = clipWords(tidyQuote(last), around)
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) }
}

// The line of a code block that a point of the page is in, as a Range, or
// null on an empty one.
export function codeLine(block, event) {
  const at = document.caretPositionFromPoint?.(event.clientX, event.clientY) ?? document.caretRangeFromPoint?.(event.clientX, event.clientY)
  const node = at?.offsetNode ?? at?.startContainer
  const offset = at?.offset ?? at?.startOffset
  if (node?.nodeType !== 3 || !block.contains(node)) return null
  const [from, to] = lineAround(node.data, offset)
  if (!node.data.slice(from, to).trim()) return null
  const range = document.createRange()
  range.setStart(node, from)
  range.setEnd(node, to)
  return range
}

// Where the line around a place in a text begins and ends, without the
// blank it is indented by.
export function lineAround(text, offset) {
  const start = text.lastIndexOf('\n', offset - 1) + 1
  const next = text.indexOf('\n', offset)
  const end = next < 0 ? text.length : next
  return [start + (/^[ \t]*/u.exec(text.slice(start, end))[0].length), end]
}

// Where the buttons go ({ x, y } of their top left corner): under the end of
// the selection, or over its start when it was selected backwards or there is
// no room below; always inside the view. at: the line of the selection they
// belong to ({ left, right, top, bottom }) and `x`, where on it; size: theirs;
// view: the room there is. All in window coordinates.
const GAP = 8
export function besideSelection(at, size, view, { above = false } = {}) {
  const x = Math.max(view.left + GAP, Math.min(view.right - GAP - size.width, at.x - size.width / 2))
  const over = at.top - GAP - size.height
  const under = at.bottom + GAP
  const fitsOver = over >= view.top + GAP
  const fitsUnder = under + size.height <= view.bottom - GAP
  const y = above ? (fitsOver || !fitsUnder ? over : under) : fitsUnder || !fitsOver ? under : over
  return { x: Math.round(x), y: Math.round(Math.max(view.top + GAP, Math.min(view.bottom - GAP - size.height, y))) }
}

// The part of an element that can be seen: what every scrolling box around
// it leaves of it, up to `root`.
export function visibleBox(node, root, styleOf = element => getComputedStyle(element)) {
  const box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
  for (let at = isElement(node) ? node : node?.parentElement; at; at = at.parentElement) {
    if (at === root || /auto|scroll|hidden|clip/u.test(styleOf(at).overflow ?? '')) {
      const edge = at.getBoundingClientRect()
      box.left = Math.max(box.left, edge.left)
      box.top = Math.max(box.top, edge.top)
      box.right = Math.min(box.right, edge.right)
      box.bottom = Math.min(box.bottom, edge.bottom)
    }
    if (at === root) break
  }
  return box
}

// Whether the learner has just selected something in an element: a click that
// ends a selection is not a click on what is under it (a card that turns
// over, a line of the transcript to go back to).
export function selectingIn(element) {
  const selection = globalThis.window?.getSelection?.()
  if (!element || !selection || selection.isCollapsed || !selection.rangeCount) return false
  return selection.getRangeAt(0).intersectsNode(element)
}
