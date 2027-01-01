// How long what is left of a course takes at the learner's pace, and whether
// that is later than they want to be done by. Both are first set when the
// course is designed, and can be changed here at any time after.

import { useEffect, useState } from 'react'

import { courseProgress } from '../core/course-model.js'
import { toDay, WEEKLY_CHOICES } from '../core/planner.js'
import { courseEstimate, courseMinutes } from '../core/syllabus.js'
import { ErrorLine } from './components.jsx'
import { useApp } from './hooks.js'

// What a course without a pace of its own is counted with (core/syllabus.js).
const USUAL_WEEKLY = 180

// course: with its outline or skeleton as shown. after: it is a change not
// applied yet, so the line says how many lessons would be left as well.
export function EstimateLine({ course, progress, after = false }) {
  const { t } = useApp()
  const deadline = course.settings?.deadline ?? null
  const estimate = courseEstimate({ minutes: courseMinutes(course, progress), weeklyMinutes: course.settings?.weeklyMinutes, deadline, today: toDay(new Date()) })
  if (!estimate.minutes) return null
  const { total, done } = courseProgress(course, progress)
  const values = { hours: estimate.hours, weekly: estimate.weekly, weeks: estimate.weeks }
  return <>
    <span className="aha-hint">{after ? t('estimateAfter', { ...values, lessons: total - done }) : t('estimateLine', values)}{deadline && !estimate.late ? ` · ${t('estimateDeadline', { deadline })}` : ''}</span>
    {estimate.late ? <span className="aha-error">{estimate.neededWeekly ? t('estimateLate', { deadline, needed: estimate.neededWeekly }) : t('estimatePast', { deadline })}</span> : null}
  </>
}

// The same, with the learner's time a week and their deadline to change. They
// are saved at once, apart from the outline being edited.
export function CourseTime({ course, progress }) {
  const { api, t, toast } = useApp()
  const [settings, setSettings] = useState(course.settings)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { setSettings(course.settings) }, [course.settings])
  if (!courseMinutes(course, progress)) return null

  const weekly = settings?.weeklyMinutes ?? USUAL_WEEKLY
  async function save(event) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const next = { weeklyMinutes: draft.weekly, deadline: draft.deadline || null }
      await api.call('course/update', { courseId: course.id, settings: next })
      setSettings(current => ({ ...current, ...next }))
      setDraft(null)
      toast(t('saved'))
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }
  const choices = [...new Set([...WEEKLY_CHOICES, weekly])].sort((a, b) => a - b)
  return <div className="aha-col aha-courseTime">
    <div className="aha-row" style={{ gap: 8 }}>
      <EstimateLine course={{ ...course, settings }} progress={progress} />
      {draft ? null : <button type="button" className="aha-textLink" onClick={() => setDraft({ weekly, deadline: settings?.deadline ?? '' })}>{t('timeEdit')}</button>}
    </div>
    {draft ? <form className="aha-row aha-timeForm" onSubmit={save}>
      <label className="aha-label">{t('weeklyMinutes')}
        <select className="aha-select" value={draft.weekly} onChange={event => { const value = Number(event.currentTarget.value); setDraft(current => ({ ...current, weekly: value })) }}>
          {choices.map(value => <option key={value} value={value}>{t('minutesUnit', { minutes: value })}</option>)}
        </select>
      </label>
      <label className="aha-label">{t('deadline')}
        <input className="aha-input" type="date" value={draft.deadline} onChange={event => { const { value } = event.currentTarget; setDraft(current => ({ ...current, deadline: value })) }} />
      </label>
      <button type="submit" className="aha-btn" data-kind="primary" disabled={saving}>{t('save')}</button>
      <button type="button" className="aha-btn" disabled={saving} onClick={() => { setDraft(null); setError(null) }}>{t('cancel')}</button>
      <span className="aha-hint aha-timeHint">{t('timeHint')}</span>
    </form> : null}
    <ErrorLine error={error} />
  </div>
}
