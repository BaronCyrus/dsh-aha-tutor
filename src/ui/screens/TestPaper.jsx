// The page of a paper to learn from (从卷子学): it is read here once its pages
// are drawn, the learner says which of its questions are to be learned, a
// course is made for them or one they have takes them in, and they come back to
// do the questions again (host/test-papers.js).

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { paperMaterialId } from '../../core/test-paper-material.js'
import { areasOf } from '../../core/test-paper.js'
import { subjectOf } from '../../core/subjects.js'
import { Confirm, ErrorLine, JobProgress, Modal, MoreMenu, Spinner } from '../components.jsx'
import { useApp, useJob, useLoad } from '../hooks.js'
import { drawPages, pagesToDraw } from '../paper-pages.js'
import { QuestionForm, QuestionRow, QuestionWords, StateChip } from '../PaperParts.jsx'
import { PaperDrop, usePaperStart } from '../PaperStart.jsx'
import { PaperPages } from '../ScanFigure.jsx'
import { subjectName } from '../subjects.js'
import { byIdea, bySection, gapLines, ideasToLearn, nextFor, paperStanding, questionNumbers, READ_AT_ONCE, readingCalls } from '../test-paper.js'

// Draws what has no picture yet, then has the host read what has not been read;
// a reading that runs already is followed. state: { drawing, progress, … }.
function useReading(detail, onDone) {
  const { api } = useApp()
  const job = useJob()
  const [drawing, setDrawing] = useState(null)
  const [error, setError] = useState(null)
  const busy = useRef(false)
  const leaving = useRef(new AbortController())
  useEffect(() => () => leaving.current.abort(), [])
  const paper = detail?.paper
  async function run(work) {
    if (busy.current) return
    busy.current = true
    setError(null)
    try {
      await work()
      if (!leaving.current.signal.aborted) onDone()
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    } finally {
      busy.current = false
      setDrawing(null)
    }
  }
  const begin = ({ again = false } = {}) => run(async () => {
    if (pagesToDraw(paper).length) {
      const whole = await drawPages(api, paper, { version: detail.pdfjs, signal: leaving.current.signal, onPage: (done, total) => setDrawing({ done, total }) })
      setDrawing(null)
      if (!whole) return
    }
    await job.run('testpaper/read', { paperId: paper.id, ...(again ? { again } : {}) })
  })
  // A short paper is read at once, a long one when the learner says so.
  const fresh = paper && !paper.readAt
  useEffect(() => {
    if (!detail || busy.current) return
    if (detail.job) run(() => job.run(null, null, { existing: detail.job }))
    else if (fresh && paper.pages.length <= READ_AT_ONCE) begin()
  }, [detail])
  return { begin, drawing, progress: job.progress, preview: job.preview, running: job.running || Boolean(drawing), error, cancel: job.running ? job.cancel : undefined }
}

function ReadingProgress({ reading }) {
  const { t } = useApp()
  const { drawing, progress, preview } = reading
  const label = drawing ? t('tpDrawing', { done: Math.min(drawing.done + 1, drawing.total), total: drawing.total }) : progress?.label === 'ideas' ? t('tpSorting') : preview?.questions ? t('tpReadingSoFar', { count: preview.questions }) : t('tpReading')
  return <div className="aha-card"><JobProgress progress={drawing ?? (progress?.label === 'ideas' ? null : progress)} label={label} onCancel={reading.cancel} /></div>
}

// Which course takes the paper in: those of its subject first.
function CoursePicker({ paper, onPick, onClose }) {
  const { api, t } = useApp()
  const courses = useLoad(() => api.call('course/list'), [])
  const ready = (courses.value ?? []).filter(course => course.status === 'ready' && !course.archived)
  const subject = subjectOf(paper)
  const own = subject ? ready.filter(course => subjectOf(course) === subject) : []
  const others = ready.filter(course => !own.includes(course))
  const rows = list => list.map(course => <button key={course.id} type="button" className="aha-option" onClick={() => onPick(course)}><b>{course.emoji} {course.title}</b><small>{t('lessonsCount', course.progress)}</small></button>)
  return <Modal title={t('tpJoinPick')} onClose={onClose} width={520}>
    <p className="aha-hint">{t('tpJoinHint')}</p>
    {courses.loading && !courses.value ? <Spinner label={t('loading')} /> : null}
    <ErrorLine error={courses.error} />
    {own.length ? <div className="aha-col" style={{ gap: 6 }}><span className="aha-hint">{t('tpJoinSame', { subject: subjectName(t, subject) })}</span>{rows(own)}</div> : null}
    {others.length ? <details className="aha-col" open={!own.length}><summary className="aha-hint">{t(own.length ? 'tpJoinOthers' : 'tpJoinAll')}</summary><div className="aha-col" style={{ gap: 6, marginTop: 6 }}>{rows(others)}</div></details> : null}
    {courses.value && !ready.length ? <p>{t('tpJoinNone')}</p> : null}
  </Modal>
}

