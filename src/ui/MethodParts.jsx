// What a method looks like (core/methods.js), wherever it is shown: what it
// says, where it is from, what changed in it, and the form to change it in.
// The library (LibraryMethods.jsx) and the card a method opens as
// (MethodCard.jsx) are made of these.

import { Fragment, useState } from 'react'

import { lineDiff, METHOD_LIMITS, METHOD_LISTS, methodDiff } from '../core/methods.js'
import { ErrorLine, Modal } from './components.jsx'
import { SubjectTag } from './Filing.jsx'
import { useApp } from './hooks.js'
import { RichText } from './markdown.jsx'
import { placeText } from './method-words.js'
import { PageLink } from './page-links.jsx'

const LIST_LABELS = { steps: 'methodSteps', phrases: 'methodPhrases', pitfalls: 'methodPitfalls' }

// What a method says.
export function MethodBody({ method }) {
  const { t } = useApp()
  return <div className="aha-method">
    {method.when ? <div className="aha-methodPart"><b>{t('methodWhen')}</b><RichText text={method.when} /></div> : null}
    {method.steps.length ? <ol>{method.steps.map((step, index) => <li key={index}><RichText text={step} /></li>)}</ol> : null}
    {method.phrases.length ? <div className="aha-methodPart"><b>{t('methodPhrases')}</b><span className="aha-row" style={{ gap: 4 }}>{method.phrases.map(phrase => <span key={phrase} className="aha-tag" data-clip title={phrase}>{phrase}</span>)}</span></div> : null}
    {method.pitfalls.length ? <div className="aha-methodPart"><b>{t('methodPitfalls')}</b><ul>{method.pitfalls.map((entry, index) => <li key={index}><RichText text={entry} /></li>)}</ul></div> : null}
  </div>
}

// Where a method is from, every place a link that opens it. gone: the materials
// that are no longer there.
export function MethodSources({ sources = [], gone = [] }) {
  const { t } = useApp()
  if (!sources.length) return <span className="aha-hint">{t('methodOwn')}</span>
  return <span className="aha-hint aha-methodFrom">{t('methodFromTitle')}{sources.map((source, index) => {
    const there = !gone.includes(source.materialId)
    const name = t('courseQuoted', { name: source.title })
    const places = (source.places ?? []).filter(place => placeText(t, place))
    const link = (place, words) => (there ? <PageLink target={{ materialId: source.materialId, ...(place?.key ? { key: place.key, section: place.title } : { place: place?.place ?? 1 }) }} title={t('methodOpenSource')}>{words}</PageLink> : words)
    return <span key={source.materialId}>{index ? t('methodFromJoin') : null}{places.length
      ? <>{name}{places.map((place, at) => <Fragment key={at}>{at ? t('listJoin') : /^「/u.test(placeText(t, place)) ? null : ' '}{link(place, placeText(t, place))}</Fragment>)}</>
      : link(source.places?.[0], name)}{there ? null : t('methodSourceGone')}</span>
  })}</span>
}

// A line as it is now, with what was taken out of it and put into it.
function Rewritten({ from, to }) {
  const { start, was, is, end } = lineDiff(from, to)
  return <>{start}{was ? <del>{was}</del> : null}{is ? <ins>{is}</ins> : null}{end}</>
}

// What is different in a method, line by line.
export function MethodChanges({ before, after }) {
  const { t } = useApp()
  const diff = methodDiff(before, after)
  const line = (key, kind, tag, words) => <li key={key} data-kind={kind}><span className="aha-diffTag">{t(tag)}</span><span className="aha-methodDiff">{words}</span></li>
  return <ul className="aha-diff">
    {diff.title ? line('title', 'renamed', 'diffRenamed', `${diff.title.from} → ${diff.title.to}`) : null}
    {diff.when ? line('when', 'changed', 'diffChanged', <><span className="aha-hint">{t('methodWhen')}</span> <Rewritten {...diff.when} /></>) : null}
    {METHOD_LISTS.flatMap(field => [
      ...diff[field].changed.map((entry, index) => line(`${field}*${index}`, 'changed', 'diffChanged', <><span className="aha-hint">{t(LIST_LABELS[field])}</span> <Rewritten {...entry} /></>)),
      ...diff[field].added.map((entry, index) => line(`${field}+${index}`, 'added', 'diffAdded', <><span className="aha-hint">{t(LIST_LABELS[field])}</span> {entry}</>)),
      ...diff[field].removed.map((entry, index) => line(`${field}-${index}`, 'removed', 'diffRemoved', <><span className="aha-hint">{t(LIST_LABELS[field])}</span> {entry}</>)),
      ...(diff[field].moved ? [line(`${field}~`, 'changed', 'diffMoved', t(LIST_LABELS[field]))] : []),
    ])}
  </ul>
}

const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean)

// A method in a form: a new one, one the learner has, or a suggestion.
// onSave(method) resolves once it is kept; what refuses it is said here.
export function MethodForm({ title, method, own, onSave, onClose }) {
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
