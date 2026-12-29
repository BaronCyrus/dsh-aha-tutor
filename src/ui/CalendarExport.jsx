// 「导出到日历」 on the plan page: when the day's study starts and how far
// ahead to go, then the plan as a file a calendar opens (plan-calendar.js).
// Beside the button stands when that was done last, and whether the plan
// has moved since.

import { useMemo, useState } from 'react'

import { CALENDAR_DEFAULTS, CALENDAR_WEEKS, isClock } from '../core/calendar-file.js'
import { toDay } from '../core/planner.js'
import { downloadName, downloadText } from './api.js'
import { ErrorLine, Modal } from './components.jsx'
import { useApp } from './hooks.js'
import { calendarLine, eventsText, planCalendarFile, planEvents } from './plan-calendar.js'

// plan: what plan/get returned; courses: id → title; onPlan: takes the plan
// as it is once the file is noted.
export function CalendarExport({ plan, courses, onPlan }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const line = calendarLine(t, plan.calendarFile)
  return <div className="aha-spread aha-calExport">
    <span className="aha-hint" data-stale={plan.calendarFile?.changed || plan.calendarFile?.over ? 'true' : undefined}>{line}</span>
    <button type="button" className="aha-btn" data-size="sm" onClick={() => setOpen(true)}>{t('calExport')}</button>
    {open ? <CalendarDialog plan={plan} courses={courses} onPlan={onPlan} onClose={() => setOpen(false)} /> : null}
  </div>
}

function CalendarDialog({ plan, courses, onPlan, onClose }) {
  const { api, t } = useApp()
  const [time, setTime] = useState(plan.calendarFile?.time ?? CALENDAR_DEFAULTS.time)
  const [weeks, setWeeks] = useState(plan.calendarFile?.weeks ?? CALENDAR_DEFAULTS.weeks)
  const [state, setState] = useState(null)
  const busy = state === 'busy'
  const events = useMemo(() => (isClock(time) ? planEvents(plan, { time, weeks }) : []), [plan, time, weeks])

  async function make() {
    setState('busy')
    try {
      const made = await api.call('plan/calendar-export', { today: toDay(new Date()), time, weeks })
      downloadText(`${downloadName(t('calName'))}.ics`, planCalendarFile(t, { ...made, time, weeks, courses }), 'text/calendar')
      onPlan(made.plan)
      setState('done')
    } catch (error) {
      setState({ error })
    }
  }

  const change = set => value => { set(value); setState(null) }
  return <Modal title={t('calExport')} onClose={busy ? undefined : onClose} footer={<>
    <button type="button" className="aha-btn" disabled={busy} onClick={onClose}>{t(state === 'done' ? 'close' : 'cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={busy || !events.length} onClick={make}>{busy ? <span className="aha-spinner" /> : null}{t('calMake')}</button>
  </>}>
    <label className="aha-label">{t('calTime')}
      <input type="time" className="aha-input" style={{ maxWidth: 160 }} value={time} disabled={busy} required onChange={event => change(setTime)(event.currentTarget.value)} />
    </label>
    <div className="aha-label">{t('calWeeks')}
      <div className="aha-row" style={{ gap: 4 }} role="group" aria-label={t('calWeeks')}>{CALENDAR_WEEKS.map(value => <button key={value} type="button" className="aha-chip" data-active={weeks === value} aria-pressed={weeks === value} disabled={busy} onClick={() => change(setWeeks)(value)}>{t(`calWeeks_${value}`)}</button>)}</div>
    </div>
    {isClock(time) ? <p>{events.length ? t('calWhat', { what: eventsText(t, events) }) : t('calEmpty')}</p> : null}
    <p className="aha-hint">{t('calHint')}</p>
    {state === 'done' ? <p className="aha-feedback" data-ok="true" role="status">{t('calDone')}</p> : null}
    <ErrorLine error={state?.error} />
  </Modal>
}
