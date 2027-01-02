// A mock paper: sat on screen against the clock, or printed and written on
// paper with the answers entered afterwards; marked once handed in; its
// report; and the paper and its marking scheme as printouts.

import { useContext, useEffect, useMemo, useRef, useState } from 'react'

import { askedItem, findPaperItem, isOpenItem, paperQuestions } from '../../core/exam.js'
import { questionWords } from '../../core/item-fix.js'
import { itemWords, namedMethods } from '../../core/method-names.js'
import { itemSig } from '../../core/mistakes.js'
import { isPictureFile, QUESTION_PICTURES } from '../../core/pictures.js'
import { toDay } from '../../core/planner.js'
import { Askable } from '../ask-about.jsx'
import { Confirm, ErrorLine, errorText, JobProgress, Modal, Spinner } from '../components.jsx'
import { answerLines, answerSheet, clockText, clockView, daysLeft, groupRange, reportView, sectionMark, sectionPoints, sheetCounts, topicToPractise } from '../exam.js'
import { ExplainLayer } from '../ExplainLayer.jsx'
import { useApp, useJob, useLoad } from '../hooks.js'
import { Icon } from '../icons.jsx'
import { ITEM_VERDICT_KEYS, spelledAnswer, verdictOf } from '../item-check.js'
import { ItemFigure } from '../ItemCard.jsx'
import { RichText } from '../markdown.jsx'
import { MethodsContext, MethodTags, useMethods } from '../methods.jsx'
import { PictureChips, TurnPictures, useFileDrop, usePictureUploads } from '../pictures.jsx'

const SAVE_AFTER_MS = 1200
const CLOCK_SAVE_MS = 15_000

// view: 'print' opens the printouts.
export function PaperScreen({ examId, paperId, view }) {
  const { api, t, navigate } = useApp()
  const loaded = useLoad(() => api.call('paper/get', { examId, paperId }), [examId, paperId])
  const grading = useJob()
  const [printing, setPrinting] = useState(view === 'print' ? 'paper' : null)
  const [error, setError] = useState(null)
  const data = loaded.value
  const attempt = data?.attempt

  async function handIn() {
    setError(null)
    try {
      const { attempt: marked } = await grading.run('paper/hand-in', { examId, paperId })
      loaded.setValue(current => ({ ...current, attempt: marked }))
    } catch (failure) {
      setError(failure)
      loaded.reload()
    }
  }

  // Handed in but not marked yet (the page was left meanwhile): follow the
  // marking, or start it again.
  const following = useRef(false)
  useEffect(() => {
    if (!attempt?.handedInAt || attempt.grades || following.current || grading.running) return
    following.current = true
    ;(data.job ? grading.run(null, null, { existing: data.job }) : grading.run('paper/hand-in', { examId, paperId }))
      .then(value => loaded.setValue(current => ({ ...current, attempt: value.attempt })))
      .catch(failure => setError(failure))
  }, [attempt?.handedInAt, attempt?.grades])

  const back = <div className="aha-row"><button type="button" className="aha-btn" data-kind="ghost" onClick={() => navigate('exam', { examId })}>← {t('backToExam')}</button></div>
  if (loaded.error && !data) return <div className="aha-page"><ErrorLine error={loaded.error} /><div>{back}</div></div>
  if (!data) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (printing) return <PrintView data={data} kind={printing} onKind={setPrinting} onBack={() => (view === 'print' ? navigate('exam', { examId }) : setPrinting(null))} />
  if (attempt?.grades) return <Report data={data} back={back} onPrint={() => setPrinting('key')} onChanged={() => loaded.reload()} />
  if (attempt?.handedInAt || grading.running) {
    return <div className="aha-page">{back}<section className="aha-card">
      <JobProgress progress={grading.progress} label={t('paperMarking')} detail={grading.progress?.total ? t('paperMarkingDetail', { done: grading.progress.done, total: grading.progress.total }) : null} />
      <p className="aha-hint">{t('keepsRunning')}</p>
      <ErrorLine error={error} />
      {error ? <div><button type="button" className="aha-btn" onClick={handIn}>{t('retry')}</button></div> : null}
    </section></div>
  }
  if (!attempt) return <StartPanel data={data} back={back} onStarted={value => loaded.setValue(current => ({ ...current, attempt: value }))} onPrint={() => setPrinting('paper')} />
  return <Sitting key={attempt.mode} data={data} back={back} onPrint={() => setPrinting('paper')} onHandIn={handIn} error={error} />
}

// ── before starting ────────────────────────────────────────────────────────

