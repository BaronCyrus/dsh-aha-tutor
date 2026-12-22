import { useEffect, useMemo, useState } from 'react'

import { LIMITS } from '../../core/course-model.js'
import { fillSkeletonGap } from '../../core/coverage.js'
import { toDay } from '../../core/planner.js'
import { courseEstimate, courseMinutes, courseSkeleton, skeletonDiff, skeletonDiffIsEmpty, skeletonOverflow, UNIT_LESSONS, withPrerequisites } from '../../core/syllabus.js'
import { BlueprintMap } from '../BlueprintMap.jsx'
import { Confirm, DraftMenu, ErrorLine, JobProgress, LessonSources, RowTools } from '../components.jsx'
import { useApp } from '../hooks.js'
import { outlineTree } from '../mindmap.js'
import { SkeletonGaps } from '../TocCheck.jsx'

const copyOf = course => structuredClone(courseSkeleton(course))

// How long a course will take at the learner's pace, and whether that is
// later than their deadline. course: with its outline or skeleton as shown.
export function EstimateLine({ course }) {
  const { t } = useApp()
  const deadline = course.settings?.deadline ?? null
  const estimate = courseEstimate({ minutes: courseMinutes(course), weeklyMinutes: course.settings?.weeklyMinutes, deadline, today: toDay(new Date()) })
  if (!estimate.minutes) return null
  return <>
    <span className="aha-hint">{t('estimateLine', { hours: estimate.hours, weekly: estimate.weekly, weeks: estimate.weeks })}</span>
    {estimate.late ? <span className="aha-error">{estimate.neededWeekly ? t('estimateLate', { deadline, needed: estimate.neededWeekly }) : t('estimatePast', { deadline })}</span> : null}
  </>
}

