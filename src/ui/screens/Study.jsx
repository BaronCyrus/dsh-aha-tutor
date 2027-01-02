import { useEffect, useMemo, useRef, useState } from 'react'

import { Empty, ErrorLine, errorText, JobProgress, MasteryNeeds, pageWords, Spinner } from '../components.jsx'
import { PageLink, PageScope } from '../page-links.jsx'
import { ApiError } from '../api.js'
import { AnkiButton } from '../AnkiExport.jsx'
import { Askable, useAsk } from '../ask-about.jsx'
import { useApp, useJob, useLoad } from '../hooks.js'
import { AfterWarmUp } from '../BeforeLesson.jsx'
import { ExplainLayer } from '../ExplainLayer.jsx'
import { checkDone, checkNotice, explainRequest, givenAnswer, isAnswered, itemSource, lastSlip, regradedResult, regradeResults, shownGrade, takenBackResults, verdictOf } from '../item-check.js'
import { ItemCard, SlipLine } from '../ItemCard.jsx'
import { RichText } from '../markdown.jsx'
import { paperScope } from '../PaperParts.jsx'
import { PaperSummary } from '../PaperSummary.jsx'
import { TurnPictures } from '../pictures.jsx'
import { TeX } from '../math.jsx'
import { selectingIn } from '../selection.js'
import { questionNumbers } from '../test-paper.js'
import { counted, nextStepFor, sessionStats, STAGE_LABELS } from '../practice.js'
import { conceptIndex, flattenLessons, lessonAfter, nextLesson } from '../../core/course-model.js'
import { questionWords } from '../../core/item-fix.js'
import { masteryStage, stageForPercent } from '../../core/mastery.js'
import { quoteLine } from '../../core/quote.js'
import { itemSig } from '../../core/mistakes.js'
import { toDay } from '../../core/planner.js'
import { dueCards } from '../../core/srs.js'

// ── practice, quizzes and reviews ──────────────────────────────────────────

