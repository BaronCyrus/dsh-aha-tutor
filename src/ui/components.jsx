import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ApiError, fileToBase64 } from './api.js'
import { CoursePick } from './CoursePick.jsx'
import { useApp, useLoad } from './hooks.js'
import { ALL, FOLDER_FILE_LIMIT, foldersFromInput, inView, knownView, planFolder, readDrop, shortList, UNFILED, UPLOAD_ACCEPT, viewCounts } from './folders.js'
import { Icon } from './icons.jsx'
import { leavesOf } from './overview.js'
import { PageLink } from './page-links.jsx'
import { needsText } from './practice.js'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, genreGroups, inGenre, inSubject, knownGroup, subjectGroups } from './subjects.js'
import { isCut, pickOf } from '../core/course-cut.js'
import { LIMITS, shortCourseTitle } from '../core/course-model.js'
import { pageStretches } from '../core/lesson-sources.js'
import { linksIn, planLinks } from '../core/links.js'
import { MASTERED_ANSWERS } from '../core/mastery.js'
import { isQuestionSource, nameOfQuestion, paperOfMaterial } from '../core/test-paper-material.js'
import { clock, introOnly, transcriptApart } from '../core/video.js'

export function Spinner({ label }) {
  return <span className="aha-row" style={{ gap: 8 }}><span className="aha-spinner" />{label ? <span className="aha-hint">{label}</span> : null}</span>
}

export function Progress({ value }) {
  return <div className="aha-progress"><div style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>
}

// Long generations keep running on the host when the learner leaves, so
// they get a cancel button and a note saying so.
// detail, when given, says how far the job got in place of the bar (a count
// written so far, where the total is only an upper bound).
export function JobProgress({ progress, label, detail, onCancel }) {
  const { t } = useApp()
  const percent = progress?.total ? Math.round((progress.done / progress.total) * 100) : 0
  return <div className="aha-col" style={{ gap: 6 }}>
    <Spinner label={label} />
    {detail ? <span className="aha-hint">{detail}</span> : progress?.total ? <Progress value={percent} /> : null}
    {onCancel ? <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onCancel}>{t('cancel')}</button>
      <span className="aha-hint">{t('keepsRunning')}</span>
    </div> : null}
  </div>
}

// A study aid being made from materials (job: useJob()), with Cancel. A deck
// or quiz read in parts says how many parts are done and how many cards or
// questions are written.
export function StudyJobLine({ kind, job }) {
  const { t } = useApp()
  const progress = job.progress
  const count = job.preview?.written ?? 0
  const quiz = kind === 'quiz'
  let label = t('generating')
  if (progress?.label === 'reading' && (quiz || kind === 'cards')) {
    if (progress.total > 1) label = t(quiz ? 'studyPartsQuiz' : 'studyPartsCards', { done: progress.done, total: progress.total, count })
    else if (count) label = t(quiz ? 'quizWriting' : 'cardsWriting', { count })
  }
  return <div className="aha-row" style={{ gap: 8 }}>
    <Spinner label={label} />
    {job.running ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={job.cancel}>{t('cancel')}</button> : null}
  </div>
}

export function Modal({ title, onClose, children, footer, width }) {
  return <div className="aha-modalBack" onMouseDown={event => { if (event.target === event.currentTarget) onClose?.() }}>
    <div className="aha-modal" role="dialog" aria-label={title} style={width ? { width: `min(${width}px,100%)` } : undefined}>
      {title ? <div className="aha-spread"><h3 className="aha-cardTitle">{title}</h3><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onClose} aria-label="close">✕</button></div> : null}
      {children}
      {footer ? <div className="aha-row aha-modalFoot">{footer}</div> : null}
    </div>
  </div>
}

// detail: a second paragraph, such as what else the action affects. busy:
// the action is running; both buttons wait for it.
export function Confirm({ text, detail, onConfirm, onCancel, danger = false, busy = false }) {
  const { t } = useApp()
  return <Modal title={t('confirm')} onClose={busy ? undefined : onCancel} footer={<>
    <button type="button" className="aha-btn" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind={danger ? 'danger' : 'primary'} disabled={busy} onClick={onConfirm}>{busy ? <span className="aha-spinner" /> : null}{t('confirm')}</button>
  </>}><p>{text}</p>{detail ? <p>{detail}</p> : null}</Modal>
}

// A ⋯ button with a short list of actions: items [{ label, onSelect,
// danger }]. It closes on a pick, on Escape and on a press outside it, and
// keeps its clicks from reaching a clickable card it sits on.
export function MoreMenu({ items, style }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const anchor = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const outside = event => { if (!anchor.current?.contains(event.target)) setOpen(false) }
    const escape = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return <span ref={anchor} className="aha-menuAnchor" style={style} onClick={event => event.stopPropagation()}>
    <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('moreActions')} title={t('moreActions')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>⋯</button>
    {open ? <div className="aha-card aha-menu" role="menu">
      {items.map(item => <button key={item.label} type="button" role="menuitem" className="aha-btn" data-kind="ghost" data-danger={item.danger ? 'true' : undefined} onClick={() => { setOpen(false); item.onSelect() }}>{item.label}</button>)}
    </div> : null}
  </span>
}

// A course's name for a sentence: a draft is named by its goal, which can
// be long.
export function courseName(course) {
  const name = String(course?.title || course?.goal || '').trim()
  return name.length > 40 ? `${name.slice(0, 40)}…` : name
}

// Several of them, three at most.
export function courseNames(t, courses) {
  return courses.slice(0, 3).map(course => t('courseQuoted', { name: courseName(course) })).join(t('listJoin')) + (courses.length > 3 ? t('coursesEtc') : '')
}

