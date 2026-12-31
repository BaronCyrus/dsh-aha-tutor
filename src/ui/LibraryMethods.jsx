// The library's third page: the learner's own methods (core/methods.js),
// distilled from what they pick, looked over before any is kept, written and
// changed by hand, switched off, and taken along as Skill files.

import { useEffect, useState } from 'react'

import { METHOD_LIMITS, METHOD_LISTS, methodDiff } from '../core/methods.js'
import { ownSubjects } from '../core/subjects.js'
import { downloadBlob } from './api.js'
import { Askable } from './ask-about.jsx'
import { Confirm, Empty, ErrorLine, JobProgress, MaterialPicker, Modal, Spinner, useMaterialTitles } from './components.jsx'
import { SubjectTag } from './Filing.jsx'
import { useApp, useJob, usePersistentState } from './hooks.js'
import { RichText } from './markdown.jsx'
import { skillArchive } from './skill-file.js'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, NONE, subjectGroups, subjectName } from './subjects.js'

const LIST_LABELS = { steps: 'methodSteps', phrases: 'methodPhrases', pitfalls: 'methodPitfalls' }

const titled = (t, titles) => titles.slice(0, 3).map(name => t('courseQuoted', { name })).join(t('listJoin')) + (titles.length > 3 ? t('methodsEtc', { count: titles.length }) : '')

// What a method says.
function MethodBody({ method }) {
  const { t } = useApp()
  return <div className="aha-method">
    {method.when ? <div className="aha-methodPart"><b>{t('methodWhen')}</b><RichText text={method.when} /></div> : null}
    {method.steps.length ? <ol>{method.steps.map((step, index) => <li key={index}><RichText text={step} /></li>)}</ol> : null}
    {method.phrases.length ? <div className="aha-methodPart"><b>{t('methodPhrases')}</b><span className="aha-row" style={{ gap: 4 }}>{method.phrases.map(phrase => <span key={phrase} className="aha-tag" data-clip title={phrase}>{phrase}</span>)}</span></div> : null}
    {method.pitfalls.length ? <div className="aha-methodPart"><b>{t('methodPitfalls')}</b><ul>{method.pitfalls.map((entry, index) => <li key={index}><RichText text={entry} /></li>)}</ul></div> : null}
  </div>
}

// What a distilling would change in a method the learner has.
function MethodChanges({ before, after }) {
  const { t } = useApp()
  const diff = methodDiff(before, after)
  const line = (key, kind, tag, words) => <li key={key} data-kind={kind}><span className="aha-diffTag">{t(tag)}</span><span className="aha-methodDiff">{words}</span></li>
  return <ul className="aha-diff">
    {diff.title ? line('title', 'renamed', 'diffRenamed', `${diff.title.from} → ${diff.title.to}`) : null}
    {diff.when ? line('when', 'changed', 'diffChanged', `${t('methodWhen')}：${diff.when.to}`) : null}
    {METHOD_LISTS.flatMap(field => [
      ...diff[field].added.map((entry, index) => line(`${field}+${index}`, 'added', 'diffAdded', <><span className="aha-hint">{t(LIST_LABELS[field])}</span> {entry}</>)),
      ...diff[field].removed.map((entry, index) => line(`${field}-${index}`, 'removed', 'diffRemoved', <><span className="aha-hint">{t(LIST_LABELS[field])}</span> {entry}</>)),
      ...(diff[field].moved ? [line(`${field}~`, 'changed', 'diffMoved', t(LIST_LABELS[field]))] : []),
    ])}
  </ul>
}

const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean)

