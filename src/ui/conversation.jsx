import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { AskProvider } from './AskLayer.jsx'
import { CrashNotice, ErrorBoundary } from './boundary.js'
import { Classroom } from './Classroom.jsx'
import { openMainScreen, useAppValue } from './context.js'
import { AppContext, useApp } from './hooks.js'
import { ItemCard, SlipLine } from './ItemCard.jsx'
import { MethodsProvider } from './MethodCard.jsx'
import { isAnswered, isBegun, lastSlip, quizReport, takenBackResults } from './item-check.js'
import { sessionStats } from './practice.js'
import { errorText, Spinner } from './components.jsx'

// ── side-panel whiteboard (conversation sessions) ───────────────────────────

export function BoardTab({ useTabInfo, rpc, t, language, dsh }) {
  const { tab } = useTabInfo()
  const params = tab?.navigation?.params ?? null
  const { value, textSize } = useAppValue({ rpc, t, language, dsh })
  return <AppContext.Provider value={value}>
    <div className="aha aha-boardTab" data-text={textSize} style={{ height: '100%', overflow: 'auto', padding: '10px 12px' }}>
      {params?.threadId ? <ErrorBoundary key={`${params.threadId}:${tab.navigation.revision ?? 0}`} fallback={({ error, retry }) => <CrashNotice t={t} error={error} place="tab" onRetry={retry} />}>
        <AskProvider><MethodsProvider><ThreadBoard threadId={params.threadId} jobId={params.jobId} /></MethodsProvider></AskProvider>
      </ErrorBoundary> : <p className="aha-hint">{t('openBoard')}</p>}
    </div>
  </AppContext.Provider>
}

function ThreadBoard({ threadId, jobId }) {
  const { api, t } = useApp()
  const [state, setState] = useState(null)
  useEffect(() => {
    let live = true
    const load = async () => {
      const job = jobId ? await api.call('job/get', { id: jobId }).catch(() => null) : null
      if (job && job.status === 'running') {
        if (live) setState({ stream: job, steps: [], title: '' })
        return
      }
      try {
        const { item } = await api.call('items/get', { kind: 'assist', id: threadId })
        const turn = item.turns.at(-1)
        if (live) setState({ stream: null, steps: turn?.board?.steps ?? [], title: item.title, about: { question: turn?.request ?? '' }, language: item.language, turn: item.turns.length - 1 })
      } catch (error) {
        if (live) setState({ error })
      }
    }
    load()
    return () => { live = false }
  }, [threadId, jobId])
  if (!state) return <Spinner label={t('loading')} />
  if (state.error) return <p className="aha-error">{errorText(t, state.error)}</p>
  return <Classroom scope={{ kind: 'thread', id: threadId, turn: state.turn ?? 0 }} title={state.title || t('boardSession')} steps={state.steps} stream={state.stream} language={state.language} about={state.about} recordChecks={false} tour={false} talkKey={false} />
}

// ── tool cards in the conversation ──────────────────────────────────────────

function useCardValue({ rpc, t, language, dsh }) {
  return useAppValue({ rpc, t, language, dsh }).value
}

function metaOf(block) {
  return block?.meta && typeof block.meta === 'object' ? block.meta : null
}

// A card that crashes shows a notice in its place; the other cards of the
// tool keep working.
function Card({ t, margin = 0, children }) {
  return <div className="aha aha-card" data-text="dsh" style={{ height: 'auto', display: 'flex', flexDirection: 'column', gap: 8, margin, padding: '10px 12px' }}>
    <ErrorBoundary fallback={({ error, retry }) => <CrashNotice t={t} error={error} place="card" onRetry={retry} />}>{children}</ErrorBoundary>
  </div>
}

// A tool call among the steps of an answer.
export function ToolCard(props) {
  const value = useCardValue(props)
  return <AppContext.Provider value={value}>
    <Card t={props.t} margin="6px 0">
      <BoardOpener {...props} />
      <ToolBody {...props} />
    </Card>
  </AppContext.Provider>
}