// A host error in the learner's language when its code is known; the raw
// message stays available on hover.
export function errorText(t, error) {
  const code = String(error?.code ?? '').replace(/^aha-tutor\//u, '')
  const key = `err_${code}`
  return code && t(key) !== key ? t(key) : t('errorGeneric', { message: error?.message ?? String(error) })
}

// reveal: a line shown under the control that failed is scrolled into view
// when it appears below the edge of the window.
export function ErrorLine({ error, style, reveal = false }) {
  const { t } = useApp()
  const line = useRef(null)
  useEffect(() => {
    if (reveal && error) line.current?.scrollIntoView?.({ block: 'nearest' })
  }, [reveal, error])
  if (!error) return null
  return <div ref={line} className="aha-error" role="alert" style={style} title={error.message ?? undefined}>{errorText(t, error)}</div>
}

// An update is in place, and DSH runs the code from before it until it is
// opened again: above every page but a lesson, and in Settings.
export function UpdatedNotice({ className, version }) {
  const { t } = useApp()
  return <div className={className} data-ok="true" role="status"><span aria-hidden="true">✓ </span>{t('versionUpdated', { version })}</div>
}

export function Empty({ children }) {
  return <div className="aha-empty">{children}</div>
}

const LINK_PAUSE_MS = 400

// Upload files / add links; resolves to the new material metas. progress is
// the host job's ({ done, total, label }), and cancel() stops it while it runs:
// reading the text in a long scan takes minutes. folderId: the library
// folder new materials go into (none when null).
export function useMaterialUpload() {
  const { api } = useApp()
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [progress, setProgress] = useState(null)
  const [jobId, setJobId] = useState(null)
  // A computer's folder on its way: which library folder, which file of how
  // many. Web pages imported together: which one of how many.
  const [batch, setBatch] = useState(null)
  // Cancelling a list of web pages also stops the ones not begun yet.
  const stopped = useRef(false)
  const linking = Boolean(batch) && !batch.folder
  async function follow(value) {
    setJobId(value?.job?.id ?? null)
    try {
      return await api.follow(value, { onProgress: setProgress })
    } finally {
      setJobId(null)
      setProgress(null)
    }
  }
  // Raw bytes over the plugin's HTTP route; base64 over RPC on hosts without
  // it. name: the file's name, or its path inside an uploaded folder. paper: it
  // is for a paper to learn from, and not put into the library's list.
  async function sendFile(file, { name = file.name, folderId = null, paper = false } = {}) {
    const query = new URLSearchParams({ name })
    if (folderId) query.set('folder', folderId)
    if (paper) query.set('for', 'paper')
    try {
      const response = await fetch(new URL(`api/aha-tutor/upload?${query}`, document.baseURI), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      })
      if (response.status !== 404) {
        const body = await response.json()
        if (!body?.ok) throw new ApiError(body?.error?.code ?? 'failed', body?.error?.message ?? 'Upload failed')
        return (await follow(body.value)).material
      }
    } catch (error) {
      if (error?.message !== 'Failed to fetch') throw error
    }
    const base64 = await fileToBase64(file)
    return (await follow(await api.call('material/upload', { name, base64, ...(paper ? { paper } : { folderId }) }))).material
  }

  async function upload(files, { folderId = null, paper = false } = {}) {
    const results = []
    setError(null)
    for (const file of files) {
      setBusy(file.name)
      try {
        results.push(await sendFile(file, { folderId, paper }))
      } catch (failure) {
        // Cancelling stops the files still waiting as well.
        if (failure?.code === 'cancelled') break
        setError(failure)
      }
    }
    setBusy(null)
    return results
  }

  // Folders of the computer planned with planFolder, one after the other,
  // each into its library folder (made when it has none of that name yet).
  // Resolves to a report for each: { name, folder, added, failed, known,
  // unsupported, cancelled }. Cancelling stops the files still waiting.
  async function uploadFolders(plans) {
    const reports = []
    setError(null)
    for (const plan of plans) {
      const report = { name: plan.name, folder: plan.folder, added: [], failed: [], known: plan.known, unsupported: plan.unsupported, cancelled: false }
      reports.push(report)
      if (!plan.upload.length) continue
      try {
        report.folder ??= (await api.call('folder/create', { name: plan.name, reuse: true })).folder
      } catch (failure) {
        report.failed.push({ path: plan.name, error: failure })
        continue
      }
      for (const [index, entry] of plan.upload.entries()) {
        setBatch({ folder: report.folder.name, n: index + 1, total: plan.upload.length })
        setBusy(entry.path)
        try {
          report.added.push(await sendFile(entry.file, { name: entry.path, folderId: report.folder.id }))
        } catch (failure) {
          if (failure?.code === 'cancelled') {
            report.cancelled = true
            break
          }
          report.failed.push({ path: entry.path, error: failure })
        }
      }
      if (report.cancelled) break
    }
    setBatch(null)
    setBusy(null)
    return reports
  }

  async function addUrl(url, { folderId = null } = {}) {
    setBusy(url)
    setError(null)
    try {
      const result = await follow(await api.call('material/url', { url, folderId }))
      return [result.material]
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
      return []
    } finally {
      setBusy(null)
    }
  }

  // Several web pages, one after the other. Resolves to a report: { added,
  // known: those the library turned out to have, pages: [{ url, material }]
  // for both, failed: [{ url, error }], left: the addresses not tried once it
  // was cancelled, cancelled }.
  async function addUrls(urls, { folderId = null } = {}) {
    const report = { added: [], known: [], pages: [], failed: [], left: [], cancelled: false }
    setError(null)
    stopped.current = false
    for (const [index, url] of urls.entries()) {
      setBatch({ n: index + 1, total: urls.length })
      setBusy(url)
      try {
        // One site is not asked page after page without a breath.
        if (index) await new Promise(resolve => { setTimeout(resolve, LINK_PAUSE_MS) })
        if (stopped.current) throw new ApiError('cancelled', 'Cancelled')
        const result = await follow(await api.call('material/url', { url, folderId, skipKnown: true }))
        ;(result.known ? report.known : report.added).push(result.material)
        report.pages.push({ url, material: result.material })
      } catch (failure) {
        if (failure?.code === 'cancelled') {
          report.cancelled = true
          report.left = urls.slice(index)
          break
        }
        report.failed.push({ url, error: failure })
      }
    }
    setBatch(null)
    setBusy(null)
    return report
  }
  const cancel = jobId || linking ? () => {
    stopped.current = true
    if (jobId) api.cancel(jobId)
  } : null
  return { upload, uploadFolders, addUrl, addUrls, busy, batch, error, progress, cancel }
}

