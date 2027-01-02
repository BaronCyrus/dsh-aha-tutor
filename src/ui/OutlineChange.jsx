// A change to a course's outline as the teacher proposes it, for the learner to
// look over and apply, or not. What they have learned stays (core/learned.js):
// that comes first, then the lessons that go on from it, then what is new, what
// changes and what goes.

import { useMemo } from 'react'

import { blueprintDiff, flattenLessons } from '../core/course-model.js'
import { nameOfQuestion } from '../core/test-paper-material.js'
import { ErrorLine } from './components.jsx'
import { EstimateLine } from './CourseTime.jsx'
import { useApp } from './hooks.js'
import { questionNumbers, questionsGained } from './test-paper.js'

// Concepts yet to get that are named, before "and n more".
const WEAK_SHOWN = 5

// Where each lesson of an outline is: { n, unit, title }, by its id.
const placesOf = outline => new Map(flattenLessons(outline).map(({ unit, lesson }) => [lesson.id, { n: outline.units.indexOf(unit) + 1, unit: unit.title, title: lesson.title }]))

// proposal: as course/get gives it, with `learned`. boards: the ids of the
// lessons that have a board. children: what there is to do about it, for an
// upgrade (screens/Upgrade.jsx), in place of applying or dropping it here; the
// goal and the time it is for are said above it there.
export function OutlineChange({ course, proposal, progress, boards = [], onApply, onDiscard, children }) {
  const { t } = useApp()
  const next = proposal.blueprint
  const upgrade = proposal.upgrade ?? null
  const diff = useMemo(() => blueprintDiff(course, next), [course, next])
  const [before, after] = useMemo(() => [placesOf(course), placesOf(next)], [course, next])
  const learned = new Set(proposal.learned?.lessons)
  const weak = proposal.learned?.weak ?? []
  const stays = [...learned].filter(id => after.has(id)).length
  const where = ({ n, unit }) => `${t('unitN', { n })} · ${unit}`
  const from = entry => before.get(proposal.deeper?.[entry.id])
  // A merged course's lesson that teaches the same as one left out.
  const sameAs = entry => proposal.tidy?.dropped.find(({ title, unit }) => title === entry.title && unit === entry.unit)?.same
  // Prepared already, and prepared again once its lesson has changed.
  const again = [...diff.renamed, ...diff.changed].filter(entry => boards.includes(entry.id) && !learned.has(entry.id) && !entry.moved).length

  const line = (entry, kind, name, hint) => <li key={entry.id} data-kind={kind}><span>{name}</span><span className="aha-hint">{hint}</span></li>
  const tagged = (key, kind, tag, words) => <li key={key} data-kind={kind}><span className="aha-diffTag">{t(tag)}</span>{words}</li>
  const whole = [
    diff.title ? tagged('title', 'renamed', 'diffRenamed', `${diff.title.from} → ${diff.title.to}`) : null,
    next.summary && next.summary !== course.summary ? tagged('summary', 'changed', 'diffChanged', t('diffSummary', { summary: next.summary })) : null,
    diff.unitOrder ? tagged('order', 'changed', 'diffMoved', t('diffOrder', { units: diff.unitOrder.map((title, index) => `${index + 1}. ${title}`).join(t('listJoin')) })) : null,
    ...diff.unitsRenamed.map((entry, index) => tagged(`n${index}`, 'renamed', 'diffRenamed', `${t('diffUnit', { title: entry.from })} → ${entry.to}`)),
    ...diff.unitsAdded.map((title, index) => tagged(`a${index}`, 'added', 'diffAdded', t('diffUnit', { title }))),
    ...diff.unitsRemoved.map((title, index) => tagged(`r${index}`, 'removed', 'diffRemoved', t('diffUnit', { title }))),
  ].filter(Boolean)
  const deeper = diff.added.filter(from)
  const gained = questionsGained(course, next)
  const removed = [...diff.removed].sort((a, b) => learned.has(b.id) - learned.has(a.id))
  const groups = [
    { key: 'whole', title: t('diffGroupWhole'), rows: whole },
    { key: 'deeper', title: t('diffGroupDeeper', { count: deeper.length }), rows: deeper.map(entry => line(entry, 'added', entry.title, `${t('diffAfter', { title: from(entry).title })} · ${where(after.get(entry.id))}`)) },
    { key: 'added', title: t('diffGroupAdded', { count: diff.added.length - deeper.length }), rows: diff.added.filter(entry => !from(entry)).map(entry => line(entry, 'added', entry.title, where(after.get(entry.id)))) },
    // The questions of a paper that lessons are for from now on.
    { key: 'questions', title: t('tpDiffQuestions'), rows: gained.map(({ lesson, questions }) => <li key={lesson.id} data-kind="changed">
      <span>{questions.map(nameOfQuestion).join(t('listJoin'))} → {lesson.title}</span>
      {learned.has(lesson.id) ? <span className="aha-hint">{t('tpDiffReady')}</span> : null}
    </li>) },
    { key: 'changed', title: t('diffGroupChanged', { count: diff.renamed.length + diff.changed.length }), rows: [
      ...diff.renamed.map(entry => line(entry, 'renamed', `${entry.from} → ${entry.to}`, where(after.get(entry.id)))),
      ...diff.changed.map(entry => line(entry, 'changed', entry.title, entry.moved ? t('diffMovedTo', { unit: where(after.get(entry.id)) }) : where(after.get(entry.id)))),
    ] },
    { key: 'removed', title: t(upgrade ? 'upGone' : 'diffGroupRemoved', { count: removed.length }), rows: removed.map(entry => <li key={entry.id} data-kind="removed">
      <span>{entry.title}</span>
      {learned.has(entry.id) ? <span className="aha-tag" data-tone="warn">{t('diffLearned')}</span> : null}
      <span className="aha-hint">{where(before.get(entry.id))}{sameAs(entry) ? ` · ${t('tidyDropped', { title: sameAs(entry) })}` : ''}</span>
      {learned.has(entry.id) ? <span className="aha-diffNote">{t('diffLearnedGoes')}</span> : null}
    </li>) },
  ].filter(group => group.rows.length)

  return <section className="aha-card aha-proposal">
    <div className="aha-col" style={{ gap: 2 }}>
      <b>{t(upgrade ? 'upOutline' : 'proposalTitle')}</b>
      {proposal.materials?.length ? <span className="aha-hint">{t('proposalMaterials', { titles: proposal.materials.map(item => `《${item.title}》`).join('') })}</span> : null}
      {proposal.toc ? <span className="aha-hint">{t('tocProposal', { count: proposal.toc.filled })}</span> : null}
      {proposal.toc?.left ? <span className="aha-tocWarn">{t('tocProposalLeft', { count: proposal.toc.left })}</span> : null}
      {proposal.toc?.error ? <ErrorLine error={{ code: proposal.toc.error }} /> : null}
      {proposal.questions ? <span className="aha-hint">{t('tpPlanAsked', { title: proposal.questions.title, questions: questionNumbers(t, proposal.questions.numbers) })}</span> : null}
      {proposal.instruction ? <span className="aha-hint">“{proposal.instruction}”</span> : null}
      {proposal.tidy?.why ? <span className="aha-hint">{proposal.tidy.why}</span> : null}
    </div>
    {learned.size ? <ul className="aha-proposalNotes">
      {stays ? <li data-kind="stays">{t('proposalStays', { count: stays })}</li> : null}
      {weak.length ? <li data-kind="weak">{t('proposalWeak', { names: weak.slice(0, WEAK_SHOWN).join(t('listJoin')) + (weak.length > WEAK_SHOWN ? t('proposalWeakMore', { count: weak.length }) : '') })}</li> : null}
    </ul> : null}
    {!groups.length ? <p className="aha-hint">{t('proposalNoChange')}</p> : <>
      {groups.map(group => <div key={group.key} className="aha-diffGroup">
        <b>{group.title}</b>
        <ul className="aha-diff">{group.rows}</ul>
      </div>)}
      {upgrade ? null : <div className="aha-col" style={{ gap: 2 }}><EstimateLine course={{ ...course, units: next.units }} progress={progress} after /></div>}
      {again ? <p className="aha-hint">{t('proposalAgain', { count: again })}</p> : null}
    </>}
    {children ?? <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="primary" onClick={onApply}>{t('applyProposal')}</button>
      <button type="button" className="aha-btn" onClick={onDiscard}>{t('discardProposal')}</button>
    </div>}
  </section>
}
