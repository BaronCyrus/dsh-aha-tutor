// The library's third page: the learner's own methods (core/methods.js),
// distilled from what they pick, looked over before any is kept, written and
// changed by hand or by a question (MethodCard.jsx), switched off, and taken
// along as Skill files.

import { useContext, useEffect, useState } from 'react'

import { METHOD_LIMITS } from '../core/methods.js'
import { ownSubjects } from '../core/subjects.js'
import { downloadBlob } from './api.js'
import { Askable } from './ask-about.jsx'
import { Confirm, Empty, ErrorLine, JobProgress, MaterialPicker, Spinner, useMaterialTitles } from './components.jsx'
import { SubjectTag } from './Filing.jsx'
import { useApp, useJob, usePersistentState } from './hooks.js'
import { MethodBody, MethodChanges, MethodForm, MethodSources } from './MethodParts.jsx'
import { MethodsContext, methodsChanged, useMethodsChanged } from './methods.jsx'
import { skillArchive } from './skill-file.js'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, NONE, subjectGroups, subjectName } from './subjects.js'

const titled = (t, titles) => titles.slice(0, 3).map(name => t('courseQuoted', { name })).join(t('listJoin')) + (titles.length > 3 ? t('methodsEtc', { count: titles.length }) : '')

// What to distill from, and which questions the learner wants methods for.
// chosen: materials picked before it opened.
function Distill({ chosen: given, onStart, onClose }) {
  const { api, t } = useApp()
  const { titles, reload } = useMaterialTitles()
  const [chosen, setChosen] = useState(given)
  const [picking, setPicking] = useState(false)
  const [focus, setFocus] = useState('')
  // What it takes: { calls, leftOut } of these materials, or why nobody knows.
  const [cost, setCost] = useState(null)
  const [error, setError] = useState(null)
  const ids = chosen.join()
  useEffect(() => {
    setCost(null)
    setError(null)
    if (!chosen.length) return undefined
    let live = true
    api.call('method/estimate', { materialIds: chosen }).then(value => { if (live) setCost(value) }, failure => { if (live) setError(failure) })
    return () => { live = false }
  }, [ids])
  return <section className="aha-card" aria-label={t('methodDistill')}>
    <div className="aha-spread"><b>{t('methodDistillTitle')}</b><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={onClose}>{t('cancel')}</button></div>
    <p className="aha-hint">{t('methodDistillHint')}</p>
    <div className="aha-row" style={{ gap: 6 }}>
      <button type="button" className="aha-btn" data-size="sm" onClick={() => setPicking(true)}>{t('methodPick')}</button>
      {chosen.map(id => <span key={id} className="aha-tag" data-clip title={titles.get(id) ?? ''}>{titles.get(id) ?? '…'} <button type="button" className="aha-tagX" title={t('remove')} aria-label={`${t('remove')} ${titles.get(id) ?? ''}`} onClick={() => setChosen(current => current.filter(value => value !== id))}>✕</button></span>)}
    </div>
    <input className="aha-input" value={focus} maxLength={300} placeholder={t('methodFocus')} aria-label={t('methodFocus')} onChange={event => setFocus(event.currentTarget.value)} />
    {cost?.leftOut.length ? <p className="aha-hint" role="status">{t('methodLeftOut', { names: titled(t, cost.leftOut) })}</p> : null}
    <div className="aha-row" style={{ gap: 8 }}>
      <button type="button" className="aha-btn" data-kind="primary" disabled={!chosen.length || cost?.calls === 0} onClick={() => onStart({ materialIds: chosen, focus: focus.trim() })}>{t('methodStart')}</button>
      {cost?.calls ? <span className="aha-hint">{t('filingCalls', { count: cost.calls })}</span> : null}
    </div>
    <ErrorLine error={error} />
    {picking ? <MaterialPicker selected={chosen} max={METHOD_LIMITS.materials} taughtOnly onChange={value => { setChosen(value); reload() }} onClose={() => setPicking(false)} /> : null}
  </section>
}

