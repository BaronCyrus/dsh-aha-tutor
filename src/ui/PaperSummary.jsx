// The end of a round of a paper's questions (从卷子学): before learning, what
// turned out to be learned; after it, what is done by now and what a question
// still needs; and the way on.

import { useEffect, useState } from 'react'

import { conceptIndex } from '../core/course-model.js'
import { stageForPercent } from '../core/mastery.js'
import { MasteryNeeds, Spinner } from './components.jsx'
import { useApp } from './hooks.js'
import { STAGE_LABELS } from './practice.js'
import { backOutcomes, questionNumbers } from './test-paper.js'

// kept(): once every answer of the round is saved. The paper then says how each
// of its questions stands, whatever was taken back or graded again meanwhile.
export function PaperSummary({ paperId, run, set, results, questionIds, courseId, after, needs, context, kept, onNextRound, onNewSet }) {
  const { api, t, navigate } = useApp()
  const [paper, setPaper] = useState(null)
  useEffect(() => {
    let live = true
    kept().then(() => api.call('testpaper/get', { paperId })).then(value => { if (live) setPaper(value) }, () => { if (live) setPaper({ paper: { questions: [] } }) })
    return () => { live = false }
  }, [results])
  const toPaper = primary => <button type="button" className="aha-btn" data-kind={primary ? 'primary' : undefined} onClick={() => navigate('testpaper', { paperId })}>{t('tpToPaper')}</button>
  if (!paper) return <div className="aha-card"><Spinner label={t('loading')} /></div>
  const questions = new Map(paper.paper.questions.map(question => [question.id, question]))
  const asked = [...new Set(set.items.map(item => item.context.source.questionId))].map(id => questions.get(id)).filter(Boolean)

  if (run === 'first') {
    const can = asked.filter(question => question.mark === 'can')
    const learn = asked.filter(question => question.mark === 'learn')
    return <div className="aha-card aha-summary">
      <b>{t('tpFirstDone', { can: can.length, learn: learn.length })}</b>
      {learn.length ? <span>{t('tpFirstLearn', { questions: questionNumbers(t, learn) })}</span> : null}
      <span className="aha-hint">{t('tpFirstNote')}</span>
      <div className="aha-row">
        {onNextRound ? <button type="button" className="aha-btn" data-kind="primary" onClick={onNextRound}>{t('tpNextRound', { count: set.more })}</button> : null}
        {toPaper(!onNextRound)}
      </div>
    </div>
  }

  // What moved in the course with these answers.
  const names = context?.course ? conceptIndex(context.course) : new Map()
  const moved = [...new Set(set.items.flatMap(item => item.conceptIds ?? []))].filter(id => after[id] !== undefined && names.has(id))
  const mastery = moved.length ? <div className="aha-col" style={{ gap: 4 }}>
    <span className="aha-hint">{t('masteryChange')}</span>
    {moved.map(id => <div key={id} className="aha-row aha-conceptMove">
      <span style={{ flex: 1, minWidth: 120 }}>{names.get(id).name}<MasteryNeeds needs={needs[id] ?? null} /></span>
      <span className="aha-level" data-level={stageForPercent(after[id])}>{t(STAGE_LABELS[stageForPercent(after[id])])}</span>
      <span className="aha-hint">{after[id]}%</span>
    </div>)}
  </div> : null
  const toCourse = courseId ? <button type="button" className="aha-btn" onClick={() => navigate('course', { courseId })}>{t('backToCourse')}</button> : null
  const variant = question => navigate('practice', { paperId, run: 'variant', questionIds: [question.id, ...later(question)] })
  // Other questions of this round whose variant comes after this one's.
  const waiting = asked.filter(question => question.state === 'variant')
  const later = question => (run === 'variant' ? (questionIds ?? []).slice(1) : waiting.filter(entry => entry !== question).map(entry => entry.id))

  if (run === 'variant') {
    const [question] = asked
    const next = (questionIds ?? []).slice(1).map(id => questions.get(id)).filter(entry => entry?.state === 'variant')
    const done = question?.state === 'done'
    return <div className="aha-card aha-summary" data-done={done ? 'true' : undefined}>
      <b>{t(done ? 'tpVariantDone' : 'tpVariantNot', { questions: question ? t('tpOne', { number: question.number }) : '' })}</b>
      {mastery}
      <div className="aha-row">
        {done && next.length ? <button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('practice', { paperId, run: 'variant', questionIds: next.map(entry => entry.id) })}>{t('tpVariant', { questions: t('tpNumber', { numbers: next[0].number }) })}</button> : null}
        {done ? null : <button type="button" className="aha-btn" data-kind="primary" onClick={onNewSet}>{t('tpVariantMore')}</button>}
        {toPaper(done && !next.length)}
        {toCourse}
      </div>
    </div>
  }

  const outcomes = backOutcomes(set.items, results)
  const skipped = set.items.length - outcomes.length
  return <div className="aha-card aha-summary">
    <b>{t('tpBackDone', { right: outcomes.filter(entry => entry.outcome !== 'wrong').length, total: outcomes.length })}</b>
    {outcomes.length ? <ul className="aha-tpOutcomes">{outcomes.map(({ id, number, outcome }) => <li key={id} data-outcome={outcome}>{t(`tpBack_${outcome}`, { questions: t('tpOne', { number }) })}</li>)}</ul> : null}
    {skipped ? <span className="aha-hint">{t('tpBackSkipped', { count: skipped })}</span> : null}
    {mastery}
    <div className="aha-row">
      {waiting.length ? <button type="button" className="aha-btn" data-kind="primary" onClick={() => variant(waiting[0])}>{t('tpVariant', { questions: t('tpNumber', { numbers: waiting[0].number }) })}</button> : null}
      {onNextRound ? <button type="button" className="aha-btn" data-kind={waiting.length ? undefined : 'primary'} onClick={onNextRound}>{t('tpNextRound', { count: set.more })}</button> : null}
      {toPaper(!waiting.length && !onNextRound)}
      {toCourse}
    </div>
  </div>
}