// What an upload is doing: reading the file, reading the text in its
// pictures one by one, or summing the material up; in an uploaded folder or
// a list of web pages, which one of how many.
export function uploadLabel(t, name, progress, batch) {
  const label = progress?.label === 'recognizing' && progress.total
    ? t('readingPictures', { done: progress.done, total: progress.total, name })
    : progress?.label === 'summarizing' ? t('summarizingMaterial', { name }) : `${t('reading')} ${name}`
  if (!batch) return label
  return batch.folder ? t('uploadingFolder', { name: batch.folder, n: batch.n, total: batch.total, label }) : t('linksProgress', { n: batch.n, total: batch.total, label })
}

// Before several web pages are read: how many, which the library has, which
// are a video's, and what it costs.
function LinkPlan({ plan, folderName, onStart, onCancel }) {
  const { t } = useApp()
  const count = plan.links.length
  const videos = plan.links.filter(link => link.video).length
  return <Modal title={t('linksTitle')} onClose={onCancel} width={560} footer={count ? <>
    <button type="button" className="aha-btn" onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" onClick={onStart}>{t('linksStart', { count })}</button>
  </> : <button type="button" className="aha-btn" onClick={onCancel}>{t('close')}</button>}>
    <p>{!count ? t('linksNothing') : folderName ? t('linksInto', { count, name: folderName }) : t('linksCount', { count })}</p>
    {videos ? <p>{t('linksVideos', { count: videos })}</p> : null}
    {count && plan.known.length ? <p className="aha-hint">{t('linksKnown', { count: plan.known.length, list: shortList(plan.known.map(material => material.title), t, 3) })}</p> : null}
    {plan.over.length ? <p className="aha-hint">{t('linksOver', { max: plan.max, count: plan.over.length })}</p> : null}
    {count > videos ? <p className="aha-hint">{t('linksCost', { count: count - videos })}</p> : null}
  </Modal>
}

// What importing them did, until closed.
function LinkReport({ report, onClose }) {
  const { t } = useApp()
  const videos = report.added.filter(introOnly).length
  return <div className="aha-uploadReport" role="status">
    <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
      <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>{t('linksDone', { count: report.added.length })}</b>
        {videos ? <span>{t('linksDoneVideos', { count: videos })}</span> : null}
        {report.known.length ? <span className="aha-hint">{t('linksDoneKnown', { count: report.known.length })}</span> : null}
        {report.failed.length ? <span className="aha-error aha-linkList">{t('linksFailed', { count: report.failed.length, list: shortList(report.failed.map(entry => `${entry.url}（${errorText(t, entry.error)}）`), t, 3) })}</span> : null}
        {report.cancelled ? <span className="aha-hint">{t('linksCancelled')}</span> : null}
      </div>
      <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onClose} aria-label={t('close')}>✕</button>
    </div>
  </div>
}

// Before a computer's folder is uploaded: how many files go into which
// library folder, which are left out, and what it costs.
function FolderPlan({ pending, folderName, onStart, onCancel }) {
  const { t } = useApp()
  const files = pending.plans.reduce((sum, plan) => sum + plan.upload.length, 0)
  const total = files + pending.loose.length
  return <Modal title={t('folderUploadTitle')} onClose={onCancel} width={560} footer={total ? <>
    <button type="button" className="aha-btn" onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" onClick={onStart}>{t('folderUploadStart', { count: total })}</button>
  </> : <button type="button" className="aha-btn" onClick={onCancel}>{t('close')}</button>}>
    {pending.plans.map((plan, index) => <div key={`${plan.name}:${index}`} className="aha-col aha-folderPlan" style={{ gap: 4 }}>
      {plan.tooMany ? <p>{t('folderTooMany', { name: plan.name, max: FOLDER_FILE_LIMIT })}</p> : <>
        <p>{plan.upload.length ? t(plan.folder ? 'folderUploadInto' : 'folderUploadNew', { count: plan.upload.length, name: plan.name }) : t('folderUploadNothing', { name: plan.name })}</p>
        {plan.known.length ? <p className="aha-hint">{t('folderUploadKnown', { count: plan.known.length })}</p> : null}
        {plan.unsupported.length ? <p className="aha-hint">{t('folderUploadUnsupported', { count: plan.unsupported.length, list: shortList(plan.unsupported, t) })}</p> : null}
      </>}
    </div>)}
    {pending.loose.length ? <p className="aha-hint">{folderName ? t('folderUploadLooseInto', { count: pending.loose.length, name: folderName }) : t('folderUploadLoose', { count: pending.loose.length })}</p> : null}
    {files ? <p className="aha-hint">{t('folderUploadCost')}</p> : null}
  </Modal>
}

// What uploading the computer's folders did, until closed.
function FolderReport({ reports, onClose }) {
  const { t } = useApp()
  return <div className="aha-uploadReport" role="status">
    <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
      <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        {reports.map((report, index) => <div key={`${report.name}:${index}`} className="aha-col" style={{ gap: 2 }}>
          <b>{t('folderUploadDone', { count: report.added.length, name: report.folder?.name ?? report.name })}</b>
          {report.known.length ? <span className="aha-hint">{t('folderUploadSkippedKnown', { count: report.known.length })}</span> : null}
          {report.unsupported.length ? <span className="aha-hint">{t('folderUploadSkippedUnsupported', { count: report.unsupported.length, list: shortList(report.unsupported, t) })}</span> : null}
          {report.failed.length ? <span className="aha-error">{t('folderUploadFailed', { count: report.failed.length, list: shortList(report.failed.map(entry => `${entry.path}（${errorText(t, entry.error)}）`), t, 3) })}</span> : null}
          {report.cancelled ? <span className="aha-hint">{t('folderUploadCancelled')}</span> : null}
        </div>)}
      </div>
      <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onClose} aria-label={t('close')}>✕</button>
    </div>
  </div>
}