// The outcome of a distilling, to be looked over: what is new, and what
// would change in the methods the learner has.
function Found({ found, gone, onEdit, onKeep, onDrop, busy }) {
  const { t } = useApp()
  const [left, setLeft] = useState([])
  const [open, setOpen] = useState([])
  const picked = found.items.filter(item => !left.includes(item.key))
  const flip = (list, set, key) => set(list.includes(key) ? list.filter(value => value !== key) : [...list, key])
  return <section className="aha-card aha-found" aria-label={t('methodsFoundLabel')}>
    <p>{t('methodsFound', { names: titled(t, (found.from ?? []).map(entry => entry.title)), count: found.items.length })}</p>
    {found.missing?.length ? <p className="aha-hint">{t('methodsMissing', { names: titled(t, found.missing) })}</p> : null}
    {found.items.map(item => <div key={item.key} className="aha-foundItem" data-off={left.includes(item.key) ? 'true' : undefined}>
      <div className="aha-spread">
        <label className="aha-row aha-foundTitle"><input type="checkbox" className="aha-check" checked={!left.includes(item.key)} onChange={() => flip(left, setLeft, item.key)} /><span className="aha-tag" data-tone={item.before ? 'brand' : 'ok'}>{t(item.before ? 'methodChange' : 'methodNew')}</span><b>{item.before?.title ?? item.method.title}</b></label>
        <span className="aha-row" style={{ gap: 6 }}><span className="aha-hint">{item.subject ? subjectName(t, item.subject) : t('methodGeneral')}</span><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => onEdit(item)}>{t('methodEdit')}</button></span>
      </div>
      {item.before ? <>
        {item.why ? <p className="aha-hint">{item.why}</p> : null}
        <MethodChanges before={item.before} after={item.method} />
        <div><button type="button" className="aha-textLink" aria-expanded={open.includes(item.key)} onClick={() => flip(open, setOpen, item.key)}>{t(open.includes(item.key) ? 'methodHideWhole' : 'methodShowWhole')}</button></div>
        {open.includes(item.key) ? <MethodBody method={item.method} /> : null}
      </> : <MethodBody method={item.method} />}
      <MethodSources sources={item.sources} gone={gone} />
    </div>)}
    <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="primary" disabled={!picked.length || busy} onClick={() => onKeep(picked.map(item => item.key))}>{t('methodKeep', { count: picked.length })}</button>
      <button type="button" className="aha-btn" data-kind="ghost" disabled={busy} onClick={onDrop}>{t('methodDrop')}</button>
    </div>
  </section>
}

