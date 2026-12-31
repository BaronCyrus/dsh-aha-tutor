import { useEffect, useState } from 'react'

import { Confirm, ErrorLine, Spinner } from '../components.jsx'
import { useApp, useLoad } from '../hooks.js'

// The learner's lists, one entry a line, with their labels.
const LIST_FIELDS = [['goals', 'goals'], ['strengths', 'strengthsLabel'], ['weaknesses', 'weaknesses'], ['notes', 'profileNotes']]

const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean)

const draftOf = profile => ({
  name: profile.name ?? '',
  background: profile.background ?? '',
  ...Object.fromEntries(LIST_FIELDS.map(([field]) => [field, (profile[field] ?? []).join('\n')])),
})

const hasEntries = group => LIST_FIELDS.some(([field]) => group?.[field]?.length)

// The learner's part of the profile, which every course uses, and what the
// tutor noted in each course, which only that course uses (see
// core/profile.js). The tutor's entries from before courses had their own
// are listed apart: no lesson uses them, and the learner deletes them or
// keeps them as their own.
export function ProfileScreen() {
  const { api, t, toast, navigate } = useApp()
  const profile = useLoad(() => api.call('profile/get'), [])
  const [draft, setDraft] = useState(null)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState(null)
  const [entryError, setEntryError] = useState(null)

  // The form starts from the saved profile. Deleting or keeping an entry
  // below leaves what is being typed as it is.
  useEffect(() => {
    if (profile.value && !draft) setDraft(draftOf(profile.value))
  }, [profile.value])

  async function save() {
    setError(null)
    try {
      const saved = await api.call('profile/save', { name: draft.name.trim(), background: draft.background, ...Object.fromEntries(LIST_FIELDS.map(([field]) => [field, lines(draft[field])])) })
      profile.setValue(saved)
      setDraft(draftOf(saved))
      toast(t('saved'))
    } catch (failure) {
      setError(failure)
    }
  }

  async function change(endpoint, payload) {
    setEntryError(null)
    try {
      profile.setValue(await api.call(endpoint, payload))
      return true
    } catch (failure) {
      setEntryError(failure)
      return false
    }
  }

  // A kept entry joins its list on the form too.
  async function keep(field, entry) {
    if (!(await change('profile/keep', { field, entry }))) return
    setDraft(current => (lines(current[field]).includes(entry) ? current : { ...current, [field]: [...lines(current[field]), entry].join('\n') }))
  }

  if (!draft) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  const courses = Object.entries(profile.value.courses ?? {}).filter(([, group]) => hasEntries(group))
  const earlier = profile.value.earlier
  return <div className="aha-page" style={{ maxWidth: 820 }}>
    <div className="aha-col" style={{ gap: 4 }}><h2 className="aha-title">{t('profileTitle')}</h2><p className="aha-hint">{t('profileHint')}</p></div>
    <section className="aha-card">
      <label className="aha-label">{t('profileName')} <span className="aha-hint">（{t('profileNameHint')}）</span><input className="aha-input" maxLength={20} value={draft.name} placeholder={t('profileNamePlaceholder')} onChange={event => setDraft({ ...draft, name: event.currentTarget.value })} /></label>
      <label className="aha-label">{t('background')}<textarea className="aha-textarea" value={draft.background} onChange={event => setDraft({ ...draft, background: event.currentTarget.value })} /></label>
      {LIST_FIELDS.slice(0, 3).map(([key, label]) => <ListField key={key} field={key} label={label} draft={draft} setDraft={setDraft} t={t} />)}
      <ListField field="notes" label="profileNotes" draft={draft} setDraft={setDraft} t={t} />
      <div className="aha-label">{t('styleTitle')}<span className="aha-row" style={{ gap: 8 }}><span className="aha-hint">{profile.value.own?.style ? profile.value.preferences.style : t('styleUnset')}</span><button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('settings')}>{t('styleInSettings')}</button></span></div>
      <div className="aha-row"><button type="button" className="aha-btn" data-kind="primary" onClick={save}>{t('save')}</button><button type="button" className="aha-btn" data-kind="danger" onClick={() => setClearing(true)}>{t('clearProfile')}</button></div>
      <ErrorLine error={error} />
    </section>
    {courses.length ? <section className="aha-card">
      <div className="aha-col" style={{ gap: 2 }}><b>{t('courseMemoryTitle')}</b><span className="aha-hint">{t('courseMemoryHint')}</span></div>
      {courses.map(([courseId, group]) => <div key={courseId} className="aha-col" style={{ gap: 6 }}>
        <b>{group.emoji ? `${group.emoji} ` : ''}{group.title}</b>
        <Entries group={group} t={t} actions={(field, entry) => <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => change('profile/forget', { courseId, field, entry })}>{t('delete')}</button>} />
      </div>)}
    </section> : null}
    {hasEntries(earlier) ? <section className="aha-card">
      <div className="aha-col" style={{ gap: 2 }}><b>{t('earlierMemoryTitle')}</b><span className="aha-hint">{t('earlierMemoryHint')}</span></div>
      <Entries group={earlier} t={t} actions={(field, entry) => <>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => keep(field, entry)}>{t('keepAsMine')}</button>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => change('profile/forget', { field, entry })}>{t('delete')}</button>
      </>} />
    </section> : null}
    <ErrorLine error={entryError} />
    <p className="aha-hint">{t('privacyNote')}</p>
    {clearing ? <Confirm danger text={t('clearProfileConfirm')} onCancel={() => setClearing(false)} onConfirm={async () => { const cleared = await api.call('profile/clear'); profile.setValue(cleared); setDraft(draftOf(cleared)); setClearing(false) }} /> : null}
  </div>
}

function ListField({ field, label, draft, setDraft, t }) {
  return <label className="aha-label">{t(label)} <span className="aha-hint">（{t('onePerLine')}）</span><textarea className="aha-textarea" value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.currentTarget.value })} /></label>
}

// A group's entries, one a row: what kind it is, its words, and what can be
// done with it. On a narrow page the buttons go under the words rather than
// squeezing them.
function Entries({ group, t, actions }) {
  return LIST_FIELDS.flatMap(([field, label]) => (group[field] ?? []).map(entry => <div key={`${field}:${entry}`} className="aha-spread" style={{ alignItems: 'flex-start' }}>
    <span className="aha-row" style={{ gap: 8, flexWrap: 'nowrap', alignItems: 'baseline', flex: '1 1 12em', minWidth: 0 }}><span className="aha-tag" style={{ flex: 'none' }}>{t(label)}</span><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{entry}</span></span>
    <span className="aha-row" style={{ gap: 6, flex: 'none', flexWrap: 'nowrap', marginLeft: 'auto' }}>{actions(field, entry)}</span>
  </div>))
}