// Files and folders on their way into the library, from an upload box or a
// composer they were dropped or pasted on: files go in at once; a folder of
// the computer is planned and shown to the learner first (FolderPlan), then
// goes into a library folder of its name. folderId: where single files go
// (folderName: its name). onAdded(materials, { folders }) names the library
// folders that uploaded computer folders went into. status: what to show
// meanwhile (progress with Cancel, the folders' report, an error, the plan).
export function useLibraryIntake({ folderId = null, folderName = '', onAdded }) {
  const { api, t } = useApp()
  const [pending, setPending] = useState(null)
  const [reports, setReports] = useState(null)
  const [linked, setLinked] = useState(null)
  const [planError, setPlanError] = useState(null)
  const uploads = useMaterialUpload()
  const { upload, uploadFolders, busy, batch, error, progress, cancel } = uploads
  const files = async list => {
    const added = await upload([...list], { folderId })
    if (added.length) onAdded?.(added, { folders: [] })
  }
  // The library's folders and materials as they are now, to plan against.
  async function folders(entries, loose = []) {
    setPlanError(null)
    try {
      const [{ folders: existing }, materials] = await Promise.all([api.call('folder/list'), api.call('material/list')])
      setPending({ plans: entries.map(entry => planFolder(entry, { folders: existing, materials, fallbackName: t('folderNewName') })), loose })
    } catch (failure) {
      setPlanError(failure)
    }
  }
  // Several web pages: planned against the library and shown first, then
  // read. onLeft(urls): the addresses still to import (failed, cancelled, or
  // past the limit), for the box they came from.
  async function links(found, { onLeft } = {}) {
    setPlanError(null)
    try {
      setPending({ links: planLinks(found, await api.call('material/list')), onLeft })
    } catch (failure) {
      setPlanError(failure)
    }
  }
  async function startLinks() {
    const { links: plan, onLeft } = pending
    setPending(null)
    setReports(null)
    setLinked(null)
    const report = await uploads.addUrls(plan.links.map(link => link.url), { folderId })
    const known = [...plan.known, ...report.known]
    setLinked({ ...report, known })
    onLeft?.([...report.failed.map(entry => entry.url), ...report.left, ...plan.over])
    if (report.added.length || known.length) onAdded?.([...report.added, ...known], { folders: [] })
  }
  async function start() {
    const { plans, loose } = pending
    setPending(null)
    setReports(null)
    setLinked(null)
    const done = await uploadFolders(plans.filter(entry => !entry.tooMany && entry.upload.length))
    const skipped = plans.filter(entry => !entry.tooMany && !entry.upload.length).map(entry => ({ name: entry.name, folder: entry.folder, added: [], failed: [], known: entry.known, unsupported: entry.unsupported, cancelled: false }))
    const all = [...done, ...skipped]
    if (all.length) setReports(all)
    const added = done.flatMap(report => report.added)
    if (loose.length && !done.some(report => report.cancelled)) added.push(...await upload(loose, { folderId }))
    const into = all.map(report => report.folder).filter(Boolean)
    if (added.length || into.length) onAdded?.(added, { folders: into })
  }
  // What was dropped (readDrop's loose files and folders()): the folders,
  // when there are any, are planned with the loose files; else the files go.
  const take = ({ files: loose = [], folders: read = async () => [] }) => read().then(found => (found.length ? folders(found, loose) : files(loose)), setPlanError)
  const status = <>
    {busy ? <div className="aha-row" style={{ gap: 8 }}>
      <Spinner label={uploadLabel(t, busy, progress, batch)} />
      {cancel ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={cancel}>{t('cancel')}</button> : null}
    </div> : null}
    {reports && !busy ? <FolderReport reports={reports} onClose={() => setReports(null)} /> : null}
    {linked && !busy ? <LinkReport report={linked} onClose={() => setLinked(null)} /> : null}
    <ErrorLine error={error ?? planError} />
    {pending?.links ? <LinkPlan plan={pending.links} folderName={folderId ? folderName : ''} onStart={startLinks} onCancel={() => setPending(null)} />
      : pending ? <FolderPlan pending={pending} folderName={folderId ? folderName : ''} onStart={start} onCancel={() => setPending(null)} /> : null}
  </>
  return { files, folders, links, take, status, busy, addUrl: uploads.addUrl }
}

// Files and links into the library. A whole folder of the computer can be
// picked or dropped too: it goes into a library folder of its name, once
// the learner has seen what it holds (FolderPlan). folderId: where single
// files and links go (folderName: its name). onAdded(materials, { folders })
// names the library folders that uploaded computer folders went into.
export function UploadZone({ onAdded, compact = false, folderId = null, folderName = '' }) {
  const { t } = useApp()
  const input = useRef(null)
  const folderInput = useRef(null)
  // One web address, or any text with several in it.
  const [address, setAddress] = useState('')
  const found = linksIn(address)
  const [over, setOver] = useState(false)
  const intake = useLibraryIntake({ folderId, folderName, onAdded })
  const busy = intake.busy
  const drop = event => {
    event.preventDefault()
    setOver(false)
    const dropped = readDrop(event.dataTransfer)
    intake.take({ files: dropped.loose, folders: dropped.folders })
  }
  // One page is read at once; several are planned first, and those that did
  // not make it come back into the box.
  async function read(event) {
    event.preventDefault()
    if (!address.trim() || busy) return
    if (found.length > 1) {
      await intake.links(found, { onLeft: urls => setAddress(urls.join('\n')) })
      return
    }
    const added = await intake.addUrl(found[0] ?? address.trim(), { folderId })
    if (added.length) {
      setAddress('')
      onAdded?.(added, { folders: [] })
    }
  }
  return <div className="aha-col">
    <div className="aha-empty" style={{ padding: compact ? 14 : 24, borderColor: over ? 'var(--aha-brand)' : undefined, cursor: 'pointer' }}
      onClick={() => input.current?.click()}
      onDragOver={event => { event.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}>
      <div className="aha-row" style={{ justifyContent: 'center' }}><Icon name="upload" />{t('dropHere')}</div>
      <div className="aha-row" style={{ justifyContent: 'center' }}>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={Boolean(busy)} onClick={event => { event.stopPropagation(); folderInput.current?.click() }}><Icon name="folder" size={15} />{t('uploadFolder')}</button>
      </div>
      <input ref={input} type="file" multiple accept={UPLOAD_ACCEPT} hidden onChange={event => { intake.files(event.currentTarget.files); event.currentTarget.value = '' }} />
      <input ref={folderInput} type="file" multiple hidden webkitdirectory="" onChange={event => { const files = [...event.currentTarget.files]; event.currentTarget.value = ''; if (files.length) intake.folders(foldersFromInput(files)) }} />
    </div>
    <form className="aha-row" onSubmit={read}>
      <textarea className="aha-input aha-linksField" rows={Math.min(5, address.split('\n').length)} value={address} readOnly={Boolean(busy)} placeholder={t('linksPlaceholder')} aria-label={t('addUrl')} spellCheck={false} onChange={event => setAddress(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) read(event) }} />
      <button type="submit" className="aha-btn" disabled={!address.trim() || Boolean(busy)}><Icon name="link" />{found.length > 1 ? t('addUrls', { count: found.length }) : t('addUrl')}</button>
    </form>
    {intake.status}
  </div>
}