// mistakes: a round of the course's mistakes that are due again (with
// examId: of the mistakes an exam without a course keeps itself).
// review with examId: what is left of the review round before an exam.
// before: a few questions before that lesson, on what it builds on and the
// learner got wrong lately (backTo: see LessonScreen).
// paperId: questions of a paper to learn from (host/test-papers.js), run being
// 'first' (to find out what there is to learn: nothing of it counts), 'back'
// (after learning) or 'variant' (variants of one of them); questionIds: which
// ones, else the next there are.
// picks: parts of courses picked on the map, to go over ([{ courseId, keys }],
// see core/course-cut.js).
export function PracticeScreen({ courseId, lessonId, unitId, review, mistakes, deckId, conceptId, examId, before, backTo, paperId, run, questionIds, picks }) {
  const { api, t, navigate } = useApp()
  const asker = useAsk()
  const job = useJob()
  const [set, setSet] = useState(null)
  const [error, setError] = useState(null)
  const [index, setIndex] = useState(0)
  const [results, setResults] = useState([])
  const [attempt, setAttempt] = useState(0)
  // The course before this round (for "before → after" and the next step),
  // what each recorded answer did to mastery, and what each concept still
  // needs to be mastered.
  const [context, setContext] = useState(null)
  const [after, setAfter] = useState({})
  const [needs, setNeeds] = useState({})
  const [recommendation, setRecommendation] = useState(null)
  // "Something wrong with this question?": each question's check by its
  // index, the evidence each answer was recorded as (so a check can correct
  // it), and lines at the top for checks that end after the learner went on.
  const [checks, setChecks] = useState({})
  const [notices, setNotices] = useState([])
  const evidence = useRef(new Map())
  // What the learner put into each question, by its index: a question taken
  // back is open again as it was answered.
  const drafts = useRef(new Map())
  const draftOf = at => drafts.current.get(at) ?? drafts.current.set(at, {}).get(at)
  // 「讲这题」: the question whose board is open over the page (its index),
  // and each explanation started this round, shown again when reopened.
  const [explaining, setExplaining] = useState(null)
  const explained = useRef(new Map())
  const round = useRef(0)
  // The next load of a unit quiz or a set on a concept asks for a new set
  // ("New set of questions", 「再来一组」).
  const freshSet = useRef(false)
  const noticeCount = useRef(0)
  // The questions of a paper this sitting has asked so far.
  const sat = useRef([])
  const latest = useRef({ index: 0, results: [] })
  latest.current = { index, results }

  useEffect(() => {
    let live = true
    const load = async () => {
      const fresh = Boolean(unitId || conceptId || paperId) && freshSet.current
      freshSet.current = false
      try {
        if (paperId) {
          const first = await api.call(...(run === 'variant' ? ['testpaper/variants', { paperId, questionId: questionIds?.[0], fresh }] : ['testpaper/round', { paperId, run, ...(questionIds ? { questionIds } : {}), skip: sat.current }]))
          const { round: value, left = 0 } = first.job ? await job.run(null, null, { existing: first.job }) : first
          sat.current = [...sat.current, ...value.items.map(entry => entry.id)]
          if (live) setSet({ title: run === 'variant' ? t('tpVariantTitle', { number: value.number }) : t(run === 'first' ? 'tpDoOnce' : 'tpBackTitle'), hint: value.title, items: value.items, language: value.language, more: left, lacking: value.lacking ?? [] })
          const from = value.items[0]?.context.courseId
          if (from) api.call('course/get', { courseId: from }).then(detail => { if (live) setContext(detail) }).catch(() => undefined)
          return
        }
        if (courseId && !deckId) api.call('course/get', { courseId }).then(detail => { if (live) setContext(detail) }).catch(() => undefined)
        if (examId && mistakes) {
          const session = await api.call('exam/mistake-round', { examId })
          if (live) setSet({ title: `${t('mistakeRound')} · ${session.title}`, items: session.items.map(entry => ({ ...entry.item, context: { source: entry.source, sig: entry.sig, mistake: entry.mistake, examId } })), language: undefined, more: session.more ?? 0 })
          return
        }
        if (before) {
          const session = await api.call('review/session', { courseId, before })
          if (live) setSet({ title: t('warmUpTitle'), hint: session.lesson?.title, items: session.items.map(entry => ({ ...entry.item, context: entry })), language: undefined })
          return
        }
        if (picks) {
          const session = await api.call('review/session', { picks, today: toDay(new Date()) })
          if (live) setSet({ title: t('overReview'), items: session.items.map(entry => ({ ...entry.item, context: entry })), language: undefined, more: session.more ?? 0 })
          return
        }
        if (review || mistakes) {
          const session = await api.call('review/session', { ...(courseId ? { courseId } : {}), ...(mistakes ? { mistakes: true } : examId ? { examId } : {}), today: toDay(new Date()) })
          if (live) setSet({ title: t(mistakes ? 'mistakeRound' : examId ? 'examReviewItem' : 'review'), items: session.items.map(entry => ({ ...entry.item, context: entry })), language: undefined, more: session.more ?? 0 })
          return
        }
        if (deckId) {
          const { item } = await api.call('items/get', { kind: 'decks', id: deckId })
          if (live) setSet({ title: item.title, items: item.items ?? [], language: item.language, missing: item.missing, pages: { kind: 'materials', ids: item.materialIds ?? [] } })
          return
        }
        if (conceptId) {
          const first = await api.call('concept/drill', { courseId, conceptId, ...(fresh ? { fresh: true } : {}) })
          const drill = (first.job ? await job.run(null, null, { existing: first.job }) : first)?.drill
          if (!drill?.items?.length) throw new ApiError('bad-output', 'No practice items came back')
          if (live) setSet({ title: t('drillTitle', { concept: drill.conceptName ?? '' }), items: drill.items, language: drill.language, lessonId: drill.lessonId })
          return
        }
        const endpoint = unitId ? 'unit/quiz' : 'lesson/practice'
        const payload = unitId ? { courseId, unitId, ...(fresh ? { force: true } : {}) } : { courseId, lessonId }
        const first = await api.call(endpoint, payload)
        const value = first.job ? await job.run(null, null, { existing: first.job }) : first
        // A lecture's practice job returns every lesson's set.
        const items = (value.quiz ?? value.sets?.[lessonId] ?? value.practice)?.items ?? []
        if (!items.length && !unitId) throw new ApiError('bad-output', 'No practice items came back')
        const lesson = lessonId ? await api.call('lesson/get', { courseId, lessonId }) : null
        if (live) setSet({ title: lesson?.lesson.title ?? t('unitQuiz'), items, language: lesson?.language })
      } catch (failure) {
        // Retry asks for the new set again.
        if (fresh) freshSet.current = true
        if (live) setError(failure)
      }
    }
    load()
    return () => { live = false }
  }, [courseId, lessonId, unitId, review, mistakes, deckId, conceptId, examId, before, paperId, run, picks, attempt])

  const item = set?.items[index]
  const record = result => {
    if (result.takenBack) {
      // Answered again once it was taken back: practice, kept nowhere.
      setResults(current => current.map(entry => (entry.index === index ? { ...result, index } : entry)))
      return
    }
    setResults(current => [...current, { ...result, index }])
    if (!result.unscored) save(index, item, result)
  }

  // An answer given by mistake: what it changed is put back, and its question
  // is open again.
  async function takeBack(at) {
    const started = round.current
    const asked = set.items[at]
    const evidenceId = await (evidence.current.get(at) ?? null)
    const from = asked.context?.courseId ?? courseId
    // A paper keeps the answers to its questions as well, or alone.
    const printed = ['original', 'variant'].includes(asked.context?.source?.kind) ? { source: asked.context.source } : {}
    const value = !evidenceId ? null : printed.source && !from ? await api.call('testpaper/take-back', { evidenceId, ...printed }) : await api.call('item/take-back', { evidenceId, ...printed, ...(from ? { courseId: from } : { examId: asked.context?.examId }) })
    if (round.current !== started) return
    evidence.current.delete(at)
    // The question stays as a check fixed it; what the check said of the
    // answer goes.
    setChecks(({ [at]: check, ...rest }) => (check?.item ? { ...rest, [at]: { item: check.item } } : rest))
    setResults(current => takenBackResults(current, at))
    if (!value?.mastery) return
    // The summary leaves out the concepts no other answer of the round was to.
    const touched = new Set(latest.current.results.filter(result => result.index !== at && counted(result)).flatMap(result => set.items[result.index]?.conceptIds ?? []))
    const settled = next => current => Object.fromEntries(Object.entries({ ...current, ...next }).filter(([id]) => !(id in next) || touched.has(id)))
    setAfter(settled(value.mastery))
    setNeeds(settled(value.needs))
    setRecommendation(touched.size ? value.recommendation : null)
  }

  // Keep an answer where its question belongs. One the teacher was not sure
  // about is kept once a check has graded it.
  function save(at, item, result) {
    const targetCourse = item?.context?.courseId ?? courseId
    // Before learning, or without a course, the paper takes the answer itself.
    if (!targetCourse && item?.context?.paperId) {
      evidence.current.set(at, api.call('testpaper/answer', { source: item.context.source, run: item.context.run, score: result.score, correct: result.correct === true, hinted: result.hintsUsed > 0, guessed: result.confidence === 'guess', ...(result.skipped ? { skipped: true } : {}) })
        .then(response => response?.evidenceId ?? null)
        .catch(() => null))
      return
    }
    // An exam's own book takes the answer to one of its questions.
    if (!targetCourse && item?.context?.examId) {
      evidence.current.set(at, api.call('exam/mistake-answer', { examId: item.context.examId, source: item.context.source, ...givenAnswer(result), score: result.score, correct: result.correct === true, sig: item.context.sig ?? itemSig(item) })
        .then(response => response?.evidenceId ?? null)
        .catch(() => {
          if (result.pictures?.length) notify(t('err_answer-save-failed'))
          return null
        }))
      return
    }
    if (!targetCourse || deckId) return
    // With the question it answered (sig: which one, for the mistake book),
    // so a later fix of the question grades it again.
    evidence.current.set(at, api.call('lesson/record', {
      courseId: targetCourse,
      lessonId: item?.context?.lessonId ?? lessonId ?? set?.lessonId,
      conceptIds: item?.conceptIds ?? [],
      evidence: { kind: unitId ? 'quiz' : 'practice', score: result.score, correct: result.correct === true, partial: result.partial === true, confidence: result.confidence, hintsUsed: result.hintsUsed, timeMs: result.timeMs, expectedMs: 60_000, errorTag: result.errorTag, itemKind: item?.kind },
      source: itemSource({ courseId, lessonId, unitId, conceptId }, item),
      ...givenAnswer(result),
      sig: itemSig(item),
    }).then(response => {
      moved(response)
      return response?.evidenceId ?? null
    }).catch(() => {
      if (result.pictures?.length) notify(t('err_answer-save-failed'))
      return null
    }))
  }
  const stats = useMemo(() => sessionStats(results), [results])

  // An answer was recorded, or graded again: where its concepts stand now.
  function moved(value) {
    if (value?.mastery) setAfter(current => ({ ...current, ...value.mastery }))
    if (value?.needs) setNeeds(current => ({ ...current, ...value.needs }))
    if (value?.recommendation) setRecommendation(value.recommendation)
  }

  function notify(text, retry) {
    noticeCount.current += 1
    const key = noticeCount.current
    setNotices(current => [...current.slice(-2), { key, text, retry }])
  }
  const dismiss = key => setNotices(current => current.filter(notice => notice.key !== key))

  // What a question of the round is called: a paper's by its own number.
  const numberOf = at => (run === 'variant' ? null : set?.items[at]?.context?.number) ?? at + 1

  // The teacher checks a question the learner doubts, thinking first. The
  // learner may go on meanwhile: what the check finds still counts (the
  // question fixed, the answer graded again, mastery corrected), and a line
  // at the top says what it found.
  async function challenge(at, note) {
    const asked = set?.items[at]
    const answered = latest.current.results.find(result => result.index === at)
    const source = itemSource({ courseId, lessonId, unitId, deckId, conceptId }, asked)
    if (!answered || !source) return
    const started = round.current
    setChecks(current => ({ ...current, [at]: { ...current[at], status: 'checking', note, error: null } }))
    try {
      const evidenceId = await (evidence.current.get(at) ?? null)
      // sig: the question as the learner sees it (fixed by an earlier check of it, or not).
      const value = await api.run('item/challenge', { source, ...givenAnswer(answered), shown: shownGrade(answered), ...(evidenceId ? { evidenceId } : {}), note, sig: itemSig(checks[at]?.item ?? asked) })
      if (round.current !== started) {
        // The round started over meanwhile: its question is the fixed one
        // (unless another round of questions is on the page now).
        if (value?.item) setSet(current => current && { ...current, items: current.items.map((entry, position) => (position === at && itemSig(entry) === itemSig(asked) ? keepContext(value.item, entry) : entry)) })
        return
      }
      setChecks(current => ({ ...current, [at]: checkDone(current[at], value, latest.current.results.find(result => result.index === at)) }))
      if (value?.result) setResults(current => regradeResults(current, at, value.result))
      if (value?.result && answered.unscored && !answered.takenBack) save(at, keepContext(value.item ?? checks[at]?.item ?? asked, asked), regradedResult(answered, value.result))
      moved(value)
      if (latest.current.index !== at) notify(checkNotice(t, { n: numberOf(at), verdict: verdictOf(value, answered), regraded: Boolean(value?.result) && !answered.unscored, earlier: value?.earlier ?? 0 }))
    } catch (failure) {
      if (round.current !== started) return
      setChecks(current => ({ ...current, [at]: { ...current[at], status: 'failed', note, error: failure } }))
      if (latest.current.index !== at) notify(checkNotice(t, { n: numberOf(at), message: errorText(t, failure) }), () => challenge(at, note))
    }
  }

  // Again from the start, with the questions as the checks fixed them.
  function startOver() {
    round.current += 1
    setSet(current => ({ ...current, items: current.items.map((entry, position) => (checks[position]?.item ? keepContext(checks[position].item, entry) : entry)) }))
    setChecks({})
    setNotices([])
    setExplaining(null)
    explained.current = new Map()
    evidence.current = new Map()
    drafts.current = new Map()
    setIndex(0)
    setResults([])
    setRecommendation(null)
  }

  // On to the next question. One of a paper that is passed over before learning
  // is one to learn.
  function goOn() {
    if (run === 'first' && !latest.current.results.some(result => result.index === index)) save(index, item, { score: 0, correct: false, skipped: true })
    setIndex(value => value + 1)
  }

  // The next mistakes that are due, once a round of them is done.
  function nextRound() {
    startOver()
    setSet(null)
    setAfter({})
    setNeeds({})
    setAttempt(value => value + 1)
  }

  // A unit quiz written anew, as long as the unit needs, or a new set on
  // the concept.
  function newSet() {
    startOver()
    setSet(null)
    setAfter({})
    setNeeds({})
    freshSet.current = true
    setAttempt(value => value + 1)
  }

  if (error) return <div className="aha-page"><ErrorLine error={error} /><div><button type="button" className="aha-btn" onClick={() => { setError(null); setAttempt(value => value + 1) }}>{t('retry')}</button></div></div>
  if (!set) {
    const written = (unitId || conceptId) && job.progress?.label === 'writing' ? t('quizWriting', { count: job.progress.done }) : null
    return <div className="aha-page"><JobProgress progress={job.progress} label={t(paperId ? (run === 'variant' ? 'tpVarying' : 'tpWorking') : conceptId ? 'makingDrill' : unitId ? 'makingQuiz' : 'makingPractice')} detail={written} onCancel={job.running ? job.cancel : undefined} /></div>
  }
  const onward = before ? buttons => <AfterWarmUp courseId={courseId} lessonId={before} backTo={backTo} kept={() => Promise.allSettled([...evidence.current.values()])}>{buttons}</AfterWarmUp> : null
  if (!set.items.length && before) return <div className="aha-page" style={{ maxWidth: 760 }}><h2 className="aha-title">{set.title}</h2><div className="aha-card">{onward()}</div></div>
  if (!set.items.length && paperId) return <div className="aha-page"><Empty>{t('tpRoundEmpty')}</Empty><div><button type="button" className="aha-btn" onClick={() => navigate('testpaper', { paperId })}>{t('tpToPaper')}</button></div></div>
  if (!set.items.length && picks) return <div className="aha-page"><Empty>{t('overReviewEmpty')}</Empty><div><button type="button" className="aha-btn" onClick={() => navigate('courses')}>{t('overBack')}</button></div></div>
  if (!set.items.length) return <div className="aha-page"><Empty>{review ? t(examId ? 'examRoundEmpty' : 'nothingToReview') : mistakes ? t('noMistakesDue') : t('empty')}</Empty></div>

  const done = index >= set.items.length
  const place = { courseId, lessonId, unitId, deckId, conceptId }
  // The question as the learner sees it now: fixed by a check, or not.
  const shownItem = at => (checks[at]?.item ? keepContext(checks[at].item, set.items[at]) : set.items[at])
  const slip = lastSlip(results, index)
  const explainingNow = explaining === null ? null : explainRequest(place, shownItem(explaining), results.find(result => result.index === explaining), { lessonId: set.lessonId })
  return <div className="aha-page" style={{ maxWidth: 760 }}>
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 2, minWidth: 0 }}>
        <h2 className="aha-title">{set.title}</h2>
        {set.hint ? <span className="aha-hint">{set.hint}</span> : null}
      </div>
      <span className="aha-row" style={{ gap: 6 }}>
        {!done && stats.streak >= 2 ? <span className="aha-tag aha-streak">{t('streakCount', { count: stats.streak })}</span> : null}
        <span className="aha-tag">{Math.min(index + 1, set.items.length)}/{set.items.length}</span>
      </span>
    </div>
    {index === 0 ? <PartsMissing parts={set.missing} /> : null}
    {index === 0 && run === 'first' ? <p className="aha-hint">{t('tpFirstHint')}</p> : null}
    {index === 0 && set.lacking?.length ? <p className="aha-hint" role="status">{t('tpLacking', { questions: questionNumbers(t, set.lacking) })}</p> : null}
    {notices.map(notice => <div key={notice.key} className="aha-itemNotice" role="status">
      <span className="aha-itemNoticeText">🧐 {notice.text}</span>
      {notice.retry ? <button type="button" className="aha-btn" data-size="sm" onClick={() => { dismiss(notice.key); notice.retry() }}>{t('retry')}</button> : null}
      <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('close')} onClick={() => dismiss(notice.key)}>×</button>
    </div>)}
    {slip && checks[slip.index]?.status !== 'checking' ? <SlipLine key={slip.index} n={numberOf(slip.index)} onTakeBack={async () => { await takeBack(slip.index); setIndex(slip.index) }} /> : null}
    {item?.context?.paperId && run !== 'variant' ? <p className="aha-hint">{t('tpOne', { number: item.context.number })}</p> : item?.context ? <p className="aha-hint">{[item.context.exam ? item.context.exam.title : '', item.context.courseTitle, item.context.conceptName, item.context.mistake ? t('mistakeContext', { count: item.context.mistake.wrong }) : ''].filter(Boolean).join(' · ')}</p> : null}
    {!done ? <>
      {item.context?.mistake?.pictures?.length ? <details key={index} className="aha-previousAnswer">
        <summary>{t('previousAnswerPictures')}</summary>
        <TurnPictures answer pictures={item.context.mistake.pictures} />
      </details> : null}
      <Askable from="question" title={set.title} off={!isAnswered(results, index)} scope={askedFrom(set, item)} className="aha-card"><PageScope scope={set.pages ?? contextPages(item.context)}><ItemCard key={`${index}`} item={item} language={set.language} from={markedFor(place, set, item)} allowPictures onResult={record} onContinue={goOn} continueLabel={index + 1 < set.items.length ? t('continue') : t('confirm')} keyboard={explaining === null && !asker.open}
        onExplain={itemSource(place, item) ? () => setExplaining(index) : undefined}
        onChallenge={itemSource(place, item) ? note => challenge(index, note) : undefined} check={checks[index] ?? null}
        onTakeBack={() => takeBack(index)} takenBack={results.some(result => result.index === index && result.takenBack)} comesBack={!deckId && !(item.context?.paperId && !item.context.courseId)} draft={draftOf(index)} /></PageScope></Askable>
      <p className="aha-hint">{t('keysHint')}</p>
    </> : paperId ? <PaperSummary paperId={paperId} run={run} set={set} results={results} questionIds={questionIds} courseId={set.items[0]?.context.courseId} after={after} needs={needs} context={context}
      kept={() => Promise.allSettled([...evidence.current.values()])} onNextRound={set.more ? nextRound : undefined} onNewSet={newSet} /> : <PracticeSummary set={set} stats={stats} context={context} after={after} needs={needs} recommendation={recommendation} courseId={courseId} lessonId={lessonId} unitId={unitId} conceptId={conceptId}
      onRetry={mistakes || examId || picks ? undefined : startOver} onNewSet={(unitId || conceptId) && !review && !deckId ? newSet : undefined} onNextRound={(mistakes || examId || picks) && set.more ? nextRound : undefined} backTab={mistakes ? 'practice' : undefined} examId={review ? examId : undefined} onward={onward} picked={Boolean(picks)} />}
    {explainingNow ? <ExplainLayer key={`${round.current}:${explaining}`} request={explainingNow.request} about={aboutAnswer(shownItem(explaining), results.find(result => result.index === explaining))} record={explainingNow.record} title={quoteLine(shownItem(explaining).prompt, 80)} language={set.language}
      explained={explained.current.get(explaining) ?? null} onStarted={value => explained.current.set(explaining, value)} onClose={() => setExplaining(null)} /> : null}
  </div>
}

