// A page of a material: as it looks where its file is kept (a PDF, a
// photo), else the text that was read from it (Word, slides, web pages, a
// PDF without its file). Turned with the buttons or by typing the number
// printed on a page, zoomed, and with a quote marked on it.

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'

import { flowLines, placeName, placeOf, placeTyped, quoteSpots } from '../core/pages.js'
import { openBook, photoUrl } from './book.js'
import { ErrorLine, pageWords, Spinner } from './components.jsx'
import { useAskable } from './ask-about.jsx'
import { useApp, useLasting, useLoad } from './hooks.js'
import { AttachOriginal } from './originals.jsx'

const ZOOMS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3]
// A drawing waits this long for the pane to stop changing its width.
const SETTLE_MS = 140
// How long a question waits for the picture of the page it is about: its
// text goes along anyway.
const PICTURE_WAIT_MS = 5000
function within(ms, promise) {
  let timer
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms, null) })]).finally(() => clearTimeout(timer))
}

// What there is to turn to in a material (host/originals.js places).
export function usePlaces(id) {
  const { api } = useApp()
  return useLoad(() => (id ? api.call('material/places', { id }) : null), [api, id])
}

// What a place is called: "第 12 页", "第 3 张", a section's title.
export function placeWords(t, { unit, place, label, title, about }) {
  if (about) return t('placeAbout')
  if (unit === 'page') return pageWords(t, { page: place, label }).text
  if (unit === 'slide') return t('slideN', { slide: place })
  if (unit === 'picture') return t('placePhoto')
  return title || t('placeN', { n: place })
}

// places: usePlaces' answer for target.materialId. target: { materialId,
// place | chunk | section, quote? }. books: [{ id, title }] to switch
// between. onTurn(target): the learner turned to another place or book.
// ref: { picture() }, the page as the teacher should see it (base64 JPEG),
// or null when there is only text, or it takes too long. What is on the page
// can be selected to ask about.
export const PageView = forwardRef(function PageView({ places, target, books = [], onTurn, onClose, closeTitle, note = null }, ref) {
  const { t } = useApp()
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [refused, setRefused] = useState(null)
  const book = useRef(null)
  const there = places.value?.id === target.materialId ? places.value : null
  const place = there ? placeOf(there, target) : 1
  const drawn = Boolean(there?.original) && !failed
  useEffect(() => { setFailed(null); setRefused(null) }, [target.materialId])
  // A file deleted meanwhile: the material is asked for again, and offers to
  // take the file back.
  const fail = error => {
    setFailed(error)
    if (error?.code === 'original-gone') places.reload()
  }
  const picture = async () => (there?.unit === 'page' && drawn && book.current ? within(PICTURE_WAIT_MS, book.current.picture(place).catch(() => null)) : null)
  useImperativeHandle(ref, () => ({ picture }), [there, drawn, place])
  const asks = there ? { from: 'page', title: there.title, scope: { materialIds: [there.id] }, page: { materialId: there.id, ...placeName(there, place) }, picture } : null

  const turn = next => { if (next >= 1 && next <= there.count && next !== place) onTurn({ materialId: there.id, place: next }) }
  const zoomBy = step => setZoom(value => ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(value) + step))])
  const zooms = drawn && there.unit !== 'section'
  return <section className="aha-pages" aria-label={t('pagesTitle')}>
    <div className="aha-pagesHead">
      {books.length > 1
        ? <select className="aha-select aha-pagesBook" value={target.materialId} aria-label={t('pagesBook')} onChange={event => onTurn({ materialId: event.currentTarget.value, place: 1 })}>{books.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
        : <b className="aha-pagesBook" title={there?.title}>{there?.title ?? ''}</b>}
      {onClose ? <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={closeTitle ?? t('close')} aria-label={closeTitle ?? t('close')} onClick={onClose}>×</button> : null}
    </div>
    {there && there.unit !== 'picture' || zooms ? <div className="aha-pagesBar">
      {there.unit === 'picture' ? <span /> : <span className="aha-pagesTurn">
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={place <= 1} title={t('pagePrev')} aria-label={t('pagePrev')} onClick={() => turn(place - 1)}>‹</button>
        <PlaceField key={`${there.id}:${place}`} places={there} place={place} onTurn={turn} />
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={place >= there.count} title={t('pageNext')} aria-label={t('pageNext')} onClick={() => turn(place + 1)}>›</button>
      </span>}
      {zooms ? <span className="aha-pagesZoom">
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={zoom === ZOOMS[0]} title={t('canvasZoomOut')} aria-label={t('canvasZoomOut')} onClick={() => zoomBy(-1)}>−</button>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={t('pageFit')} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={zoom === ZOOMS.at(-1)} title={t('canvasZoomIn')} aria-label={t('canvasZoomIn')} onClick={() => zoomBy(1)}>+</button>
      </span> : null}
    </div> : null}
    {note}
    {!there ? places.error ? <div className="aha-pagesNote"><ErrorLine error={places.error} /></div> : <div className="aha-pagesNote"><Spinner label={t('loading')} /></div> : null}
    {there?.original && failed ? <div className="aha-pagesNote">
      <span>{t('pageDrawFailed')}</span>
      <button type="button" className="aha-btn" data-size="sm" onClick={() => { setFailed(null); setAttempt(value => value + 1); places.reload() }}>{t('retry')}</button>
    </div> : null}
    {there && !there.original && there.unit === 'page' ? <div className="aha-pagesNote">
      <span>{t('originalMissing')}</span>
      <AttachOriginal id={there.id} onError={setRefused} onDone={() => { setFailed(null); places.reload() }} />
      <ErrorLine error={refused} />
    </div> : null}
    {there ? !drawn ? <PlaceText id={there.id} place={place} unit={there.unit} quote={target.quote} asks={asks} />
      : there.unit === 'picture' ? <div className="aha-pageFrame"><img className="aha-pagePhoto" src={photoUrl(there.id)} alt={there.title} style={{ width: `${zoom * 100}%` }} onError={() => fail(new Error('The photo could not be shown'))} /></div>
        : <BookPage key={`${there.id}:${there.original.bytes}:${attempt}`} book={book} material={there} place={place} zoom={zoom} quote={target.quote} asks={asks} onFailed={fail} /> : null}
  </section>
})