// The one thing to do next, and what else there is.
function NextCard({ detail, next, marking, onMarking, onMark, onRound, onCourse, onJoin, onRest, busy, error }) {
  const { t, navigate } = useApp()
  const { course } = detail
  const numbers = questions => questionNumbers(t, questions)
  // A lesson's title, or the numbers of many questions, can be longer than a
  // narrow page is wide.
  const button = (label, onClick, primary = false) => <button type="button" className="aha-btn" data-wrap="true" data-kind={primary ? 'primary' : undefined} disabled={Boolean(busy)} onClick={onClick}>{busy === label ? <span className="aha-spinner" /> : null}<span>{label}</span></button>
  const card = (title, hint, children) => <section className="aha-card aha-tpNext">
    <b>{title}</b>
    {hint ? <p className="aha-hint">{hint}</p> : null}
    {children}
    <ErrorLine error={error} />
  </section>
  if (marking) return card(t('tpTicking'), t('tpTickingSoFar', { can: next.can.length, learn: next.asked - next.can.length }), <div className="aha-row">
    {button(t('tpTicked'), () => onMark({}, true).then(() => onMarking(false)), true)}
    {button(t('tpTickLater'), () => onMarking(false))}
  </div>)
  if (next.kind === 'which') return card(t('tpWhich'), t('tpWhichHint'), <div className="aha-tpWays">
    {[['tpDoOnce', () => onRound('first'), true], ['tpTick', () => onMarking(true)], ['tpAll', () => onMark({}, true)]].map(([label, go, first]) => <button key={label} type="button" className="aha-option" data-first={first ? 'true' : undefined} disabled={Boolean(busy)} onClick={go}><b>{t(label)}</b><small>{t(`${label}Hint`)}</small></button>)}
  </div>)
  if (next.kind === 'more') return card(t('tpSoFar', { said: next.asked - next.open.length, can: next.can.length, learn: next.asked - next.open.length - next.can.length, left: next.open.length }), null, <div className="aha-row">
    {button(t('tpDoOn'), () => onRound('first'), true)}
    {button(t('tpTick'), () => onMarking(true))}
    {button(t('tpRestLearn'), () => onMark({}, true))}
  </div>)
  if (next.kind === 'nothing') return card(t('tpNothing'), t('tpNothingHint'), <div className="aha-row">{button(t('tpTickAgain'), () => onMarking(true))}</div>)
  if (next.kind === 'finished') return card(t('tpFinished'), t('tpFinishedHint'), course ? <div className="aha-row">{button(t('backToCourse'), () => navigate('course', { courseId: course.id }))}</div> : null)
  const unplanned = next.kind === 'learn' && next.left.length ? <div className="aha-row" style={{ gap: 8 }}><span className="aha-tag" data-tone="warn">{t('tpUnplanned', { questions: numbers(next.left) })}</span><button type="button" className="aha-btn" data-size="sm" disabled={Boolean(busy)} onClick={onRest}>{busy === 'rest' ? <span className="aha-spinner" /> : null}{t('tpPlanRest')}</button></div> : null
  if (next.kind === 'draft') return card(t(course.status === 'blueprint' ? 'tpDraftReady' : 'tpDraft'), null, <div className="aha-row">{button(t('tpDraftOpen'), () => navigate('craft', { courseId: course.id }), true)}</div>)
  const ideas = ideasToLearn(next.todo)
  if (next.kind === 'course') return card(t('tpToLearn', { count: next.todo.length, ideas }), t('tpToLearnHint'), <div className="aha-row">
    {button(t('tpMakeCourse'), onCourse, true)}
    {button(t('tpJoinCourse'), onJoin)}
    {next.back.length ? button(t('tpBack', { questions: numbers(next.back) }), () => onRound('back', next.back)) : null}
    {button(t('tpTickAgain'), () => onMarking(true))}
  </div>)
  const lesson = next.todo.flatMap(question => question.lessons ?? []).find(entry => !entry.done)
  const counts = [['tpCount_done', next.done], ['tpCount_back', next.back], ['tpCount_variant', next.variant], ['tpCount_planned', next.planned]].filter(([, list]) => list.length).map(([key, list]) => t(key, { count: list.length })).join(' · ')
  const ways = [
    next.back.length ? [t('tpBack', { questions: numbers(next.back) }), () => onRound('back', next.back)] : null,
    next.variant.length ? [t('tpVariant', { questions: numbers(next.variant.slice(0, 1)) }), () => onRound('variant', next.variant.slice(0, 1))] : null,
    lesson ? [t('tpLearnOn', { title: lesson.title }), () => navigate('lesson', { courseId: course.id, lessonId: lesson.id })] : null,
  ].filter(Boolean)
  return card(t('tpLearning', { count: next.todo.length }), counts, <>
    <div className="aha-row">{ways.map(([label, go], index) => <Fragment key={label}>{button(label, go, index === 0)}</Fragment>)}{button(t('tpOpenCourse'), () => navigate('course', { courseId: course.id }))}</div>
    {unplanned}
  </>)
}