// Opens the board by itself the first time a fresh result arrives.
function BoardOpener({ toolName, phase, block, dsh, callId }) {
  const meta = metaOf(block)
  useEffect(() => {
    if (toolName !== 'aha_whiteboard' || phase !== 'result' || !meta?.threadId) return
    const fresh = typeof block?.time === 'number' ? Date.now() - block.time < 120_000 : true
    const key = `aha-tutor:opened:${callId}`
    try {
      if (!fresh || window.sessionStorage.getItem(key)) return
      window.sessionStorage.setItem(key, '1')
    } catch {
      if (!fresh) return
    }
    dsh.openBoardTab({ threadId: meta.threadId, jobId: meta.jobId })
  }, [toolName, phase, meta?.threadId])
  return null
}

// What a tool call made. quiz: the quiz itself, given where it is answered,
// below the answer; among the steps a line says where that is.
function ToolBody({ toolName, phase, block, dsh, t, quiz }) {
  const meta = metaOf(block)
  const topic = block?.args?.text?.('topic') ?? block?.args?.text?.('goal') ?? ''
  const running = phase !== 'result'
  const failed = phase === 'result' && block?.isError

  if (failed) return <span className="aha-error">{t('errorGeneric', { message: (block.content ?? []).map(part => part.text ?? '').join(' ').slice(0, 200) })}</span>

  if (toolName === 'aha_whiteboard') {
    return <div className="aha-spread">
      <span className="aha-row" style={{ gap: 8 }}>{running ? <span className="aha-spinner" /> : '🧑‍🏫'}<b>{t('toolBoardTitle')}</b><span className="aha-hint">{meta?.title ?? topic}</span></span>
      {meta?.threadId ? <button type="button" className="aha-btn" data-size="sm" onClick={() => dsh.openBoardTab({ threadId: meta.threadId, jobId: meta.jobId })}>{t('openBoard')}</button> : null}
    </div>
  }
  if (toolName === 'aha_quiz') {
    if (running || !meta?.items) return <span className="aha-row">{<span className="aha-spinner" />}{t('makingPractice')}</span>
    return quiz ?? <span className="aha-row" style={{ gap: 8 }}><QuizName meta={meta} /><span className="aha-hint">{t('quizBelow')}</span></span>
  }
  if (toolName === 'aha_course') {
    return <div className="aha-spread">
      <span className="aha-row" style={{ gap: 8 }}>{running ? <span className="aha-spinner" /> : '🎓'}<b>{t('modeCourse')}</b><span className="aha-hint">{meta?.goal ?? topic}</span></span>
      {meta?.courseId ? <button type="button" className="aha-btn" data-size="sm" onClick={() => openMainScreen(dsh, 'craft', { courseId: meta.courseId })}>{t('open')}</button> : null}
    </div>
  }
  if (toolName === 'aha_cheatsheet') {
    return <div className="aha-spread">
      <span className="aha-row" style={{ gap: 8 }}>{running ? <span className="aha-spinner" /> : '📄'}<b>{t('sheetTitle')}</b><span className="aha-hint">{meta?.title ?? topic}</span></span>
      {meta?.sheetId ? <button type="button" className="aha-btn" data-size="sm" onClick={() => openMainScreen(dsh, 'sheet', { sheetId: meta.sheetId })}>{t('open')}</button> : null}
    </div>
  }
  return <span className="aha-hint">{running ? <span className="aha-spinner" /> : '🧠'} {t('navProfile')}</span>
}

// ── cards below an answer ───────────────────────────────────────────────────

// DSH folds an answer's tool calls away once the answer is done, and with
// them what the learner is to open or answer. What an answer made is shown
// below it as well, where DSH puts its own plans and files.
const MADE = Object.freeze({ 'aha-tutor/board': 'aha_whiteboard', 'aha-tutor/quiz': 'aha_quiz', 'aha-tutor/course': 'aha_course', 'aha-tutor/sheet': 'aha_cheatsheet' })

const toolOf = block => MADE[metaOf(block)?.kind]

export function TurnCards({ turn, useChat, ...props }) {
  const source = useChat(chat => chat.nodes.turnDataSource(turn.turn, 'tool-call'))
  const latest = useChat(chat => chat.timeline.turnOrder.at(-1) === turn.turn)
  const calls = useSyncExternalStore(source.subscribe, source.getSnapshot)
  const made = useMemo(() => calls.map(call => call.root).filter(block => block?.kind === 'tool-result' && !block.isError && toolOf(block)), [calls])
  return made.length ? <Made {...props} made={made} latest={latest} /> : null
}