// The number of the page, to read or to type over: as printed, or its place
// in the file. In a book with printed numbers, a page without one (its cover)
// says that its number is the file's, since another page is printed with it.
// A section shows its title, and how many there are.
function PlaceField({ places, place, onTurn }) {
  const { t } = useApp()
  const name = placeName(places, place)
  const shown = name.label ?? String(place)
  const [typed, setTyped] = useState(shown)
  if (places.unit !== 'page') return <span className="aha-pagesWhere" title={placeWords(t, name)}>{placeWords(t, name)}<span className="aha-hint"> {place}/{places.count}</span></span>
  const go = event => {
    event.preventDefault()
    if (typed.trim() === shown) return
    const next = placeTyped(places, typed)
    if (next) onTurn(next)
    if (!next || next === place) setTyped(shown)
  }
  return <form className="aha-pagesWhere" onSubmit={go} title={[t('pageGo'), name.label && name.label !== String(place) ? t('pdfPageN', { page: place }) : ''].filter(Boolean).join('\n')}>
    {t(places.labels && !name.label ? 'pageBeforeFile' : 'pageBefore')}<input className="aha-input aha-pagesNumber" value={typed} size={Math.max(2, typed.length)} aria-label={t('pageGo')} onChange={event => setTyped(event.currentTarget.value.slice(0, 8))} onFocus={event => event.currentTarget.select()} onBlur={() => setTyped(shown)} />{t('pageAfter')}
  </form>
}

// The page itself. The file opens once for all of its pages; book: a ref to
// it, for the picture that goes with a question.
function BookPage({ book, material, place, zoom, quote, asks, onFailed }) {
  const { t } = useApp()
  const frame = useRef(null)
  useAskable(frame, asks)
  const sheet = useRef(null)
  const [open, setOpen] = useState(null)
  const [width, setWidth] = useState(0)
  const [busy, setBusy] = useState(true)
  const slow = useLasting(busy, 300)
  const failed = useRef(onFailed)
  failed.current = onFailed

  useEffect(() => {
    let live = true
    let mine = null
    openBook({ id: material.id, bytes: material.original.bytes, version: material.pdfjs }).then(value => {
      mine = value
      if (!live) return value.close()
      book.current = value
      return setOpen(value)
    }, error => { if (live) failed.current(error) })
    return () => {
      live = false
      if (mine && book.current === mine) book.current = null
      mine?.close()
    }
  }, [])

  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return undefined
    setWidth(element.clientWidth)
    let timer = null
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => setWidth(element.clientWidth), SETTLE_MS)
    }) : null
    observer?.observe(element)
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
    }
  }, [])

  // A page just turned to shows from its top, or from the quote marked on
  // it; one drawn again at another size stays where it was.
  const shown = useRef('')
  useEffect(() => {
    if (!open || width < 40) return undefined
    setBusy(true)
    const drawing = open.draw(place, sheet.current, { width: width - 2, zoom, quote })
    drawing.done.then(result => {
      if (!result) return
      setBusy(false)
      const key = `${place}:${quote ?? ''}`
      if (shown.current === key) return
      shown.current = key
      const mark = result.marks[0]
      frame.current?.scrollTo({ top: mark ? Math.max(0, mark.offsetTop - frame.current.clientHeight / 3) : 0, left: 0 })
    }, error => failed.current(error))
    return drawing.stop
  }, [open, place, width, zoom, quote])

  return <div className="aha-pageFrame" ref={frame} data-busy={busy ? 'true' : undefined}>
    <div ref={sheet} />
    {slow ? <div className="aha-pageBusy"><Spinner label={t('pageLoading')} /></div> : null}
  </div>
}

// What was read from a place, with the quote marked.
function PlaceText({ id, place, unit, quote, asks }) {
  const { api, t } = useApp()
  const loaded = useLoad(() => api.call('material/place-text', { id, place }), [api, id, place])
  const top = useRef(null)
  useAskable(top, asks)
  const mark = useRef(null)
  const read = loaded.value?.text ?? ''
  const text = unit === 'page' ? flowLines(read) : read
  const spots = quote ? quoteSpots([text], quote) : []
  useEffect(() => {
    if (mark.current) mark.current.scrollIntoView({ block: 'center' })
    else top.current?.scrollTo({ top: 0 })
  }, [loaded.value])
  if (loaded.error) return <div className="aha-pagesNote"><ErrorLine error={loaded.error} /></div>
  if (!loaded.value) return <div className="aha-pagesNote"><Spinner label={t('loading')} /></div>
  const [spot] = spots
  return <div className="aha-pageFrame aha-pageWords" ref={top}>
    {!text ? <p className="aha-hint">{t(unit === 'page' ? 'pageNoText' : 'placeNoText')}</p>
      : spot ? <p>{text.slice(0, spot.from)}<mark ref={mark}>{text.slice(spot.from, spot.to)}</mark>{text.slice(spot.to)}</p> : <p>{text}</p>}
  </div>
}
