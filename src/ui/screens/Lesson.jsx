import { useEffect, useRef, useState } from 'react'

import { BeforeLesson, comeBack, detour, neverLearned } from '../BeforeLesson.jsx'
import { BoardExport } from '../BoardExport.jsx'
import { Classroom } from '../Classroom.jsx'
import { ErrorLine, errorText, LessonSources, Modal, Spinner } from '../components.jsx'
import { useApp, useLoad } from '../hooks.js'
import { questionNumbers } from '../test-paper.js'
import { useVideoExport } from '../useVideoExport.js'

// ready: the learner has been asked about what the lesson builds on (see
// BeforeLesson.jsx). backTo: the lesson they were about to start, which this
// one is learned for ({ lessonId, title, backTo }).
export function LessonScreen({ courseId, lessonId, ready = false, backTo = null }) {
  const { api, t, navigate } = useApp()
  const detail = useLoad(() => api.call('lesson/get', { courseId, lessonId }), [courseId, lessonId])
  const [source, setSource] = useState(null)
  const [error, setError] = useState(null)
  const [finished, setFinished] = useState(false)
  const [version, setVersion] = useState(0)
  // Why the lesson is still the one prepared before the learner changed how
  // they want to be taught.
  const [kept, setKept] = useState(null)
  const saveTimer = useRef(null)
  const video = useVideoExport()
  // What the lesson builds on that the learner has yet to get comes first:
  // it neither starts nor is written until they choose what to do about it.
  const [started, setStarted] = useState(ready)
  const before = started ? null : detail.value?.prerequisites ?? null

  // Use the saved board, or start/attach to its generation.
  useEffect(() => {
    if (!detail.value || before) return
    if (detail.value.board && version === 0) {
      setSource({ steps: detail.value.board.steps, stream: null })
      return
    }
    let live = true
    api.call('lesson/prepare', { courseId, lessonId, force: version > 0 })
      .then(result => { if (live) setSource(result.board ? { steps: result.board.steps, stream: null } : { steps: [], stream: result.job }) })
      .catch(failure => { if (live) setError(failure) })
    return () => { live = false }
  }, [detail.value, version, Boolean(before)])

  useEffect(() => () => clearTimeout(saveTimer.current), [])

  if (detail.loading && !detail.value) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (!detail.value) return <div className="aha-page"><ErrorLine error={detail.error} /></div>
  const { lesson, unit, lecture, language, state } = detail.value
  const startIndex = state?.status === 'learning' ? Math.max(0, (state.stepIndex ?? 0)) : 0
  const toCourse = <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => navigate('course', { courseId })}>← {t('backToCourse')}</button>

  if (before) return <div className="aha-page" style={{ maxWidth: 760 }}>
    <div>{toCourse}</div>
    <BeforeLesson title={lesson.title} prerequisites={before} written={Boolean(detail.value.board)}
      onLesson={target => navigate('lesson', detour(courseId, target, { lessonId, title: lesson.title, ...(backTo ? { backTo } : {}) }))}
      onWarmUp={() => {
        // The teacher prepares the lesson meanwhile.
        if (!detail.value.board) api.call('lesson/prepare', { courseId, lessonId }).catch(() => undefined)
        navigate('practice', { courseId, before: lessonId, ...(backTo ? { backTo } : {}) })
      }}
      onStart={() => {
        if (neverLearned(before)) api.call('lesson/start-anyway', { courseId, lessonId }).catch(() => undefined)
        setError(null)
        setStarted(true)
      }}
      onKnown={() => api.call('lesson/start-anyway', { courseId, lessonId, all: true }).then(detail.reload, setError)} />
    <ErrorLine error={error} />
  </div>

  const savePosition = index => {
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      api.call('lesson/position', { courseId, lessonId, stepIndex: index }).catch(() => undefined)
    }, 800)
  }

  return <div className="aha-page" data-wide="true">
    {error ? <ErrorLine error={error} /> : null}
    {kept ? <div className="aha-feedback" role="status">{t('styleKept', { reason: errorText(t, kept) })}</div> : null}
    {source ? <Classroom
      key={`${version}`}
      scope={{ kind: 'lesson', courseId, lessonId }}
      title={lesson.title}
      crumb={<>{unit.title} · {lecture.title}{detail.value.sources?.length ? <> <LessonSources sources={detail.value.sources} /></> : null}</>}
      steps={source.steps}
      stream={source.stream}
      asides={version === 0 ? detail.value.asides ?? [] : []}
      objectives={lesson.objectives ?? []}
      language={language}
      startIndex={source.stream ? 0 : startIndex}
      onPosition={savePosition}
      onEnded={() => setFinished(true)}
      onStreamDone={result => {
        setKept(result?.failed ?? null)
        if (result?.board?.steps?.length) setSource(current => ({ ...current, steps: result.board.steps }))
      }}
      header={({ steps }) => <>
        {toCourse}
        {backTo ? <button type="button" className="aha-btn aha-resume" data-kind="ghost" data-size="sm" title={backTo.title} onClick={() => navigate('lesson', comeBack(courseId, backTo))}><span>{t('resumeLesson', { title: backTo.title })}</span></button> : null}
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => navigate('practice', { courseId, lessonId })}>{t('practice')}</button>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={!steps.length} title={t('handoutHint')} onClick={() => navigate('handout', { courseId, lessonId })}>{t('handout')}</button>
        <BoardExport steps={steps} title={lesson.title} />
        {video.exporting
          ? <><Spinner label={t('exporting', { percent: video.exporting.percent })} /><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={video.cancel}>{t('cancel')}</button></>
          : <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={!source.steps.length} title={video.cloud ? '' : t('exportNeedsCloud')} onClick={() => video.start({ steps: source.steps, title: lesson.title })}>{t('exportVideo')}</button>}
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => { setSource(null); setKept(null); setFinished(false); setVersion(value => value + 1) }}>{t('regenerateLesson')}</button>
      </>}
    /> : <Spinner label={t('preparingLesson')} />}
    {finished ? <Completion courseId={courseId} lessonId={lessonId} backTo={backTo} onClose={() => setFinished(false)} /> : null}
  </div>
}