function StartPanel({ data, back, onStarted, onPrint }) {
  const { api, t } = useApp()
  const { exam, paper } = data
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const unwritten = paper.sections.filter(section => section.unwritten)
  async function start(mode) {
    setError(null)
    setBusy(true)
    try {
      const { attempt } = await api.call('paper/save', { examId: exam.id, paperId: paper.id, mode, clockMs: 0, answers: {} })
      onStarted({ ...attempt, fresh: true })
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }
  return <div className="aha-page" style={{ maxWidth: 760 }}>
    {back}
    <section className="aha-card">
      <span className="aha-hint">{exam.title}</span>
      <h2 className="aha-title">{t('paperN', { n: paper.n })}</h2>
      <p>{t('paperFacts', { total: paper.total, minutes: paper.structure.minutes, count: paper.questions })}</p>
      {unwritten.length ? <p className="aha-hint">{t('paperUnwritten', { parts: unwritten.map(section => `${section.title || t(`sectionKind_${section.kind}`)} ${t('pointsN', { points: section.points })}`).join(t('listJoin')) })}</p> : null}
      {paper.structure.rules?.calculator === false ? <p className="aha-hint">{t('paperNoCalculator')}</p> : null}
      <div className="aha-modeChoice">
        <button type="button" className="aha-option" disabled={busy} onClick={() => start('screen')}>
          <b>{t('paperModeScreen')}</b><small>{t('paperModeScreenHint')}</small>
        </button>
        <button type="button" className="aha-option" disabled={busy} onClick={() => start('paper')}>
          <b>{t('paperModePaper')}</b><small>{t('paperModePaperHint')}</small>
        </button>
      </div>
      <ErrorLine error={error} />
      <div><button type="button" className="aha-btn" data-kind="ghost" onClick={onPrint}>{t('paperPrintFirst')}</button></div>
    </section>
  </div>
}

// ── sitting the paper ──────────────────────────────────────────────────────

function Sitting({ data, back, onPrint, onHandIn, error: handError }) {
  const { api, t } = useApp()
  const { exam, paper, attempt: saved } = data
  const mode = saved.mode
  const minutes = paper.structure.minutes
  const [answers, setAnswers] = useState(saved.answers ?? {})
  const [running, setRunning] = useState(false)
  const [, setTick] = useState(0)
  const [timeUp, setTimeUp] = useState(Boolean(saved.timeUp))
  const [timeUpOpen, setTimeUpOpen] = useState(false)
  const [stage, setStage] = useState(mode === 'paper' ? 'writing' : 'answering')
  const [confirming, setConfirming] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [error, setError] = useState(null)
  // On paper the clock goes on while the page is away (it was saved
  // running); on screen it waits, paused.
  const away = mode === 'paper' && saved.clock?.since ? Math.max(0, Date.now() - saved.clock.since) : 0
  const base = useRef((saved.clock?.ms ?? 0) + away)
  const since = useRef(null)
  const pending = useRef(new Set())
  const saveTimer = useRef(null)
  const current = useRef(answers)
  current.current = answers
  const pictures = useMemo(() => new Map((data.pictures ?? []).map(picture => [picture.id, picture])), [data.pictures])

  const elapsed = () => base.current + (since.current ? Date.now() - since.current : 0)

  async function save(extra = {}) {
    clearTimeout(saveTimer.current)
    const ids = [...pending.current]
    pending.current.clear()
    try {
      await api.call('paper/save', { examId: exam.id, paperId: paper.id, clockMs: Math.round(elapsed()), running: mode === 'paper' && Boolean(since.current), answers: Object.fromEntries(ids.map(id => [id, current.current[id] ?? {}])), ...extra })
      setError(null)
    } catch (failure) {
      for (const id of ids) pending.current.add(id)
      setError(failure)
    }
  }

  function run() {
    if (since.current) return
    since.current = Date.now()
    setRunning(true)
  }

  function pause() {
    if (since.current) {
      base.current = elapsed()
      since.current = null
    }
    setRunning(false)
    save()
  }

  // A paper just started runs at once; on screen one taken up again waits,
  // paused, for the learner (leaving the page paused it); on paper it runs
  // on if it was running.
  useEffect(() => { if (saved.fresh || (mode === 'paper' && saved.clock?.since)) run() }, [])
  useEffect(() => {
    if (!running) return undefined
    const tick = setInterval(() => setTick(value => value + 1), 500)
    const keep = setInterval(() => save(), CLOCK_SAVE_MS)
    return () => { clearInterval(tick); clearInterval(keep) }
  }, [running])
  // Leaving the page pauses a paper on screen. One written on paper runs on.
  useEffect(() => {
    const hidden = () => { if (mode === 'screen' && document.visibilityState === 'hidden' && since.current) pause() }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      if (mode === 'screen' && since.current) {
        base.current = elapsed()
        since.current = null
      }
      save()
    }
  }, [])

  const spent = elapsed()
  const clock = clockView(spent, minutes)
  // Time is up: once, a reminder; on screen the answers as they are now
  // are kept for the score within time.
  useEffect(() => {
    if (!clock.up || timeUp) return
    setTimeUp(true)
    setTimeUpOpen(true)
    save(mode === 'screen' ? { timeUp: true } : {})
  }, [clock.up])

  // patch: the change, or a function of the answer as it is now (two
  // clicks before the page redraws both count).
  function answer(id, patch) {
    setAnswers(value => ({ ...value, [id]: { ...value[id], ...(typeof patch === 'function' ? patch(value[id]) : patch) } }))
    pending.current.add(id)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => save(), SAVE_AFTER_MS)
  }

  const sheet = answerSheet(paper, answers)
  const counts = sheetCounts(sheet)
  const jump = id => {
    setSheetOpen(false)
    document.getElementById(`aha-q-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  async function handIn() {
    setConfirming(false)
    if (since.current) {
      base.current = elapsed()
      since.current = null
    }
    setRunning(false)
    await save()
    onHandIn()
  }

  const bar = <header className="aha-paperBar">
    <div className="aha-col" style={{ gap: 0, minWidth: 0 }}>
      <span className="aha-hint aha-ellipsis">{exam.title}</span>
      <b>{t('paperN', { n: paper.n })}{mode === 'paper' ? ` · ${t('paperModePaper')}` : ''}</b>
    </div>
    <span className="aha-clock" data-low={clock.low ? 'true' : undefined} data-up={clock.up ? 'true' : undefined} role="timer" aria-label={clock.up ? t('paperOvertime', { time: clockText(clock.over) }) : t('paperTimeLeft', { time: clock.text })}>
      {clock.up ? t('paperOvertime', { time: clockText(clock.over) }) : clock.text}
    </span>
    <div className="aha-row" style={{ gap: 6 }}>
      {stage === 'entering'
        ? <button type="button" className="aha-btn" data-size="sm" onClick={() => { setStage('writing'); run() }}>{t('paperBackToWriting')}</button>
        : running ? <button type="button" className="aha-btn" data-size="sm" onClick={pause}>{t('paperPause')}</button> : <button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={run}>{spent ? t('paperResume') : t('paperBegin')}</button>}
      {mode === 'screen' ? <button type="button" className="aha-btn aha-sheetToggle" data-size="sm" onClick={() => setSheetOpen(value => !value)}>{t('answerSheet')} {counts.answered}/{sheet.length}</button> : null}
      {mode === 'screen' || stage === 'entering' ? <button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={() => setConfirming(true)}>{t('paperHandIn')}</button> : null}
    </div>
  </header>

  let body
  if (mode === 'paper' && stage === 'writing') {
    body = <section className="aha-card aha-paperWriting">
      <p>{t('paperWritingNow')}</p>
      <div className="aha-row">
        <button type="button" className="aha-btn" onClick={onPrint}>{t('paperPrint')}</button>
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => { pause(); setStage('entering') }}>{t('paperEnterAnswers')}</button>
      </div>
      <p className="aha-hint">{t('paperWritingHint')}</p>
    </section>
  } else if (mode === 'screen' && !running) {
    body = <section className="aha-card aha-paperPaused">
      <b>{spent ? t('paperPaused') : t('paperReady', { minutes })}</b>
      <p className="aha-hint">{t('paperPausedHint')}</p>
      <div><button type="button" className="aha-btn" data-kind="primary" onClick={run}>{spent ? t('paperResume') : t('paperBegin')}</button></div>
    </section>
  } else {
    const compact = mode === 'paper'
    body = <div className="aha-paperBody">
      <main className="aha-paperMain">
        {compact ? <p className="aha-hint">{t('paperEnterHint')}</p> : null}
        <PaperSections paper={paper} render={(item, group) => <QuestionInput key={item.id} item={item} group={group} compact={compact} answer={answers[item.id]} pictures={pictures} onChange={patch => answer(item.id, patch)} />} compact={compact} />
      </main>
      {mode === 'screen' ? <aside className="aha-answerSheet" data-open={sheetOpen ? 'true' : undefined} aria-label={t('answerSheet')}>
        <b>{t('answerSheet')}</b>
        <span className="aha-hint">{t('sheetCounts', counts)}</span>
        <div className="aha-sheetGrid">{sheet.map(entry => <button key={entry.id} type="button" className="aha-sheetCell" data-answered={entry.answered ? 'true' : undefined} data-flagged={entry.flagged ? 'true' : undefined} onClick={() => jump(entry.id)}>{entry.number}</button>)}</div>
      </aside> : null}
    </div>
  }

  return <div className="aha-page aha-paperPage">
    {back}
    {bar}
    <ErrorLine error={error ?? handError} />
    {body}
    {timeUpOpen ? <Modal title={t('paperTimeUp')} onClose={() => setTimeUpOpen(false)} footer={<>
      <button type="button" className="aha-btn" onClick={() => setTimeUpOpen(false)}>{t('paperKeepWriting')}</button>
      {mode === 'screen' ? <button type="button" className="aha-btn" data-kind="primary" onClick={() => { setTimeUpOpen(false); setConfirming(true) }}>{t('paperHandIn')}</button> : null}
    </>}>
      <p>{mode === 'screen' ? t('paperTimeUpScreen') : t('paperTimeUpPaper')}</p>
    </Modal> : null}
    {confirming ? <Confirm text={t('paperHandInConfirm')} detail={[counts.empty ? t('paperHandInEmpty', { count: counts.empty }) : '', counts.flagged ? t('paperHandInFlagged', { count: counts.flagged }) : ''].filter(Boolean).join(' ') || t('paperHandInAll')} onConfirm={handIn} onCancel={() => setConfirming(false)} /> : null}
  </div>
}

// The paper's sections in order, each question drawn by render(item,
// group); a question on a passage after its passage.
function PaperSections({ paper, render, compact = false, printed = false }) {
  const { t, language } = useApp()
  return paper.sections.map((section, index) => {
    const heading = `${sectionMark(index, paper.language ?? language)}${section.title || t(`sectionKind_${section.kind}`)}`
    if (section.unwritten) return printed ? null : <section key={section.id} className="aha-paperSection" data-unwritten="true">
      <h3>{heading}</h3>
      <p className="aha-hint">{t('sectionUnwritten', { points: section.points })}</p>
    </section>
    const points = sectionPoints(section)
    const note = points.each !== null ? t('sectionNoteEach', { count: points.count, each: points.each, total: points.total }) : t('sectionNoteTotal', { count: points.count, total: points.total })
    return <section key={section.id} className="aha-paperSection">
      <h3>{heading}<small>{note}</small></h3>
      {section.note && !compact ? <p className="aha-hint">{section.note}</p> : null}
      {section.entries.map(entry => (entry.kind === 'group'
        ? <div key={entry.id} className="aha-passage">
          {compact ? <span className="aha-hint">{t('passageQuestions', { range: groupRange(entry) })}</span> : <>
            <span className="aha-hint">{t('passageRead', { range: groupRange(entry) })}</span>
            <div className="aha-passageText"><RichText text={entry.stem} /></div>
            {entry.svg ? <ItemFigure svg={entry.svg} /> : entry.plot ? <ItemFigure plot={entry.plot} /> : null}
            {entry.bank ? <OptionBank options={entry.parts[0].options} /> : null}
          </>}
          {entry.parts.map(part => render(part, entry))}
        </div>
        : render(entry, null)))}
    </section>
  })
}

// The options the gaps of a passage share, shown once under it.
function OptionBank({ options }) {
  return <ol className="aha-optionBank">{options.map(option => <li key={option.id}><b>{option.id.toUpperCase()}.</b><RichText text={option.text} compact /></li>)}</ol>
}

// One question to answer: its options, a box, or a written answer with up
// to QUESTION_PICTURES photos; a flag to come back to it. compact: the
// answer sheet of a paper written on paper (numbers and answers only). A
// gap whose passage shows the options it shares takes letters only.
function QuestionInput({ item, group, compact, answer, pictures, onChange }) {
  const { t } = useApp()
  const open = isOpenItem(item)
  const letters = compact || group?.bank === true
  const response = answer?.response ?? (item.kind === 'multi' ? [] : '')
  const uploads = usePictureUploads(open ? (answer?.pictures ?? []).map(id => pictures.get(id) ?? { id, name: '' }) : [], { answer: true })
  const ready = uploads.ready.map(picture => picture.id).join(',')
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    onChange({ pictures: uploads.ready.map(picture => picture.id) })
  }, [ready])
  const picker = useRef(null)
  const camera = useRef(null)
  const drop = useFileDrop(({ files }) => { if (open) uploads.add(files.filter(file => isPictureFile(file))) })
  const pick = event => {
    uploads.add([...event.currentTarget.files].filter(file => isPictureFile(file)))
    event.currentTarget.value = ''
  }
  const choose = id => onChange(current => {
    const now = current?.response ?? (item.kind === 'multi' ? [] : null)
    if (item.kind !== 'multi') return { response: now === id ? null : id }
    return { response: now.includes(id) ? now.filter(value => value !== id) : [...now, id].sort() }
  })
  const [typing, setTyping] = useState(!compact || Boolean(answer?.response))

  return <div id={`aha-q-${item.id}`} className="aha-paperQuestion" data-compact={compact ? 'true' : undefined} {...(open ? drop.box : {})}>
    <div className="aha-row aha-questionHead">
      <b className="aha-questionNumber">{item.number}.</b>
      {!compact ? <span className="aha-questionPrompt"><RichText text={item.prompt} compact /></span> : <span className="aha-hint">{t(`questionKind_${item.kind}`)}</span>}
      <span className="aha-tag">{t('pointsN', { points: item.points })}</span>
      <button type="button" className="aha-btn aha-flag" data-kind="ghost" data-size="sm" data-active={answer?.flagged ? 'true' : undefined} aria-pressed={answer?.flagged === true} title={t('paperFlagHint')} onClick={() => onChange({ flagged: !answer?.flagged })}>⚑</button>
    </div>
    {!compact && (item.svg || item.plot) ? <ItemFigure svg={item.svg} plot={item.plot} /> : null}
    {item.kind === 'multi' && !compact ? <span className="aha-hint">{t('pickSeveral')}</span> : null}
    {item.kind === 'choice' || item.kind === 'multi' ? <div className={letters ? 'aha-row aha-letterRow' : 'aha-col aha-options'} style={{ gap: 6 }} data-grid={!letters && item.options.every(option => option.text.length <= 22)}>
      {item.options.map(option => {
        const picked = item.kind === 'multi' ? response.includes(option.id) : response === option.id
        return <button key={option.id} type="button" className={letters ? 'aha-letter' : 'aha-option'} data-active={picked} aria-pressed={picked} title={letters && !compact ? option.text : undefined} onClick={() => choose(option.id)}>
          {letters ? option.id.toUpperCase() : <span className="aha-row" style={{ gap: 8, flexWrap: 'nowrap' }}><b>{option.id.toUpperCase()}.</b><RichText text={option.text} compact /></span>}
        </button>
      })}
    </div> : null}
    {item.kind === 'blank' || item.kind === 'number' ? <div className="aha-row">
      <input className="aha-input" style={{ maxWidth: 360 }} value={response ?? ''} placeholder={t('yourAnswer')} aria-label={t('yourAnswer')} inputMode={item.kind === 'number' ? 'decimal' : undefined} onChange={event => onChange({ response: event.currentTarget.value })} />
      {item.unit ? <span className="aha-hint">{item.unit}</span> : null}
    </div> : null}
    {open ? <div className="aha-col aha-answerBox" style={{ gap: 6 }}>
      {typing ? <textarea className={item.kind === 'work' ? 'aha-textarea aha-work' : 'aha-textarea'} rows={item.kind === 'work' && !compact ? 6 : 3} value={response ?? ''} aria-label={t('yourAnswer')}
        placeholder={t(compact ? 'answerSupplement' : item.kind === 'work' ? 'workPlaceholder' : 'yourAnswer')} onPaste={drop.paste} onChange={event => onChange({ response: event.currentTarget.value })} /> : null}
      <PictureChips uploads={uploads} answer />
      <div className="aha-row aha-answerTools">
        <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={pick} />
        <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={pick} />
        <button type="button" className="aha-btn" data-size="sm" disabled={uploads.ready.length >= QUESTION_PICTURES} onClick={() => picker.current?.click()}><Icon name="upload" size={15} />{t('attachAnswer')}</button>
        <button type="button" className="aha-btn aha-camera" data-size="sm" disabled={uploads.ready.length >= QUESTION_PICTURES} onClick={() => camera.current?.click()}>{t('takeAnswerPhoto')}</button>
        {!typing ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setTyping(true)}>{t('paperAlsoType')}</button> : null}
      </div>
      {item.kind === 'work' && /\$[^$\n]+\$/u.test(response ?? '') ? <div className="aha-workPreview" aria-label={t('workPreview')}>
        {String(response).split('\n').filter(line => line.trim()).map((line, index) => <RichText key={index} text={line} compact />)}
      </div> : null}
      {drop.box['data-over'] ? <div className="aha-dropCover" aria-hidden="true">{t('dropToAttach')}</div> : null}
    </div> : null}
  </div>
}

// ── the report ─────────────────────────────────────────────────────────────

function Report({ data, back, onPrint, onChanged }) {
  const { t, navigate } = useApp()
  const { exam, course, paper, attempt } = data
  const report = reportView(paper, attempt)
  const left = daysLeft(exam.day, toDay(new Date()))
  // What needs a look: not fully right, not sure, or not marked yet.
  const attention = [...report.missed, ...report.unsure, ...report.pending]
  const [filter, setFilter] = useState(report.missed.length || report.unsure.length ? 'missed' : 'all')
  const [explaining, setExplaining] = useState(null)
  const explained = useRef(new Map())
  const pictures = useMemo(() => new Map((data.pictures ?? []).map(picture => [picture.id, picture])), [data.pictures])
  const questions = paperQuestions(paper)
  const shown = questions.filter(({ item }) => filter === 'all' || attention.includes(item.id))
  const source = item => ({ kind: 'paper', examId: exam.id, paperId: paper.id, itemId: item.id, ...(course ? { courseId: course.id } : {}) })
  const request = found => {
    const grade = attempt.grades[found.item.id]
    const given = attempt.answers?.[found.item.id] ?? {}
    return {
      source: source(found.item),
      response: given.response ?? '',
      ...(given.pictures?.length ? { pictureIds: given.pictures } : {}),
      shown: { score: grade.max ? grade.points / grade.max : 0, correct: grade.correct, partial: grade.partial, feedback: grade.feedback ?? '', wrongStep: grade.wrongStep ?? '', fix: grade.fix ?? '', ...(grade.unsure ? { unscored: true, doubt: grade.unsure } : {}) },
      sig: itemSig(askedItem(found)),
    }
  }
  const explainingNow = explaining ? findPaperItem(paper, explaining) : null
  const drill = topic => (course ? topicToPractise(paper, attempt, topic.id) : null)

  return <div className="aha-page aha-reportPage" style={{ maxWidth: 860 }}>
    <div className="aha-spread">{back}<button type="button" className="aha-btn" data-kind="ghost" onClick={onPrint}>{t('paperPrintKey')}</button></div>
    <section className="aha-card aha-reportHead">
      <span className="aha-hint">{exam.title} · {t('paperN', { n: paper.n })}</span>
      <div className="aha-score"><b>{report.points}</b><span>/ {report.max}</span></div>
      {report.fullTotal > report.max ? <p className="aha-hint">{t('reportUnwritten', { full: report.fullTotal, parts: report.unwritten.map(part => `${part.title || t(`sectionKind_${part.kind}`)} ${t('pointsN', { points: part.points })}`).join(t('listJoin')) })}</p> : null}
      {report.withinTime !== null ? <p><b>{t('reportWithinTime', { points: report.withinTime })}</b></p> : null}
      <p className="aha-hint">{t('reportTime', { used: clockText(report.usedMs), minutes: paper.structure.minutes })}{report.overMs ? ` · ${t('reportOver', { over: clockText(report.overMs) })}` : ''}{report.mode === 'paper' && report.overMs ? ` · ${t('reportPaperOver')}` : ''}</p>
    </section>
    <section className="aha-card">
      <b>{t('reportSections')}</b>
      {report.sections.map(section => <div key={section.id} className="aha-reportBar">
        <span>{section.title || t(`sectionKind_${section.kind}`)}</span>
        <span className="aha-barTrack"><span className="aha-barFill" style={{ width: `${Math.round(section.rate * 100)}%` }} /></span>
        <span className="aha-hint">{section.points}/{section.max}</span>
      </div>)}
    </section>
    <section className="aha-card">
      <b>{report.topics.length ? t('reportTopics') : t('reportNoLoss')}</b>
      {report.topics.map(topic => <div key={topic.id} className="aha-spread">
        <span>{topic.name} <span className="aha-hint">{t('reportLost', { lost: topic.lost, max: topic.max })}</span></span>
        {drill(topic) ? <button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('practice', { courseId: course.id, conceptId: drill(topic) })}>{t('drillThis')}</button> : null}
      </div>)}
      <p className="aha-hint">{left === null || left < 0 ? '' : left === 0 ? t('reportExamToday') : t('reportDaysLeft', { count: left })}{report.missed.length ? ` ${t('reportMistakesNext')}` : ''}</p>
      <div className="aha-row">
        {course ? <button type="button" className="aha-btn" onClick={() => navigate('course', { courseId: course.id, tab: 'practice' })}>{t('examMistakesInCourse', { course: course.title })}</button> : null}
        <button type="button" className="aha-btn" onClick={() => navigate('exam', { examId: exam.id })}>{t('backToExam')}</button>
      </div>
    </section>
    {report.pending.length ? <section className="aha-card" data-warn="true">
      <b>{t('reportPending', { count: report.pending.length })}</b>
      {report.pending.map(id => <Regrade key={id} data={data} itemId={id} pictures={pictures} onDone={onChanged} />)}
    </section> : null}
    {report.unsure.length ? <section className="aha-card" data-warn="true"><p>{t('reportUnsureCount', { count: report.unsure.length })}</p></section> : null}
    <div className="aha-tabs">
      <button type="button" className="aha-tab" data-active={filter === 'missed'} onClick={() => setFilter('missed')}>{t('reportMissed', { count: attention.length })}</button>
      <button type="button" className="aha-tab" data-active={filter === 'all'} onClick={() => setFilter('all')}>{t('reportAll', { count: questions.length })}</button>
    </div>
    {shown.map(found => <ReviewQuestion key={found.item.id} found={found} grade={attempt.grades[found.item.id]} given={attempt.answers?.[found.item.id] ?? {}} pictures={pictures}
      request={() => request(found)} evidenceId={attempt.grades[found.item.id]?.evidenceId} asks={{ from: 'paper', title: exam.title, ...(course ? { scope: { courseId: course.id } } : {}) }} onExplain={() => setExplaining(found.item.id)} onChanged={onChanged} />)}
    {explainingNow ? <ExplainLayer key={explaining} request={request(explainingNow)} about={aboutPaper(explainingNow, attempt.grades[explaining], attempt.answers?.[explaining])} record={course ? { courseId: course.id, lessonId: null, conceptIds: explainingNow.item.conceptIds ?? [] } : null}
      title={`${explainingNow.item.number}. ${explainingNow.item.prompt.slice(0, 70)}`} language={paper.language}
      explained={explained.current.get(explaining) ?? null} onStarted={value => explained.current.set(explaining, value)} onClose={() => setExplaining(null)} /> : null}
  </div>
}

// A question of the paper in words, with the passage it is on, for a method to
// be tried on it.
function aboutPaper({ item, group }, grade, given) {
  const words = questionWords(item, { given: given?.response ?? undefined, told: grade?.feedback })
  return group?.stem ? { ...words, question: `${group.stem}\n\n${words.question}` } : words
}

// A marked question: the answer given and its points, the key (and for an
// open answer each scoring point and what it earned), the teacher's note,
// and 「讲这题」 and 「这题有问题？」.
function ReviewQuestion({ found, grade, given, pictures, request, evidenceId, asks, onExplain, onChanged }) {
  const { api, t } = useApp()
  const { item, group } = found
  const open = isOpenItem(item)
  const [doubt, setDoubt] = useState(null)
  const [check, setCheck] = useState(null)
  // The learner's methods its explanation or the note goes by.
  const methods = useMethods(asks.scope)
  const named = useMemo(() => namedMethods([itemWords(item), grade?.feedback, grade?.why].filter(Boolean).join('\n'), methods), [item, grade, methods])
  const card = useContext(MethodsContext)
  const about = () => aboutPaper(found, grade, given)
  const state = grade?.unreadable || grade?.failed || grade?.unsure ? 'pending' : grade?.correct ? 'right' : grade?.partial ? 'partial' : 'wrong'
  async function challenge() {
    const note = doubt ?? ''
    setDoubt(null)
    setCheck({ status: 'checking' })
    try {
      const value = await api.run('item/challenge', { ...request(), ...(evidenceId ? { evidenceId } : {}), note })
      setCheck({ status: 'done', verdict: verdictOf(value, { unscored: Boolean(grade?.unsure) }), summary: value?.summary ?? '', explanation: value?.explanation ?? '' })
      if (value?.paper || value?.item) onChanged()
    } catch (failure) {
      setCheck({ status: 'failed', error: failure })
    }
  }
  const picturesOf = ids => (ids ?? []).map(id => ({ id, seen: grade?.pictures?.find(ref => ref.id === id)?.seen ?? pictures.get(id)?.sight ?? null }))
  return <Askable as="article" {...asks} className="aha-card aha-reviewQuestion" data-state={state}>
    <div className="aha-spread">
      <b>{item.number}.</b>
      <span className="aha-row" style={{ gap: 6 }}>
        {grade?.unsure ? <span className="aha-tag aha-pointsTag" data-state="pending">{t('reportUnsure')}</span> : null}
        <span className="aha-tag aha-pointsTag" data-state={state}>{grade?.unreadable ? t('reportUnreadable') : grade?.failed ? t('reportFailed') : t('reportPoints', { points: grade?.points ?? 0, max: item.points })}</span>
      </span>
    </div>
    {group ? <details className="aha-passageFold"><summary className="aha-hint">{t('passageShow', { range: groupRange(group) })}</summary><RichText text={group.stem} /></details> : null}
    {item.fixed ? <span className="aha-itemFixed">✎ {t('fixed')}</span> : null}
    <RichText text={item.prompt} compact className="aha-itemPrompt" />
    {item.svg || item.plot ? <ItemFigure svg={item.svg} plot={item.plot} /> : null}
    <div className="aha-reviewAnswer">
      <span className="aha-hint">{t('reportYourAnswer')}</span>
      {open
        ? <>{given.response ? <RichText text={given.response} compact /> : null}{given.pictures?.length ? <TurnPictures answer pictures={picturesOf(given.pictures)} /> : null}{!given.response && !given.pictures?.length ? <span>{t('reportBlank')}</span> : null}</>
        : <RichText text={spelledAnswer(item, given.response, true) || t('reportBlank')} compact />}
    </div>
    <div className="aha-reviewAnswer">
      <span className="aha-hint">{open ? t('reportModelAnswer') : t('reportKey')}</span>
      {open ? <RichText text={item.answer} compact /> : <RichText text={spelledAnswer(item)} compact />}
    </div>
    {open && item.scoring?.length ? <ol className="aha-scoring">{item.scoring.map((row, index) => <li key={index}>
      <RichText text={row.text || t('scoringWhole')} compact />
      <span className="aha-hint">{grade?.awarded ? `${grade.awarded[index] ?? 0}/${row.points}` : t('pointsN', { points: row.points })}</span>
    </li>)}</ol> : null}
    {grade?.unsure ? <div className="aha-feedback aha-askBack"><b>{t('reportUnsure')}</b><RichText text={grade.unsure} compact /><span className="aha-hint">{t('reportUnsureHint', { points: grade.points })}</span></div> : null}
    {grade?.feedback ? <div className="aha-feedback" data-ok={grade.unsure ? undefined : grade.correct ? 'true' : 'false'}><RichText text={grade.feedback} compact /></div> : null}
    {grade?.wrongStep ? <div className="aha-col" style={{ gap: 2 }}>
      <span className="aha-hint">{t('wrongStep')}</span><RichText text={grade.wrongStep} compact />
      {grade.why ? <RichText text={grade.why} compact className="aha-hint" /> : null}
      {grade.fix ? <><span className="aha-hint">{t('fixedStep')}</span><RichText text={grade.fix} compact /></> : null}
    </div> : null}
    {item.explanation ? <details><summary className="aha-hint">{t('reportExplanation')}</summary><RichText text={item.explanation} compact /></details> : null}
    {named.length ? <div className="aha-methodTags"><MethodTags methods={named} scope={asks.scope} about={about} /></div> : null}
    {check?.status === 'checking' ? <Spinner label={t('itemChecking')} /> : null}
    {check?.status === 'done' ? <div className="aha-itemCheck"><b>{t(ITEM_VERDICT_KEYS[check.verdict] ?? 'itemCheck_right')}</b>{check.summary ? <RichText text={check.summary} compact /> : null}{check.explanation ? <RichText text={check.explanation} compact className="aha-hint" /> : null}</div> : null}
    {check?.status === 'failed' ? <p className="aha-error">{errorText(t, check.error)}</p> : null}
    {doubt !== null ? <div className="aha-col" style={{ gap: 6 }}>
      <textarea className="aha-textarea" rows={2} value={doubt} placeholder={t(grade?.unsure ? 'unsureCheckPlaceholder' : 'itemChallengePlaceholder')} onChange={event => setDoubt(event.currentTarget.value)} />
      <div className="aha-row"><button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={challenge}>{t('challengeSend')}</button><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setDoubt(null)}>{t('cancel')}</button></div>
    </div> : null}
    <div className="aha-row">
      <button type="button" className="aha-btn" data-size="sm" data-kind={state === 'right' ? 'ghost' : undefined} onClick={onExplain}>{t('explainThis')}</button>
      {doubt === null && check?.status !== 'checking' && !grade?.unreadable && !grade?.failed ? <button type="button" className="aha-btn" data-size="sm" data-kind={grade?.unsure ? 'primary' : 'ghost'} onClick={() => setDoubt('')}>🧐 {t(grade?.unsure ? 'unsureCheck' : 'itemChallenge')}</button> : null}
      {card && methods.some(method => method.on) ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" title={t('methodImproveHint')} onClick={() => card.open({ id: named.find(method => method.on)?.id ?? null, scope: asks.scope, about, view: 'try' })}>📐 {t('methodImprove')}</button> : null}
    </div>
  </Askable>
}

// A question still to be marked: photos too blurry to read (a clearer
// photo marks it again), or a marking that failed (try again).
function Regrade({ data, itemId, pictures, onDone }) {
  const { api, t } = useApp()
  const { exam, paper, attempt } = data
  const found = findPaperItem(paper, itemId)
  const grade = attempt.grades[itemId]
  const uploads = usePictureUploads([], { answer: true })
  const picker = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function regrade() {
    setError(null)
    setBusy(true)
    try {
      await api.run('paper/regrade', { examId: exam.id, paperId: paper.id, itemId, ...(uploads.ready.length ? { pictureIds: uploads.ready.map(picture => picture.id) } : {}) })
      onDone()
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }
  return <div className="aha-col aha-regrade" style={{ gap: 6 }}>
    <span><b>{found.item.number}.</b> {grade.unreadable ? t('reportUnreadableHint') : t('reportFailedHint')}</span>
    {grade.unreadable ? <>
      <PictureChips uploads={uploads} answer disabled={busy} />
      <div className="aha-row">
        <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={event => { uploads.add([...event.currentTarget.files]); event.currentTarget.value = '' }} />
        <button type="button" className="aha-btn" data-size="sm" disabled={busy} onClick={() => picker.current?.click()}><Icon name="upload" size={15} />{t('reportRetake')}</button>
      </div>
    </> : null}
    <ErrorLine error={error} />
    <div><button type="button" className="aha-btn" data-size="sm" data-kind="primary" disabled={busy || uploads.busy || (grade.unreadable && !uploads.ready.length)} onClick={regrade}>{busy ? <span className="aha-spinner" /> : null}{t('reportRegrade')}</button></div>
  </div>
}

// ── printouts ──────────────────────────────────────────────────────────────

// The paper as handed out (a header with the name and score boxes, each
// open question with room to write), or its answers and marking scheme.
function PrintView({ data, kind, onKind, onBack }) {
  const { t } = useApp()
  const { exam, paper } = data
  const unwritten = paper.sections.filter(section => section.unwritten)
  return <div className="aha-page" style={{ maxWidth: 860 }}>
    <div className="aha-spread aha-noprint">
      <button type="button" className="aha-btn" data-kind="ghost" onClick={onBack}>← {t('back')}</button>
      <div className="aha-row">
        <div className="aha-tabs" style={{ margin: 0 }}>
          <button type="button" className="aha-tab" data-active={kind === 'paper'} onClick={() => onKind('paper')}>{t('printPaper')}</button>
          <button type="button" className="aha-tab" data-active={kind === 'key'} onClick={() => onKind('key')}>{t('printKey')}</button>
        </div>
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => window.print()}>{t('print')}</button>
      </div>
    </div>
    <p className="aha-hint aha-noprint">{t('printHint')}</p>
    <article className="aha-printable aha-printPaper">
      <header className="aha-printHeader">
        <h2>{exam.title}</h2>
        <p>{kind === 'paper' ? t('printPaperSub', { n: paper.n }) : t('printKeySub', { n: paper.n })}</p>
        {kind === 'paper' ? <>
          <p>{t('printFacts', { total: paper.total, minutes: paper.structure.minutes })}{unwritten.length ? ` ${t('printUnwritten', { parts: unwritten.map(section => section.title || t(`sectionKind_${section.kind}`)).join(t('listJoin')) })}` : ''}</p>
          <div className="aha-printBoxes"><span>{t('printName')}</span><span>{t('printScore')}</span></div>
        </> : null}
      </header>
      <PaperSections paper={paper} printed compact={kind === 'key'} render={(item, group) => (kind === 'paper' ? <PrintedQuestion key={item.id} item={item} group={group} /> : <KeyLine key={item.id} item={item} group={group} />)} />
    </article>
  </div>
}

function PrintedQuestion({ item, group }) {
  const { t } = useApp()
  if (group?.bank) return <div className="aha-printQuestion aha-printGap"><b>{item.number}.</b><span className="aha-printBlank" /><span className="aha-printPoints">{t('pointsParen', { points: item.points })}</span></div>
  const short = item.options?.every(option => option.text.length <= 14)
  return <div className="aha-printQuestion">
    <div className="aha-row aha-questionHead" style={{ flexWrap: 'nowrap' }}><b>{item.number}.</b><span className="aha-questionPrompt"><RichText text={item.prompt} compact /></span><span className="aha-printPoints">{t('pointsParen', { points: item.points })}</span></div>
    {item.svg || item.plot ? <ItemFigure svg={item.svg} plot={item.plot} /> : null}
    {item.options ? <div className="aha-printOptions" data-short={short ? 'true' : undefined}>{item.options.map(option => <span key={option.id} className="aha-printOption"><b>{option.id.toUpperCase()}.</b><RichText text={option.text} compact /></span>)}</div> : null}
    {item.kind === 'blank' || item.kind === 'number' ? <div className="aha-printBlank">{t('printAnswerLine')}</div> : null}
    {isOpenItem(item) ? <div className="aha-printLines" style={{ height: `${answerLines(item) * 9}mm` }} aria-hidden="true" /> : null}
  </div>
}

function KeyLine({ item }) {
  const { t } = useApp()
  const open = isOpenItem(item)
  return <div className="aha-printQuestion aha-keyLine">
    <div className="aha-row" style={{ gap: 8, flexWrap: 'nowrap', alignItems: 'baseline' }}><b>{item.number}.</b>{open ? <span className="aha-hint">{t('pointsParen', { points: item.points })}</span> : <RichText text={spelledAnswer(item)} compact />}</div>
    {open ? <>
      <RichText text={item.answer} compact />
      {item.scoring?.length ? <ol className="aha-scoring">{item.scoring.map((row, index) => <li key={index}><RichText text={row.text || t('scoringWhole')} compact /><span>{t('pointsN', { points: row.points })}</span></li>)}</ol> : null}
    </> : null}
    {item.explanation ? <div className="aha-keyNote"><RichText text={item.explanation} compact /></div> : null}
  </div>
}
