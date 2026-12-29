// What can be selected to ask the teacher about, and where. A part of the
// page says what it is (useAskable, Askable): a board, a textbook page, a
// cheat sheet, an answered question…; what is in no such part (menus,
// settings, a question still to be answered) cannot be asked about. The
// buttons beside a selection and the board that answers it are in
// AskLayer.jsx; a class answers on its own board (Classroom.jsx).

import { createContext, useContext, useLayoutEffect, useRef } from 'react'

// pick(block, words, event): a block of the board was clicked, to ask about
// as a whole. take(element): what is selected in the class `element`, handed
// over to its question box, or null.
// mark: what is selected now ({ spot }), whose place on the board should
// hold still; open: an answer is on show over the page, which leaves the
// keyboard to it.
export const AskContext = createContext(Object.freeze({ mark: null, open: false, pick() {}, take: () => null }))
export const useAsk = () => useContext(AskContext)

// By element, what useAskable says of it.
const parts = new WeakMap()

// info: { from, title, scope, page, picture, around } (from: one of
// core/quote.js QUOTE_PLACES; title: what it is called; scope: { courseId,
// lessonId, unitId, materialIds } it belongs to, where the screen does not
// say; page: the textbook page it is, with `picture`, a function for how it
// looks; around: how much of the text beside a selection goes along);
// { ask, ready } for a class, which takes the questions asked in it; or null
// for a part nothing can be asked about.
export function useAskable(ref, info) {
  const latest = useRef(info)
  latest.current = info
  useLayoutEffect(() => { if (ref.current) parts.set(ref.current, latest) })
}

export function Askable({ as: Tag = 'div', from, title, scope, around = 700, off = false, children, ...rest }) {
  const element = useRef(null)
  useAskable(element, off ? null : { from, title, scope, around })
  return <Tag {...rest} ref={element}>{children}</Tag>
}

// The part a node is in ({ element, info }), with the class around it (ask),
// or null when it cannot be asked about.
export function askableAt(node, root) {
  let part = null
  for (let at = node; at; at = at.parentNode) {
    const info = parts.get(at)?.current
    if (info === null) return null
    if (info?.ask) return part && info.ready ? { ...part, ask: info.ask } : null
    if (info && !part) part = { element: at, info }
    if (at === root) break
  }
  return part
}

// Keeps what is asked about in sight once the browser's own selection is
// gone (the question box takes it): words are lit, a block of the board is
// framed. spot: { range } or { block }. Returns how to undo it.
const LIGHT = 'aha-asked'
let light
export function lightUp({ range, block }) {
  if (block) {
    block.setAttribute('data-asked', 'true')
    return () => block.removeAttribute('data-asked')
  }
  if (light === undefined) {
    light = typeof Highlight === 'function' && globalThis.CSS?.highlights ? new Highlight() : null
    if (light) CSS.highlights.set(LIGHT, light)
  }
  if (!light || !range) return undefined
  light.add(range)
  return () => { light.delete(range) }
}
