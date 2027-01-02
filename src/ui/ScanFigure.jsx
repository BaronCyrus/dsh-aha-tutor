// What is printed on a paper to learn from, shown as it is there: the stretch of
// a page a question's figure is on, and whole pages with a question marked.

import { useEffect, useRef, useState } from 'react'

import { sheetUrl } from './book.js'
import { Modal } from './components.jsx'
import { useApp } from './hooks.js'

const A4 = 1.414
// The least width, in pixels, a whole page can be read at.
const READABLE = 520
const percent = value => `${Math.round(value * 10000) / 100}%`

// One stretch of a page: { page, left, top, right, bottom } in shares of it;
// tall: how much taller than wide the page is. Nothing once the page is gone.
function Stretch({ paperId, area, label, onOpen }) {
  const [gone, setGone] = useState(false)
  if (gone) return null
  const [width, height] = [area.right - area.left, area.bottom - area.top]
  // On a narrow page it is slid sideways rather than made too small to read.
  return <button type="button" className="aha-scan" style={{ aspectRatio: `${width} / ${height * (area.tall ?? A4)}`, minWidth: Math.round(width * READABLE) }} aria-label={label} title={label} onClick={onOpen}>
    <img src={sheetUrl(paperId, area.page)} alt="" loading="lazy" onError={() => setGone(true)}
      style={{ width: percent(1 / width), transform: `translate(${percent(-area.left)},${percent(-area.top)})` }} />
  </button>
}

// scan: { paperId, areas }. A click opens the page it is on.
export function ScanFigure({ scan }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const areas = (scan?.areas ?? []).filter(area => area.right > area.left && area.bottom > area.top)
  if (!areas.length) return null
  return <div className="aha-scans">
    {areas.map((area, index) => <Stretch key={index} paperId={scan.paperId} area={area} label={t('tpOnPage', { page: area.page })} onOpen={() => setOpen(true)} />)}
    {open ? <PaperPages paperId={scan.paperId} pages={[...new Set(areas.map(area => area.page))].map(n => ({ n }))} marks={areas} onClose={() => setOpen(false)} /> : null}
  </div>
}

// The pages of a paper, one under the other. marks: stretches to mark; the first
// one is scrolled to.
export function PaperPages({ paperId, pages, marks = [], title, onClose }) {
  const { t } = useApp()
  const first = useRef(null)
  useEffect(() => {
    const timer = setTimeout(() => first.current?.scrollIntoView?.({ block: 'start' }), 60)
    return () => clearTimeout(timer)
  }, [])
  return <Modal title={title ?? t('tpSeePages')} onClose={onClose} width={920}>
    <div className="aha-col aha-tpSheets">
      {pages.map(({ n, width, height }) => <figure key={n} className="aha-tpSheet">
        <div style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}>
          <img src={sheetUrl(paperId, n)} alt={t('tpPageN', { page: n })} />
          {marks.filter(mark => mark.page === n).map((mark, index) => <span key={index} ref={mark === marks.find(entry => pages.some(page => page.n === entry.page)) ? first : undefined} className="aha-tpSheetMark" style={{ left: percent(mark.left), top: percent(mark.top), width: percent(mark.right - mark.left), height: percent(mark.bottom - mark.top) }} />)}
        </div>
        <figcaption className="aha-hint">{t('tpPageN', { page: n })}</figcaption>
      </figure>)}
    </div>
  </Modal>
}
