// What is said in a video, given to the page of it that the library has: a
// subtitle or transcript file, or text pasted from anywhere (host/studio.js
// addTranscript).

import { useRef, useState } from 'react'

import { fileToBase64 } from './api.js'
import { ErrorLine, Modal, Spinner } from './components.jsx'
import { useApp, useJob } from './hooks.js'

const TYPES = '.srt,.vtt,.ass,.ssa,.json,.txt,.md,.markdown,.docx'
// No transcript comes near this; a video or a recording picked by mistake does.
const MAX_BYTES = 20 * 1024 * 1024

// onDone(material): its transcript is in. A file goes at once, as there is
// nothing more to say about it; pasted text when the learner is done.
export function TranscriptDialog({ material, onClose, onDone }) {
  const { api, t, toast } = useApp()
  const job = useJob()
  const input = useRef(null)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [error, setError] = useState(null)

  async function add(read) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const { material: saved } = await job.run('material/transcript', { id: material.id, ...await read() })
      toast(t('transcriptAdded'))
      onDone(saved)
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
      setBusy(false)
    }
  }
  const take = file => {
    if (!file) return
    if (file.size > MAX_BYTES) setError(Object.assign(new Error('Not a transcript'), { code: 'transcript-type' }))
    else add(async () => ({ name: file.name, base64: await fileToBase64(file) }))
  }
  // Closing it while the text is read stops that: nothing is saved half done.
  const close = () => {
    if (busy) job.cancel()
    onClose()
  }
  return <Modal title={t(material.transcript ? 'transcriptChange' : 'transcriptAdd')} onClose={close} width={620} footer={<>
    <button type="button" className="aha-btn" onClick={close}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!words.trim() || busy} onClick={() => add(async () => ({ text: words }))}>{t(material.transcript ? 'transcriptChange' : 'transcriptAdd')}</button>
  </>}>
    <p><b>{material.title}</b></p>
    <p className="aha-hint">{t('transcriptHint')}</p>
    <div className="aha-saidBox" data-over={over ? 'true' : undefined}
      onDragOver={event => { event.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={event => { event.preventDefault(); setOver(false); take(event.dataTransfer?.files?.[0]) }}>
      <div className="aha-row" style={{ gap: 8 }}>
        <button type="button" className="aha-btn" disabled={busy} onClick={() => input.current?.click()}>{t('transcriptPick')}</button>
        <span className="aha-hint">{t('transcriptTypes')}</span>
        <input ref={input} type="file" accept={TYPES} hidden aria-hidden="true" tabIndex={-1} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; take(file) }} />
      </div>
      <textarea className="aha-textarea" rows={7} value={words} disabled={busy} placeholder={t('transcriptPlaceholder')} aria-label={t('transcriptPlaceholder')} onChange={event => setWords(event.currentTarget.value)} />
    </div>
    {busy ? <Spinner label={job.progress?.label === 'summarizing' ? t('summarizingMaterial', { name: material.title }) : t('reading')} /> : null}
    <ErrorLine error={error} reveal />
    <p className="aha-hint">{t('transcriptWhere')}</p>
  </Modal>
}