// A question of the round and the answer given to it, in words.
const aboutAnswer = (item, result) => questionWords(item, { given: result?.given, told: result?.feedback })

// Where the pages a question names are: a review's questions come from
// several courses, each with its own books.
function contextPages(context) {
  return context?.courseId ? { kind: 'course', courseId: context.courseId, ...(context.lessonId ? { lessonId: context.lessonId } : {}) } : undefined
}

// What a question belongs to, where the screen does not say: a review's
// comes from its own course, a library quiz's from its materials.
function askedFrom(set, item) {
  if (set.pages?.ids?.length) return { materialIds: set.pages.ids }
  if (item.context?.paperId && !item.context.courseId) return paperScope(item.context.paperId)
  return item.context?.courseId ? { courseId: item.context.courseId, ...(item.context.lessonId ? { lessonId: item.context.lessonId } : {}) } : undefined
}

// The same for whoever marks the answer, who does not know the screen: a
// round of a lesson, a unit or a concept is of its course.
function markedFor({ courseId, lessonId, unitId }, set, item) {
  const lesson = lessonId ?? set.lessonId
  const round = courseId ? { courseId, ...(lesson ? { lessonId: lesson } : {}), ...(unitId ? { unitId } : {}) } : undefined
  return askedFrom(set, item) ?? round
}