// backTo: the lesson this one was learned for, which is next, unless this one
// did not go well and a remedial lesson comes first.
function Completion({ courseId, lessonId, backTo, onClose }) {
  const { api, t, navigate } = useApp()
  const [rating, setRating] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function finish(value) {
    setRating(value)
    setBusy(true)
    try {
      setResult(await api.call('lesson/complete', { courseId, lessonId, selfRating: value, ...(backTo ? { backTo: backTo.lessonId } : {}) }))
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const again = Boolean(backTo && result?.inserted)
  const back = backTo ? <button type="button" className="aha-btn aha-resume" data-kind={again ? undefined : 'primary'} onClick={() => navigate('lesson', comeBack(courseId, backTo), { replace: true })}><span>{t('resumeLesson', { title: backTo.title })}</span></button> : null
  // The questions of a paper this lesson was for come before what is new.
  const papers = result?.questions ?? []
  const questions = papers.map(paper => <button key={paper.paperId} type="button" className="aha-btn" data-wrap="true" data-kind="primary" onClick={() => navigate('practice', { paperId: paper.paperId, run: 'back', questionIds: paper.questions.map(question => question.id) })}>📝 {t('tpBack', { questions: questionNumbers(t, paper.questions) })}</button>)
  // The lesson after this one, unless that is the one to go back to.
  const next = result?.next && result.next.id !== backTo?.lessonId ? <button type="button" className="aha-btn" data-wrap="true" data-kind={(back && !again) || papers.length ? undefined : 'primary'} onClick={() => navigate('lesson', again ? detour(courseId, result.next.id, backTo) : { courseId, lessonId: result.next.id }, { replace: true })}>{t('nextLesson')}: {result.next.title}</button> : null
  return <Modal title={t('lessonDone')} onClose={onClose}>
    {!result ? <>
      <p>{t('selfRate')}</p>
      <div className="aha-row">
        {[[1, 'rate1'], [2, ''], [3, 'rate3'], [4, ''], [5, 'rate5']].map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={rating === value} disabled={busy} onClick={() => finish(value)}>{value}{label ? ` · ${t(label)}` : ''}</button>)}
      </div>
      {busy ? <Spinner /> : null}
    </> : <div className="aha-col">
      {result.inserted ? <div className="aha-feedback">{t('remedialAdded', { title: result.inserted.title })}</div> : null}
      {result.deeper ? <div className="aha-feedback" data-ok="true">{t('challengeNote')}</div> : null}
      {papers.length ? <p className="aha-hint">{t('tpLessonBackHint')}</p> : null}
      <div className="aha-row">
        {questions}
        {again ? <>{next}{back}</> : <>{back}{next}</>}
        <button type="button" className="aha-btn" onClick={() => navigate('practice', { courseId, lessonId })}>{t('doPractice')}</button>
        <button type="button" className="aha-btn" onClick={() => navigate('handout', { courseId, lessonId })}>{t('handoutOfLesson')}</button>
        <button type="button" className="aha-btn" data-kind="ghost" onClick={() => navigate('course', { courseId }, { replace: true })}>{t('backToCourse')}</button>
      </div>
    </div>}
    <ErrorLine error={error} />
  </Modal>
}