// The row of folder chips: every material, the unfiled ones and each
// folder, with how many each holds; ＋ 新建文件夹 when onCreate is given.
export function FolderBar({ folders, materials, view, onChange, onCreate }) {
  const { t } = useApp()
  const counts = viewCounts(materials)
  const chip = (key, label, icon) => <button key={key} type="button" className="aha-chip" data-active={view === key} aria-pressed={view === key} onClick={() => onChange(key)}>
    {icon ? <Icon name="folder" size={14} /> : null}<span className="aha-chipName">{label}</span><small>{counts.get(key) ?? 0}</small>
  </button>
  return <div className="aha-row aha-folderBar" role="toolbar" aria-label={t('folders')}>
    {chip(ALL, t('foldersAll'))}
    {chip(UNFILED, t('foldersUnfiled'))}
    {(folders ?? []).map(folder => chip(folder.id, folder.name, true))}
    {onCreate ? <button type="button" className="aha-chip" data-kind="add" onClick={onCreate}><Icon name="plus" size={14} />{t('folderNew')}</button> : null}
  </div>
}

// The titles of materials by id: those of the library, and of the learner's
// courses and the parts of them, which can be picked as materials too.
const NO_MATERIALS = []
export function useMaterialTitles(known = NO_MATERIALS) {
  const { api } = useApp()
  const library = useLoad(() => api.call('material/list'), [])
  const courses = useLoad(() => api.call('library/courses'), [])
  const titles = useMemo(() => new Map([...known, ...(library.value ?? []), ...(courses.value?.courses ?? []), ...(courses.value?.cuts ?? [])].map(item => [item.id, item.title])), [known, library.value, courses.value])
  const reload = useCallback(() => {
    library.reload()
    courses.reload()
  }, [library.reload, courses.reload])
  return { titles, reload, loading: library.loading || courses.loading }
}

// What goes along with a request, by name, each to be taken off again. Of many
// only the first are named; the others are in the box they are picked in.
const NAMED = 6
export function AttachedMaterials({ ids, onChange, onMore }) {
  return ids.length ? <AttachedNames ids={ids} onChange={onChange} onMore={onMore} /> : null
}

function AttachedNames({ ids, onChange, onMore }) {
  const { t } = useApp()
  const { titles, reload, loading } = useMaterialTitles()
  // One that was made since the list was read.
  const unknown = !loading && ids.some(id => !titles.has(id)) ? ids.join() : ''
  const asked = useRef('')
  useEffect(() => {
    if (!unknown || asked.current === unknown) return
    asked.current = unknown
    reload()
  }, [unknown, reload])
  const shown = ids.slice(0, NAMED)
  return <div className="aha-row aha-attached" style={{ gap: 6 }}>
    {shown.map(id => <span key={id} className="aha-tag" data-clip title={titles.get(id) ?? ''}>{titles.get(id) ?? '…'} <button type="button" className="aha-tagX" title={t('remove')} aria-label={`${t('remove')} ${titles.get(id) ?? ''}`} onClick={() => onChange(ids.filter(value => value !== id))}>✕</button></span>)}
    {ids.length > shown.length ? <button type="button" className="aha-textLink" onClick={onMore}>{t('attachedMore', { count: ids.length - shown.length })}</button> : null}
  </div>
}