// A question a check fixed, with where the round's question came from (a
// review question's course, lesson and place).
function keepContext(item, entry) {
  return entry.context ? { ...item, context: entry.context } : item
}

// The end of a round: stars, accuracy, best streak, how each concept moved
// and what it still needs to be mastered (each one of the course can be
// practised on its own from there), and one next step.
// backTab: the course page's tab to go back to. examId: the exam whose
// review round this was: its next questions, or back to its page. onward: what
// comes next, around the buttons, when it is not for the mastery model to say
// (a warm-up). picked: it was a round on what was picked on the map.
function PracticeSummary({ set, stats, context, after, needs, recommendation, courseId, lessonId, unitId, conceptId, onRetry, onNewSet, onNextRound, backTab, examId, onward, picked }) {
  const { t, navigate } = useApp()
  const course = context?.course
  const progress = context?.progress
  const concepts = useMemo(() => {
    const names = course ? conceptIndex(course) : new Map()
    const ids = [...new Set(set.items.flatMap(item => item.conceptIds ?? []))]
    return ids.filter(id => after[id] !== undefined).map(id => ({
      id,
      inCourse: names.has(id),
      name: names.get(id)?.name ?? set.items.find(item => item.context?.conceptId === id)?.context?.conceptName ?? id,
      before: progress ? masteryStage(progress.concepts?.[id]) : null,
      after: stageForPercent(after[id]),
      percent: after[id],
      needs: needs[id] ?? null,
    }))
  }, [set, course, progress, after, needs])
  const step = useMemo(() => {
    if (!course || examId || onward) return null
    // After a lesson's practice: the lesson after it, and its unit's quiz for
    // a challenge. After a unit quiz: the first lesson after the unit.
    const rows = flattenLessons(course)
    // A set on a concept sits in its concept's lesson; after it comes the
    // learner's next lesson, wherever that is.
    const home = lessonId ?? (conceptId ? set.lessonId : null)
    const lessonRow = home ? rows.find(row => row.lesson.id === home) : null
    const following = conceptId ? null : lessonRow ? lessonAfter(course, home)?.lesson.id : unitId ? rows.find((row, index) => index > rows.findLastIndex(entry => entry.unit.id === unitId))?.lesson.id : null
    return nextStepFor(recommendation, { lessonId: home, unitId: lessonRow?.unit.id ?? null, nextLessonId: following ?? nextLesson(course, progress)?.lesson.id })
  }, [course, progress, recommendation, lessonId, unitId, conceptId, examId, Boolean(onward), set])

  const go = {
    relearn: () => navigate('lesson', { courseId, lessonId: step.lessonId }),
    review: () => navigate('practice', { courseId, review: true }),
    quiz: () => navigate('practice', { courseId, unitId: step.unitId }),
    next: () => navigate('lesson', { courseId, lessonId: step.lessonId }),
    course: () => navigate('course', { courseId, ...(backTab ? { tab: backTab } : {}) }),
  }
  const stepText = step ? t({ relearn: 'nextRelearn', review: 'nextReview', quiz: 'nextQuiz', next: 'nextLessonStep', course: 'nextCourse' }[step.kind]) : ''
  const stepButton = step ? t({ relearn: 'relearnLesson', review: 'reviewCourse', quiz: 'unitQuiz', next: 'nextLesson', course: 'backToCourse' }[step.kind]) : ''

  const buttons = <>
    {step && courseId ? <button type="button" className="aha-btn" data-kind="primary" onClick={go[step.kind]}>{stepButton}</button> : null}
    {onNextRound ? <button type="button" className="aha-btn" data-kind={examId || picked ? 'primary' : undefined} onClick={onNextRound}>{t(examId ? 'examRoundMore' : picked ? 'overReviewMore' : 'mistakeRoundMore', { count: set.more })}</button> : null}
    {picked ? <button type="button" className="aha-btn" data-kind={onNextRound ? undefined : 'primary'} onClick={() => navigate('courses')}>{t('overBack')}</button> : null}
    {examId ? <button type="button" className="aha-btn" data-kind={onNextRound ? undefined : 'primary'} onClick={() => navigate('exam', { examId })}>{t('backToExam')}</button> : null}
    {onRetry ? <button type="button" className="aha-btn" onClick={onRetry}>{t('retry')}</button> : null}
    {onNewSet ? <button type="button" className="aha-btn" onClick={onNewSet}>{t(conceptId ? 'drillAgain' : 'newQuizSet')}</button> : null}
    {courseId && !examId && step?.kind !== 'course' ? <button type="button" className="aha-btn" onClick={go.course}>{t('backToCourse')}</button> : null}
  </>

  return <div className="aha-card aha-summary">
    <div className="aha-stars" role="img" aria-label={t('starsLabel', { count: stats.stars })}>{'★'.repeat(stats.stars)}<span>{'★'.repeat(3 - stats.stars)}</span></div>
    <b>{t('practiceDone', { correct: stats.correct, total: set.items.length })}{stats.unscored ? t('practiceUnscored', { count: stats.unscored }) : ''}</b>
    <div className="aha-row aha-summaryStats">
      <span><b>{Math.round(stats.accuracy * 100)}%</b>{t('accuracy')}</span>
      <span><b>{stats.bestStreak}</b>{t('bestStreak')}</span>
    </div>
    {concepts.length ? <div className="aha-col" style={{ gap: 4 }}>
      <span className="aha-hint">{t('masteryChange')}</span>
      {concepts.map(concept => <div key={concept.id} className="aha-row aha-conceptMove">
        <span style={{ flex: 1, minWidth: 120 }}>{concept.name}<MasteryNeeds needs={concept.needs} /></span>
        {concept.before ? <><span className="aha-level" data-level={concept.before}>{t(STAGE_LABELS[concept.before])}</span><span aria-hidden="true">→</span></> : null}
        <span className="aha-level" data-level={concept.after}>{t(STAGE_LABELS[concept.after])}</span>
        <span className="aha-hint">{concept.percent}%</span>
        {courseId && concept.inCourse && concept.id !== conceptId ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('practice', { courseId, conceptId: concept.id })}>{t('drillThis')}</button> : null}
      </div>)}
    </div> : null}
    {step && courseId ? <p>{stepText}</p> : null}
    {onward ? onward(buttons) : <div className="aha-row">{buttons}</div>}
  </div>
}

