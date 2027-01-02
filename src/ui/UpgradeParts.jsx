// What the page of an upgrade is made of (screens/Upgrade.jsx): the new goal to
// fill in, what it demands beside what the learner knows, the questions on what
// that leaves open, what a plan does about each of its demands, and the 进阶版
// that can be made with it.

import { useEffect, useRef, useState } from 'react'

import { courseMaterialId } from '../core/course-material.js'
import { LIMITS } from '../core/course-model.js'
import { materialRoom } from '../core/course-parts.js'
import { toDay, WEEKLY_CHOICES } from '../core/planner.js'
import { Inline } from './board/Board.jsx'
import { AttachedMaterials, ErrorLine, LessonSources, MaterialPicker, Modal, ResearchNote } from './components.jsx'
import { useApp, usePersistentState } from './hooks.js'
import { Icon } from './icons.jsx'
import { ItemCard } from './ItemCard.jsx'
import { examName, markFor, named, lessonTitles, pointGroups, pointTags, whatFor } from './upgrade.js'

const USUAL_WEEKLY = 180

// The new goal, with the day it is for, the time there is and what the learner
// has on it. said: what was filled in before ({ goal, deadline, weeklyMinutes,
// exam, materialIds }), when it is being changed or did not come to anything.
export function GoalForm({ course, said, error, onStart, onClose }) {
  const { t } = useApp()
  const [goal, setGoal] = useState(said?.goal ?? '')
  // The course's own day to begin with, unless that is over.
  const [deadline, setDeadline] = useState(said ? said.deadline ?? '' : course.settings?.deadline >= toDay(new Date()) ? course.settings.deadline : '')
  const [weekly, setWeekly] = useState(said?.weeklyMinutes ?? course.settings?.weeklyMinutes ?? USUAL_WEEKLY)
  const [isExam, setIsExam] = useState(Boolean(said?.exam))
  // Called after the goal until the learner gives it a name.
  const [exam, setExam] = useState(said?.exam?.title ?? null)
  const [materialIds, setMaterialIds] = useState(said?.materialIds ?? [])
  const [picking, setPicking] = useState(false)
  const [web, setWeb] = usePersistentState('upgradeWeb', true)
  const field = useRef(null)
  useEffect(() => { field.current?.focus() }, [])
  const room = materialRoom(course, LIMITS.materials)
  const examTitle = exam ?? examName(goal)
  const start = event => {
    event.preventDefault()
    if (!goal.trim()) return
    onStart({ goal: goal.trim(), deadline: deadline || null, weeklyMinutes: weekly, ...(isExam && deadline && examTitle.trim() ? { exam: { title: examTitle.trim() } } : {}), materialIds, web })
  }
  return <form className="aha-card aha-upForm" onSubmit={start}>
    <label className="aha-label">{t('upGoal')}
      <textarea ref={field} className="aha-textarea" rows={2} maxLength={1000} value={goal} placeholder={t('upGoalPlaceholder')} onChange={event => setGoal(event.currentTarget.value)} />
    </label>
    {course.goal ? <span className="aha-hint">{t('upWas', { goal: course.goal })}</span> : null}
    <div className="aha-row aha-upTime">
      <label className="aha-label">{t('upDay')}
        <input className="aha-input" type="date" value={deadline} onChange={event => setDeadline(event.currentTarget.value)} />
      </label>
      <label className="aha-label">{t('weeklyMinutes')}
        <select className="aha-select" value={weekly} onChange={event => setWeekly(Number(event.currentTarget.value))}>
          {[...new Set([...WEEKLY_CHOICES, weekly])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{t('minutesUnit', { minutes: value })}</option>)}
        </select>
      </label>
    </div>
    {deadline ? <div className="aha-col" style={{ gap: 6 }}>
      <label className="aha-row aha-pick"><input type="checkbox" className="aha-check" checked={isExam} onChange={event => setIsExam(event.currentTarget.checked)} /><span>{t('upExam')} <span className="aha-hint">{t('upExamHint')}</span></span></label>
      {isExam ? <input className="aha-input aha-upExam" value={examTitle} maxLength={120} placeholder={t('examTitle')} aria-label={t('examTitle')} onChange={event => setExam(event.currentTarget.value)} /> : null}
    </div> : null}
    <div className="aha-col" style={{ gap: 6 }}>
      <div className="aha-row" style={{ gap: 6 }}>
        <button type="button" className="aha-btn" data-size="sm" data-wrap="true" disabled={!room} onClick={() => setPicking(true)}><Icon name="plus" size={15} />{t(materialIds.length ? 'changeMaterials' : 'upMaterials')}</button>
        <button type="button" className="aha-chip" data-active={web} aria-pressed={web} title={t('upWebHint')} onClick={() => setWeb(!web)}>🌐 {t('webResearch')}</button>
      </div>
      <AttachedMaterials ids={materialIds} onChange={setMaterialIds} onMore={() => setPicking(true)} />
      <span className="aha-hint">{t(room ? 'upMaterialsHint' : 'courseMaterialsFull', { count: course.materialIds?.length ?? 0 })}</span>
    </div>
    <ErrorLine error={error} />
    <div className="aha-row">
      <button type="submit" className="aha-btn" data-kind="primary" disabled={!goal.trim()}>{t('upStart')}</button>
      {onClose ? <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button> : null}
      <span className="aha-hint">{t('upStartHint')}</span>
    </div>
    {picking ? <MaterialPicker selected={materialIds} max={room} exclude={[...(course.materialIds ?? []), courseMaterialId(course.id)]} onChange={setMaterialIds} onClose={() => setPicking(false)} /> : null}
  </form>
}