// The questions by what they are on: each idea with the questions that take it.
function IdeaList({ paper, course, onOpen }) {
  const { t, navigate } = useApp()
  const { rows, left } = useMemo(() => byIdea(paper), [paper])
  const chips = questions => <div className="aha-row" style={{ gap: 6 }}>{questions.map(question => <button key={question.id} type="button" className="aha-chip aha-tpChip" data-state={question.state} onClick={() => onOpen(question.id)}>{t('tpOne', { number: question.number })} <StateChip question={question} /></button>)}</div>
  return <div className="aha-col" style={{ gap: 8 }}>
    {rows.map(({ idea, questions }) => {
      const lessons = new Map(questions.flatMap(question => question.lessons ?? []).map(lesson => [lesson.id, lesson]))
      return <div key={idea.id} className="aha-tpIdea">
        <b>{idea.name}{idea.module ? <span className="aha-hint"> · {idea.module}</span> : null}</b>
        {chips(questions)}
        {lessons.size && course ? <span className="aha-hint">{t('tpTaughtIn')}{[...lessons.values()].slice(0, 4).map((lesson, index) => <span key={lesson.id}>{index ? t('listJoin') : ''}<button type="button" className="aha-link" onClick={() => navigate('lesson', { courseId: course.id, lessonId: lesson.id })}>{lesson.title}</button></span>)}</span> : null}
      </div>
    })}
    {left.length ? <div className="aha-tpIdea"><b>{t('tpNoIdea')}</b>{chips(left)}</div> : null}
  </div>
}