// ── flashcards ─────────────────────────────────────────────────────────────

// A unit's deck (unitId), the course's flashcard review (courseId alone: the
// due cards of every unit, and the whole-course deck of earlier versions),
// or a deck from the library (deckId). Cards are known by their deck and id.
export function CardsScreen({ courseId, unitId, deckId }) {
  const { api, t, toast } = useApp()
  const job = useJob()
  const [view, setView] = useState(null)
  const [error, setError] = useState(null)
  const [flipped, setFlipped] = useState(false)
  const [queue, setQueue] = useState(null)
  // The card rated last, while its rating can be taken back ({ card, queue as
  // it was, saved }), and whether that is going on.
  const [last, setLast] = useState(null)
  const [undoing, setUndoing] = useState(false)

  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        let next
        if (deckId) {
          const { item } = await api.call('items/get', { kind: 'decks', id: deckId })
          // A deck of a whole book is learned in rounds of 40.
          next = { title: t('cardsTitle'), file: item.title, cards: item.cards, order: studyOrder(item).slice(0, 40), total: item.cards.length, missing: item.missing, pages: { kind: 'materials', ids: item.materialIds ?? [] } }
        } else if (unitId) {
          const first = await api.call('unit/cards', { courseId, unitId })
          const { deck, unit } = first.job ? await job.run(null, null, { existing: first.job }) : first
          next = { title: `${t('unitN', { n: unit.n })} · ${unit.title}`, file: `${t('unitN', { n: unit.n })} ${unit.title}`, kicker: t('unitCards'), cards: deck.cards.map(card => ({ ...card, unitId })), order: studyOrder({ ...deck, unitId }), total: deck.cards.length }
        } else {
          const { cards } = await api.call('course/card-session', { courseId })
          next = { title: t('cardReview'), cards, order: cards.map(cardKey) }
        }
        if (!live) return
        setView({ ...next, cards: next.cards.map(card => ({ ...card, key: cardKey(card) })) })
        setQueue(next.order)
      } catch (failure) {
        if (live) setError(failure)
      }
    }
    load()
    return () => { live = false }
  }, [courseId, unitId, deckId])

  const current = useMemo(() => view?.cards.find(card => card.key === queue?.[0]), [view, queue])
  const keptAt = card => (deckId ? { id: deckId, cardId: card.id } : { courseId, ...(card.unitId ? { unitId: card.unitId } : {}), cardId: card.id })
  function grade(value) {
    if (!current) return
    setFlipped(false)
    setQueue(value === 'again' ? [...queue.slice(1), current.key] : queue.slice(1))
    // One that is not saved is put right by the next review.
    const saved = api.call(deckId ? 'items/card-review' : 'course/card-review', { ...keptAt(current), grade: value }).then(() => true, () => false)
    setLast({ card: current, queue, saved })
  }

  // A rating given by mistake: back to that card, its answer in sight, to
  // rate it again.
  async function takeBack() {
    setUndoing(true)
    try {
      if (await last.saved) await api.call(deckId ? 'items/card-take-back' : 'course/card-take-back', keptAt(last.card))
      setQueue(last.queue)
      setFlipped(true)
      setLast(null)
    } catch (failure) {
      toast(errorText(t, failure))
    }
    setUndoing(false)
  }

  if (error) return <div className="aha-page"><ErrorLine error={error} /></div>
  if (!view || !queue) {
    const written = job.progress?.label === 'writing' ? t('cardsWriting', { count: job.progress.done }) : null
    return <div className="aha-page"><JobProgress progress={job.progress} label={t(unitId ? 'makingUnitCards' : 'makingCards')} detail={written} onCancel={job.running ? job.cancel : undefined} /></div>
  }
  const where = current?.unit ? `${t('unitN', { n: current.unit.n })} · ${current.unit.title}` : ''
  return <div className="aha-page" style={{ maxWidth: 720 }}>
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 2, minWidth: 0 }}>
        {view.kicker ? <span className="aha-hint">{view.kicker}</span> : null}
        <h2 className="aha-title">{view.title}</h2>
      </div>
      <span className="aha-row" style={{ gap: 6 }}>
        <span className="aha-tag">{t('cardsDue', { count: queue.length })}</span>
        {view.total ? <span className="aha-tag">{t('cardsTotal', { count: view.total })}</span> : null}
        {view.file ? <AnkiButton request={deckId ? { deckId } : { courseId, unitId }} name={view.file} /> : null}
      </span>
    </div>
    <PartsMissing parts={view.missing} />
    {current ? <>
      <div className="aha-flash" data-flipped={flipped} onClick={event => { if (!selectingIn(event.currentTarget)) setFlipped(value => !value) }} role="button" tabIndex={0} onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') setFlipped(value => !value) }}>
        <div className="aha-flashInner"><PageScope scope={view.pages}>
          <div className="aha-flashFace"><RichText text={current.front} /></div>
          <Askable from="card" title={current.front} off={!flipped} scope={view.pages ? { materialIds: view.pages.ids } : current.unitId ? { unitId: current.unitId } : undefined} className="aha-flashFace aha-flashBack"><RichText text={current.back} /></Askable>
        </PageScope></div>
      </div>
      <p className="aha-hint" style={{ textAlign: 'center' }}>{[where, current.tag, t('flip')].filter(Boolean).join(' · ')}</p>
      {flipped ? <div className="aha-row" style={{ justifyContent: 'center' }}>
        {[['again', 'again'], ['hard', 'hard'], ['good', 'good'], ['easy', 'easy']].map(([value, label]) => <button key={value} type="button" className="aha-btn" data-kind={value === 'good' ? 'primary' : undefined} disabled={undoing} onClick={() => grade(value)}>{t(label)}</button>)}
      </div> : null}
    </> : <Empty>{view.cards.length ? t('cardsDone') : t('cardReviewEmpty')}</Empty>}
    {last ? <div className="aha-row" style={{ justifyContent: 'center' }}><button type="button" className="aha-itemFlag aha-cardUndo" disabled={undoing} onClick={takeBack}>↩ {t('cardTakeBack')}</button></div> : null}
  </div>
}

