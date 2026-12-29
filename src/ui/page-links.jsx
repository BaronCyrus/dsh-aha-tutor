// Page numbers that open the page they name. Wherever the plugin shows one
// (a lesson's pages, a cheat sheet's source, "见课本第12页" on the board or in
// an explanation), a click asks the nearest PagesContext to show that page:
// the classroom beside its board, everything else in a layer over the page
// (PageLayer.jsx). Without a context a page number is plain text, as on an
// exported board.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { pageMentions } from '../core/citations.js'
import { namedParts } from '../core/pages.js'
import { useApp } from './hooks.js'

// { open(target), scope }. target: { materialId, place | chunk | section,
// quote? } (see core/pages.js placeOf), or { name, scope } for a page named
// in text. scope: whose materials a named page is looked for in (host/
// originals.js); null where none of them has pages, and names stay text.
export const PagesContext = createContext(null)

// The materials to look in for a scope: [{ id, title, paged }], with where a
// lesson starts in them. The answer is kept for a moment, since every question
// of a review asks for its course's.
const KEPT_MS = 15_000
const asked = new WeakMap()
function askBooks(api, scope) {
  if (!asked.has(api)) asked.set(api, new Map())
  const answers = asked.get(api)
  const key = JSON.stringify(scope)
  const known = answers.get(key)
  if (known && Date.now() - known.at < KEPT_MS) return known.value
  const value = api.call('material/books', { scope })
  answers.set(key, { at: Date.now(), value })
  value.catch(() => answers.delete(key))
  if (answers.size > 50) answers.delete(answers.keys().next().value)
  return value
}

const NONE = Object.freeze({ books: [], start: null })
export function useBooks(scope) {
  const { api } = useApp()
  const key = scope ? JSON.stringify(scope) : ''
  const [state, setState] = useState({ key: '', ...NONE })
  useEffect(() => {
    if (!key) return undefined
    let live = true
    askBooks(api, JSON.parse(key)).then(value => { if (live) setState({ key, books: value?.books ?? [], start: value?.start ?? null }) }, () => undefined)
    return () => { live = false }
  }, [api, key])
  return state.key === key ? state : NONE
}

// Text inside that comes from other materials than the page around it: a
// question of another course in a review, a set made from the library.
// Without a scope, those of the page around it.
export function PageScope({ scope, children }) {
  const pages = useContext(PagesContext)
  const { books } = useBooks(pages && scope ? scope : null)
  const paged = books.some(book => book.paged)
  const key = JSON.stringify(scope ?? null)
  const value = useMemo(() => (pages && key !== 'null' ? { ...pages, scope: paged ? JSON.parse(key) : null } : pages), [pages, paged, key])
  return <PagesContext.Provider value={value}>{children}</PagesContext.Provider>
}

// A page number to click. It keeps its clicks from what it stands in (a card
// that turns over, an option to pick).
export function PageLink({ target, title, className = 'aha-pageLink', children, ...rest }) {
  const pages = useContext(PagesContext)
  if (!pages || !target) return <span className={className} title={title}>{children}</span>
  return <button type="button" {...rest} className={className} data-page-link="true" title={title} onClick={event => {
    event.stopPropagation()
    event.preventDefault()
    pages.open(target.name ? { scope: pages.scope, ...target } : target)
  }}>{children}</button>
}

// Plain text with the pages it names as links, where there are books to open.
export function LinkedText({ text }) {
  const pages = useContext(PagesContext)
  const linked = Boolean(pages?.scope)
  const parts = useMemo(() => (linked ? namedParts(text) : null), [linked, text])
  return parts ? parts.map((part, index) => (part.name ? <PageLink key={index} target={{ name: part.name }}>{part.text}</PageLink> : part.text)) : text
}

// The same for text React does not own piece by piece (DSH's Markdown): the
// page numbers are underlined with the browser's highlights, which leave the
// document as it is, and a click is matched to the one under it. Returns
// what goes on the element around the text.
const HIGHLIGHT = 'aha-page-link'
let light
function linkLight() {
  if (light === undefined) {
    light = typeof Highlight === 'function' && globalThis.CSS?.highlights ? new Highlight() : null
    if (light) CSS.highlights.set(HIGHLIGHT, light)
  }
  return light
}

// The page names in an element's text: [{ name, range }]. Formulas and code
// are left out.
function namedRanges(root) {
  const found = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: node => (node.parentElement?.closest('.katex,code,pre,a,button.aha-pageLink') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const mention of pageMentions(node.data)) {
      const range = document.createRange()
      range.setStart(node, mention.start)
      range.setEnd(node, mention.end)
      found.push({ name: mention.ends[0], range })
    }
  }
  return found
}

export function usePageText(text) {
  const pages = useContext(PagesContext)
  const element = useRef(null)
  const spots = useRef([])
  const linked = Boolean(pages?.scope)
  const named = useMemo(() => linked && pageMentions(text).length > 0, [linked, text])
  useEffect(() => {
    if (!named || !element.current) return undefined
    const found = namedRanges(element.current)
    spots.current = found
    for (const { range } of found) linkLight()?.add(range)
    return () => {
      spots.current = []
      for (const { range } of found) linkLight()?.delete(range)
    }
  }, [named, text])
  const under = useCallback(event => spots.current.find(({ range }) => [...range.getClientRects()].some(box => event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom))?.name ?? null, [])
  if (!named) return { ref: element }
  return {
    ref: element,
    onMouseMove: event => { event.currentTarget.style.cursor = under(event) ? 'pointer' : '' },
    // Before the click reaches what the text stands in, and not when the
    // learner has just selected some of it.
    onClickCapture: event => {
      const name = window.getSelection?.()?.isCollapsed === false ? null : under(event)
      if (!name) return
      event.stopPropagation()
      event.preventDefault()
      pages.open({ name, scope: pages.scope })
    },
  }
}