// A method in a form: a new one, one the learner has, or a suggestion.
// onSave(method) resolves once it is kept; what refuses it is said here.
function MethodForm({ title, method, own, onSave, onClose }) {
  const { t } = useApp()
  const [draft, setDraft] = useState(() => ({ title: method?.title ?? '', when: method?.when ?? '', subject: method?.subject ?? null, ...Object.fromEntries(METHOD_LISTS.map(field => [field, (method?.[field] ?? []).join('\n')])) }))
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (field, value) => setDraft(current => ({ ...current, [field]: value }))
  const ready = draft.title.trim() && (draft.steps.trim() || draft.phrases.trim())
  async function save(event) {
    event?.preventDefault()
    if (!ready || saving) return
    setSaving(true)
    setError(null)
    try {
      await onSave({ ...draft, ...Object.fromEntries(METHOD_LISTS.map(field => [field, lines(draft[field])])) })
    } catch (failure) {
      setError(failure)
      setSaving(false)
    }
  }
  const list = (field, rows, placeholder) => <label className="aha-label"><span>{t(LIST_LABELS[field])} <span className="aha-hint">（{t('onePerLine')}）</span></span>
    <textarea className="aha-textarea" rows={rows} value={draft[field]} placeholder={t(placeholder)} onChange={event => set(field, event.currentTarget.value)} />
  </label>
  return <Modal title={title} onClose={onClose} width={640} footer={<>
    <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!ready || saving} onClick={save}>{t('save')}</button>
  </>}>
    <form className="aha-col" onSubmit={save}>
      <label className="aha-label">{t('methodTitle')}<input className="aha-input" autoFocus value={draft.title} maxLength={METHOD_LIMITS.title} placeholder={t('methodTitlePlaceholder')} onChange={event => set('title', event.currentTarget.value)} /></label>
      <div className="aha-row" style={{ gap: 8 }}><span className="aha-hint">{t('methodSubject')}</span><SubjectTag item={{ filing: { subject: draft.subject } }} own={own} none={t('methodGeneral')} onSet={({ subject }) => set('subject', subject)} /></div>
      <label className="aha-label">{t('methodWhen')}<input className="aha-input" value={draft.when} maxLength={METHOD_LIMITS.when} placeholder={t('methodWhenPlaceholder')} onChange={event => set('when', event.currentTarget.value)} /></label>
      {list('steps', 5, 'methodStepsPlaceholder')}
      {list('phrases', 3, 'methodPhrasesPlaceholder')}
      {list('pitfalls', 2, 'methodPitfallsPlaceholder')}
    </form>
    <ErrorLine error={error} />
  </Modal>
}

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
    {picking ? <MaterialPicker selected={chosen} max={METHOD_LIMITS.materials} onChange={value => { setChosen(value); reload() }} onClose={() => setPicking(false)} /> : null}
  </section>
}

// The outcome of a distilling, to be looked over: what is new, and what
// would change in the methods the learner has.
function Found({ found, onEdit, onKeep, onDrop, busy }) {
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
  const { methods = [], found = null } = state.value ?? {}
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
      state.reload()
    }
  }
  const save = async method => {
    if (editing.key) state.setValue({ ...state.value, ...await api.call('method/found-edit', { key: editing.key, method }) })
    else await api.call('method/save', { ...(editing.id ? { id: editing.id } : {}), method })
    setEditing(null)
    state.reload()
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
    {found ? <Found key={found.at} found={found} busy={busy} onEdit={item => setEditing({ key: item.key, method: { ...item.method, subject: item.subject } })} onKeep={keys => act('method/found-apply', { keys }, kept)} onDrop={() => act('method/found-discard', {})} /> : null}
    <SubjectBar items={rows} view={subject} none={t('methodGeneralShort')} onChange={setSubject} />
    {shown.length ? <div className="aha-col">
      {shown.map(method => <div key={method.id} className="aha-card" data-off={method.on ? undefined : 'true'}>
        <div className="aha-spread">
          <b>{method.title}</b>
          <label className="aha-row aha-methodOn" title={method.on ? undefined : t('methodOffHint')}><input type="checkbox" className="aha-check" checked={method.on} onChange={event => act('method/on', { id: method.id, on: event.currentTarget.checked })} />{t('methodOn')}</label>
        </div>
        <div className="aha-row" style={{ gap: 6 }}>
          <SubjectTag item={method} own={mine} none={t('methodGeneral')} onSet={({ subject: next }) => act('method/save', { id: method.id, method: { ...method, subject: next } })} />
          <span className="aha-hint">{method.sources.length ? t('methodFrom', { names: titled(t, method.sources.map(source => source.title)) }) : t('methodOwn')}</span>
        </div>
        <Askable from="method" title={method.title}><MethodBody method={method} /></Askable>
        <div className="aha-row" style={{ gap: 6 }}>
          <button type="button" className="aha-btn" data-size="sm" onClick={() => setEditing({ id: method.id, method })}>{t('methodEdit')}</button>
          <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setRemoving(method)}>{t('delete')}</button>
        </div>
      </div>)}
    </div> : waits || starting ? null : <Empty>{t('methodsEmpty')}</Empty>}
    {editing ? <MethodForm title={t(editing.id || editing.key ? 'methodEditTitle' : 'methodWriteTitle')} method={editing.method} own={mine} onSave={save} onClose={() => setEditing(null)} /> : null}
    {removing ? <Confirm danger text={t('methodRemoveConfirm', { title: removing.title })} onCancel={() => setRemoving(null)} onConfirm={() => { const { id } = removing; setRemoving(null); act('method/remove', { id }) }} /> : null}
  </>
}