const cardKey = card => `${card.unitId ?? ''}:${card.id}`

// The parts of a material a deck or quiz from the library could not cover.
function PartsMissing({ parts }) {
  const { t } = useApp()
  return parts?.length ? <p className="aha-hint">{t('partsMissing', { count: parts.length, parts: parts.join('、') })}</p> : null
}

// One deck's study order: cards due again (oldest first), then unseen ones.
function studyOrder(deck) {
  const unitId = deck.unitId ?? null
  const key = id => cardKey({ unitId, id })
  const due = dueCards(Object.values(deck.srs ?? {}), Date.now()).map(state => state.id).filter(id => deck.cards.some(card => card.id === id))
  const fresh = deck.cards.filter(card => !deck.srs?.[card.id]).map(card => card.id)
  return [...due, ...fresh].map(key)
}

// ── cheat sheets ───────────────────────────────────────────────────────────

export function SheetScreen({ courseId, unitId, sheetId }) {
  const { api, t, toast } = useApp()
  const job = useJob()
  const [sheet, setSheet] = useState(null)
  const [error, setError] = useState(null)
  const [layout, setLayout] = useState(null)
  // What a sheet from the library was made from.
  const [materialIds, setMaterialIds] = useState([])

  const load = async force => {
    setError(null)
    try {
      let value
      if (sheetId) {
        const { item } = await api.call('items/get', { kind: 'sheets', id: sheetId })
        value = item.sheet
        setMaterialIds(item.materialIds ?? [])
      } else {
        const first = await api.call('unit/sheet', { courseId, unitId, force })
        value = first.job ? (await job.run(null, null, { existing: first.job })).sheet : first.sheet
      }
      setSheet(value)
      setLayout(value.layout)
    } catch (failure) {
      setError(failure)
    }
  }
  useEffect(() => { load(false) }, [courseId, unitId, sheetId])

  const update = patch => {
    const next = { ...layout, ...patch }
    setLayout(next)
    const request = sheetId ? api.call('items/sheet-layout', { id: sheetId, layout: next }) : api.call('unit/sheet-layout', { courseId, unitId, layout: next })
    request.catch(failure => toast(errorText(t, failure)))
  }

  if (error) return <div className="aha-page"><ErrorLine error={error} /></div>
  if (!sheet || !layout) return <div className="aha-page"><JobProgress progress={job.progress} label={t('makingSheet')} onCancel={job.running ? job.cancel : undefined} /></div>
  const order = layout.order.map(id => sheet.sections.find(section => section.id === id)).filter(Boolean)
  const hidden = new Set(layout.hidden ?? [])
  return <div className="aha-page" style={{ maxWidth: 1200 }}>
    <div className="aha-spread aha-noprint">
      <h2 className="aha-title">{sheet.title || t('sheetTitle')}</h2>
      <div className="aha-row">
        <label className="aha-row" style={{ gap: 6 }}>{t('columns')}<select className="aha-select" style={{ width: 'auto' }} value={layout.columns} onChange={event => update({ columns: Number(event.currentTarget.value) })}>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="aha-row" style={{ gap: 6 }}>{t('fontSize')}<select className="aha-select" style={{ width: 'auto' }} value={layout.fontSize} onChange={event => update({ fontSize: Number(event.currentTarget.value) })}>{[9, 10, 11, 12, 13, 14, 16].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="aha-row" style={{ gap: 6 }}><input type="checkbox" checked={layout.highlight} onChange={event => update({ highlight: event.currentTarget.checked })} />{t('highlight')}</label>
        <button type="button" className="aha-btn" onClick={() => window.print()}>{t('print')}</button>
        {!sheetId ? <button type="button" className="aha-btn" data-kind="ghost" onClick={() => { setSheet(null); load(true) }}>{t('regenerate')}</button> : null}
      </div>
    </div>
    <div className="aha-row aha-noprint" style={{ gap: 6 }}>
      {order.map((section, position) => <span key={section.id} className="aha-chip" data-active={!hidden.has(section.id)}>
        <span onClick={() => update({ hidden: hidden.has(section.id) ? [...hidden].filter(id => id !== section.id) : [...hidden, section.id] })}>{section.title}</span>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => {
          const ids = [...layout.order]
          const at = ids.indexOf(section.id)
          if (at > 0) [ids[at - 1], ids[at]] = [ids[at], ids[at - 1]]
          update({ order: ids })
        }} disabled={position === 0}>↑</button>
      </span>)}
    </div>
    <Askable from="sheet" title={sheet.title || t('sheetTitle')} scope={materialIds.length ? { materialIds } : undefined} className="aha-printable">
      <div className="aha-sheet" data-highlight={layout.highlight} style={{ columnCount: layout.columns, '--sheet-size': `${layout.fontSize}px` }}>
        {order.filter(section => !hidden.has(section.id)).map(section => <div key={section.id} className="aha-sheetSection">
          <h4>{section.title}</h4>
          {section.items.map((item, index) => <div key={index} className="aha-sheetItem" data-kind={item.kind}>
            {item.title ? <b>{item.title}：</b> : null}
            {item.text ? <RichText text={item.text} compact /> : null}
            {item.tex ? <TeX tex={item.tex} /> : null}
            <SheetCite cite={item.cite} />
          </div>)}
          {section.related?.length ? <div className="aha-cite">↔ {section.related.join(' · ')}</div> : null}
        </div>)}
      </div>
    </Askable>
  </div>
}