// Where a point is from: the places in the materials, the web sources by their
// numbers, or the teacher's own knowledge.
function PointSources({ point, sources }) {
  const { t } = useApp()
  const web = (point.web ?? []).map(n => ({ n, source: sources[n - 1] })).filter(({ source }) => /^https?:\/\//iu.test(String(source?.url ?? '')))
  if (!web.length && !point.sources?.length) return <span className="aha-hint" title={t('upOwnWordTip')}>{t('upOwnWord')}</span>
  return <span className="aha-hint aha-upSources">
    {point.sources?.length ? <LessonSources sources={point.sources} /> : null}
    {web.length ? <span>{t('upSource')} {web.map(({ n, source }) => <a key={n} href={source.url} target="_blank" rel="noopener noreferrer" title={source.title} aria-label={`${t('upSource')} ${n}: ${source.title}`}>[{n}]</a>)}</span> : null}
  </span>
}

const Tags = ({ point }) => {
  const { t } = useApp()
  return pointTags(t, point).map(tag => <span key={tag.key} className="aha-tag" data-tone={tag.tone}>{tag.text}</span>)
}

// One of the three groups, folded where there is nothing to do.
function PointGroup({ group, points, children }) {
  const { t } = useApp()
  const list = <ul className="aha-upPoints">{points.map(children)}</ul>
  const title = t(`upGroup_${group}`, { count: points.length })
  if (!points.length) return null
  if (group === 'known') return <details className="aha-upGroup" data-group={group}><summary>{title}</summary>{list}</details>
  return <section className="aha-upGroup" data-group={group}><b>{title}</b>{list}</section>
}

// What the goal demands beside what the learner knows. They can say otherwise
// (onMark), answer the questions on what is open (onAsk), and have the plan
// written (onPlan).
export function PointTable({ course, upgrade, busy, error, onMark, onAsk, onPlan, onGoal, onDrop, onBack }) {
  const { t } = useApp()
  const [skipped, setSkipped] = useState(false)
  const { points, questions, research } = upgrade
  const sources = research?.sources ?? []
  const groups = pointGroups(points)
  const todo = groups.filter(({ group }) => group !== 'known').reduce((sum, { points: own }) => sum + own.length, 0)
  const count = group => groups.find(entry => entry.group === group).points.length
  return <>
    <section className="aha-card">
      <div className="aha-spread">
        <b>{t('upDemands', { count: points.length })}</b>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" disabled={busy} onClick={onGoal}>{t('upChangeGoal')}</button>
      </div>
      <span>{t('upCounts', { known: count('known'), short: count('short'), open: count('open') })}</span>
      {upgrade.beyond ? <p className="aha-hint">{t('upBeyond', { text: upgrade.beyond })}</p> : null}
      {research ? <ResearchNote research={research} /> : null}
      <p className="aha-hint">{t('upTableHint')}</p>
    </section>
    {questions.length && !skipped ? <section className="aha-card aha-upAsk">
      <b>{t('upAskTitle', { count: questions.length })}</b>
      <p className="aha-hint">{t('upAskHint')}</p>
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" disabled={busy} onClick={onAsk}>{t('upAsk', { count: questions.length })}</button>
        <button type="button" className="aha-btn" disabled={busy} onClick={() => setSkipped(true)}>{t('upAskSkip')}</button>
      </div>
    </section> : null}
    <section className="aha-card aha-upTable">
      {groups.map(({ group, points: own }) => <PointGroup key={group} group={group} points={own}>{point => <li key={point.id} className="aha-upPoint">
        <div className="aha-upWhat">
          <span className="aha-row" style={{ gap: 6 }}><b><Inline text={point.title} /></b><Tags point={point} /></span>
          {point.needs ? <span><Inline text={point.needs} /></span> : null}
          <span className="aha-row aha-upFrom">{point.lessons.length ? <span className="aha-hint">{named(t, lessonTitles(course, point.lessons))}</span> : null}<PointSources point={point} sources={sources} /></span>
        </div>
        <span className="aha-tpMark" role="group" aria-label={t('upMark', { title: point.title })}>
          {[['known', 'upKnow'], ['learn', 'upLearn']].map(([mark, label]) => {
            const active = (point.state === 'known') === (mark === 'known')
            return <button key={mark} type="button" data-active={active} aria-pressed={active} disabled={busy} onClick={() => onMark(point.id, markFor(point, mark))}>{t(label)}</button>
          })}
        </span>
      </li>}</PointGroup>)}
      <ErrorLine error={error} />
      {todo ? null : <p>{t('upNothing')}</p>}
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind={questions.length && !skipped ? undefined : 'primary'} disabled={busy || !todo} onClick={onPlan}>{t('upPlan')}</button>
        {onBack ? <button type="button" className="aha-btn" disabled={busy} onClick={onBack}>{t('upToPlan')}</button> : null}
        <button type="button" className="aha-btn" data-kind="ghost" disabled={busy} onClick={onDrop}>{t('upDrop')}</button>
        {todo ? <span className="aha-hint">{t('upPlanHint')}</span> : null}
      </div>
    </section>
  </>
}

// The questions one after another. onAnswer(question, { response, passed,
// guessed }) keeps an answer; onDone() leads back to the table, also half way:
// what was answered is kept.
export function Placement({ questions, points, language, onAnswer, onDone }) {
  const { t } = useApp()
  const [at, setAt] = useState(0)
  const [error, setError] = useState(null)
  const [waiting, setWaiting] = useState(false)
  // The answer to this question, and whether it is kept yet.
  const given = useRef(null)
  const question = questions[at]
  const keep = said => {
    const entry = { said, kept: false }
    given.current = entry
    setError(null)
    entry.saving = onAnswer(question, said).then(() => { entry.kept = true }, setError)
    return entry.saving
  }
  // On to the next one, once this one's answer is kept. Passing it over says
  // that they cannot do it.
  async function goOn() {
    setWaiting(true)
    await given.current?.saving
    if (!given.current?.kept) await keep(given.current?.said ?? { passed: true })
    setWaiting(false)
    if (!given.current.kept) return
    given.current = null
    if (at + 1 < questions.length) setAt(at + 1)
    else onDone()
  }
  return <section className="aha-card aha-upAsking">
    <div className="aha-spread">
      <span className="aha-hint">{t('upAskTurn', { n: at + 1, total: questions.length })} · <Inline text={points.find(point => point.id === question.point)?.title ?? ''} /></span>
      <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={onDone}>{t('upAskStop')}</button>
    </div>
    <ItemCard key={question.id} item={question} language={language} keyboard skipLabel={t('upCannot')} continueLabel={t(at + 1 < questions.length ? 'continue' : 'upAskEnd')}
      onResult={result => { keep({ response: result.given, guessed: result.confidence === 'guess' }) }} onContinue={waiting ? () => undefined : goOn} />
    <ErrorLine error={error} />
  </section>
}

// What a plan does about each thing the goal demands.
export function DemandList({ course, proposal }) {
  const { t } = useApp()
  const { upgrade, blueprint } = proposal
  const sources = upgrade.sources ?? []
  const left = upgrade.points.filter(point => upgrade.left?.includes(point.id))
  return <section className="aha-card aha-upTable">
    <b>{t('upDemands', { count: upgrade.points.length })}</b>
    {left.length ? <p className="aha-tocWarn">{t('upLeft', { titles: left.map(point => point.title).join(t('listJoin')) })}</p> : null}
    {pointGroups(upgrade.points).map(({ group, points }) => <PointGroup key={group} group={group} points={points}>{point => {
      const { text, lessons, missing } = whatFor(t, point, { course, outline: blueprint, left: upgrade.left })
      return <li key={point.id} className="aha-upPoint" data-missing={missing ? 'true' : undefined}>
        <div className="aha-upWhat">
          <span className="aha-row" style={{ gap: 6 }}><b><Inline text={point.title} /></b><Tags point={point} /><PointSources point={point} sources={sources} /></span>
          {text ? <span className={missing ? 'aha-tocWarn' : 'aha-hint'}>{text}</span> : null}
          {lessons.length ? <span className="aha-upSeen">{t('upSeen', { lessons: named(t, lessons) })}</span> : null}
          {missing && !text ? <span className="aha-tocWarn">{t('upTodo_none')}</span> : null}
        </div>
      </li>
    }}</PointGroup>)}
  </section>
}

// 另开一门进阶版: its name, and where the course it is made from goes.
export function DeriveDialog({ course, title: suggested, onMake, onClose }) {
  const { t } = useApp()
  const [title, setTitle] = useState(suggested && suggested !== course.title ? suggested : t('upDeriveNamed', { title: course.title }))
  const [archive, setArchive] = useState(true)
  return <Modal title={t('upDerive')} onClose={onClose} width={560} footer={<>
    <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!title.trim()} onClick={() => onMake({ title: title.trim(), archive })}>{t('upDeriveRun')}</button>
  </>}>
    <p>{t('upDeriveHint')}</p>
    <label className="aha-label">{t('upDeriveName')}
      <input className="aha-input" autoFocus value={title} maxLength={120} onChange={event => setTitle(event.currentTarget.value)} />
    </label>
    <label className="aha-row aha-pick"><input type="checkbox" className="aha-check" checked={archive} onChange={event => setArchive(event.currentTarget.checked)} /><span>{t('upArchive')}</span></label>
    <p className="aha-hint">{t(archive ? 'upArchiveHint' : 'upKeepHint')}</p>
  </Modal>
}
