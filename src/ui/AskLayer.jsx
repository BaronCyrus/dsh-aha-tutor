// Asking about something selected. Beside it appear 「讲讲这里」, which has the
// teacher explain it at once, and 「提问…」, which takes it along with a
// question. In class both go to the class (its board answers); anywhere else
// the answer is written on a board in a layer over the page, like 「讲这题」,
// and the page under it stays as it was.

import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { quotedQuestion, quoteLine } from '../core/quote.js'
import { flowLines } from '../core/pages.js'
import { AskContext, askableAt, lightUp } from './ask-about.jsx'
import { Inline } from './board/Board.jsx'
import { ExplainLayer } from './ExplainLayer.jsx'
import { useApp } from './hooks.js'
import { PagesContext } from './page-links.jsx'
import { besideSelection, selectedWords, visibleBox, wordsAround } from './selection.js'
import { VoiceButton } from './VoiceButton.jsx'

// A selection made with the keyboard is over once it stops changing.
const SETTLED_MS = 250

// scope: what the screen belongs to ({ courseId, lessonId, unitId }). A new
// value of `screen` puts everything away.
export function AskProvider({ scope = null, screen, children }) {
  const { t } = useApp()
  const here = useRef(null)
  const bar = useRef(null)
  // What is selected: { quote, info, ask, spot, backward } (ask: how its
  // class takes a question; spot: { range } or { block, x }).
  const [mark, setMark] = useState(null)
  const [writing, setWriting] = useState(false)
  const [layer, setLayer] = useState(null)
  const layers = useRef(0)
  const now = useRef(null)
  now.current = { mark, writing }
  // The block a press has just let go of: clicking a picked one again is
  // that and no more.
  const released = useRef(null)
  const home = () => here.current?.closest('.aha') ?? null

  const show = useCallback(next => {
    setWriting(false)
    setMark(next)
  }, [])
  const clear = useCallback(() => {
    const selection = window.getSelection?.()
    if (selection && !selection.isCollapsed && home()?.contains(selection.anchorNode)) selection.removeAllRanges()
    show(null)
  }, [show])
  useEffect(() => {
    setLayer(null)
    show(null)
  }, [screen])

  // The buttons sit beside the selection, wherever it moves to (the page
  // scrolls, the board is zoomed), as long as some of it can be seen. The
  // caption's words may be gone already when they are asked about: then the
  // buttons stay where they were.
  const moved = useRef(null)
  const settle = useCallback(() => {
    const element = bar.current
    const root = home()
    const current = now.current.mark
    if (!element || !root || !current) return
    const { spot, backward } = current
    const place = placeOn(spot, backward, visibleBox(spot.block ?? spot.range.startContainer, root))
    if (place) spot.last = place
    element.style.visibility = place === null && !now.current.writing ? 'hidden' : ''
    const at = place ?? spot.last
    if (!at) return
    const frame = root.getBoundingClientRect()
    const view = { left: Math.max(0, frame.left), top: Math.max(0, frame.top), right: Math.min(window.innerWidth, frame.right), bottom: Math.min(window.innerHeight, frame.bottom) }
    const to = besideSelection(at, { width: element.offsetWidth, height: element.offsetHeight }, view, { above: backward })
    // Where its own corner is depends on what contains it: measured, not
    // worked out.
    const own = element.getBoundingClientRect()
    const [x, y] = moved.current?.element === element ? moved.current.by : [0, 0]
    moved.current = { element, by: [x + to.x - own.left, y + to.y - own.top] }
    element.style.transform = `translate(${moved.current.by.join('px, ')}px)`
  }, [])
  useLayoutEffect(() => {
    if (!mark) return undefined
    settle()
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(settle)
    }
    const kinds = ['scroll', 'wheel', 'transitionend']
    for (const kind of kinds) document.addEventListener(kind, later, { capture: true, passive: true })
    window.addEventListener('resize', later)
    return () => {
      cancelAnimationFrame(frame)
      for (const kind of kinds) document.removeEventListener(kind, later, { capture: true })
      window.removeEventListener('resize', later)
    }
  }, [mark, writing])
  useEffect(() => (mark && (writing || mark.spot.block) ? lightUp(mark.spot) : undefined), [mark, writing])

  // Watching for selections. While a button is down one is still being made;
  // a press anywhere puts the buttons away, and letting go looks again, so
  // they come back when what was selected still is (the board was dragged).
  useEffect(() => {
    let down = false
    let timer = 0
    const look = () => {
      const root = home()
      const next = root ? readSelection(root) : null
      if (next) show(next)
    }
    const soon = ms => {
      clearTimeout(timer)
      timer = setTimeout(look, ms)
    }
    const ours = event => Boolean(bar.current?.contains(event.target))
    const onDown = event => {
      if (ours(event)) return
      down = true
      clearTimeout(timer)
      const { mark: current, writing: typing } = now.current
      released.current = current?.spot.block ?? null
      // A question begun is not lost to a stray press.
      if (current && !(typing && bar.current?.querySelector('textarea')?.value.trim())) show(null)
    }
    const onUp = () => {
      if (!down) return
      down = false
      if (!now.current.writing) soon(0)
    }
    const onChange = () => { if (!down && !now.current.writing) soon(SETTLED_MS) }
    const onKey = event => {
      if (event.key !== 'Escape' || event.isComposing || !now.current.mark) return
      event.preventDefault()
      event.stopImmediatePropagation()
      clear()
    }
    // Formulas are copied as they were written. (DSH's Markdown does so for
    // its own.)
    const onCopy = event => {
      const { mark: current, writing: typing } = now.current
      if (event.defaultPrevented || typing || !current?.spot.range || !current.quote.text.includes('$')) return
      event.clipboardData?.setData('text/plain', current.quote.text)
      event.preventDefault()
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('selectionchange', onChange)
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('selectionchange', onChange)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [show, clear])

  const pick = useCallback((block, words, event) => {
    const root = home()
    const again = released.current === block
    released.current = null
    const part = root && !again ? askableAt(block, root) : null
    if (!part) return
    const box = block.getBoundingClientRect()
    show({
      quote: { ...words, ...about(part.info), ...wordsAround(part.element, block, part.info.around) },
      info: part.info,
      ask: part.ask,
      spot: { block, x: box.width ? (event.clientX - box.left) / box.width : 0.5 },
      backward: false,
    })
  }, [show])

  // The question goes to the class the selection is in, else to a board of
  // its own over the page.
  function send(question = '') {
    if (mark.ask) mark.ask(handed(mark), { question })
    else {
      const { quote, info } = mark
      layers.current += 1
      setLayer({
        key: layers.current,
        title: quotedQuestion(quote, question),
        about: { question: [quote.text, question].filter(Boolean).join('\n\n') },
        books: scopeOfBooks({ ...scope, ...info.scope }),
        page: info.page ? { materialId: info.page.materialId, place: info.page.place } : null,
        request: async () => {
          const picture = await info.picture?.().catch(() => null)
          return { quote, question, scope: { ...scope, ...info.scope }, ...(info.page ? { page: { materialId: info.page.materialId, place: info.page.place, ...(picture ? { image: picture } : {}) } } : {}) }
        },
      })
    }
    clear()
  }
  function write() {
    if (!mark.ask) {
      setWriting(true)
      return
    }
    mark.ask(handed(mark), { write: true })
    clear()
  }

  const take = useCallback(element => {
    const current = now.current.mark
    if (!current?.ask || !element?.contains(current.spot.block ?? current.spot.range.startContainer)) return null
    clear()
    return handed(current)
  }, [clear])
  const value = useMemo(() => ({ mark, open: Boolean(layer), pick, take }), [mark, layer, pick, take])

  return <AskContext.Provider value={value}>
    {children}
    <span ref={here} hidden />
    {mark ? writing ? <QuestionBox ref={bar} quote={mark.quote} onSend={send} onClose={clear} />
      // Pressing a button must not end the selection it is about.
      : <div ref={bar} className="aha-askBar" role="toolbar" aria-label={t('askAbout')} onMouseDown={event => event.preventDefault()} onKeyDown={event => event.stopPropagation()}>
        <button type="button" onClick={() => send()}>💡 {t('askExplain')}</button>
        <button type="button" onClick={write}>✋ {t('askWrite')}</button>
      </div> : null}
    {layer ? <ExplainLayer key={layer.key} front endpoint="quote/explain" request={layer.request} name={t('askLayer')} title={layer.title} about={layer.about} books={layer.books} page={layer.page} onClose={() => setLayer(null)} /> : null}
  </AskContext.Provider>
}

// 「提问…」 outside a class: the question, written beside what it is about.
// Sent without one, it asks to have that explained.
const QuestionBox = forwardRef(function QuestionBox({ quote, onSend, onClose }, ref) {
  const { t } = useApp()
  const [question, setQuestion] = useState('')
  const field = useRef(null)
  useEffect(() => { field.current?.focus({ preventScroll: true }) }, [])
  const send = event => {
    event.preventDefault()
    onSend(question.trim())
  }
  // The page under it has keys of its own.
  return <form ref={ref} className="aha-askBar" data-write="true" role="dialog" aria-label={t('askAbout')} onSubmit={send} onKeyDown={event => event.stopPropagation()}>
    <span className="aha-askQuote"><QuoteWords text={quote.text} max={90} /></span>
    <textarea ref={field} className="aha-textarea" rows={2} value={question} placeholder={t('askQuotePlaceholder')} onChange={event => setQuestion(event.currentTarget.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event) }} />
    <div className="aha-askActions">
      <VoiceButton onText={said => { setQuestion(current => (current.trim() ? `${current.trimEnd()} ${said}` : said)); field.current?.focus() }} />
      <button type="button" className="aha-btn" data-kind="ghost" onClick={onClose}>{t('cancel')}</button>
      <button type="submit" className="aha-btn" data-kind="primary">{t(question.trim() ? 'ask' : 'askExplain')}</button>
    </div>
  </form>
})