// A cheat sheet's citation, shown only once checked: the page as printed
// (or the section of a material without pages), with the words it quotes
// and the PDF page on hover. It opens there, with the quote marked.
function SheetCite({ cite }) {
  const { t } = useApp()
  if (cite?.verified !== true) return null
  const words = cite.page ? pageWords(t, { page: cite.pdf, label: cite.page }) : null
  const title = [cite.quote ? t('citeQuote', { quote: cite.quote }) : '', words?.pdf ?? ''].filter(Boolean).join('\n')
  const target = cite.materialId ? { materialId: cite.materialId, ...(cite.pdf ? { place: cite.pdf } : { section: cite.section }), ...(cite.quote ? { quote: cite.quote } : {}) } : null
  return <span className="aha-cite" title={title || undefined} data-quote={cite.quote ? 'true' : undefined}>(<PageLink target={target}>{words?.text ?? `§ ${cite.section}`}</PageLink>{cite.source ? ` · ${cite.source}` : ''})</span>
}

// The pages a digest gives ("12–18", checked when it was written), with
// their place in the PDF on hover. They open at the first one.
function DigestPages({ pages, pdf, materialId }) {
  const { t } = useApp()
  const [from, to] = String(pages ?? '').split('–')
  if (!/\d/u.test(from ?? '')) return null
  const words = pageWords(t, { page: pdf?.[0] ?? from, end: to ? pdf?.[1] ?? to : undefined, label: from, endLabel: to })
  const target = pdf?.[0] ? { materialId, place: pdf[0] } : { name: from, scope: { kind: 'materials', ids: [materialId] } }
  return <span className="aha-cite" title={words.pdf}>(<PageLink target={target}>{words.text}</PageLink>)</span>
}