// open: a question to show opened up (from a lesson it is taught in).
export function TestPaperScreen({ paperId, open: asked }) {
  const { api, t, navigate, toast } = useApp()
  const state = useLoad(() => api.call('testpaper/get', { paperId }), [paperId])
  const detail = state.value
  const paper = detail?.paper
  const reading = useReading(detail, state.reload)
  const planning = useJob()
  const [view, setView] = useState('questions')
  const [marking, setMarking] = useState(false)
  const [open, setOpen] = useState(asked ?? null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null)
  const [joining, setJoining] = useState(false)
  const [renaming, setRenaming] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [adding, setAdding] = useState(false)
  // The pages shown over the page: { marks }.
  const [pages, setPages] = useState(null)
  const list = useRef(null)
  const next = useMemo(() => (paper ? nextFor(paper.questions, detail.course) : null), [detail])

  // More files of this paper are put up like the first ones.
  const starter = usePaperStart({ pages: paper?.pages.length ?? 0, files: async (materialIds, ranges) => {
    await api.call('testpaper/add-files', { paperId, materialIds, ...(Object.keys(ranges).length ? { ranges } : {}) })
    setAdding(false)
    grown.current = true
    state.reload()
  } })
  // They are read once the page knows of them.
  const grown = useRef(false)
  useEffect(() => {
    if (!grown.current || !detail) return
    grown.current = false
    reading.begin()
  }, [detail])

  useEffect(() => {
    if (!open || !paper?.questions.length) return
    const row = list.current?.querySelector(`[data-question="${open}"]`)
    if (row && open === asked) row.scrollIntoView({ block: 'center' })
  }, [paper?.id])

  const run = async (name, work) => {
    setBusy(name)
    setError(null)
    try {
      await work()
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    } finally {
      setBusy(null)
    }
  }
  const say = (marks, all = false) => run('marks', async () => {
    await api.call('testpaper/mark', { paperId, marks, all })
    state.setValue(current => ({ ...current, paper: { ...current.paper, questions: current.paper.questions.map(question => (marks[question.id] ? { ...question, mark: marks[question.id], state: marks[question.id] === 'can' ? 'can' : question.state === 'can' ? 'learn' : question.state } : question)) } }))
    if (all || !marking) state.reload()
  })
  const round = (kind, questions) => navigate('practice', { paperId, run: kind, ...(questions ? { questionIds: questions.map(question => question.id) } : {}) })

  if (state.loading && !detail) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (!paper) return <div className="aha-page"><ErrorLine error={state.error} /><div><button type="button" className="aha-btn" onClick={() => navigate('materials', { page: 'papers' })}>{t('tpToPapers')}</button></div></div>

  const { said = {} } = paper
  // Questions the paper itself has the answer to.
  const printed = paper.questions.filter(question => question.answer === 'paper').length
  const facts = [paper.filing?.subject ? subjectName(t, paper.filing.subject) : '', paper.questions.length ? t('tpCount', { count: paper.questions.length }) : '', said.points ? t('tpPoints', { points: said.points }) : '', said.minutes ? t('estMinutes', { minutes: said.minutes }) : '', paper.pages.length ? t('tpPages', { count: paper.pages.length }) : '', printed ? t('tpPrinted', { count: printed }) : ''].filter(Boolean).join(' · ')
  const gaps = gapLines(t, detail.gaps)
  const unread = Boolean(paper.readAt && (paper.unread?.length || paper.partly || pagesToDraw(paper).length))
  const unsorted = paper.readAt && !reading.running ? paperStanding(paper.questions).asked - paper.questions.filter(question => question.ideas?.length && question.state !== 'listed').length : 0
  const groups = bySection(paper)
  const showing = paper.readAt && !reading.running

  return <div className="aha-page aha-testPaper">
    <div className="aha-spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(240px, 100%)' }}>
        <h2 className="aha-title">📝 {paper.title || t('tpUntitled')}</h2>
        <span className="aha-hint">{facts}</span>
      </div>
      <div className="aha-row" style={{ gap: 6 }}>
        {paper.pages.some(page => page.width) ? <button type="button" className="aha-btn" data-size="sm" onClick={() => setPages({ marks: [] })}>{t('tpSeePages')}</button> : null}
        <MoreMenu items={[
          ...(showing ? [{ label: t('tpAddFiles'), onSelect: () => setAdding(true) }, { label: t('tpAddQuestion'), onSelect: () => setEditing({ after: paper.questions.at(-1) ?? null }) }, { label: t('tpReadAgain'), onSelect: () => reading.begin({ again: true }) }] : []),
          { label: t('tpRename'), onSelect: () => setRenaming(paper.title) },
          { label: t('tpRemove'), danger: true, onSelect: () => setRemoving(true) },
        ]} />
      </div>
    </div>

    {reading.running ? <ReadingProgress reading={reading} /> : null}
    <ErrorLine error={reading.error} />
    {!paper.readAt && !reading.running ? <section className="aha-card">
      <b>{t(reading.error ? 'tpStopped' : 'tpReadLong', { pages: paper.pages.length, calls: readingCalls(paper) })}</b>
      <div><button type="button" className="aha-btn" data-kind="primary" onClick={() => reading.begin()}>{t(reading.error ? 'retry' : 'tpReadStart')}</button></div>
    </section> : null}

    {showing ? <>
      {paper.blind ? <p className="aha-hint aha-readingNote">{t('tpBlind')}</p> : null}
      {gaps.length || unread ? <section className="aha-card" data-warn="true">
        <b>{t('tpGapsTitle')}</b>
        {gaps.map(line => <span key={line}>{line}</span>)}
        <div className="aha-row" style={{ gap: 8 }}>
          {unread ? <button type="button" className="aha-btn" data-size="sm" onClick={() => reading.begin()}>{t('tpReadRest')}</button> : null}
          <span className="aha-hint">{t('tpGapsHint')}</span>
        </div>
      </section> : null}
      {unsorted > 0 ? <div className="aha-row" style={{ gap: 8 }}><span className="aha-hint">{t('tpUnsorted', { count: unsorted })}</span><button type="button" className="aha-btn" data-size="sm" disabled={planning.running} onClick={() => run('sort', async () => { await planning.run('testpaper/ideas', { paperId }); state.reload() })}>{planning.running ? <span className="aha-spinner" /> : null}{t('tpSort')}</button></div> : null}

      <NextCard detail={detail} next={next} marking={marking} busy={busy} error={error} onMarking={setMarking} onMark={say} onRound={round}
        onCourse={() => run(t('tpMakeCourse'), async () => { const { courseId } = await api.call('testpaper/course', { paperId }); navigate('craft', { courseId }) })}
        onJoin={() => setJoining(true)}
        onRest={() => run('rest', async () => { const { courseId } = await api.call('testpaper/plan-rest', { paperId }); navigate('craft', { courseId, edit: true }) })} />

      <div className="aha-viewToggle" role="group" aria-label={t('tpView')}>
        <button type="button" aria-pressed={view === 'questions'} onClick={() => setView('questions')}>{t('tpByQuestion')}</button>
        <button type="button" aria-pressed={view === 'ideas'} onClick={() => setView('ideas')}>{t('tpByIdea')}</button>
      </div>
      {view === 'ideas' ? <IdeaList paper={paper} course={detail.course} onOpen={id => { setOpen(id); setView('questions'); setTimeout(() => list.current?.querySelector(`[data-question="${id}"]`)?.scrollIntoView({ block: 'center' }), 30) }} /> : <div ref={list} className="aha-col" style={{ gap: 10 }}>
        {groups.map((group, index) => <section key={group.section?.id ?? index} className="aha-tpSection">
          {group.section ? <div className="aha-tpSectionHead"><b>{group.section.title}</b>{group.section.note ? <span className="aha-hint">{group.section.note}</span> : null}</div> : null}
          {group.questions.map(question => <QuestionRow key={question.id} paper={paper} question={question} marking={marking} open={open === question.id} onToggle={() => setOpen(current => (current === question.id ? null : question.id))} onMark={(id, mark) => say({ [id]: mark })}>
            <QuestionWords detail={detail} question={question} onMark={(id, mark) => say({ [id]: mark })} onChange={state.reload} onEdit={setEditing} onPages={shown => setPages({ marks: areasOf(shown) })} />
          </QuestionRow>)}
        </section>)}
      </div>}
    </> : null}

    {pages ? <PaperPages paperId={paperId} pages={paper.pages.filter(page => page.width)} marks={pages.marks} title={paper.title} onClose={() => setPages(null)} /> : null}
    {editing ? <QuestionForm paperId={paperId} question={editing.question ?? null} after={editing.after ?? null} onClose={() => setEditing(null)} onDone={() => { setEditing(null); toast(t('saved')); state.reload() }} /> : null}
    {joining ? <CoursePicker paper={paper} onClose={() => setJoining(false)} onPick={course => { setJoining(false); run(t('tpJoinCourse'), async () => { await api.call('course/add-materials', { courseId: course.id, materialIds: [paperMaterialId(paperId)] }); navigate('craft', { courseId: course.id, edit: true }) }) }} /> : null}
    {adding ? <Modal title={t('tpAddFiles')} onClose={() => setAdding(false)} width={520}>
      <p className="aha-hint">{t('tpAddFilesHint')}</p>
      <PaperDrop starter={starter} compact more />
      {starter.status}
    </Modal> : null}
    {renaming !== null ? <Modal title={t('tpRename')} onClose={() => setRenaming(null)} width={440} footer={<button type="button" className="aha-btn" data-kind="primary" disabled={!renaming.trim()} onClick={() => { const title = renaming; setRenaming(null); run('name', async () => { await api.call('testpaper/rename', { paperId, title }); state.reload() }) }}>{t('save')}</button>}>
      <input className="aha-input" autoFocus value={renaming} maxLength={120} aria-label={t('tpRename')} onChange={event => setRenaming(event.currentTarget.value)} />
    </Modal> : null}
    {removing ? <Confirm danger text={t('deleteConfirm', { title: paper.title })} detail={t('tpRemoveDetail')} onCancel={() => setRemoving(false)} onConfirm={() => run('remove', async () => { setRemoving(false); await api.call('testpaper/remove', { paperId }); navigate('materials', { page: 'papers' }, { replace: true }) })} /> : null}
  </div>
}
