// 授课风格: how the learner wants to be taught, in their own words. For
// everything, in the settings (it is kept with their profile), or for one
// course, from its ⋯ menu. See core/teaching-style.js.

import { useEffect, useState } from 'react'

import { STYLE_CHARS } from '../core/teaching-style.js'
import { ErrorLine, Modal, Spinner } from './components.jsx'
import { useApp, useLoad } from './hooks.js'

const IDEAS = ['styleIdea1', 'styleIdea2', 'styleIdea3', 'styleIdea4', 'styleIdea5', 'styleIdea6', 'styleIdea7', 'styleIdea8']

// What is longer cannot be saved; it is never cut off without a word.
const tooLong = value => value.trim().length > STYLE_CHARS
const COUNT_FROM = STYLE_CHARS * 0.8

// Where it is written. The ideas are only a way to begin: each is put into
// the words, where it can be changed like the rest.
function StyleBox({ value, onChange, placeholder, label }) {
  const { t } = useApp()
  const add = words => onChange([value.trimEnd(), words].filter(Boolean).join('\n'))
  const left = IDEAS.map(key => t(key)).filter(words => !value.includes(words))
  const count = value.trim().length
  return <>
    <textarea className="aha-textarea" rows={4} value={value} placeholder={placeholder} aria-label={label} aria-invalid={tooLong(value)} onChange={event => onChange(event.currentTarget.value)} />
    {count > COUNT_FROM ? <div className={tooLong(value) ? 'aha-error' : 'aha-hint'} role="status">{t(tooLong(value) ? 'styleTooLong' : 'styleCount', { count, max: STYLE_CHARS })}</div> : null}
    {left.length ? <div className="aha-row" style={{ gap: 6 }}><span className="aha-hint">{t('styleIdeas')}</span>{left.map(words => <button key={words} type="button" className="aha-chip aha-styleIdea" onClick={() => add(words)}>{words}</button>)}</div> : null}
  </>
}

// The card in the settings. What the tutor noted of how they like things
// explained is used until they write their own, and shown so that they can
// take it over or strike it out.
export function TeachingStyle() {
  const { api, t, toast } = useApp()
  const profile = useLoad(() => api.call('profile/get'), [])
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState(null)
  const own = profile.value?.own?.style === true
  const kept = profile.value?.preferences?.style ?? ''
  const mine = own ? kept : ''
  useEffect(() => { if (profile.value && draft === null) setDraft(mine) }, [profile.value])
  async function save(style, message) {
    setError(null)
    try {
      const saved = await api.call('profile/save', { preferences: { style } })
      profile.setValue(saved)
      setDraft(saved.own?.style ? saved.preferences.style : '')
      if (message) toast(message)
    } catch (failure) {
      setError(failure)
    }
  }
  return <section className="aha-card">
    <b>{t('styleTitle')}</b>
    <p className="aha-hint">{t('styleHint')}</p>
    {draft === null ? (profile.error ? null : <Spinner />) : <>
      <StyleBox value={draft} onChange={setDraft} placeholder={t('stylePlaceholder')} label={t('styleTitle')} />
      {!own && kept ? <div className="aha-row" style={{ gap: 6 }}>
        <span className="aha-hint">{t('styleGuess', { style: kept })}</span>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setDraft(kept)}>{t('styleGuessUse')}</button>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => save('')}>{t('styleGuessDrop')}</button>
      </div> : null}
      <div className="aha-row"><button type="button" className="aha-btn" data-kind="primary" disabled={draft.trim() === mine || tooLong(draft)} onClick={() => save(draft.trim(), draft.trim() ? t('styleSaved') : t('saved'))}>{t('save')}</button></div>
      <p className="aha-hint">{t('styleNote')}</p>
    </>}
    <ErrorLine error={error ?? profile.error} reveal />
  </section>
}

// How one course is to be taught. onSaved() once it is kept.
export function CourseStyle({ course, onSaved, onClose }) {
  const { api, t, toast } = useApp()
  const profile = useLoad(() => api.call('profile/get'), [])
  const kept = course.settings?.style ?? ''
  const [draft, setDraft] = useState(kept)
  const [error, setError] = useState(null)
  const general = profile.value?.own?.style ? profile.value.preferences.style : ''
  async function save() {
    setError(null)
    try {
      await api.call('course/update', { courseId: course.id, settings: { style: draft.trim() } })
      toast(draft.trim() ? t('styleSaved') : t('saved'))
      onSaved()
    } catch (failure) {
      setError(failure)
    }
  }
  return <Modal title={t('styleCourse')} onClose={onClose} width={560} footer={<>
    <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={draft.trim() === kept || tooLong(draft)} onClick={save}>{t('save')}</button>
  </>}>
    <p className="aha-hint">{t('styleCourseHint')}</p>
    <StyleBox value={draft} onChange={setDraft} placeholder={t('stylePlaceholder')} label={t('styleCourse')} />
    {profile.value ? <p className="aha-hint">{general ? t('styleCourseDefault', { style: general.length > 80 ? `${general.slice(0, 80)}…` : general }) : t('styleCourseNone')}</p> : null}
    {course.parts?.some(part => part.style) ? <p className="aha-hint">{t('styleCourseParts')}</p> : null}
    <ErrorLine error={error} />
  </Modal>
}