// exclude: materials not to offer (those a course already uses). max: how
// many may be picked (LIMITS.materials, or what a course has room for).
// Once that many are picked the others are greyed out, and files uploaded
// here beyond it stay in the library, with a note saying so. With folders,
// a row of folder chips picks the view, and a folder can be picked whole
// (as much of it as there is room for); files uploaded here go into the
// folder shown. The learner's courses are on a page of their own beside the
// materials, unless `courses` is false; some of the units and lessons of one
// can be picked as well (core/course-cut.js), and taughtOnly says that what
// was not taught yet is no use here. onConfirm: what the button does, when it
// is more than closing.
export function MaterialPicker({ selected, onChange, onClose, onConfirm = onClose, exclude = [], max = LIMITS.materials, courses: withCourses = true, taughtOnly = false }) {
  const { api, t } = useApp()
  const materials = useLoad(() => api.call('material/list'), [])
  const taken = useLoad(() => (withCourses ? api.call('library/courses') : null), [withCourses])
  const courses = (taken.value?.courses ?? []).filter(course => !exclude.includes(course.id))
  const [page, setPage] = useState('materials')
  const onCourses = page === 'courses' && courses.length > 0
  // Parts of courses, by the course, as they are picked here: each becomes a
  // material once the learner is done (finish), not one at every tick.
  const cuts = (taken.value?.cuts ?? []).filter(cut => selected.includes(cut.id))
  const before = {}
  for (const { courseId, keys } of cuts) before[courseId] = [...(before[courseId] ?? []), ...keys]
  const [changed, setChanged] = useState({})
  const parts = { ...before, ...changed }
  const outline = useLoad(() => (onCourses ? api.call('course/map') : null), [onCourses])
  const outlines = useMemo(() => new Map((outline.value?.courses ?? []).filter(row => row.units.length).map(row => [row.id, row])), [outline.value])
  const keysOf = course => (selected.includes(course.id) ? null : parts[course.courseId] ?? [])
  const [finishing, setFinishing] = useState(null)
  const [failed, setFailed] = useState(null)
  const folderList = useLoad(() => api.call('folder/list'), [])
  const folders = folderList.value?.folders ?? []
  const [chosenView, setView] = useState(ALL)
  const view = knownView(chosenView, folders)
  const folder = folders.find(entry => entry.id === view) ?? null
  const [chosenSubject, setSubject] = useState(ANY)
  const [chosenGenre, setGenre] = useState(ANY)
  const [leftOut, setLeftOut] = useState(0)
  const [folderLeftOut, setFolderLeftOut] = useState(0)
  const offered = (materials.value ?? []).filter(item => !exclude.includes(item.id))
  const inFolderView = inView(offered, view)
  const subject = knownGroup(chosenSubject, subjectGroups(inFolderView))
  const ofSubject = inSubject(inFolderView, subject)
  const genre = knownGroup(chosenGenre, genreGroups(ofSubject))
  const shown = inGenre(ofSubject, genre)
  const count = selected.length - cuts.length + Object.values(parts).filter(keys => keys.length).length
  const full = count >= max
  const toggle = id => {
    if (selected.includes(id)) onChange(selected.filter(value => value !== id))
    else if (!full) onChange([...selected, id])
  }
  const toggleCourse = course => {
    const some = keysOf(course)
    setChanged(was => ({ ...was, [course.courseId]: [] }))
    if (!some) onChange(selected.filter(id => id !== course.id))
    else if (some.length || !full) onChange([...selected, course.id])
  }
  // A unit or a lesson, by the lessons in it (leaves, see overview.js).
  const togglePart = (course, row, leaves) => {
    const was = new Set(leavesOf(row, keysOf(course)))
    const all = leaves.every(leaf => was.has(leaf))
    for (const leaf of leaves) if (all) was.delete(leaf); else was.add(leaf)
    const keys = pickOf(row, [...was].map(leaf => leaf.slice(row.id.length + 1)))
    setChanged(others => ({ ...others, [course.courseId]: keys ?? [] }))
    if (!keys) onChange([...selected, course.id])
    else if (selected.includes(course.id)) onChange(selected.filter(id => id !== course.id))
  }
  async function finish(how) {
    const news = Object.entries(changed).filter(([courseId, keys]) => JSON.stringify(keys) !== JSON.stringify(before[courseId] ?? []))
    if (!news.length) return setFinishing({ how })
    setFinishing({})
    setFailed(null)
    try {
      const picks = news.filter(([, keys]) => keys.length).map(([courseId, keys]) => ({ courseId, keys }))
      const made = picks.length ? (await api.call('library/cut', { picks })).materials.map(({ id }) => id) : []
      const gone = cuts.filter(cut => news.some(([courseId]) => courseId === cut.courseId)).map(({ id }) => id)
      onChange([...new Set([...selected.filter(id => !gone.includes(id)), ...made.filter(id => !exclude.includes(id))])])
      setFinishing({ how })
    } catch (failure) {
      setFailed(failure)
      setFinishing(null)
    }
  }
  // What was picked is with whoever asked for it by then.
  useEffect(() => { if (finishing?.how) (finishing.how === 'confirm' ? onConfirm : onClose)() }, [finishing])
  const uploaded = (added, { folders: into = [] } = {}) => {
    materials.reload()
    folderList.reload()
    if (into[0]) setView(into[0].id)
    const fresh = added.map(item => item.id).filter(id => !selected.includes(id) && !exclude.includes(id))
    const room = Math.max(0, max - count)
    onChange([...selected, ...fresh.slice(0, room)])
    setLeftOut(Math.max(0, fresh.length - room))
  }
  // What is shown of a folder, a subject or a genre, picked whole in its
  // order, or unpicked once it all is.
  const narrowed = subject !== ANY || genre !== ANY
  const inFolder = folder || narrowed ? shown.map(item => item.id) : []
  const wholeFolder = inFolder.length > 0 && inFolder.every(id => selected.includes(id))
  const pickFolder = () => {
    if (wholeFolder) {
      onChange(selected.filter(id => !inFolder.includes(id)))
      setFolderLeftOut(0)
      return
    }
    const fresh = inFolder.filter(id => !selected.includes(id))
    const room = Math.max(0, max - count)
    onChange([...selected, ...fresh.slice(0, room)])
    setFolderLeftOut(Math.max(0, fresh.length - room))
  }
  return <Modal title={t('pickMaterials')} onClose={finishing ? undefined : () => finish('close')} width={640} footer={<>
    <span className="aha-hint aha-pickCount" aria-live="polite">{t('pickedCount', { count, max })}</span>
    <ErrorLine error={failed} />
    <button type="button" className="aha-btn" data-kind="primary" disabled={Boolean(finishing)} onClick={() => finish('confirm')}>{t('confirm')}</button>
  </>}>
    {courses.length ? <LibraryTabs page={onCourses ? 'courses' : 'materials'} onChange={setPage} materials={offered.length} courses={courses.length} /> : null}
    {full ? <p className="aha-hint" role="status">{t('pickFull', { max })}</p> : null}
    {onCourses ? <CoursePick courses={courses} outlines={outlines} keysOf={keysOf} full={full} taughtOnly={taughtOnly} onWhole={toggleCourse} onPart={togglePart} /> : <>
    <UploadZone compact folderId={folder?.id ?? null} folderName={folder?.name ?? ''} onAdded={uploaded} />
    {leftOut ? <p className="aha-hint" role="status">{t('pickLeftOut', { count: leftOut, max })}</p> : null}
    {folders.length ? <FolderBar folders={folders} materials={offered} view={view} onChange={next => { setView(next); setFolderLeftOut(0) }} /> : null}
    <SubjectBar items={inFolderView} view={subject} onChange={next => { setSubject(next); setFolderLeftOut(0) }} genre={genre} genreItems={ofSubject} onGenre={next => { setGenre(next); setFolderLeftOut(0) }} />
    {inFolder.length ? <div className="aha-row" style={{ gap: 8 }}>
      <button type="button" className="aha-btn" data-size="sm" disabled={!wholeFolder && full} onClick={pickFolder}>{wholeFolder ? t(narrowed ? 'unpickShown' : 'unpickFolder') : t(narrowed ? 'pickShown' : 'pickFolder', { count: inFolder.length })}</button>
      {folderLeftOut ? <span className="aha-hint" role="status">{t(narrowed ? 'pickShownLeftOut' : 'pickFolderLeftOut', { count: folderLeftOut, max })}</span> : null}
    </div> : null}
    {materials.loading && !materials.value ? <Spinner label={t('loading')} /> : null}
    <div className="aha-col aha-pickList">
      {shown.map(item => {
        const off = full && !selected.includes(item.id)
        return <label key={item.id} className="aha-option aha-pickRow" data-off={off ? 'true' : undefined}>
          <input type="checkbox" checked={selected.includes(item.id)} disabled={off} onChange={() => toggle(item.id)} />
          <span className="aha-col" style={{ gap: 0 }}><b>{item.title}</b><small>{describeMaterial(item, t)}</small></span>
        </label>
      })}
      {folder && !shown.length ? <p className="aha-hint">{t('pickFolderEmpty')}</p> : null}
    </div>
    </>}
  </Modal>
}