// What was selected, in quotation marks and in one line.
export function QuoteWords({ text, max }) {
  return <PagesContext.Provider value={null}>“<Inline text={quoteLine(text, max)} />”</PagesContext.Provider>
}

// What is handed to a class: the quote, the textbook page it is on and how
// that looks, and where it is, to keep it in sight.
const handed = ({ quote, info, spot }) => ({ ...quote, spot, ...(info.page ? { page: info.page, picture: info.picture } : {}) })
const about = info => ({ from: info.from, ...(info.title ? { title: info.title } : {}) })

// Whose books open beside the board that answers.
function scopeOfBooks({ courseId, lessonId, materialIds }) {
  if (courseId) return { kind: 'course', courseId, ...(lessonId ? { lessonId } : {}) }
  return materialIds?.length ? { kind: 'materials', ids: materialIds } : null
}

// What the browser has selected, when it can be asked about.
function readSelection(root) {
  const selection = window.getSelection?.()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0).cloneRange()
  // A selection that runs over the edge of a part is about the part it
  // began in, up to there.
  let part = null
  for (const node of [range.commonAncestorContainer, selection.anchorNode, selection.focusNode]) part ??= node && root.contains(node) ? askableAt(node, root) : null
  if (!part) return null
  const backward = selection.direction ? selection.direction === 'backward' : selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
  if (!part.element.contains(range.startContainer)) range.setStart(part.element, 0)
  if (!part.element.contains(range.endContainer)) range.setEnd(part.element, part.element.childNodes.length)
  const words = selectedWords(part.element, range, { around: part.info.around, flow: part.info.from === 'page' ? flowLines : null })
  if (!words) return null
  return { quote: { ...words, ...about(part.info) }, info: part.info, ask: part.ask, spot: { range }, backward }
}

// The line of a selection its buttons belong to, and where on it: where the
// selection ended, or where a block was clicked (FRAME: how far the frame
// drawn around it reaches). seen: the part of the page that shows; null when
// nothing of the selection does, undefined when it is no longer there.
const FRAME = 8
function placeOn({ range, block, x }, backward, seen) {
  const within = ({ left, right, top, bottom }) => ({ left: Math.max(left, seen.left), right: Math.min(right, seen.right), top: Math.max(top, seen.top), bottom: Math.min(bottom, seen.bottom) })
  const shows = box => box.right > box.left && box.bottom > box.top
  if (block) {
    if (!block.isConnected) return undefined
    const { left, right, top, bottom, width } = block.getBoundingClientRect()
    const box = within({ left, right, top: top - FRAME, bottom: bottom + FRAME })
    return shows(box) ? { ...box, x: Math.max(box.left, Math.min(box.right, left + width * x)) } : null
  }
  const lines = [...range.getClientRects()].filter(box => box.width > 0 && box.height > 0)
  if (!lines.length) return undefined
  const seenLines = lines.map(within).filter(shows)
  const line = backward ? seenLines[0] : seenLines.at(-1)
  return line ? { ...line, x: backward ? line.left : line.right } : null
}
