import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { applyFixes, prefixFixes } from '../core/board-fix.js'
import { boardToPlainText } from '../core/board-script.js'
import { settled } from '../core/figure-fix.js'
import { methodsOnBoard } from '../core/method-names.js'
import { itemSig } from '../core/mistakes.js'
import { namedParts } from '../core/pages.js'
import { boardScope } from './api.js'
import { Askable, lightUp, useAsk, useAskable } from './ask-about.jsx'
import { QuoteWords } from './AskLayer.jsx'
import { Board, Inline } from './board/Board.jsx'
import { captionSentences } from './board/inline.js'
import { reidSteps } from './board/layout.js'
import { createPlayer } from './board/player.js'
import { furthestStep, goalStates, transcriptEntries } from './board/sidepanel.js'
import { useClassPages } from './class-pages.jsx'
import { ClassroomTour } from './ClassroomTour.jsx'
import { ErrorLine, errorText, Spinner } from './components.jsx'
import { openMainScreen } from './context.js'
import { useApp, useDarkMode, useLasting, useNarrow, usePersistentState } from './hooks.js'
import { ItemCard } from './ItemCard.jsx'
import { canTakeBack, givenAnswer } from './item-check.js'
import { MethodTags, useMethods } from './methods.jsx'
import { PageLink, PagesContext } from './page-links.jsx'
import { PageView, placeWords } from './PageView.jsx'
import { PREP_DELAY_MS } from './prep.js'
import { PrepProgress } from './PrepProgress.jsx'
import { revealTop } from './scroll.js'
import { selectingIn } from './selection.js'
import { afterNarration } from './speech.js'
import { isTalkKey, typingInto } from './talk-key.js'
import { VoiceButton } from './VoiceButton.jsx'

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]
const STYLES = [['analogy', 'styleAnalogy'], ['visual', 'styleVisual'], ['example', 'styleExample'], ['simpler', 'styleSimpler'], ['deeper', 'styleDeeper']]

// An aside (the answer to a raised hand, a re-explanation, the correction
// of a written-out working, or the answer to "is this step wrong?") is played
// right after the step it was asked at. serverId: the id the host keeps it
// under, once it is kept. page: the textbook page it was asked at; quote:
// what was selected to ask about.
function asideEntry({ id, kind, label, anchorId, steps = [], streaming = false, serverId, page, quote }) {
  return { id, kind, label, anchorId, streaming, serverId, page, quote, steps: reidSteps(steps, `${id}_`).map(step => ({ ...step, anchorId })) }
}

// As narrow as this, the side column goes under the board (the classroom's
// container query in styles.js), and a page covers the board.
const NARROW = 900
// The share of the classroom a page takes, in percent.
const PAGE_SHARE = { start: 50, min: 28, max: 68 }

// The first words of a step, to say which one is meant.
const opening = say => {
  const words = [...String(say ?? '').replace(/\s+/gu, ' ').trim()]
  return words.length > 28 ? `${words.slice(0, 28).join('')}…` : words.join('')
}

