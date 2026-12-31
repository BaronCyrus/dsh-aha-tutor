// Filing by subject in the interface: the tags a thing's subject and genre
// are changed on, and 自动分学科 for what nobody has filed yet
// (host/filing.js). The row of subjects above a list is SubjectBar.jsx.

import { useEffect, useState } from 'react'

import { cleanSubject, genreOf, GENRES, isOwnSubject, SUBJECT_CHARS, SUBJECTS, subjectOf } from '../core/subjects.js'
import { ErrorLine, Modal, Spinner } from './components.jsx'
import { useApp, useJob, useLoad } from './hooks.js'
import { filingReport, genreName, pendingText, sortSubjects, subjectName } from './subjects.js'

const NEW = '+'

// The state of the filing for one screen: what is left to file, the learner's
// own subjects, and setting one thing by hand. onChange: the screen's list is
// to be read again.
export function useFiling(onChange) {
  const { api, t, toast } = useApp()
  const state = useLoad(() => api.call('library/filing'), [])
  const job = useJob()
  const [error, setError] = useState(null)
  async function fileAll(existing) {
    setError(null)
    try {
      toast(filingReport(t, await job.run('library/file-all', {}, existing ? { existing } : {})))
    } catch (failure) {
      if (failure?.code === 'cancelled') return
      setError(failure)
    }
    state.reload()
    onChange?.()
  }
  // Begun on another page, it goes on here.
  const running = state.value?.job?.id
  useEffect(() => { if (running && !job.running) fileAll(state.value.job) }, [running])
  // set: { subject } or { genre }; null for none.
  async function set(endpoint, payload) {
    setError(null)
    try {
      await api.call(endpoint, payload)
      state.reload()
      onChange?.()
    } catch (failure) {
      setError(failure)
    }
  }
  return {
    own: state.value?.own ?? [],
    pending: state.value ?? null,
    job,
    error,
    fileAll: () => fileAll(),
    cancel: () => { job.cancel(); state.reload(); onChange?.() },
    setMaterial: (id, value) => set('material/file', { id, ...value }),
    setCourse: (courseId, value) => set('course/file', { courseId, ...value }),
  }
}

// What nobody has filed yet and the button that has the model do it, with
// what that costs. Nothing when all is filed.
export function FilingLine({ filing }) {
  const { t } = useApp()
  const { job, pending } = filing
  if (job.running) return <div className="aha-row aha-filingLine">
    <Spinner label={job.progress?.total > 1 ? t('filingProgress', { done: job.progress.done, total: job.progress.total }) : t('filingWorking')} />
    <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={filing.cancel}>{t('cancel')}</button>
  </div>
  const what = pending ? pendingText(t, pending) : ''
  if (!what) return filing.error ? <ErrorLine error={filing.error} /> : null
  return <div className="aha-row aha-filingLine">
    <span>{t('filingPending', { what })}</span>
    <button type="button" className="aha-btn" data-size="sm" onClick={filing.fileAll}>{t('filingRun')}</button>
    <span className="aha-hint">{t('filingCalls', { count: pending.calls })}</span>
    <ErrorLine error={filing.error} />
  </div>
}

// A subject of the learner's own.
function SubjectName({ onDone, onCancel }) {
  const { t } = useApp()
  const [name, setName] = useState('')
  const usable = cleanSubject(name)
  const save = event => {
    event?.preventDefault()
    if (usable) onDone(name)
  }
  return <Modal title={t('subjectNewTitle')} onClose={onCancel} width={420} footer={<>
    <button type="button" className="aha-btn" onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!usable} onClick={save}>{t('confirm')}</button>
  </>}>
    <form onSubmit={save}>
      <input className="aha-input" autoFocus value={name} maxLength={SUBJECT_CHARS} placeholder={t('subjectNewPlaceholder')} aria-label={t('subjectNewTitle')} onChange={event => setName(event.currentTarget.value)} />
    </form>
  </Modal>
}

// The subject of a material or a course, as a tag that is changed by
// choosing another. own: the learner's own subjects; onSet({ subject });
// none: what having no subject is called.
export function SubjectTag({ item, own = [], onSet, none }) {
  const { t } = useApp()
  const [naming, setNaming] = useState(false)
  const subject = subjectOf(item)
  const mine = sortSubjects([...new Set([...own, ...(isOwnSubject(subject) ? [subject] : [])])])
  // On a card that opens on a click, choosing here does not open it.
  return <span className="aha-tagHolder" onClick={event => event.stopPropagation()}>
    <select className="aha-tagSelect" value={subject ?? ''} data-empty={subject ? undefined : 'true'} aria-label={t('subjectSet')} title={t('subjectSet')}
      onChange={event => { const { value } = event.currentTarget; if (value === NEW) setNaming(true); else onSet({ subject: value || null }) }}>
      <option value="">{none ?? t('subjectNone')}</option>
      {[...SUBJECTS, ...mine].map(key => <option key={key} value={key}>{subjectName(t, key)}</option>)}
      <option value={NEW}>{t('subjectNew')}</option>
    </select>
    {naming ? <SubjectName onCancel={() => setNaming(false)} onDone={name => { setNaming(false); onSet({ subject: name }) }} /> : null}
  </span>
}

export function GenreTag({ item, onSet }) {
  const { t } = useApp()
  const genre = genreOf(item)
  return <select className="aha-tagSelect" value={genre ?? ''} data-empty={genre ? undefined : 'true'} aria-label={t('genreSet')} title={t('genreSet')} onChange={event => onSet({ genre: event.currentTarget.value || null })}>
    <option value="">{t('genreNone')}</option>
    {GENRES.map(key => <option key={key} value={key}>{genreName(t, key)}</option>)}
  </select>
}
