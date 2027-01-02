// 按新目标升级: the learner writes a new goal for a course they have taken, looks
// over what it demands beside what they know, and has the outline changed for
// it, in the course itself or in a 进阶版 of it (host/upgrade.js). It can be left
// at any time: what there is so far is kept with the course.

import { useEffect, useMemo, useRef, useState } from 'react'

import { toDay } from '../../core/planner.js'
import { courseEstimate, courseMinutes } from '../../core/syllabus.js'
import { Confirm, ErrorLine, JobProgress, Spinner } from '../components.jsx'
import { EstimateLine } from '../CourseTime.jsx'
import { useApp, useJob, useLoad } from '../hooks.js'
import { OutlineChange } from '../OutlineChange.jsx'
import { DemandList, DeriveDialog, GoalForm, Placement, PointTable } from '../UpgradeParts.jsx'

// What the work under way is called, by how far it is.
function progressLabel(t, kind, progress) {
  const { label, done = 0, total = 0 } = progress ?? {}
  if (kind?.startsWith('craft/')) return t('revising')
  if (label === 'research') return t('upResearching')
  if (label === 'reading') return t('upReading')
  if (label === 'checking') return t('upChecking')
  if (label === 'copying' || kind === 'course/derive') return t('upCopying')
  if (label === 'blueprint' || kind === 'upgrade/plan') return total ? t('upPlanningUnits', { done: Math.min(done + 1, total), total }) : done ? t('upPlanningSoFar', { count: done }) : t('upPlanning')
  return done ? t('upComparingSoFar', { count: done }) : t('upComparing')
}