function Made({ made, latest, sessionId, inputActions, ...props }) {
  const value = useCardValue(props)
  return <AppContext.Provider value={value}>
    <div className="aha-turnCards" data-turn-card="">
      {made.map(block => {
        const id = `${sessionId}:${block.callId}`
        const quiz = toolOf(block) === 'aha_quiz' ? <Quiz id={id} meta={metaOf(block)} latest={latest} inputActions={inputActions} /> : null
        return <Card key={id} t={props.t}><ToolBody toolName={toolOf(block)} phase="result" block={block} dsh={props.dsh} t={props.t} quiz={quiz} /></Card>
      })}
    </div>
  </AppContext.Provider>
}

// What the learner put into each quiz, for when its card is drawn again: DSH
// takes the chat away while they look at another page or conversation.
const KEPT_QUIZZES = 50
const quizzes = new Map()

function keptQuiz(id) {
  const kept = quizzes.get(id) ?? {}
  quizzes.delete(id)
  quizzes.set(id, kept)
  if (quizzes.size > KEPT_QUIZZES) quizzes.delete(quizzes.keys().next().value)
  return kept
}

// A quiz of the latest answer, or one the learner began, is open. An earlier
// one they passed over is a line to open it with.
function Quiz({ id, meta, latest, inputActions }) {
  const { t } = useApp()
  const [kept] = useState(() => keptQuiz(id))
  const [opened, setOpened] = useState(false)
  const begun = kept.index > 0 || kept.results?.length > 0 || kept.drafts?.some((draft, at) => isBegun(meta.items[at], draft))
  if (latest || opened || begun) return <QuizCard items={meta.items} topic={meta.topic} inputActions={inputActions} kept={kept} />
  return <div className="aha-spread">
    <span className="aha-row" style={{ gap: 8 }}><QuizName meta={meta} /></span>
    <button type="button" className="aha-btn" data-size="sm" onClick={() => setOpened(true)}>{t('open')}</button>
  </div>
}

function QuizName({ meta }) {
  const { t } = useApp()
  return <>📝<b>{t('checkTitle')}</b><span className="aha-hint">{[meta.topic, t('examQuestions', { count: meta.items.length })].filter(Boolean).join(' · ')}</span></>
}

// The teacher's quiz in the chat. When it is done, the learner sends back
// each answer with the key and the grading (see quizReport), so the teacher
// can correct the mistakes in the next turn. kept: an object that holds the
// answers so far, for a card that may be drawn again.
export function QuizCard({ items, topic, inputActions, kept = null }) {
  const { t, language } = useApp()
  const [results, setResults] = useState(kept?.results ?? [])
  // One whose answer was shown is done with, 「继续」 pressed or not.
  const [index, setIndex] = useState(() => (kept?.index ?? 0) + (isAnswered(results, kept?.index ?? 0) ? 1 : 0))
  const drafts = useRef(kept?.drafts ?? [])
  useEffect(() => { if (kept) Object.assign(kept, { index, results, drafts: drafts.current }) })
  const item = items[index]
  const report = useMemo(() => quizReport(t, { topic, items, results }), [t, topic, items, results])
  // An answer given by mistake counts for nothing, and its question is open
  // again.
  const takeBack = at => setResults(current => takenBackResults(current, at))
  const slip = lastSlip(results, index)
  const slipLine = slip ? <SlipLine key={slip.index} n={slip.index + 1} onTakeBack={() => { takeBack(slip.index); setIndex(slip.index) }} /> : null
  if (!item) {
    const { correct, unscored } = sessionStats(results)
    return <div className="aha-col">
      {slipLine}
      <b>{t('practiceDone', { correct, total: items.length })}{unscored ? t('practiceUnscored', { count: unscored }) : ''}</b>
      {inputActions?.setDraft ? <div><button type="button" className="aha-btn" data-kind="primary" data-size="sm" onClick={() => inputActions.setDraft(report)}>{t('submit')}</button></div> : null}
    </div>
  }
  return <div className="aha-col">
    <span className="aha-hint">{t('checkTitle')} · {index + 1}/{items.length}</span>
    {slipLine}
    <ItemCard key={index} item={item} language={language === 'zh' ? 'zh-CN' : 'en'} compact draft={drafts.current[index] ??= {}}
      onTakeBack={() => takeBack(index)} takenBack={results.some(result => result.index === index && result.takenBack)}
      onResult={result => setResults(current => [...current.filter(entry => entry.index !== index), { ...result, index }])}
      onContinue={() => setIndex(value => value + 1)} />
  </div>
}