// scope: { kind: 'lesson', courseId, lessonId } | { kind: 'thread', id, turn } | { kind: 'short', id }
// steps: initial steps; stream: a pending job whose partial results are steps;
// asides: the lesson's saved questions and re-explanations (lesson/get);
// objectives: the lesson's goals, shown with progress in the side panel.
// startIndex and onPosition count the board's own steps, not asides.
// reveal: a new value brings the classroom into view again, as opening it does.
// checkRecord: for a board outside a lesson, the course its checks count
// toward ({ courseId, lessonId, conceptIds }), as with 「讲这题」.
// tour: offer the first-run tour (not in the narrow conversation board).
// talkKey: V asks by voice (not on the conversation board, where V is typing).
// booksOf: whose textbooks open beside the board (see page-links.jsx), when
// it is not the board's own scope: a question explained out of a course.
// firstPage: the page they open at ({ materialId, place }), the one something
// was selected on. about: the question the board is on, in words, for one of
// the learner's methods to be tried on it (see MethodCard.jsx).
export function Classroom({ scope, title, crumb, steps: initialSteps = [], stream = null, asides: savedAsides = [], objectives = [], language, startIndex = 0, autoplay = true, onPosition, onEnded, onStreamDone, header, stageClass, recordChecks = true, checkRecord = null, reveal, tour = true, talkKey = true, booksOf = null, firstPage = null, about = null }) {
  const { api, t, speech, settings, dsh, toast } = useApp()
  const dark = useDarkMode()
  const boardTheme = settings.boardTheme === 'dark' || (settings.boardTheme !== 'light' && dark) ? 'dark' : 'light'
  const styleLabel = style => t(STYLES.find(([value]) => value === style)?.[1] ?? 'reexplain')
  const correctionLabel = tag => (tag ? t('correctionOf', { tag }) : t('correction'))
  const challengeLabel = (note, verdict) => [note || t('challengeLabel'), verdict ? t(`challenge_${verdict}`) : ''].filter(Boolean).join(' · ')
  const [main, setMain] = useState(initialSteps)
  const [asides, setAsides] = useState(() => savedAsides.map(aside => asideEntry({
    id: aside.id,
    kind: aside.kind,
    label: aside.kind === 'question' ? aside.question || t('askExplain') : aside.kind === 'correction' ? correctionLabel(aside.errorTag) : aside.kind === 'challenge' ? challengeLabel(aside.note, aside.verdict) : t('reexplainedAs', { style: styleLabel(aside.style) }),
    anchorId: aside.anchorStepId,
    steps: aside.steps ?? [],
    serverId: aside.id,
    page: aside.page,
    quote: aside.quote,
  })))
  // Fixes made to the board's own steps, kept to apply again when a board
  // still being written arrives whole.
  const boardFixes = useRef([])
  const [panelOpen, setPanelOpen] = usePersistentState('classPanel', true)
  // The first classroom a learner opens starts with a short tour; the lesson
  // waits for it.
  const [tourSeen, setTourSeen] = usePersistentState('classTourSeen', false)
  const [touring, setTouring] = useState(false)
  const tourDue = tour && !tourSeen
  const root = useRef(null)
  const askField = useRef(null)
  // Push-to-talk (V): the question box's microphone, a press waiting for the
  // box to open, and whether the question in the box was spoken.
  const talkMic = useRef(null)
  const pendingTalk = useRef(null)
  const spoken = useRef(false)
  const transcriptBox = useRef(null)
  const [complete, setComplete] = useState(!stream)
  const [snapshot, setSnapshot] = useState(null)
  const [captions, setCaptions] = useState(true)
  const [muted, setMuted] = useState(false)
  // A voice that fails is turned off for the rest of the lesson, with a note
  // saying why ({ engine, code, message, dismissed }); see afterNarration.
  const [voiceDown, setVoiceDown] = useState(null)
  const voice = useRef({ failures: 0, down: false })
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  // What was selected to ask about (AskLayer.jsx), while its question is
  // being written; it stays lit where it is.
  const [quoted, setQuoted] = useState(null)
  const asker = useAsk()
  useEffect(() => (quoted ? lightUp(quoted.spot) : undefined), [quoted])
  const [pendingAside, setPendingAside] = useState(null)
  // Answers begun so far: the board goes back to the teacher for each, since
  // what was asked about may be far from where it is written.
  const [answers, setAnswers] = useState(0)
  const [checkResult, setCheckResult] = useState(null)
  // The last check that counted and was not right ({ checkId, courseId,
  // evidence: its evidence id once kept }), which can be taken back until the
  // next one is answered; and the checks taken back, whose answers count for
  // nothing from then on.
  const [slip, setSlip] = useState(null)
  const [takenChecks, setTakenChecks] = useState([])
  const [correcting, setCorrecting] = useState(null)
  const correctionStarted = useRef(new Set())
  const [styleMenu, setStyleMenu] = useState(false)
  // "Is this step wrong?": the step it is about (an index into steps) and
  // what the learner wrote, while the box is open.
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState(null)
  const asideCounter = useRef(0)
  // Watching an aside's job stops when the classroom closes; the host still
  // finishes and saves it.
  const followers = useRef(null)
  if (!followers.current) followers.current = new AbortController()
  useEffect(() => () => followers.current.abort(), [])
  // A classroom opened from below (a page that scrolls as a whole) comes into view.
  useEffect(() => { revealTop(root.current) }, [reveal])

  const steps = useMemo(() => {
    const out = []
    for (const step of main) {
      out.push(step)
      for (const aside of asides) if (aside.anchorId === step.id) out.push(...aside.steps)
    }
    return out
  }, [main, asides])

  // While an answer is still being written the lesson waits at its end
  // instead of moving on to the next step.
  const held = useMemo(() => {
    const open = asides.find(aside => aside.streaming)
    const anchor = open ? steps.findIndex(step => step.id === open.anchorId) : -1
    if (anchor < 0) return null
    let end = anchor + 1
    while (end < steps.length && steps[end].aside) end += 1
    return end
  }, [steps, asides])
  const playable = useMemo(() => (held === null ? steps : steps.slice(0, held)), [steps, held])

  // How each narration ended decides whether the voice stays on. The player
  // outlives renders, so it reaches the current settings through a ref.
  const narrated = useRef(null)
  narrated.current = result => {
    if (voice.current.down) return
    const next = afterNarration(voice.current.failures, result)
    voice.current.failures = next.failures
    if (!next.stop) return
    voice.current.down = true
    // Off at once: the next step may start before the effect below runs.
    speech.configure({ engine: 'off' })
    setVoiceDown({ engine: settings.voiceEngine ?? 'browser', ...next.stop, dismissed: false })
  }
  const player = useMemo(() => {
    const target = main[Math.min(startIndex, main.length - 1)]?.id
    const merged = target ? steps.findIndex(step => step.id === target) : -1
    return createPlayer({ speech, onChange: setSnapshot, onNarration: result => narrated.current(result), startIndex: merged >= 0 ? merged : startIndex })
  }, [speech])
  useEffect(() => () => player.dispose(), [player])
  useEffect(() => { player.setSteps(playable, { done: complete && held === null }) }, [player, playable, complete, held])
  const engine = muted || voiceDown ? 'off' : settings.voiceEngine ?? 'browser'
  useEffect(() => {
    speech.configure({ engine, voiceId: settings.voiceId || undefined, language })
  }, [speech, engine, settings.voiceId, language])
  useEffect(() => { player.setRate(settings.voiceRate ?? 1) }, [player, settings.voiceRate])

  // Stream steps from a generating lesson. A lesson board's job also says
  // what the teacher is doing (prep), shown while the lesson waits for it.
  // Once it is redrawing pictures, every step is written: the lesson can
  // end, and the redrawn pictures arrive with the finished board.
  const [prep, setPrep] = useState(null)
  useEffect(() => {
    if (!stream) return undefined
    const controller = new AbortController()
    setComplete(false)
    api.follow({ job: stream }, {
      signal: controller.signal,
      onPartial: partial => setMain(current => {
        const known = new Set(current.map(step => step.id))
        const fresh = partial.filter(step => !known.has(step.id))
        return fresh.length ? [...current, ...fresh] : current
      }),
      onPreview: (preview, job) => {
        if (preview?.phase === 'repairing') {
          setPrep(null)
          setComplete(true)
          return
        }
        setPrep(preview?.phase ? { ...preview, elapsedMs: job?.elapsedMs ?? 0, receivedAt: performance.now() } : null)
      },
    }).then(result => {
      const board = result?.board ?? result?.item?.board ?? result
      if (board?.steps?.length) setMain(boardFixes.current.length ? applyFixes(board.steps, boardFixes.current).steps : board.steps)
      setPrep(null)
      setComplete(true)
      onStreamDone?.(result)
    }).catch(failure => {
      if (controller.signal.aborted) return
      setPrep(null)
      // Nothing more will be redrawn.
      setMain(current => settled(current))
      setError(failure)
      setComplete(true)
    })
    return () => controller.abort()
  }, [stream])

  const started = useRef(false)
  useEffect(() => {
    if (!autoplay || started.current || !steps.length || tourDue) return
    started.current = true
    player.play()
  }, [steps.length, autoplay, player, tourDue])
  useEffect(() => { if (tourDue && steps.length) setTouring(true) }, [tourDue, steps.length > 0])
  const endTour = () => {
    setTouring(false)
    setTourSeen(true)
  }

  const index = snapshot?.index ?? 0

  // The textbook beside the board. The lesson goes on while a page is open,
  // except where the page covers the board.
  const narrow = useNarrow(root, NARROW)
  const wasFolded = useRef(false)
  const pages = useClassPages({
    scope: booksOf ?? (scope.kind === 'short' ? null : boardScope(scope, stream)),
    steps,
    position: { index, sentence: snapshot?.sentence ?? 0, op: snapshot?.op ?? 0 },
    first: firstPage,
    onOpen: () => {
      if (!panelOpen) {
        wasFolded.current = true
        setPanelOpen(true)
      }
      if (narrow) player.pause()
    },
  })
  const pageView = useRef(null)
  const pageOpen = panelOpen && pages.showing
  const asked = pageOpen ? pages.asking : null
  // Closing the page brings the side column back as it was; asking for the
  // transcript keeps the column open.
  function closePage() {
    pages.show('notes')
    if (wasFolded.current) setPanelOpen(false)
    wasFolded.current = false
  }
  function showNotes() {
    wasFolded.current = false
    pages.show('notes')
    setPanelOpen(true)
  }
  const [share, setShare] = usePersistentState('classPageShare', PAGE_SHARE.start)
  // The transcript keeps what was reached, even after stepping back.
  const [reachedId, setReachedId] = useState(null)
  useEffect(() => { setReachedId(current => furthestStep(steps, index, current)) }, [index, steps])
  const reached = Math.max(0, steps.findIndex(step => step.id === reachedId))

  const ended = snapshot?.status === 'ended' && complete
  const endedNotified = useRef(false)
  useEffect(() => {
    if (ended && !endedNotified.current) {
      endedNotified.current = true
      onEnded?.()
    }
    if (!ended) endedNotified.current = false
  }, [ended])

  // Keyboard: space play/pause, arrows step, and V to ask by voice: held
  // while speaking, or tapped before and after, about what is selected when
  // something is. Keys typed into a field are text, and the tour has the
  // keyboard while it is open.
  useEffect(() => {
    const onKey = event => {
      if (typingInto(event.target)) return
      if (event.key === ' ') {
        event.preventDefault()
        player.toggle()
      } else if (event.key === 'ArrowRight') player.next()
      else if (event.key === 'ArrowLeft') player.prev()
      else if (talkKey && !touring && isTalkKey(event) && !event.repeat) {
        event.preventDefault()
        const about = asker.take(root.current)
        if (about) setQuoted(about)
        if (talkMic.current) talkMic.current.press(event.timeStamp)
        else {
          // The question box is folded away: open it, and its microphone
          // takes the press once it is there.
          pendingTalk.current = { down: event.timeStamp, up: null }
          setPanelOpen(true)
        }
      }
    }
    const onKeyUp = event => {
      if (!talkKey || !isTalkKey(event)) return
      if (pendingTalk.current) pendingTalk.current.up = event.timeStamp
      else talkMic.current?.release(event.timeStamp)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [player, talkKey, touring, asker.take])

  useEffect(() => {
    const pending = pendingTalk.current
    if (!panelOpen || !pending || !talkMic.current) return
    pendingTalk.current = null
    talkMic.current.press(pending.down)
    if (pending.up !== null) talkMic.current.release(pending.up)
  }, [panelOpen])

  const anchorOf = useCallback(stepIndex => {
    for (let cursor = Math.min(stepIndex, steps.length - 1); cursor >= 0; cursor -= 1) if (!steps[cursor]?.aside) return steps[cursor]?.id
    return main[0]?.id
  }, [steps, main])

  // The host knows only the stored board; map a merged index to its main step.
  const mainIndexOf = useCallback(stepIndex => {
    const target = Math.max(0, Math.min(stepIndex, steps.length - 1))
    const id = steps[target]?.aside ? anchorOf(target) : steps[target]?.id
    return Math.max(0, main.findIndex(step => step.id === id))
  }, [steps, main, anchorOf])

  useEffect(() => {
    if (!snapshot) return
    onPosition?.(mainIndexOf(index))
  }, [index])

  // Jump to an aside's first step once the player has it. A player that was
  // waiting for it (a correction, after its check) has just started it:
  // starting it again would cancel the narration it began.
  useEffect(() => {
    if (!pendingAside) return
    const position = playable.findIndex(step => step.id === pendingAside)
    if (position >= 0) {
      setPendingAside(null)
      const { index: at, status: now } = player.state
      if (at !== position || now !== 'playing') player.seek(position)
    }
  }, [playable, pendingAside, player])

  // Ask the host for an aside and put its steps on the board as they are
  // written; the lesson continues once the whole answer is there.
  async function runAside({ endpoint, payload, kind, label, page, quote, anchorIndex, onStarted, onAdded, onFailed, onResult }) {
    const anchorId = anchorOf(anchorIndex)
    asideCounter.current += 1
    const id = `a${asideCounter.current}`
    const signal = followers.current.signal
    let shown = false
    const show = raw => {
      const entry = asideEntry({ id, kind, label, page, quote, anchorId, steps: raw, streaming: true })
      setAsides(current => current.map(aside => (aside.id === id ? { ...aside, steps: entry.steps } : aside)))
      if (!shown && entry.steps.length) {
        shown = true
        setAsking(false)
        setPendingAside(entry.steps[0].id)
        setAnswers(count => count + 1)
      }
    }
    let added = false
    setError(null)
    try {
      const { job } = await api.call(endpoint, { ...payload, scope: boardScope(scope, stream), stepIndex: mainIndexOf(anchorIndex), anchorStepId: anchorId })
      onStarted?.()
      setAsides(current => [...current, asideEntry({ id, kind, label, page, quote, anchorId, streaming: true })])
      added = true
      onAdded?.(id)
      const written = []
      const result = await api.follow({ job }, { signal, onPartial: partial => { written.push(...partial); show([...written]) } })
      show(result?.steps?.length ? result.steps : written)
      setAsides(current => current.map(aside => (aside.id === id ? { ...aside, streaming: false, serverId: result?.aside?.id } : aside)))
      setAsking(false)
      onResult?.(result, id)
    } catch (failure) {
      if (signal.aborted) return
      setAsides(current => current.flatMap(aside => (aside.id !== id ? [aside] : aside.steps.length ? [{ ...aside, steps: settled(aside.steps), streaming: false }] : [])))
      setAsking(false)
      // Nothing was answered: give the question back for another try.
      if (kind === 'question' && !shown) {
        setQuestion(current => current || payload.question)
        if (quote) setQuoted(current => current ?? quote)
      }
      if (!added) onFailed?.()
      setError(failure)
    }
  }

  async function ask(event) {
    event?.preventDefault()
    const text = question.trim()
    // One answer at a time: the next question waits in the box.
    if ((!text && !quoted) || writingAside) return
    // After a spoken question the keyboard goes back to the lesson, so V
    // asks the next one.
    if (spoken.current) askField.current?.blur()
    spoken.current = false
    await put(text, quoted)
  }

  // A question to the teacher. quote: what it is about, when something was
  // selected; without a question the teacher just explains that.
  async function put(text, quote = null) {
    player.pause()
    setAsking('answering')
    // The page open beside the board goes with the question, as the learner
    // sees it: "this figure" is on it. So does the page something was
    // selected on, whichever is open by now.
    const page = quote?.page ?? asked
    const picture = page ? await (quote?.page ? quote.picture?.() : pageView.current?.picture()) : null
    // The answer is written on the board, so a page covering it makes way.
    if (pageOpen && narrow) closePage()
    const { spot, page: on, picture: drawn, ...about } = quote ?? {}
    await runAside({
      endpoint: 'lesson/ask',
      payload: { question: text, ...(quote ? { quote: about } : {}), ...(page ? { page: { materialId: page.materialId, place: page.place, ...(picture ? { image: picture } : {}) } } : {}) },
      kind: 'question',
      label: text || t('askExplain'),
      page,
      quote,
      anchorIndex: index,
      onStarted: () => {
        setQuestion('')
        setQuoted(null)
      },
    })
  }

  async function reexplain(style) {
    setStyleMenu(false)
    player.pause()
    setAsking('reexplaining')
    await runAside({ endpoint: 'lesson/reexplain', payload: { style }, kind: 'reexplain', label: t('reexplainedAs', { style: styleLabel(style) }), anchorIndex: Math.max(0, Math.min(index, steps.length - 1)) })
  }

  // A written-out working that went wrong is corrected at the board. The
  // check closes only once the correction is registered, so the lesson moves
  // straight into it; if it cannot start, the lesson simply goes on.
  async function startCorrection(item, result) {
    setAsking('correcting')
    await runAside({
      endpoint: 'lesson/correct',
      payload: { item: { prompt: item.prompt, answer: item.answer }, ...givenAnswer(result), grade: { feedback: result.feedback, errorTag: result.errorTag, wrongStep: result.wrongStep, why: result.why, fix: result.fix } },
      kind: 'correction',
      label: correctionLabel(result.errorTag),
      anchorIndex: index,
      onAdded: asideId => setCorrecting({ checkId: item.id, asideId }),
      onFailed: () => player.answer(item.id),
    })
  }
  useEffect(() => {
    if (!correcting || !asides.some(aside => aside.id === correcting.asideId)) return
    setCorrecting(null)
    player.answer(correcting.checkId)
  }, [asides, correcting, player])

  // "Is this step wrong?" opens a box for the step on screen, or for an
  // earlier one from the transcript; the lesson waits meanwhile.
  function openChallenge(stepIndex) {
    player.pause()
    setStyleMenu(false)
    setChallenge({ index: Math.max(0, Math.min(stepIndex, steps.length - 1)), note: '' })
  }

  // The answer a step is part of; nothing for one of the board's own.
  const asideOf = step => (step?.aside ? asides.find(aside => step.id.startsWith(`${aside.id}_`)) : undefined)

  // What the host needs to find the step: its id on the board, or in an
  // answer it keeps; an answer it does not keep is sent whole.
  function challengeTarget(stepIndex) {
    const step = steps[stepIndex]
    if (!step?.aside) return step ? { stepId: step.id } : null
    const owner = asideOf(step)
    if (!owner || owner.streaming) return null
    if (owner.serverId && scope.kind === 'lesson') return { stepId: step.id.slice(owner.id.length + 1), asideId: owner.serverId }
    return { step: { id: step.id, say: step.say, ops: step.ops.map(({ fixed, ...op }) => op) } }
  }

  // The teacher checks the step (thinking first), then answers at the board,
  // right after the step on screen: a step challenged from the transcript
  // is answered where the learner is, and the lesson goes on from there.
  // What was fixed changes on the board at once and stays fixed.
  async function sendChallenge(event) {
    event?.preventDefault()
    if (!challenge) return
    const target = challengeTarget(challenge.index)
    const note = challenge.note.trim()
    setChallenge(null)
    if (!target) return
    player.pause()
    setAsking('checking')
    await runAside({
      endpoint: 'lesson/challenge',
      payload: { target, note },
      kind: 'challenge',
      label: challengeLabel(note),
      anchorIndex: index,
      onResult: (result, asideId) => {
        setAsides(current => current.map(aside => (aside.id === asideId ? { ...aside, label: challengeLabel(note, result?.verdict) } : aside)))
        const fixes = Array.isArray(result?.fixes) ? result.fixes : []
        if (!fixes.length) return
        if (result.target?.main) {
          boardFixes.current.push(...fixes)
          setMain(current => applyFixes(current, fixes).steps)
        } else if (result.target?.asideId) {
          setAsides(current => current.map(aside => (aside.serverId === result.target.asideId ? { ...aside, steps: applyFixes(aside.steps, prefixFixes(fixes, `${aside.id}_`)).steps } : aside)))
        } else {
          setAsides(current => current.map(aside => ({ ...aside, steps: applyFixes(aside.steps, fixes).steps })))
        }
      },
    })
  }

  // Raising a hand pauses the lesson and puts the cursor in the ask box.
  // quote: what the question will be about.
  function raiseHand(quote) {
    if (quote) setQuoted(quote)
    player.pause()
    setPanelOpen(true)
    setTimeout(() => askField.current?.focus(), 0)
  }

  // The learner's methods each step goes by, and those that were not enough.
  const methods = useMethods(scope.kind === 'lesson' ? scope : checkRecord, steps.length > 0)
  const methodsAt = useMemo(() => methodsOnBoard(steps, methods, (a, b) => asideOf(a) === asideOf(b)), [steps, methods])
  // What a step is about, for a method to be tried on: the question it answers
  // and all there is on its board, from one fresh page to the next.
  function aboutStep(stepIndex) {
    const step = steps[stepIndex]
    const turns = entry => entry.ops.some(op => op.t === 'page')
    const answers = asideOf(step)
    const together = other => Boolean(other) && asideOf(other) === answers
    let [from, to] = [stepIndex, stepIndex]
    while (!turns(steps[from]) && together(steps[from - 1])) from -= 1
    while (together(steps[to + 1]) && !turns(steps[to + 1])) to += 1
    return { ...(answers ? (answers.kind === 'question' ? { question: [answers.quote?.text, answers.label].filter(Boolean).join('\n\n') } : {}) : about), board: boardToPlainText({ steps: steps.slice(from, to + 1) }, { maxChars: 6000 }), ...(step.lacks ? { note: step.lacks } : {}) }
  }
  const tagsOf = stepIndex => {
    const { methods: named, misfits } = methodsAt.get(steps[stepIndex]?.id) ?? {}
    return named ? <MethodTags methods={named} misfits={misfits} lacks={steps[stepIndex].lacks} scope={scope.kind === 'lesson' ? scope : checkRecord} about={() => aboutStep(stepIndex)} onOpen={() => player.pause()} /> : null
  }

  const mainIndex = mainIndexOf(index)
  const goals = useMemo(() => goalStates(main, mainIndex, objectives.length, snapshot?.status === 'ended' && complete), [main, mainIndex, objectives.length, snapshot?.status, complete])
  const entries = useMemo(() => transcriptEntries(steps, Math.max(reached, index), asides), [steps, reached, index, asides])
  // Scroll the transcript itself, never the page: on narrow screens the panel
  // sits below the board, and following the lesson must not pull the view down.
  useEffect(() => {
    const box = transcriptBox.current
    if (box) box.scrollTop = box.scrollHeight
  }, [entries.length, panelOpen, pageOpen])

  const current = snapshot?.step
  const at = Math.min(index, steps.length - 1)
  const check = snapshot?.status === 'check' ? current?.check : null
  // How much of the board the check card hides, from its top to the board's
  // bottom: the board keeps what was just written (a plot and its sliders,
  // which the check may ask about) above it.
  const checkCard = useRef(null)
  const [checkCover, setCheckCover] = useState(0)
  useLayoutEffect(() => {
    const card = checkCard.current
    if (!card) {
      setCheckCover(0)
      return undefined
    }
    const measure = () => setCheckCover(Math.max(0, (card.offsetParent?.clientHeight ?? 0) - card.offsetTop))
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(card)
    return () => observer?.disconnect()
  }, [check?.id])
  // Captions follow the narration sentence by sentence, formulas rendered.
  const captionLines = useMemo(() => captionSentences(current?.say), [current?.say])
  const caption = captionLines[Math.min(snapshot?.sentence ?? 0, captionLines.length - 1)] ?? ''

  // A lesson's checks count toward its course; another board's only when it
  // names a course to count toward (checkRecord: { courseId, lessonId,
  // conceptIds }), and never for the mistake book.
  const lesson = scope.kind === 'lesson'
  const countsFor = !recordChecks ? null : lesson ? { courseId: scope.courseId, lessonId: scope.lessonId } : checkRecord
  function onCheckResult(result) {
    setCheckResult({ checkId: check?.id, result })
    if (result.takenBack) return
    setSlip(null)
    // An answer the teacher was not sure about counts for nothing.
    if (!countsFor?.courseId || result.unscored) return
    const evidence = api.call('lesson/record', {
      courseId: countsFor.courseId,
      ...(countsFor.lessonId ? { lessonId: countsFor.lessonId } : {}),
      conceptIds: check?.conceptIds?.length ? check.conceptIds : countsFor.conceptIds ?? [],
      evidence: { kind: 'check', score: result.score, correct: result.correct === true, partial: result.partial === true, confidence: result.confidence, hintsUsed: result.hintsUsed, timeMs: result.timeMs, expectedMs: 40_000, errorTag: result.errorTag, itemKind: check?.kind },
      // Which question it is: answered again the same day, it counts once.
      sig: itemSig(check),
      // A check on the board itself is kept there, so a later fix of it grades
      // this answer again, and a wrong answer goes to the mistake book.
      ...(lesson && current?.id && !current.aside ? { source: { kind: 'check', courseId: scope.courseId, lessonId: scope.lessonId, stepId: current.id }, ...givenAnswer(result) } : {}),
    }).then(value => value?.evidenceId ?? null, () => {
      if (result.pictures?.length) setError({ code: 'answer-save-failed' })
      return null
    })
    if (canTakeBack(result)) setSlip({ checkId: check?.id, courseId: countsFor.courseId, evidence })
  }

  // The last check was answered by mistake: what the answer changed is put
  // back, and the check is open again, on screen or when the learner goes
  // back to its step.
  async function takeBackCheck() {
    const evidenceId = await slip.evidence
    if (evidenceId) await api.call('item/take-back', { courseId: slip.courseId, evidenceId })
    setTakenChecks(current => [...current, slip.checkId])
    setSlip(null)
    setCheckResult(null)
    player.reopen(slip.checkId)
  }

  const status = snapshot?.status ?? 'idle'
  const buffering = (status === 'buffering' || (!steps.length && !complete)) && !error
  const total = steps.length + (complete ? 0 : 1)
  const writing = asides.find(aside => aside.streaming)
  const bufferingLabel = asking === 'answering' || writing?.kind === 'question' ? t('answering')
    : asking === 'correcting' || writing?.kind === 'correction' ? t('correcting')
      : asking === 'checking' || (writing?.kind === 'challenge' && !writing.steps.length) ? t('checkingStep')
        : asking === 'reexplaining' || writing ? t('generating')
          : steps.length ? t('bufferingLesson') : t('preparingLesson')

  // The lesson itself is still being written (not an answer or a correction).
  // The card replaces the small pill only when that wait goes on.
  const waitingForLesson = buffering && !asking && !writing && !complete
  const preparing = useLasting(waitingForLesson, PREP_DELAY_MS) && Boolean(prep)
  const doneGoals = goals ? goals.filter(state => state === 'done').length : 0
  const writingAside = Boolean(writing) || Boolean(asking)
  // What is selected in the class is asked about here: at once, or once the
  // question is written. While an answer is being written the next question
  // waits in the box.
  useAskable(root, { ready: steps.length > 0, ask: (quote, { write = false } = {}) => (write || writingAside ? raiseHand(quote) : put('', quote)) })
  useAskable(transcriptBox, { from: 'transcript', around: 240 })
  // A question can be asked about once it is answered.
  useAskable(checkCard, checkResult && checkResult.checkId === check?.id ? { from: 'question', around: 700 } : null)

  const needsCorrection = check?.kind === 'work' && checkResult?.checkId === check.id && !checkResult.result.correct && !checkResult.result.unscored && Boolean(checkResult.result.response?.trim() || checkResult.result.pictures?.length)
  function continueCheck() {
    if (!check) return
    if (needsCorrection) {
      if (correctionStarted.current.has(check.id)) return
      correctionStarted.current.add(check.id)
      startCorrection(check, checkResult.result)
      return
    }
    player.answer(check.id)
  }

  // The voice back on, with a fresh count of failures: Retry tells the step
  // on screen again; the sound button lets the next step speak.
  function voiceBack({ replay }) {
    voice.current = { failures: 0, down: false }
    setVoiceDown(null)
    setMuted(false)
    speech.configure({ engine: settings.voiceEngine ?? 'browser' })
    if (replay && (status === 'playing' || status === 'paused')) player.seek(index)
  }
  const silent = muted || Boolean(voiceDown)
  const voiceNote = !voiceDown || voiceDown.dismissed ? null
    : voiceDown.engine === 'cloud' ? t('voiceDownCloud', { reason: errorText(t, voiceDown) }) : t('voiceDownSystem', { reason: errorText(t, voiceDown) })

  return <PagesContext.Provider value={pages.links}><div ref={root} className="aha-class" data-panel={panelOpen ? 'open' : 'closed'}>
    <div className="aha-classBar">
      <div className="aha-col" style={{ gap: 0 }}>
        {crumb ? <span className="aha-crumb">{crumb}</span> : null}
        <span className="aha-cardTitle">{title}</span>
      </div>
      <div className="aha-row">
        {tour ? <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={t('tourReplay')} aria-label={t('tourReplay')} onClick={() => { player.pause(); setTouring(true) }}>?</button> : null}
        {typeof header === 'function' ? header({ steps }) : header}
      </div>
    </div>
    <div className="aha-classBody">
      <div className="aha-classMain">
        <div className={`aha-stage ${stageClass ?? ''}`}>
          <Board steps={steps} position={snapshot ? { index: snapshot.index, op: snapshot.op, progress: snapshot.progress, now: snapshot.now } : { index: 0, op: 0, progress: 0 }} theme={boardTheme} font={settings.boardFont === 'standard' ? 'standard' : 'hand'} view={settings.boardView === 'pages' ? 'pages' : 'canvas'} hold={Boolean(quoted) && status !== 'playing'} recall={answers}
            buffering={(buffering || Boolean(asking)) && !preparing} bufferingLabel={bufferingLabel} onInteract={() => player.pause()} cover={check ? checkCover : 0} />
          {preparing ? <PrepProgress prep={prep} label={bufferingLabel} first={!steps.length} hand={settings.boardFont !== 'standard'} /> : null}
          {check ? <div ref={checkCard} className="aha-checkCard">
            <div className="aha-spread"><b>{t('checkTitle')}</b></div>
            <ItemCard key={check.id} item={check} language={language} from={scope.kind === 'lesson' ? { courseId: scope.courseId, lessonId: scope.lessonId } : undefined} allowPictures={scope.kind === 'lesson' && recordChecks && !current?.aside} onResult={onCheckResult} onContinue={continueCheck} continueLabel={needsCorrection ? t('seeCorrection') : undefined} keyboard
              onTakeBack={countsFor?.courseId ? takeBackCheck : undefined} takenBack={takenChecks.includes(check.id)} comesBack={lesson && !current?.aside} />
          </div> : null}
        </div>
        <div className="aha-captionRow">
          {/* The last step's stay once all is said: it may ask for something. */}
          {methodsAt.has(steps[at]?.id) ? <span className="aha-methodTags">{tagsOf(at)}</span> : null}
          {captions && caption ? <Askable from="caption" around={240} className="aha-caption"><Inline text={caption} /></Askable> : <div className="aha-caption" />}
        </div>
        <ErrorLine error={error} style={{ textAlign: 'center' }} />
        {challenge ? <form className="aha-challengeBox" onSubmit={sendChallenge}>
          <b>{challenge.index === index ? t('challengeTitle') : t('challengeTitleStep', { n: challenge.index + 1, text: opening(steps[challenge.index]?.say) })}</b>
          <textarea className="aha-textarea" rows={2} autoFocus value={challenge.note} placeholder={t('challengePlaceholder')}
            onChange={event => { const note = event.currentTarget.value; setChallenge(current => current && { ...current, note }) }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) sendChallenge(event); if (event.key === 'Escape') setChallenge(null) }} />
          <div className="aha-challengeActions">
            <VoiceButton onStart={() => player.pause()} onText={text => setChallenge(current => current && { ...current, note: current.note.trim() ? `${current.note.trimEnd()} ${text}` : text })} />
            <span className="aha-challengeHint">{t('challengeHint')}</span>
            <button type="button" className="aha-btn" data-kind="ghost" onClick={() => setChallenge(null)}>{t('cancel')}</button>
            <button type="submit" className="aha-btn" data-kind="primary" disabled={!challengeTarget(challenge.index)}>{t('challengeSend')}</button>
          </div>
        </form> : null}
        {voiceNote ? <div className="aha-voiceNote" role="status">
          <span className="aha-voiceNoteText">🔇 {voiceNote}</span>
          <span className="aha-voiceNoteActions">
            <button type="button" className="aha-btn" data-size="sm" onClick={() => voiceBack({ replay: true })}>{t('retry')}</button>
            <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => openMainScreen(dsh, 'settings')}>{t('openSettings')}</button>
            <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setVoiceDown(current => current && { ...current, dismissed: true })} title={t('close')} aria-label={t('close')}>×</button>
          </span>
        </div> : null}
        <div className="aha-controls">
          <button type="button" className="aha-btn" data-kind="ghost" onClick={() => player.prev()} title={t('prevStep')} aria-label={t('prevStep')}>⏮</button>
          <button type="button" className="aha-btn" data-kind="primary" onClick={() => player.toggle()} disabled={!steps.length} aria-label={status === 'playing' ? t('pause') : t('play')}>{status === 'playing' ? '⏸' : '▶'} {status === 'playing' ? t('pause') : t('play')}</button>
          <button type="button" className="aha-btn" data-kind="ghost" onClick={() => player.next()} title={t('nextStep')} aria-label={t('nextStep')}>⏭</button>
          <span className="aha-tag">{t('stepOf', { current: Math.min(index + 1, Math.max(1, steps.length)), total: Math.max(total, 1) })}</span>
          <select className="aha-select" style={{ width: 'auto' }} value={snapshot?.rate ?? 1} onChange={event => player.setRate(Number(event.currentTarget.value))} aria-label={t('speed')}>
            {SPEEDS.map(speed => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
          <button type="button" className="aha-chip" data-active={!silent} onClick={() => (voiceDown ? voiceBack({ replay: false }) : setMuted(value => !value))}>{silent ? `🔇 ${t('voiceOff')}` : `🔊 ${t('voiceOn')}`}</button>
          <button type="button" className="aha-chip" data-active={captions} onClick={() => setCaptions(value => !value)}>CC {t('captions')}</button>
          <button type="button" className="aha-chip" data-tour="raise" onClick={() => raiseHand()} disabled={!steps.length} title={talkKey ? t('raiseHandKey') : undefined}>✋ {t('raiseHand')}</button>
          <span style={{ position: 'relative' }}>
            <button type="button" className="aha-chip" data-tour="reexplain" onClick={() => setStyleMenu(value => !value)} disabled={!steps.length}>🔄 {t('reexplain')}</button>
            {styleMenu ? <div className="aha-card" style={{ position: 'absolute', bottom: '110%', left: 0, zIndex: 10, padding: 6, gap: 2, minWidth: 140 }}>
              {STYLES.map(([value, key]) => <button key={value} type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => reexplain(value)}>{t(key)}</button>)}
            </div> : null}
          </span>
          <button type="button" className="aha-chip" data-tour="challenge" aria-expanded={Boolean(challenge)} onClick={() => (challenge ? setChallenge(null) : openChallenge(index))} disabled={!steps.length || writingAside}>🧐 {t('challenge')}</button>
          {slip && slip.checkId !== check?.id ? <button type="button" className="aha-chip" title={t('takeBackTip')} onClick={() => { takeBackCheck().then(() => toast(t('takenBackCheck')), setError) }}>↩ {t('takeBackCheck')}</button> : null}
          {!panelOpen ? <button type="button" className="aha-chip" aria-expanded={false} onClick={showNotes}>📋 {t('showPanel')}</button> : null}
        </div>
      </div>
      {pageOpen && !narrow ? <PageDivider root={root} share={share} onShare={setShare} /> : null}
      {panelOpen ? <aside className="aha-panel" data-side={pageOpen ? 'page' : 'notes'} style={pageOpen && !narrow ? { flexBasis: `${share}%`, width: `${share}%` } : undefined} aria-label={t('panelTitle')}
        onKeyDown={event => { if (event.key === 'Escape' && pageOpen && narrow && !event.defaultPrevented) closePage() }}>
        {pages.books.length ? <div className="aha-spread aha-panelTabs">
          <span role="tablist" aria-label={t('panelTitle')}>
            <button type="button" role="tab" aria-selected={!pageOpen} onClick={showNotes}>{t('transcript')}</button>
            <button type="button" role="tab" aria-selected={pageOpen} onClick={() => pages.show('page')}>{t(pages.paged ? 'pagesTitle' : 'sourceTitle')}</button>
          </span>
          <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setPanelOpen(false)} title={t('hidePanel')} aria-label={t('hidePanel')}>›</button>
        </div> : null}
        {pageOpen ? <PageView ref={pageView} places={pages.places} target={pages.target} books={pages.books} onTurn={pages.turn} onClose={closePage} closeTitle={t('pageClose')}
          note={pages.back ? <button type="button" className="aha-btn aha-pagesFollow" data-size="sm" onClick={pages.back}>{t('pageFollow')}</button> : null} /> : <>
          {objectives.length || !pages.books.length ? <div className="aha-spread">
            <b>{objectives.length ? t('lessonGoals') : t('transcript')}</b>
            <span className="aha-row" style={{ gap: 6 }}>
              {objectives.length && goals ? <span className="aha-tag">{doneGoals}/{objectives.length}</span> : null}
              {!pages.books.length ? <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setPanelOpen(false)} title={t('hidePanel')} aria-label={t('hidePanel')}>›</button> : null}
            </span>
          </div> : null}
          {objectives.length ? <Askable as="ol" from="goals" around={240} className="aha-goals">
            {objectives.map((goal, goalIndex) => <li key={goalIndex} data-state={goals?.[goalIndex] ?? 'plain'}>
              <span className="aha-goalMark" aria-hidden="true">{goals?.[goalIndex] === 'done' ? '✓' : goalIndex + 1}</span>
              <span>{goal}</span>
            </li>)}
          </Askable> : null}
          {objectives.length ? <b className="aha-panelHead">{t('transcript')}</b> : null}
          <div ref={transcriptBox} className="aha-transcript" role="list">
            {entries.map(entry => <div key={entry.key} role="listitem" className="aha-lineRow" data-aside={entry.aside ? 'true' : undefined}>
              <TranscriptLine kind={entry.kind} current={entry.stepIndex === index} onSeek={entry.stepIndex < 0 ? null : () => player.seek(entry.stepIndex)}>
                {entry.kind === 'question' ? <span className="aha-lineTag">✋</span> : entry.kind === 'reexplain' ? <span className="aha-lineTag">🔄</span> : entry.kind === 'correction' ? <span className="aha-lineTag">✏️</span> : entry.kind === 'challenge' ? <span className="aha-lineTag">🧐</span> : null}
                <span className="aha-lineText">{entry.quote?.text ? <span className="aha-lineQuote"><QuoteWords text={entry.quote.text} max={28} /></span> : null}<PagesContext.Provider value={null}><Inline text={entry.text} /></PagesContext.Provider></span>
                {entry.pending ? <Spinner /> : null}
              </TranscriptLine>
              {entry.kind === 'say' && entry.stepIndex >= 0 && !writingAside ? <button type="button" className="aha-lineFlag" title={t('challenge')} aria-label={t('challengeStep', { n: entry.stepIndex + 1 })} onClick={() => openChallenge(entry.stepIndex)}>{t('challengeLine')}</button> : null}
              <LinePages entry={entry} linked={Boolean(pages.links.scope)}>{entry.kind === 'say' && methodsAt.get(entry.key) && !methodsAt.get(entry.key).on ? tagsOf(entry.stepIndex) : null}</LinePages>
            </div>)}
          </div>
        </>}
        <form className="aha-askBox" onSubmit={ask}>
          {asked ? <span className="aha-askPage" title={t('askPageHint')}>📖 {t('askPage', { page: placeWords(t, asked) })}<button type="button" onClick={pages.leaveOut} title={t('askPageDrop')} aria-label={t('askPageDrop')}>×</button></span> : null}
          {quoted ? <span className="aha-askPage aha-askQuoted" title={quoted.text}><span className="aha-askQuote"><QuoteWords text={quoted.text} max={48} /></span><button type="button" onClick={() => setQuoted(null)} title={t('askQuoteDrop')} aria-label={t('askQuoteDrop')}>×</button></span> : null}
          <textarea ref={askField} className="aha-textarea" rows={2} value={question} placeholder={t(quoted ? 'askQuotePlaceholder' : 'askPlaceholder')} disabled={!steps.length}
            onChange={event => setQuestion(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) ask(event)
              // Escape hands the keyboard back to the lesson (space, arrows, V).
              else if (event.key === 'Escape') event.currentTarget.blur()
            }} />
          <div className="aha-askActions">
            {/* A spoken question pauses the lesson and fills the box. */}
            <VoiceButton ref={talkMic} disabled={!steps.length} keyHint={talkKey ? t('talkKeyHint') : ''} onStart={() => player.pause()}
              onText={text => { spoken.current = true; setQuestion(current => (current.trim() ? `${current.trimEnd()} ${text}` : text)); askField.current?.focus() }} />
            <button type="submit" className="aha-btn" data-kind="primary" disabled={(!question.trim() && !quoted) || writingAside}>{t(quoted && !question.trim() ? 'askExplain' : 'ask')}</button>
          </div>
        </form>
      </aside> : null}
    </div>
    {touring ? <ClassroomTour root={root} onDone={endTour} /> : null}
  </div></PagesContext.Provider>
}