// ── notes, quizzes from the library, digests ───────────────────────────────

export function ItemScreen({ kind, id, materialId }) {
  const { api, t } = useApp()
  const job = useJob()
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        if (kind === 'digest') {
          const { material } = await api.call('material/get', { id: materialId })
          let digest = attempt === 0 ? material.digest : null
          if (!digest) {
            const first = await api.call('material/digest', { id: materialId })
            digest = (await job.run(null, null, { existing: first.job })).material.digest
          }
          if (live) setState({ title: material.title, digest })
          return
        }
        const { item } = await api.call('items/get', { kind: 'sheets', id })
        if (live) setState({ title: item.title, markdown: item.markdown, materialIds: item.materialIds ?? [] })
      } catch (failure) {
        if (live) setError(failure)
      }
    }
    load()
    return () => { live = false }
  }, [kind, id, materialId, attempt])

  if (kind === 'quiz') return <PracticeScreen deckId={id} />
  if (error) return <div className="aha-page"><ErrorLine error={error} /></div>
  if (!state) {
    const progress = job.progress
    const label = progress?.label === 'reading' ? t('digestReading', { done: progress.done, total: Math.max(1, progress.total - 1) })
      : progress?.label === 'writing' ? t('digestWriting')
        : t('generating')
    return <div className="aha-page"><JobProgress progress={progress} label={label} onCancel={job.running ? job.cancel : undefined} /></div>
  }
  if (state.markdown !== undefined) return <div className="aha-page" style={{ maxWidth: 860 }}>
    <h2 className="aha-title">{state.title}</h2>
    <Askable from="notes" title={state.title} scope={{ materialIds: state.materialIds }} className="aha-card"><PageScope scope={{ kind: 'materials', ids: state.materialIds }}><RichText text={state.markdown} /></PageScope></Askable>
  </div>
  const digest = state.digest
  return <PageScope scope={{ kind: 'materials', ids: [materialId] }}><Askable from="digest" title={state.title} scope={{ materialIds: [materialId] }} className="aha-page" style={{ maxWidth: 900 }}>
    <h2 className="aha-title">{t('digestTitle')} · {state.title}</h2>
    {digest.missing?.length ? <div className="aha-row">
      <span className="aha-error">{t('digestMissing', { count: digest.missing.length, parts: digest.missing.join(', ') })}</span>
      <button type="button" className="aha-btn" data-size="sm" onClick={() => { setState(null); setAttempt(value => value + 1) }}>{t('redigest')}</button>
    </div> : null}
    <section className="aha-card"><b>{t('overview')}</b><RichText text={digest.overview} /></section>
    {digest.structure?.length ? <section className="aha-card"><b>{t('structure')}</b>{digest.structure.map((part, index) => <div key={index} className="aha-col" style={{ gap: 2 }}>
      <div><b>{part.heading}</b><DigestPages materialId={materialId} pages={part.pages} pdf={part.pdf} /></div>
      <ul style={{ margin: 0 }}>{part.points.map((point, pointIndex) => <li key={pointIndex}><RichText text={point} compact /></li>)}</ul>
    </div>)}</section> : null}
    {digest.keyIdeas?.length ? <section className="aha-card"><b>{t('keyIdeas')}</b><ul style={{ margin: 0 }}>{digest.keyIdeas.map((idea, index) => <li key={index}><RichText text={idea} compact /></li>)}</ul></section> : null}
    {digest.arguments?.length ? <section className="aha-card"><b>{t('arguments')}</b>{digest.arguments.map((argument, index) => <div key={index}><b>{argument.claim}</b><DigestPages materialId={materialId} pages={argument.page} pdf={argument.pdf} /><p className="aha-hint">{argument.support}</p></div>)}</section> : null}
    {digest.glossary?.length ? <section className="aha-card"><b>{t('glossary')}</b>{digest.glossary.map((entry, index) => <div key={index}><b>{entry.term}</b>：{entry.meaning}</div>)}</section> : null}
    {digest.questions?.length ? <section className="aha-card"><b>{t('discussion')}</b><ol style={{ margin: 0 }}>{digest.questions.map((question, index) => <li key={index}>{question}</li>)}</ol></section> : null}
  </Askable></PageScope>
}

export function Loading() {
  const { t } = useApp()
  return <Spinner label={t('loading')} />
}