// A 系统课's skeleton (core/syllabus.js): the units, what each covers and how
// many lessons it plans, and what the course takes for granted, for the
// learner to edit and tick, then to have written out unit by unit. Once that
// has begun the skeleton is fixed, and a stop is continued from here.
export function Skeleton({ course, proposal, job, onChange }) {
  const { api, t } = useApp()
  const started = (course.units?.length ?? 0) > 0
  const [draft, setDraft] = useState(() => copyOf(course))
  const [dirty, setDirty] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [error, setError] = useState(null)
  const [removing, setRemoving] = useState(null)
  useEffect(() => {
    setDraft(copyOf(course))
    setDirty(false)
  }, [course])

  const edit = mutate => {
    setDraft(current => {
      const next = structuredClone(current)
      mutate(next)
      return next
    })
    setDirty(true)
  }
  // The units as they will be written: the 先修 unit first when something is unticked.
  const units = useMemo(() => (started ? course.skeleton.units : withPrerequisites(draft).units), [started, course, draft])
  const over = useMemo(() => (started ? null : skeletonOverflow(draft)), [started, draft])
  const lessons = units.reduce((sum, unit) => sum + unit.lessons, 0)
  const diff = useMemo(() => (proposal?.skeleton ? skeletonDiff(copyOf(course), proposal.skeleton) : null), [course, proposal])
  const written = new Set((course.units ?? []).map(unit => unit.id))
  const locked = started || Boolean(diff) || job.running

  async function save() {
    setError(null)
    try {
      await api.call('course/skeleton-save', { courseId: course.id, skeleton: draft })
      setDirty(false)
      onChange()
      return true
    } catch (failure) {
      setError(failure)
      return false
    }
  }

  async function revise(event) {
    event.preventDefault()
    const request = instruction.trim()
    if (!request) return
    if (dirty && !(await save())) return
    try {
      await job.run('course/skeleton-revise', { courseId: course.id, instruction: request })
      setInstruction('')
      onChange()
    } catch {
      // shown below
    }
  }

  async function settle(endpoint) {
    setError(null)
    try {
      await api.call(endpoint, { courseId: course.id })
      onChange()
    } catch (failure) {
      setError(failure)
    }
  }

  async function expand() {
    if (dirty && !(await save())) return
    try {
      await job.run('course/expand', { courseId: course.id })
    } catch {
      // shown below; what was written stays
    }
    onChange()
  }

  if (job.running) {
    const writing = job.progress?.label === 'expand'
    return <div className="aha-page">
      <div className="aha-spread" style={{ alignItems: 'flex-start' }}><h2 className="aha-title" style={{ flex: 1, minWidth: 0 }}>{course.emoji} {course.title}</h2><DraftMenu course={course} /></div>
      <JobProgress progress={job.progress} label={writing ? t('expanding', { done: job.progress?.done ?? 0, total: job.progress?.total ?? units.length }) : t('revising')} onCancel={job.cancel} />
      {writing && job.preview?.units?.length ? <BlueprintMap tree={outlineTree(job.preview, course.title)} live /> : null}
    </div>
  }

  const assumed = started ? course.assumed ?? [] : draft.assumed
  const shown = started ? course : { ...course, assumed: draft.assumed, skeleton: { units: draft.units } }

  return <div className="aha-page">
    <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
      <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 'min(260px, 100%)' }}>
        <span className="aha-hint">{t('skeletonTitle')}</span>
        <h2 className="aha-title">{course.emoji} {draft.title}</h2>
        {course.subtitle ? <p className="aha-subtitle">{course.subtitle}</p> : null}
        <span className="aha-hint">{t('skeletonTotal', { lessons, units: units.length })}</span>
        <EstimateLine course={shown} />
        {over ? <p className="aha-error" role="alert">{t('skeletonOver')}</p> : null}
      </div>
      <div className="aha-row">
        {dirty && !locked ? <button type="button" className="aha-btn" disabled={Boolean(over)} onClick={save}>{t('saveEdits')}</button> : null}
        <button type="button" className="aha-btn" data-kind="primary" disabled={Boolean(diff) || Boolean(over)} onClick={expand}>{started ? t('expandContinue') : t('expandCourse')}</button>
        <DraftMenu course={course} />
      </div>
    </div>
    {course.summary ? <p>{course.summary}</p> : null}
    {started ? <p className="aha-hint">{t('expandStopped', { done: written.size, total: units.length })} {t('skeletonLockedHint')}</p> : <p className="aha-hint">{t('skeletonHint')}</p>}

    {diff ? <section className="aha-card aha-proposal">
      <div className="aha-col" style={{ gap: 2 }}>
        <b>{t('proposalTitle')}</b>
        <span className="aha-hint">“{proposal.instruction}”</span>
      </div>
      {skeletonDiffIsEmpty(diff) ? <p className="aha-hint">{t('proposalNoChange')}</p> : <ul className="aha-diff">
        {diff.title ? <li data-kind="renamed"><span className="aha-diffTag">{t('diffRenamed')}</span>{diff.title.from} → {diff.title.to}</li> : null}
        {diff.added.map((entry, index) => <li key={`a${index}`} data-kind="added"><span className="aha-diffTag">{t('diffAdded')}</span>{t('diffUnit', { title: entry.title })} · {t('plannedLessons', { count: entry.lessons })}</li>)}
        {diff.removed.map((title, index) => <li key={`r${index}`} data-kind="removed"><span className="aha-diffTag">{t('diffRemoved')}</span>{t('diffUnit', { title })}</li>)}
        {diff.renamed.map((entry, index) => <li key={`n${index}`} data-kind="renamed"><span className="aha-diffTag">{t('diffRenamed')}</span>{entry.from} → {entry.to}</li>)}
        {diff.resized.map((entry, index) => <li key={`s${index}`} data-kind="changed"><span className="aha-diffTag">{t('diffChanged')}</span>{t('diffResized', entry)}</li>)}
        {diff.changed.map((title, index) => <li key={`c${index}`} data-kind="changed"><span className="aha-diffTag">{t('diffChanged')}</span>{t('diffUnit', { title })}</li>)}
        {diff.assumedAdded.length ? <li data-kind="added"><span className="aha-diffTag">{t('diffAdded')}</span>{t('diffAssumed', { names: diff.assumedAdded.join(' · ') })}</li> : null}
        {diff.assumedRemoved.length ? <li data-kind="removed"><span className="aha-diffTag">{t('diffRemoved')}</span>{t('diffAssumed', { names: diff.assumedRemoved.join(' · ') })}</li> : null}
      </ul>}
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => settle('course/proposal-apply')}>{t('applyProposal')}</button>
        <button type="button" className="aha-btn" onClick={() => settle('course/proposal-discard')}>{t('discardProposal')}</button>
      </div>
    </section> : !started ? <form className="aha-row" onSubmit={revise}>
      <input className="aha-input" style={{ flex: 1 }} value={instruction} placeholder={t('skeletonRevisePlaceholder')} onChange={event => setInstruction(event.currentTarget.value)} aria-label={t('reviseLabel')} />
      <button type="submit" className="aha-btn" disabled={!instruction.trim()}>{t('revise')}</button>
    </form> : null}
    <ErrorLine error={error ?? job.error} />
    {!locked && course.materialIds?.length ? <SkeletonGaps course={course} units={draft.units} full={units.length >= LIMITS.units} onFill={(gap, outline) => edit(next => { next.units = fillSkeletonGap(next.units, gap, outline) })} /> : null}

    {assumed.length ? <section className="aha-card">
      <div className="aha-cardTitle">{t('assumedTitle')}</div>
      <p className="aha-hint">{t('assumedHint')}</p>
      <div className="aha-assumed">
        {assumed.map((item, index) => <label key={item.id ?? index} className="aha-assumedItem">
          <input type="checkbox" checked={item.known !== false} disabled={locked} onChange={event => { const known = event.currentTarget.checked; edit(next => { next.assumed[index].known = known }) }} />
          <span className="aha-col" style={{ gap: 0 }}><b>{item.name}</b>{item.detail ? <small className="aha-hint">{item.detail}</small> : null}</span>
        </label>)}
      </div>
    </section> : null}

    <div className="aha-tree">
      {units.map((unit, index) => {
        const at = draft.units.findIndex(entry => entry === unit || (entry.id && entry.id === unit.id))
        const editable = !locked && !unit.prerequisite && at >= 0
        return <div key={unit.id ?? `new${index}`} className="aha-unit" data-prerequisite={unit.prerequisite ? 'true' : undefined}>
          <div className="aha-lesson" style={{ fontWeight: 650 }}>
            <span className="aha-tag">{t('unitN', { n: index + 1 })}</span>
            {unit.prerequisite ? <span className="aha-tag" data-tone="brand">{t('prerequisiteTag')}</span> : null}
            {editable
              ? <span className="aha-lessonName"><input value={unit.title} aria-label={t('unitN', { n: index + 1 })} onChange={event => { const value = event.currentTarget.value; edit(next => { next.units[at].title = value }) }} /></span>
              : <span className="aha-lessonName">{unit.title}</span>}
            {editable ? <span className="aha-stepper">
              <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('lessonsFewer')} title={t('lessonsFewer')} disabled={unit.lessons <= UNIT_LESSONS.min} onClick={() => edit(next => { next.units[at].lessons -= 1 })}>−</button>
              <span>{t('plannedLessons', { count: unit.lessons })}</span>
              <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('lessonsMore')} title={t('lessonsMore')} disabled={unit.lessons >= UNIT_LESSONS.max} onClick={() => edit(next => { next.units[at].lessons += 1 })}>+</button>
            </span> : <span className="aha-hint">{t('plannedLessons', { count: unit.lessons })}</span>}
            {started ? <span className="aha-tag" data-tone={written.has(unit.id) ? 'ok' : undefined}>{written.has(unit.id) ? `✓ ${t('unitWritten')}` : t('unitPending')}</span> : null}
            {editable ? <RowTools
              onUp={() => edit(next => { if (at > 0) [next.units[at - 1], next.units[at]] = [next.units[at], next.units[at - 1]] })}
              onDown={() => edit(next => { if (at < next.units.length - 1) [next.units[at + 1], next.units[at]] = [next.units[at], next.units[at + 1]] })}
              onRemove={() => setRemoving({ text: t('confirmRemoveUnit', { title: unit.title }), run: () => edit(next => { next.units.splice(at, 1) }) })} /> : null}
          </div>
          <LessonSources unit sources={(unit.sources ?? []).filter(source => course.materialIds?.includes(source.materialId))} />
          {unit.summary ? <p className="aha-hint">{unit.summary}</p> : null}
          {unit.points?.length ? <p className="aha-hint">{t('unitPoints', { points: unit.points.join(' · ') })}</p> : null}
        </div>
      })}
      {!locked ? <div><button type="button" className="aha-btn" data-kind="ghost" disabled={units.length >= LIMITS.units} onClick={() => edit(next => { next.units.push({ title: t('untitled'), summary: '', objectives: [], points: [], lessons: 6 }) })}>+ {t('addUnit')}</button></div> : null}
    </div>

    {course.projects?.length ? <section className="aha-col">
      <h3 className="aha-cardTitle">{t('projects')}</h3>
      <div className="aha-grid">{course.projects.map(project => <div key={project.id} className="aha-card"><b>{project.title}</b><p className="aha-hint">{project.brief}</p></div>)}</div>
    </section> : null}
    {removing ? <Confirm danger text={removing.text} onConfirm={() => { removing.run(); setRemoving(null) }} onCancel={() => setRemoving(null)} /> : null}
  </div>
}
