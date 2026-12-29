// Before a lesson starts: what it builds on that the learner has yet to get
// (see core/prerequisites.js), with a few questions on it, the lessons that
// teach it, or starting all the same. After the questions (screens/Study.jsx),
// what of it is left.

import { Spinner } from './components.jsx'
import { useApp, useLoad } from './hooks.js'

// How a lesson is opened from the card, and how the learner comes back to
// the one they were about to start (which may itself have been on the way to
// another one).
export const detour = (courseId, target, from) => ({ courseId, lessonId: target, backTo: from })
export const comeBack = (courseId, { lessonId, backTo }) => ({ courseId, lessonId, ...(backTo ? { backTo } : {}) })

const GO = { new: 'shakyLearn', learning: 'shakyFinish', done: 'shakyAgain' }
const count = lessons => lessons.reduce((sum, row) => sum + row.ideas.length, 0)
export const neverLearned = prerequisites => Boolean(prerequisites?.lessons.some(row => row.ideas.some(idea => idea.kind === 'new')))

// The lessons to go back to, each with what it taught that is still shaky.
// first: the way to the first one is what to do now.
export function ShakyList({ lessons, onLesson, first = false }) {
  const { t } = useApp()
  const label = (row, idea) => (idea.kind === 'new' ? (row.status === 'learning' ? 'shakyUnfinished' : 'shakyNew') : idea.misconception ? 'shakyMistaken' : 'stageWeak')
  // A whole lesson is named by its title already.
  const from = row => t(row.ideas.every(idea => idea.name === row.title) ? 'unitN' : 'shakyFrom', { n: row.unit, title: row.title })
  return <ul className="aha-shaky">
    {lessons.map((row, index) => <li key={row.lessonId} className="aha-shakyRow">
      <div className="aha-shakyWhat">
        {[...new Set(row.ideas.map(idea => label(row, idea)))].map(kind => <div key={kind} className="aha-shakyNames">
          {row.ideas.filter(idea => label(row, idea) === kind).map(idea => <b key={idea.name}>{idea.name}</b>)}
          <span className="aha-level" data-level={kind === 'stageWeak' || kind === 'shakyMistaken' ? 'weak' : undefined}>{t(kind)}</span>
        </div>)}
        <span className="aha-hint">{from(row)}</span>
      </div>
      <button type="button" className="aha-btn" data-size="sm" data-kind={first && index === 0 ? 'primary' : undefined} onClick={() => onLesson(row.lessonId)}>{t(GO[row.status] ?? 'shakyLearn')}</button>
    </li>)}
  </ul>
}

// prerequisites: from lesson/get. written: the lesson's board is there.
// onKnown: the learner knows all that comes before the lesson; asked only when
// some of it was never learned here.
export function BeforeLesson({ title, prerequisites, written, onLesson, onWarmUp, onStart, onKnown }) {
  const { t } = useApp()
  const { lessons, questions } = prerequisites
  const fresh = lessons.every(row => row.ideas.every(idea => idea.kind === 'new'))
  return <section className="aha-card aha-before">
    <div className="aha-col" style={{ gap: 2 }}>
      <span className="aha-hint">{t('beforeLesson')}</span>
      <h2 className="aha-title">{title}</h2>
    </div>
    <p>{t(fresh ? 'beforeNew' : 'beforeShaky', { count: count(lessons) })}</p>
    <ShakyList lessons={lessons} onLesson={onLesson} first={!questions} />
    <div className="aha-row">
      {questions ? <button type="button" className="aha-btn" data-kind="primary" onClick={onWarmUp}>{t('warmUpStart', { count: questions })}</button> : null}
      <button type="button" className="aha-btn" onClick={onStart}>{t('startAnyway')}</button>
      {neverLearned(prerequisites) ? <button type="button" className="aha-btn" data-kind="ghost" title={t('knowBeforeTip')} onClick={onKnown}>{t('knowBefore')}</button> : null}
    </div>
    {questions ? <p className="aha-hint">{t(written ? 'warmUpHint' : 'warmUpHintWriting')}</p> : null}
  </section>
}

// After the questions: on to the lesson, and what of it is still shaky, once
// the answers are kept (kept: resolves then). children: more buttons.
export function AfterWarmUp({ courseId, lessonId, backTo, kept, children }) {
  const { api, t, navigate } = useApp()
  const now = useLoad(async () => {
    await kept?.()
    return api.call('lesson/get', { courseId, lessonId })
  }, [courseId, lessonId])
  if (now.loading) return <Spinner label={t('loading')} />
  const left = now.value?.prerequisites
  const start = () => {
    if (neverLearned(left)) api.call('lesson/start-anyway', { courseId, lessonId }).catch(() => undefined)
    navigate('lesson', { ...comeBack(courseId, { lessonId, backTo }), ready: true }, { replace: true })
  }
  return <>
    {now.value ? <p>{left ? t('warmUpLeft', { count: count(left.lessons) }) : t('warmUpDone')}</p> : null}
    {left ? <ShakyList lessons={left.lessons} onLesson={target => navigate('lesson', detour(courseId, target, { lessonId, title: now.value.lesson.title, ...(backTo ? { backTo } : {}) }))} /> : null}
    <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="primary" onClick={start}>{t('startLesson')}</button>
      {children}
    </div>
  </>
}
