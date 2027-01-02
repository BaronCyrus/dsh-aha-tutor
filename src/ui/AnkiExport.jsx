// 「导出到 Anki」: a unit's flashcards, a deck of the library, an exam's
// mistakes, or a whole course, saved as a deck file Anki opens. The host
// says what is in it, the figures are drawn here out of sight, and the file
// is made in the browser (anki.js, core/anki.js).

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { ankiPackage } from '../core/anki.js'
import { ankiDecks, deckFileName, figuresOf } from './anki.js'
import { downloadBlob } from './api.js'
import { canvasPng, captureSheet, loadCaptureImages, paintCapture, settleFonts } from './capture.js'
import { ErrorLine, errorText, Modal } from './components.jsx'
import { useApp } from './hooks.js'
import { ItemFigure } from './ItemCard.jsx'
import { scanPicture } from './paper-pages.js'
import { buildZip } from './zip.js'

// Canvas pixels per CSS pixel of a figure.
const SCALE = 2

// Makes the file as soon as it is on the page and downloads it. request:
// what to ask the host for; name: the file's. onEnd({ count } | { error }).
function AnkiMaker({ request, name, onEnd }) {
  const { api, t } = useApp()
  const [value, setValue] = useState(null)
  const stage = useRef(null)
  const figures = value ? figuresOf(value.mistakes) : []

  useEffect(() => {
    let live = true
    api.call('export/anki', request).then(found => { if (live) setValue(found) }, error => { if (live) onEnd({ error }) })
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (!value) return undefined
    let live = true
    const make = async () => {
      const drawn = new Map()
      const media = []
      if (figures.length) await settleFonts(stage.current)
      for (const element of stage.current?.querySelectorAll('[data-figure]') ?? []) {
        // One that cannot be drawn is said so on its card.
        try {
          const capture = await loadCaptureImages(captureSheet(element.firstElementChild, { scale: SCALE }))
          const picture = await canvasPng(paintCapture(capture, SCALE))
          media.push({ name: element.dataset.figure, data: new Uint8Array(await picture.arrayBuffer()) })
          drawn.set(element.dataset.figure, Math.round(capture.width))
        } catch { /* left out */ }
      }
      for (const { name: file, scan } of figures.filter(figure => figure.scan)) {
        try {
          const picture = await scanPicture(scan)
          media.push({ name: file, data: new Uint8Array(await picture.blob.arrayBuffer()) })
          drawn.set(file, picture.width)
        } catch { /* left out */ }
      }
      if (!live) return
      const decks = ankiDecks(t, value, { drawn })
      const count = decks.reduce((sum, deck) => sum + deck.cards.length, 0)
      if (count) downloadBlob(deckFileName(name), new Blob([buildZip(ankiPackage({ decks, media }))], { type: 'application/octet-stream' }))
      onEnd({ count })
    }
    make().catch(error => { if (live) onEnd({ error }) })
    return () => { live = false }
  }, [value])

  return figures.length ? createPortal(<div ref={stage} className="aha aha-exportPages" aria-hidden="true">
    {figures.filter(figure => !figure.scan).map(({ name: file, svg, plot }) => <div key={file} data-figure={file} className="aha-ankiFigure"><ItemFigure svg={svg} plot={plot} /></div>)}
  </div>, document.body) : null
}

// One deck, or an exam's mistakes: nothing to choose, so the file is made at
// once and a line says what to do with it.
export function AnkiButton({ request, name, kind = 'ghost' }) {
  const { t, toast } = useApp()
  const [making, setMaking] = useState(false)
  const end = ({ count, error }) => {
    setMaking(false)
    toast(error ? errorText(t, error) : count ? t('ankiDone', { count }) : t('ankiNothing'))
  }
  return <>
    <button type="button" className="aha-btn" data-size="sm" data-kind={kind} disabled={making} onClick={() => setMaking(true)}>{making ? <span className="aha-spinner" /> : null}{t('ankiExport')}</button>
    {making ? <AnkiMaker request={request} name={name} onEnd={end} /> : null}
  </>
}

// A whole course: which of its cards and mistakes go in. cards: how many
// each unit has (course/get ready.cards); mistakes: its mistake book's rows.
export function AnkiDialog({ course, cards, mistakes, onClose }) {
  const { t } = useApp()
  const written = Object.values(cards?.units ?? {})
  const count = written.reduce((sum, unit) => sum + unit.total, 0) + (cards?.old ?? 0)
  const unwritten = course.units.length - written.length
  const open = mistakes.filter(row => !row.resolvedAt).length
  const resolved = mistakes.length - open
  const [withCards, setWithCards] = useState(count > 0)
  const [withOpen, setWithOpen] = useState(open > 0)
  const [withResolved, setWithResolved] = useState(false)
  const [state, setState] = useState(null)
  const making = state === 'making'
  const missed = withResolved ? 'all' : withOpen ? 'open' : 'none'
  const pick = (value, set, label, off = false) => <label className="aha-row aha-pick" data-off={off ? 'true' : undefined}>
    <input type="checkbox" className="aha-check" checked={value} disabled={off || making} onChange={event => { set(event.currentTarget.checked); setState(null) }} /><span>{label}</span>
  </label>
  return <Modal title={t('ankiExport')} onClose={making ? undefined : onClose} footer={<>
    <button type="button" className="aha-btn" disabled={making} onClick={onClose}>{t(state?.count ? 'close' : 'cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={making || (!withCards && missed === 'none')} onClick={() => setState('making')}>{making ? <span className="aha-spinner" /> : null}{t(making ? 'ankiMaking' : 'ankiMake')}</button>
  </>}>
    {count || mistakes.length ? <div className="aha-col">
      <div className="aha-col" style={{ gap: 2 }}>
        {pick(withCards, setWithCards, count ? t('ankiCards', { count }) : t('ankiNoCards'), !count)}
        {unwritten > 0 ? <span className="aha-hint aha-pickNote">{t('ankiUnwritten', { count: unwritten })}</span> : null}
      </div>
      {pick(withOpen, value => { setWithOpen(value); if (!value) setWithResolved(false) }, open ? t('ankiMissed', { count: open }) : t('ankiNoMissed'), !open)}
      {resolved ? pick(withResolved, value => { setWithResolved(value); if (value && open) setWithOpen(true) }, t('ankiResolved', { count: resolved })) : null}
      <p className="aha-hint">{t('ankiHint')}</p>
    </div> : <p>{t('ankiNothing')}</p>}
    {state?.count >= 0 ? <p className="aha-feedback" data-ok={state.count ? 'true' : undefined} role="status">{state.count ? t('ankiDone', { count: state.count }) : t('ankiNothing')}</p> : null}
    <ErrorLine error={state?.error} />
    {making ? <AnkiMaker request={{ courseId: course.id, cards: withCards, missed }} name={course.title} onEnd={setState} /> : null}
  </Modal>
}