// state: what method/list says ({ value, reload, setValue }); own: the
// learner's own subjects; distill: materials to begin a distilling with, when
// the learner came here for that.
export function LibraryMethods({ state, own, distill = null }) {
  const { api, t, toast } = useApp()
  const { methods = [], found = null, gone = [] } = state.value ?? {}
  const card = useContext(MethodsContext)
  const [saved, setSubject] = usePersistentState('library-methods-subject', ANY)
  const job = useJob()
  const [starting, setStarting] = useState(distill)
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const rows = methods.map(method => ({ ...method, filing: { subject: method.subject } }))
  // A subject a method alone has is one of the learner's too.
  const mine = [...new Set([...own, ...ownSubjects([...rows, ...(found?.items ?? []).map(item => ({ filing: { subject: item.subject } }))])])]
  const subject = knownGroup(saved, subjectGroups(rows))
  const shown = inSubject(rows, subject)
  const usable = shown.filter(method => method.on)

  async function run(payload, existing) {
    setStarting(null)
    setNote('')
    setError(null)
    try {
      const result = await job.run('method/distill', payload, existing ? { existing } : {})
      if (!result.count) setNote(result.covered ? t('methodsCovered', { count: result.covered }) : t('methodsNone'))
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    }
    state.reload()
  }
  // Begun on another page, or before this one was left, it goes on here.
  const running = state.value?.job?.id
  useEffect(() => { if (running && !job.running) run(null, state.value.job) }, [running])

  // Changed here or on the card, the page shows it as it is now.
  useMethodsChanged(state.reload)
  async function act(endpoint, payload, done) {
    setError(null)
    setBusy(true)
    try {
      const value = await api.call(endpoint, payload)
      done?.(value)
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
      methodsChanged(api)
    }
  }
  const save = async method => {
    if (editing.key) state.setValue({ ...state.value, ...await api.call('method/found-edit', { key: editing.key, method }) })
    else await api.call('method/save', { ...(editing.id ? { id: editing.id } : {}), method })
    setEditing(null)
    methodsChanged(api)
  }
  const kept = ({ added, changed }) => toast(t('methodKept', { what: [added ? t('methodKeptAdded', { count: added }) : '', changed ? t('methodKeptChanged', { count: changed }) : ''].filter(Boolean).join(t('listJoin')) }))
  function takeAlong() {
    const { name, data, count } = skillArchive(t, usable)
    downloadBlob(name, new Blob([data], { type: 'application/zip' }))
    toast(t('methodExported', { count }))
  }

  if (!state.value && state.loading) return <Spinner label={t('loading')} />
  const progress = job.progress
  const waits = job.running || Boolean(found)
  return <>
    <p className="aha-hint">{t('methodsHint')}</p>
    <div className="aha-row">
      <button type="button" className="aha-btn" data-kind={methods.length ? undefined : 'primary'} disabled={waits || Boolean(starting)} onClick={() => setStarting([])}>{t('methodDistill')}</button>
      <button type="button" className="aha-btn" onClick={() => setEditing({ method: { subject: subject === ANY || subject === NONE ? null : subject } })}>{t('methodWrite')}</button>
      {usable.length ? <button type="button" className="aha-btn" title={t('methodExportHint')} onClick={takeAlong}>{t('methodExport')}</button> : null}
    </div>
    {starting && !waits ? <Distill chosen={starting} onStart={payload => { run(payload) }} onClose={() => setStarting(null)} /> : null}
    {job.running ? <section className="aha-card"><JobProgress progress={progress} label={progress?.label === 'merging' ? t('methodMerging') : progress?.total > 2 ? t('methodReading', { done: progress.done, total: progress.total - 1 }) : t('methodReadingOne')} onCancel={() => { job.cancel(); state.reload() }} /></section> : null}
    {note ? <p className="aha-hint" role="status">{note}</p> : null}
    <ErrorLine error={error ?? state.error} reveal />
    {found ? <Found key={found.at} found={found} gone={gone} busy={busy} onEdit={item => setEditing({ key: item.key, method: { ...item.method, subject: item.subject } })} onKeep={keys => act('method/found-apply', { keys }, kept)} onDrop={() => act('method/found-discard', {})} /> : null}
    <SubjectBar items={rows} view={subject} none={t('methodGeneralShort')} onChange={setSubject} />
    {shown.length ? <div className="aha-col">
      {shown.map(method => <div key={method.id} className="aha-card" data-off={method.on ? undefined : 'true'}>
        <div className="aha-spread">
          <b>{method.title}</b>
          <label className="aha-row aha-methodOn" title={method.on ? undefined : t('methodOffHint')}><input type="checkbox" className="aha-check" checked={method.on} onChange={event => act('method/on', { id: method.id, on: event.currentTarget.checked })} />{t('methodOn')}</label>
        </div>
        <div className="aha-row" style={{ gap: 6 }}>
          <SubjectTag item={method} own={mine} none={t('methodGeneral')} onSet={({ subject: next }) => act('method/save', { id: method.id, method: { ...method, subject: next } })} />
          <MethodSources sources={method.sources} gone={gone} />
        </div>
        <Askable from="method" title={method.title}><MethodBody method={method} /></Askable>
        <div className="aha-row" style={{ gap: 6 }}>
          <button type="button" className="aha-btn" data-size="sm" onClick={() => setEditing({ id: method.id, method })}>{t('methodEdit')}</button>
          <button type="button" className="aha-btn" data-size="sm" title={t('methodTryHint')} onClick={() => card.open({ id: method.id, view: 'try' })}>{t('methodTryOne')}</button>
          {method.past?.length ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => card.open({ id: method.id, view: 'history' })}>{t('methodHistory', { count: method.past.length })}</button> : null}
          <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setRemoving(method)}>{t('delete')}</button>
        </div>
      </div>)}
    </div> : waits || starting ? null : <Empty>{t('methodsEmpty')}</Empty>}
    {editing ? <MethodForm title={t(editing.id || editing.key ? 'methodEditTitle' : 'methodWriteTitle')} method={editing.method} own={mine} onSave={save} onClose={() => setEditing(null)} /> : null}
    {removing ? <Confirm danger text={t('methodRemoveConfirm', { title: removing.title })} onCancel={() => setRemoving(null)} onConfirm={() => { const { id } = removing; setRemoving(null); act('method/remove', { id }) }} /> : null}
  </>
}