export function UpgradeScreen({ courseId }) {
  const { api, t, navigate, toast } = useApp()
  const detail = useLoad(() => api.call('course/get', { courseId }), [courseId])
  const job = useJob()
  const [kind, setKind] = useState(null)
  // What was filled in last, kept while it is worked on: when that comes to
  // nothing it is there to try again.
  const [said, setSaid] = useState(null)
  // Work is done, and what came of it is still to be read.
  const [stale, setStale] = useState(false)
  // What the learner went back to from where the upgrade stands: 'goal' or
  // 'table'.
  const [back, setBack] = useState(null)
  const [asking, setAsking] = useState(null)
  const [deriving, setDeriving] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => { setStale(false) }, [detail.value, detail.error])
  const { course, progress, upgrade, proposal, ready } = detail.value ?? {}

  // kind: the job's; payload: null to follow one that runs already.
  async function work(endpoint, payload, { kind: of, existing } = {}) {
    setKind(of)
    setError(null)
    try {
      const made = await job.run(endpoint, payload, existing ? { existing } : undefined)
      if (!mounted.current) return
      if (of === 'course/derive' && made?.courseId) {
        toast(t('upDerived', { title: made.title }))
        navigate('course', { courseId: made.courseId }, { replace: true })
        return
      }
      setBack(null)
      setSaid(null)
      setStale(true)
      detail.reload()
    } catch {
      // shown below
    }
  }
  // Work that was under way when the page was left.
  const running = detail.value?.jobs?.blueprint
  useEffect(() => { if (running && !job.running) work(null, null, { kind: running.kind, existing: running }) }, [running?.id])

  // Something that takes no time: its answer is the upgrade as it stands then.
  async function settle(endpoint, payload) {
    setBusy(true)
    setError(null)
    try {
      const value = await api.call(endpoint, { courseId, ...payload })
      if (value?.upgrade && mounted.current) detail.setValue(current => ({ ...current, upgrade: value.upgrade }))
      return value
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  const shown = (endpoint, payload) => settle(endpoint, payload).catch(failure => { if (mounted.current) setError(failure) })

  async function apply() {
    const done = await shown('course/proposal-apply', {})
    if (!done) return
    toast(t('upApplied'))
    navigate('course', { courseId }, { replace: true })
  }

  async function drop() {
    setDropping(false)
    if (await shown('course/upgrade-drop', {})) navigate('course', { courseId }, { replace: true })
  }

  const planned = proposal?.upgrade ? proposal : null
  // The course with the time the goal leaves, to say how long the rest takes.
  const timed = useMemo(() => (planned ? { ...course, units: planned.blueprint.units, settings: { ...course.settings, deadline: planned.upgrade.deadline, weeklyMinutes: planned.upgrade.weeklyMinutes ?? course.settings?.weeklyMinutes } } : null), [course, planned])
  const estimate = timed ? courseEstimate({ minutes: courseMinutes(timed, progress), weeklyMinutes: timed.settings.weeklyMinutes, deadline: timed.settings.deadline, today: toDay(new Date()) }) : null

  if (detail.loading && !detail.value) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (!course) return <div className="aha-page"><ErrorLine error={detail.error} /></div>
  const toCourse = <button type="button" className="aha-btn" onClick={() => navigate('course', { courseId })}>{t('backToCourse')}</button>
  const head = <div className="aha-spread">
    <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 'min(260px, 100%)' }}>
      <span className="aha-hint">{course.emoji} {course.title}</span>
      <h2 className="aha-title">{t('upTitle')}</h2>
    </div>
    {toCourse}
  </div>
  const page = children => <div className="aha-page aha-upgrade">{head}{children}</div>

  if (course.status !== 'ready' || course.archived) return page(<ErrorLine error={{ code: 'upgrade-not-ready' }} />)
  if (stale) return page(<Spinner label={t('loading')} />)
  if (job.running) return page(<section className="aha-card"><JobProgress progress={job.progress} label={progressLabel(t, kind, job.progress)} onCancel={kind === 'course/derive' ? undefined : job.cancel} /></section>)
  if (proposal && !planned) return page(<section className="aha-card">
    <p>{t('err_change-waiting')}</p>
    <div className="aha-row"><button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('craft', { courseId, edit: true })}>{t('editOutline')}</button></div>
  </section>)

  const stage = back ?? (planned ? 'plan' : upgrade ? 'table' : 'goal')
  const failed = error ?? job.error
  const plan = fit => work('course/upgrade-plan', { courseId, ...(fit ? { fit } : {}) }, { kind: 'upgrade/plan' })
  const asks = dropping ? <Confirm text={t('upDropConfirm')} onCancel={() => setDropping(false)} onConfirm={drop} /> : null

  if (stage === 'goal') return page(<>
    <p className="aha-subtitle">{t('upHint')}</p>
    <GoalForm course={course} said={said ?? (upgrade ? { ...upgrade, materialIds: (upgrade.materials ?? []).map(({ id }) => id) } : null)} error={failed}
      onStart={next => { setSaid(next); work('course/upgrade', { courseId, ...next }, { kind: 'upgrade/compare' }) }} onClose={upgrade ? () => { setSaid(null); setBack('table') } : undefined} />
  </>)
  if (stage === 'table' && upgrade) return page(<>
    <p className="aha-upGoal">{t('upGoalIs', { goal: upgrade.goal })}</p>
    {asking ? <Placement questions={asking} points={upgrade.points} language={course.language} onAnswer={(question, given) => settle('course/upgrade-answer', { questionId: question.id, ...given })} onDone={() => setAsking(null)} />
      : <PointTable course={course} upgrade={upgrade} busy={busy} error={failed} onMark={(id, mark) => shown('course/upgrade-mark', { marks: { [id]: mark } })} onAsk={() => setAsking(upgrade.questions)} onPlan={() => plan()} onGoal={() => setBack('goal')} onDrop={() => setDropping(true)} onBack={planned ? () => setBack(null) : undefined} />}
    {asks}
  </>)
  return page(<>
    <section className="aha-card">
      <b>{t('upPlanTitle')}</b>
      <span>{t('upGoalIs', { goal: planned.upgrade.goal })}</span>
      <div className="aha-col" style={{ gap: 2 }}><EstimateLine course={timed} progress={progress} after /></div>
      {planned.upgrade.exam && planned.upgrade.deadline ? <span className="aha-hint">{t('upExamToo', { title: planned.upgrade.exam.title, day: planned.upgrade.deadline })}</span> : null}
      {planned.upgrade.beyond ? <span className="aha-hint">{t('upBeyond', { text: planned.upgrade.beyond })}</span> : null}
      {planned.upgrade.fit ? <div className="aha-row"><button type="button" className="aha-btn" data-size="sm" onClick={() => plan()}>{t('upWhole')}</button><span className="aha-hint">{t('upFitted')}</span></div>
        : estimate.late && estimate.neededWeekly && upgrade ? <div className="aha-row"><button type="button" className="aha-btn" data-size="sm" onClick={() => plan(true)}>{t('upShort')}</button><span className="aha-hint">{t('upShortHint')}</span></div> : null}
    </section>
    <DemandList course={course} proposal={planned} />
    <OutlineChange course={course} proposal={planned} progress={progress} boards={ready?.boards ?? []}>
      <ErrorLine error={failed} />
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" disabled={busy} onClick={apply}>{t('upApply')}</button>
        <button type="button" className="aha-btn" disabled={busy} onClick={() => setDeriving(true)}>{t('upDerive')}</button>
        {upgrade ? <button type="button" className="aha-btn" data-kind="ghost" disabled={busy} onClick={() => setBack('table')}>{t('upToTable')}</button> : null}
        <button type="button" className="aha-btn" data-kind="ghost" disabled={busy} onClick={() => setDropping(true)}>{t('upDrop')}</button>
      </div>
      <p className="aha-hint">{t('upApplyHint')}</p>
    </OutlineChange>
    {deriving ? <DeriveDialog course={course} title={planned.blueprint.title} onClose={() => setDeriving(false)} onMake={how => { setDeriving(false); work('course/derive', { courseId, ...how }, { kind: 'course/derive' }) }} /> : null}
    {asks}
  </>)
}
