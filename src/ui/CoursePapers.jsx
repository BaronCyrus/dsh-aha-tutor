// The papers a course is taken for (从卷子学): on its page, how far their
// questions are and the way back to them; while its outline is looked over,
// whether any question is left out of it.

import { paperMaterialId } from '../core/test-paper-material.js'
import { useApp, useLoad } from './hooks.js'
import { outlineCheck, paperStanding, questionNumbers } from './test-paper.js'

// The papers of a course, when it has any.
function useCoursePapers(course) {
  const { api } = useApp()
  const own = (course?.materialIds ?? []).some(id => id.startsWith('mat_epr'))
  return useLoad(() => (own ? api.call('testpaper/for-course', { courseId: course.id }) : { papers: [] }), [course?.id, own, course?.updatedAt])
}

export function CoursePapers({ course }) {
  const { t, navigate } = useApp()
  const { value } = useCoursePapers(course)
  // One that only waits to join it, with a change to its outline, is none of its own yet.
  return (value?.papers ?? []).filter(paper => course.materialIds.includes(paperMaterialId(paper.paperId))).map(paper => {
    const standing = paperStanding(paper.questions.map(question => ({ ...question, kind: question.state === 'listed' ? 'other' : 'short', mark: question.state === 'can' ? 'can' : 'learn' })))
    if (!standing.todo.length) return null
    const counts = [['tpCount_done', standing.done], ['tpCount_back', standing.back], ['tpCount_variant', standing.variant], ['tpCount_planned', standing.planned], ['tpCount_unplanned', standing.left]].filter(([, list]) => list.length).map(([key, list]) => t(key, { count: list.length })).join(' · ')
    return <section key={paper.paperId} className="aha-card aha-nextStep">
      <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 200 }}>
        <b>📝 {paper.title}</b>
        <span className="aha-hint">{counts}</span>
      </div>
      {standing.back.length ? <button type="button" className="aha-btn" data-wrap="true" data-kind="primary" onClick={() => navigate('practice', { paperId: paper.paperId, run: 'back', questionIds: standing.back.map(question => question.id) })}>{t('tpBack', { questions: questionNumbers(t, standing.back) })}</button> : null}
      <button type="button" className="aha-btn" onClick={() => navigate('testpaper', { paperId: paper.paperId })}>{t('tpOpen')}</button>
    </section>
  })
}

// units: the outline as it is being edited. onAdd(paper, left): has the teacher
// put the questions that are left out into lessons; none while that cannot be.
export function PaperCheck({ course, units, locked, onAdd }) {
  const { t } = useApp()
  const { value } = useCoursePapers(course)
  return (value?.papers ?? []).map(paper => {
    const { wanted, left } = outlineCheck(paper, units, paperMaterialId(paper.paperId))
    if (!wanted.length) return null
    return <section key={paper.paperId} className="aha-card" data-warn={left.length ? 'true' : undefined}>
      <div className="aha-spread">
        <span><b>{t('tpCheckTitle', { title: paper.title })}</b> <span className={left.length ? 'aha-tocWarn' : 'aha-hint'}>{left.length ? t('tpUnplanned', { questions: questionNumbers(t, left) }) : t('tpCheckAll', { count: wanted.length })}</span></span>
        {left.length && onAdd ? <button type="button" className="aha-btn" data-size="sm" disabled={locked} onClick={() => onAdd(paper, left)}>{t('tpPlanRest')}</button> : null}
      </div>
    </section>
  })
}
