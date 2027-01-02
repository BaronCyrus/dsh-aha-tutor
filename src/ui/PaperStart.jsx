// 从卷子学 begins here: files put up for a paper, or materials of the library
// taken as one, become a paper, whose page opens and reads it
// (screens/TestPaper.jsx). Used on the home page, in the library and wherever a
// past paper is listed.

import { useRef, useState } from 'react'

import { TEST_PAPER } from '../core/test-paper.js'
import { ErrorLine, MaterialPicker, Modal, Spinner, useMaterialUpload } from './components.jsx'
import { UPLOAD_ACCEPT } from './folders.js'
import { useApp } from './hooks.js'
import { Icon } from './icons.jsx'
import { useFileDrop } from './pictures.jsx'
import { inPageOrder, longFiles, pagesIn, paperFiles } from './test-paper.js'

// Which pages of a long file the paper is on. files: those that are long;
// beside: the pages of the paper besides theirs; more: they are added to a paper
// there is.
function PageRange({ files, beside = 0, more = false, onDone, onCancel }) {
  const { t } = useApp()
  const [ranges, setRanges] = useState(() => Object.fromEntries(files.map(file => [file.id, more ? { from: '', to: '' } : { from: '1', to: String(Math.min(file.pages, TEST_PAPER.pages)) }])))
  const read = file => { const { from, to } = ranges[file.id]; return { from: Number(from), to: Number(to) } }
  const bad = file => { const { from, to } = read(file); return !(Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= file.pages) }
  const total = files.reduce((sum, file) => { const { from, to } = read(file); return sum + (bad(file) ? 0 : to - from + 1) }, beside)
  const ready = !files.some(bad) && total <= TEST_PAPER.pages
  const set = (id, field) => event => { const { value } = event.currentTarget; setRanges(current => ({ ...current, [id]: { ...current[id], [field]: value } })) }
  const send = event => { event?.preventDefault(); if (ready) onDone(Object.fromEntries(files.map(file => [file.id, read(file)]))) }
  return <Modal title={t(more ? 'tpRangeMoreTitle' : 'tpRangeTitle')} onClose={onCancel} width={460} footer={<>
    <button type="button" className="aha-btn" onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!ready} onClick={send}>{t('confirm')}</button>
  </>}>
    <form className="aha-col" onSubmit={send}>
      <p className="aha-hint">{t(more ? 'tpRangeMoreHint' : 'tpRangeHint', { max: TEST_PAPER.pages })}</p>
      {files.map((file, index) => <div key={file.id} className="aha-col" style={{ gap: 4 }}>
        <b>{file.title} <span className="aha-hint">{t('tpPages', { count: file.pages })}</span></b>
        <div className="aha-row" style={{ gap: 6 }}>
          <input className="aha-input aha-pageNumber" inputMode="numeric" autoFocus={index === 0} value={ranges[file.id].from} aria-label={t('tpRangeFrom')} onChange={set(file.id, 'from')} />
          <span aria-hidden="true">–</span>
          <input className="aha-input aha-pageNumber" inputMode="numeric" value={ranges[file.id].to} aria-label={t('tpRangeTo')} onChange={set(file.id, 'to')} />
        </div>
      </div>)}
      {total > TEST_PAPER.pages ? <p className="aha-hint" role="alert">{t('tpRangeOver', { count: total, max: TEST_PAPER.pages })}</p> : null}
      <button type="submit" hidden />
    </form>
  </Modal>
}

// take(files), drop(dropped): puts them up and makes a paper of them; from(ids):
// makes one of materials of the library. Its page opens then. files(ids,
// ranges): what is done with them instead, for more files of a paper there is,
// which has `pages` pages. status: what is going on, and what to ask, to be put
// where it began.
export function usePaperStart({ files: join, pages: held = 0 } = {}) {
  const { api, t, navigate, toast } = useApp()
  const uploads = useMaterialUpload()
  const [making, setMaking] = useState(false)
  const [asking, setAsking] = useState(null)
  const [error, setError] = useState(null)
  async function make(materials, ranges = {}) {
    setAsking(null)
    setMaking(true)
    setError(null)
    const materialIds = materials.map(material => material.id)
    try {
      if (join) return await join(materialIds, ranges)
      const { paperId, known } = await api.call('testpaper/create', { materialIds, ...(Object.keys(ranges).length ? { ranges } : {}) })
      if (known) toast(t('tpKnown'))
      navigate('testpaper', { paperId })
    } catch (failure) {
      setError(failure)
    } finally {
      setMaking(false)
    }
  }
  async function begin(materials) {
    const long = longFiles(materials)
    if (long.length) setAsking({ materials, long, beside: held + pagesIn(materials.filter(material => !long.includes(material))) })
    else if (materials.length) await make(materials)
  }
  async function take(files) {
    if (uploads.busy || making || !files.length) return
    setError(null)
    const added = await uploads.upload(inPageOrder(files).slice(0, TEST_PAPER.files), { paper: true })
    // One that could not be put up is told of, and no paper is made without it.
    if (added.length === Math.min(files.length, TEST_PAPER.files)) await begin(added)
  }
  // What was dropped (useFileDrop), the files of a folder of photos too.
  const drop = ({ files, folders }) => folders().then(found => take(paperFiles([...files, ...found.flatMap(folder => folder.entries.map(entry => entry.file))])), setError)
  async function from(ids) {
    if (!ids.length || making) return
    setError(null)
    try {
      const library = await api.call('material/list')
      await begin(ids.map(id => library.find(material => material.id === id)).filter(Boolean))
    } catch (failure) {
      setError(failure)
    }
  }
  const busy = Boolean(uploads.busy) || making
  const status = <>
    {busy ? <div className="aha-row" style={{ gap: 8 }}>
      <Spinner label={uploads.busy ? t('tpUploading', { name: uploads.busy }) : t('tpMaking')} />
      {uploads.cancel ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={uploads.cancel}>{t('cancel')}</button> : null}
    </div> : null}
    <ErrorLine error={error ?? uploads.error} />
    {asking ? <PageRange files={asking.long} beside={asking.beside} more={Boolean(join)} onDone={ranges => make(asking.materials, ranges)} onCancel={() => setAsking(null)} /> : null}
  </>
  return { take, drop, from, busy, status }
}

// The place to put a paper: drop it, choose files, or take one of the library.
// starter: usePaperStart(); more: for more files of a paper there is.
export function PaperDrop({ starter, compact = false, more = false }) {
  const { t } = useApp()
  const input = useRef(null)
  const drop = useFileDrop(starter.drop)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState([])
  const close = () => { setPicking(false); setPicked([]) }
  return <div className="aha-tpDrop" data-compact={compact ? 'true' : undefined} {...drop.box}>
    <span>{t(more ? 'tpDropMore' : 'tpDrop')}</span>
    <div className="aha-row" style={{ gap: 6, justifyContent: 'center' }}>
      <button type="button" className="aha-btn" data-kind="primary" disabled={starter.busy} onClick={() => input.current?.click()}><Icon name="upload" size={15} />{t('tpChoose')}</button>
      <button type="button" className="aha-btn" disabled={starter.busy} onClick={() => setPicking(true)}>{t('tpFromLibrary')}</button>
    </div>
    <input ref={input} type="file" multiple hidden accept={UPLOAD_ACCEPT} onChange={event => { const files = [...event.currentTarget.files]; event.currentTarget.value = ''; starter.take(files) }} />
    {picking ? <MaterialPicker selected={picked} max={TEST_PAPER.files} courses={false} onChange={setPicked} onClose={close} onConfirm={() => { close(); starter.from(picked) }} /> : null}
  </div>
}