// The line between the board and the page beside it, dragged (or moved with
// the arrow keys) to give the page more or less room.
function PageDivider({ root, share, onShare }) {
  const { t } = useApp()
  const keep = value => onShare(Math.round(Math.max(PAGE_SHARE.min, Math.min(PAGE_SHARE.max, value)) * 10) / 10)
  const [dragging, setDragging] = useState(false)
  return <div className="aha-pageDivider" role="separator" aria-orientation="vertical" aria-label={t('pageDivider')} title={t('pageDivider')} aria-valuenow={Math.round(share)} aria-valuemin={PAGE_SHARE.min} aria-valuemax={PAGE_SHARE.max} tabIndex={0} data-dragging={dragging ? 'true' : undefined}
    onPointerDown={event => {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      setDragging(true)
    }}
    onPointerMove={event => {
      if (!dragging || !root.current) return
      const box = root.current.getBoundingClientRect()
      keep(((box.right - event.clientX) / box.width) * 100)
    }}
    onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)} onDoubleClick={() => onShare(PAGE_SHARE.start)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      // These keys step the lesson everywhere else.
      event.preventDefault()
      event.stopPropagation()
      keep(share + (event.key === 'ArrowLeft' ? 3 : -3))
    }} />
}

// A line of the transcript: choosing it goes back to where it was said. Not a
// <button>, whose words cannot be selected.
function TranscriptLine({ kind, current, onSeek, children }) {
  return <div className="aha-line" role="button" tabIndex={onSeek ? 0 : -1} aria-disabled={onSeek ? undefined : true} data-kind={kind} data-current={current ? 'true' : undefined}
    onClick={event => { if (onSeek && !selectingIn(event.currentTarget)) onSeek() }}
    onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) onSeek?.() }}>{children}</div>
}

// The pages a line of the transcript is about: the one a question was asked
// at, and those the teacher named; children: the methods it goes by. The line
// itself is clicked to go back to it, so they stand under it.
function LinePages({ entry, linked, children }) {
  const { t } = useApp()
  const named = linked ? [...new Map((namedParts(entry.text) ?? []).filter(part => part.name).map(part => [part.name, part.text])).entries()] : []
  if (!entry.page && !named.length && !children) return null
  return <span className="aha-linePages">
    {children}
    {entry.page ? <PageLink target={{ materialId: entry.page.materialId, place: entry.page.place }} title={t('pageOpen')}>📖 {placeWords(t, entry.page)}</PageLink> : null}
    {named.map(([name, text]) => <PageLink key={name} target={{ name }} title={t('pageOpen')}>📖 {text}</PageLink>)}
  </span>
}