// The library's pages: materials, the learner's courses as materials (once
// there are any) and, given their count, the learner's methods.
export function LibraryTabs({ page, onChange, materials, papers, courses, methods }) {
  const { t } = useApp()
  const pages = [['materials', 'libraryMaterials', materials], ...(papers === undefined ? [] : [['papers', 'libraryPapers', papers]]), ...(courses ? [['courses', 'libraryCourses', courses]] : []), ...(methods === undefined ? [] : [['methods', 'libraryMethods', methods]])]
  // On a narrow page the row is wider than the screen.
  const active = useRef(null)
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [page])
  return <div className="aha-tabs" role="tablist">
    {pages.map(([key, label, count]) => <button key={key} ref={page === key ? active : undefined} type="button" role="tab" className="aha-tab" data-active={page === key} aria-selected={page === key} onClick={() => onChange(key)}>{t(label)} <small>{count}</small></button>)}
  </div>
}

export function describeMaterial(item, t) {
  const parts = [item.kind === 'url' ? t('kindWeb') : item.kind === 'subtitles' ? t('kindSubtitles') : item.kind.toUpperCase()]
  if (item.video?.seconds) parts.push(t('videoLength', { time: clock(item.video.seconds) }))
  if (item.kind === 'subtitles' && item.seconds) parts.push(t('transcriptUntil', { time: clock(item.seconds) }))
  if (introOnly(item)) parts.push(t('videoIntroOnly'))
  const { transcript } = item
  if (transcript) parts.push(transcript.seconds ? t('transcriptUntil', { time: clock(transcript.seconds) }) : t('transcriptChars', { count: transcript.chars }))
  // A file from a subfolder of an uploaded folder: where it was.
  if (String(item.fileName ?? '').includes('/')) parts.push(item.fileName)
  if (item.pages) parts.push(t('pages', { count: item.pages }))
  if (item.slides) parts.push(t('slides', { count: item.slides }))
  const read = item.ocr?.read ?? 0
  if (read && item.kind === 'image') parts.push(item.chars ? t('readPhoto') : t('photoNoText'))
  else if (read) parts.push(item.pages ? t('readScanPages', { count: read }) : t('readPictures', { count: read }))
  else if (item.kind === 'image') parts.push(t('imageNeedsVision'))
  if (readingNotes(item, t).length) parts.push(t('readPartly'))
  return parts.join(' · ')
}

// Of a video: that nobody has heard it yet, or that its transcript does not
// seem to be its own. null when there is nothing to say.
export function videoNote(item, t) {
  if (introOnly(item)) return t('videoIntroNote')
  const apart = transcriptApart(item)
  if (!apart) return null
  return t(apart.words > apart.video ? 'transcriptApart' : 'transcriptShort', { words: clock(apart.words), video: clock(apart.video) })
}

// What could not be read from a material's pictures, and why.
export function readingNotes(item, t) {
  const ocr = item.ocr
  if (!ocr) return []
  const notes = []
  const pages = Boolean(item.pages)
  if (ocr.unread) notes.push(t(pages ? 'unreadPages' : 'unreadPictures', { count: ocr.unread }))
  if (ocr.failed?.length) {
    const list = [...new Set(ocr.failed.map(spot => spot.page ?? spot.slide ?? spot.picture))].join(t('listJoin'))
    const what = t(item.kind === 'image' ? 'failedPhoto' : pages ? 'failedPages' : item.slides ? 'failedSlides' : 'failedPictures', { list })
    notes.push(ocr.reason ? t('failedWhy', { what, reason: errorText(t, { code: ocr.reason }) }) : t('failedRetry', { what }))
  }
  if (ocr.left) notes.push(t(pages ? 'leftPages' : 'leftPictures', { count: ocr.left }))
  return notes
}

// A page, or a run of pages, as the book prints them; their place in the
// PDF shows on hover when the two differ. page/end: places in the file;
// label/endLabel: the numbers printed on them.
export function pageWords(t, { page, end, label, endLabel }) {
  const from = label ?? page
  const to = end && end !== page ? endLabel ?? end : null
  const text = to && String(to) !== String(from) ? t('pagesN', { from, to }) : t('pageN', { page: from })
  const moved = (label && label !== String(page)) || (endLabel && endLabel !== String(end))
  const pdf = !moved ? undefined : to ? t('pdfPagesN', { from: page, to: end }) : t('pdfPageN', { page })
  return { text, pdf }
}

// materialId: the material they are in, which opens there on a click.
export function PageRef({ materialId, ...pages }) {
  const { t } = useApp()
  const { text, pdf } = pageWords(t, pages)
  if (materialId && pages.page) return <PageLink className="aha-pageRef" target={{ materialId, place: pages.page }} title={[t('pageOpen'), pdf].filter(Boolean).join('\n')}>{text}</PageLink>
  return <span className="aha-pageRef" title={pdf} data-pdf={pdf ? 'true' : undefined}>{text}</span>
}

// The pages of the course materials a lesson teaches from: "📖 第 12–15 页",
// with the material, the contents entries and the PDF pages on hover. unit:
// they are what a whole unit covers, so the entries are named instead.
export function LessonSources({ sources: all, unit = false }) {
  const { t } = useApp()
  const wordsOf = source => (source.page ? pageWords(t, source) : null)
  const questions = (all ?? []).filter(isQuestionSource)
  const sources = (all ?? []).filter(source => !questions.includes(source))
  const shown = sources.filter(source => source.page || source.title)
  if (!shown.length) return questions.length ? <LessonQuestions sources={questions} /> : null
  // Each stretch of pages opens at its first page.
  const parts = (unit ? shown : pageStretches(shown)).map(source => ({ text: (unit && source.title) || (wordsOf(source)?.text ?? source.title), target: { materialId: source.materialId, ...(source.page ? { place: source.page } : { chunk: source.first }), ...(source.key ? { key: source.key } : {}) } }))
  const detail = shown.map(source => [source.materialTitle, source.title, wordsOf(source)?.text, wordsOf(source)?.pdf].filter(Boolean).join(' · ')).join('\n')
  return <span className="aha-lessonSource" title={`${t(unit ? 'unitSourcesTitle' : 'lessonSourcesTitle')}\n${detail}`}>📖 {parts.map((part, index) => <Fragment key={index}>{index ? t('listJoin') : null}<PageLink target={part.target}>{part.text}</PageLink></Fragment>)}{questions.length ? <> <LessonQuestions sources={questions} /></> : null}</span>
}

// The questions of a paper a lesson is for ("📝 第3题、第16题"): each opens on
// the page of its paper.
function LessonQuestions({ sources }) {
  const { t, navigate } = useApp()
  const shown = sources.slice(0, 4)
  return <span className="aha-lessonSource" title={sources.map(source => source.title).join('\n')}>📝 {shown.map((source, index) => <Fragment key={source.key}>{index ? t('listJoin') : null}<button type="button" data-page-link="true" className="aha-link" onClick={event => { event.stopPropagation(); navigate('testpaper', { paperId: paperOfMaterial(source.materialId), open: source.key }) }}>{nameOfQuestion(source)}</button></Fragment>)}{sources.length > shown.length ? t('tpMoreQuestions', { count: sources.length }) : ''}</span>
}

// A material's contents: its bookmarks or headings, each with its pages.
// There can be hundreds, in every material of the library: they are listed
// once it is opened.
export function OutlineList({ material }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const entries = material.outline?.entries ?? []
  if (!entries.length) return null
  return <details className="aha-outline" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('outlineTitle', { count: entries.length })}<span className="aha-hint"> · {t(material.outline.source === 'bookmarks' ? 'outlineBookmarks' : 'outlineHeadings')}{material.printed ? ` · ${t('outlinePrinted')}` : ''}</span></summary>
    {open ? <ol>{entries.map((entry, index) => <li key={index} data-level={entry.level}>
      <span className="aha-outlineTitle">{entry.title}</span>
      {entry.page ? <PageRef materialId={material.id} page={entry.page} end={entry.end} label={entry.label} endLabel={entry.endLabel} /> : entry.first ? <PageLink className="aha-pageRef" target={{ materialId: material.id, chunk: entry.first }}>{t('readText')}</PageLink> : null}
    </li>)}</ol> : null}
  </details>
}

// Web sources: untrusted links, so http(s) only and opened outside the app.
export function SourceList({ sources }) {
  const safe = (sources ?? []).filter(source => /^https?:\/\//iu.test(String(source?.url ?? '')))
  return <ol className="aha-sourceList">{safe.map(source => <li key={source.url}>
    <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title || source.url}</a>
    <span className="aha-hint"> · {new URL(source.url).hostname}</span>
    {source.snippet ? <p className="aha-hint">{source.snippet}</p> : null}
  </li>)}</ol>
}

// What a web search found before something was designed, or why there was none.
export function ResearchNote({ research }) {
  const { t } = useApp()
  if (research.skipped) return <p className="aha-hint">{t('researchSkipped', { reason: t(`researchSkipped_${research.skipped}`) })}</p>
  return <details className="aha-sources">
    <summary>{t('researchFound', { count: research.sources.length })}</summary>
    <SourceList sources={research.sources} />
  </details>
}

// A course named compactly in lists (its emoji and main title); the full
// title shows on hover.
export function CourseLabel({ title, emoji }) {
  if (!title) return null
  return <span className="aha-hint" title={title}> · {emoji ? `${emoji} ` : ''}{shortCourseTitle(title)}</span>
}

// Five segments; nothing lights up until there is evidence (stage "none").
export function MasteryMeter({ value, stage, label }) {
  const filled = stage === 'none' ? 0 : Math.round((Number(value) || 0) / 20)
  const title = label ? (stage === 'none' ? label : `${label} · ${Math.round(value ?? 0)}%`) : `${Math.round(value ?? 0)}%`
  return <span className="aha-meter" title={title} aria-label={title} role="img" data-stage={stage}>{[0, 1, 2, 3, 4].map(index => <i key={index} data-on={index < filled} />)}</span>
}

// The line under a concept that is close to mastered: what it still needs
// (see core/mastery.js masteryNeeds). The whole rule shows on hover.
export function MasteryNeeds({ needs }) {
  const { t } = useApp()
  return needs ? <span className="aha-hint aha-needs" title={t('masteryRule', { count: MASTERED_ANSWERS })}>{needsText(t, needs)}</span> : null
}

export function copyText(textValue) {
  return navigator.clipboard?.writeText(textValue).catch(() => undefined)
}

// A course still being made (questions, skeleton or blueprint) is deleted from its
// pages through ⋯; the host stops whatever it is writing first.
export function DraftMenu({ course }) {
  const { api, t, navigate, toast } = useApp()
  const [asking, setAsking] = useState(false)
  if (course.status === 'ready') return null
  async function remove() {
    setAsking(false)
    try {
      await api.call('course/remove', { courseId: course.id })
      toast(t('courseDeleted', { title: courseName(course) }))
      navigate('courses', {}, { replace: true })
    } catch (failure) {
      toast(errorText(t, failure))
    }
  }
  return <>
    <MoreMenu items={[{ label: t('deleteCourse'), danger: true, onSelect: () => setAsking(true) }]} />
    {asking ? <Confirm danger text={t('deleteConfirm', { title: courseName(course) })} onCancel={() => setAsking(false)} onConfirm={remove} /> : null}
  </>
}

// ↑ ↓ ✕ for a row of an outline being edited.
export function RowTools({ onUp, onDown, onRemove }) {
  const { t } = useApp()
  return <span className="aha-row" style={{ gap: 2, flexWrap: 'nowrap' }}>
    <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onUp} title={t('moveUp')} aria-label={t('moveUp')}>↑</button>
    <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onDown} title={t('moveDown')} aria-label={t('moveDown')}>↓</button>
    <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onRemove} title={t('remove')} aria-label={t('remove')}>✕</button>
  </span>
}
