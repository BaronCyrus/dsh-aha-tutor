import { useContext, useEffect, useMemo, useRef, useState } from 'react'

import { gradeObjective, wrongLabel } from '../core/grading.js'
import { questionWords } from '../core/item-fix.js'
import { itemWords, namedMethods } from '../core/method-names.js'
import { isPictureFile, QUESTION_PICTURES } from '../core/pictures.js'
import { ErrorLine } from './components.jsx'
import { useApp } from './hooks.js'
import { Icon } from './icons.jsx'
import { blankResponse, canTakeBack, fixedLines, ITEM_VERDICT_KEYS } from './item-check.js'
import { RichText } from './markdown.jsx'
import { MethodsContext, MethodTags, useMethods } from './methods.jsx'
import { PictureChips, TurnPictures, unusableAlone, useFileDrop, usePictureUploads } from './pictures.jsx'
import { plotSvg } from './plot.js'
import { sanitizeSvg } from './sanitize.js'
import { ScanFigure } from './ScanFigure.jsx'
import { VoiceButton } from './VoiceButton.jsx'

const CONFIDENCE = [['sure', 'confSure'], ['unsure', 'confUnsure'], ['guess', 'confGuess']]

// One question. onResult({ score, correct, confidence, timeMs, hintsUsed,
// errorTag, misconception, response, given }) fires once when the answer is
// checked (given: the answer as picked, an option id, a list or text); a
// "work" item (a written-out working) adds wrongStep, why and fix.
// keyboard: 1–9 pick an option, Enter submits or continues, H shows a hint
// (for the one card on screen).
// onExplain(), when given, offers 「讲这题」 once the answer is graded (more
// prominent when it was not right). onChallenge(note), when given, offers
// "Something wrong with this question?" once the answer is graded; check is that question's check as
// the screen follows it ({ status: 'checking' | 'done' | 'failed', verdict,
// summary, explanation, item, result, error, note }). A check that fixed the
// question or graded the answer again shows the fixed question and the new
// grade.
//
// An open answer the teacher cannot grade without asking back stays open:
// the learner sees what it asks and adds to the answer, or sees the model
// answer with nothing counted (a result with unscored: true and the
// question as doubt).
//
// onTakeBack(), when given, offers 「点错了，撤回」 on an answer that was not
// right. Once it is done, whoever keeps the round says so with takenBack:
// the question is open again with the answer as it was given, and what it
// gets now counts for nothing (its result has takenBack: true). comesBack:
// a missed question is asked again another day, which the learner is told.
// draft: an object that keeps what the learner put in, for a round that may
// come back to the question.
// skipLabel: what passing the question over is called, where that is an answer.
// from: the course, lesson or unit, or the materials it is from ({ courseId,
// lessonId, unitId, materialIds }): the teacher's comment goes by how the
// learner wants to be taught there, and by their methods for its subject. Once
// it is answered, the methods its explanation or that comment goes by are
// named, and the learner can improve one of theirs with the question.
export function ItemCard({ item: asked, language, from, onResult, onContinue, continueLabel, skipLabel, askConfidence = true, compact = false, keyboard = false, onExplain, onChallenge, onTakeBack, takenBack = false, comesBack = false, draft = null, check = null, allowPictures = false }) {
  const { api, t } = useApp()
  const item = check?.item ?? asked
  const [response, setResponse] = useState(() => draft?.response ?? blankResponse(asked))
  const [confidence, setConfidence] = useState(draft?.confidence ?? null)
  const [hints, setHints] = useState(draft?.hints ?? 0)
  const [ownResult, setResult] = useState(null)
  // false, 'first', or 'again' while the teacher looks more closely.
  const [grading, setGrading] = useState(false)
  // What the teacher asked back: { question, grade, given }, given being the
  // answer it was about.
  const [asking, setAsking] = useState(null)
  const [error, setError] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [nudge, setNudge] = useState(false)
  // The note of "Something wrong with this question?" while its box is open.
  const [doubt, setDoubt] = useState(null)
  const started = useRef(Date.now())
  const result = ownResult && check?.result ? check.result : ownResult
  const reopened = takenBack && !result
  // How sure the learner is matters only for an answer that counts.
  const asksSure = askConfidence && !takenBack
  // What the teacher asks, or the answer shown instead, may be out of sight
  // below; in a card that scrolls (a check in class) so may any result.
  const said = useRef(null)
  useEffect(() => {
    if (asking || result?.unscored || reopened || (result && said.current?.closest?.('.aha-checkCard'))) said.current?.scrollIntoView?.({ block: 'nearest' })
  }, [asking, result, reopened])
  const written = item.kind === 'short' || item.kind === 'work'
  const uploads = usePictureUploads(draft?.pictures, { answer: true })
  useEffect(() => { if (draft) Object.assign(draft, { response, confidence, hints, pictures: uploads.ready }) })
  const picker = useRef(null)
  const camera = useRef(null)
  const canAttach = allowPictures && written && !result
  function addPictures({ files }) {
    if (!canAttach || grading) return
    const photos = files.filter(file => isPictureFile(file))
    setError(photos.length < files.length ? { code: 'picture-unsupported' } : null)
    uploads.add(photos)
  }
  const drop = useFileDrop(addPictures)
  function pick(event) {
    addPictures({ files: [...event.currentTarget.files] })
    event.currentTarget.value = ''
  }

  const shown = useRef(asked)
  useEffect(() => {
    if (shown.current === asked) return
    shown.current = asked
    setResponse(blankResponse(asked))
    setConfidence(null)
    setHints(0)
    setResult(null)
    setError(null)
    setNudge(false)
    setDoubt(null)
    setAsking(null)
    uploads.clear()
    started.current = Date.now()
  }, [asked])

  const photos = canAttach && uploads.ready.length > 0
  const readable = photos && !unusableAlone(uploads.ready)
  const answered = item.kind === 'multi' ? response.length > 0 : item.kind === 'order' ? true : String(response).trim() !== '' || readable
  const given = JSON.stringify([response, uploads.ready.map(picture => picture.id)])
  // Asked back, the same answer again would only be asked about again.
  const ready = answered && !uploads.busy && !uploads.items.some(entry => entry.status === 'failed') && (!asksSure || confidence) && asking?.given !== given

  function finish(outcome, timeMs) {
    const full = { ...outcome, response: typeof response === 'string' ? response : undefined, given: response, confidence: confidence ?? undefined, timeMs, hintsUsed: hints, ...(takenBack ? { takenBack: true } : {}) }
    setAsking(null)
    setResult(full)
    onResult?.(full)
  }

  // The model answer now, with nothing counted.
  function reveal() {
    if (!asking || grading || result) return
    finish({ score: 0, correct: false, partial: false, unscored: true, doubt: asking.question, feedback: asking.grade.feedback, ...(asking.grade.pictures?.length ? { pictures: asking.grade.pictures } : {}) }, asking.timeMs)
  }

  async function submit() {
    if (!ready || result || grading) return
    // Answering what the teacher asked back is no hesitation.
    const timeMs = asking?.timeMs ?? Date.now() - started.current
    let outcome
    if (written) {
      setGrading('first')
      setError(null)
      try {
        const payload = {
          item: { kind: item.kind, prompt: item.prompt, answer: item.answer, rubric: item.rubric, ...(item.scan?.about ? { scan: { about: item.scan.about } } : {}) }, response, language,
          ...(from ? { scope: from } : {}),
          ...(photos ? { pictureIds: uploads.ready.map(picture => picture.id) } : {}),
        }
        let graded = await api.call('lesson/grade', payload)
        if (graded.unsure) {
          // Not sure: a closer look first. If that fails, the question stands.
          setGrading('again')
          const first = graded
          graded = await api.call('lesson/grade', { ...payload, doubt: first.unsure }).catch(() => first)
        }
        if (graded.unsure) {
          setAsking({ question: graded.unsure, grade: graded, given, timeMs })
          setGrading(false)
          return
        }
        outcome = { score: graded.score, correct: graded.verdict === 'correct', partial: graded.verdict === 'partial', feedback: graded.feedback, errorTag: graded.errorTag, misconception: graded.misconception }
        if (graded.pictures?.length) outcome.pictures = graded.pictures
        if (item.kind === 'work') Object.assign(outcome, { wrongStep: graded.wrongStep ?? '', why: graded.why ?? '', fix: graded.fix ?? '' })
      } catch (failure) {
        setError(failure)
        setGrading(false)
        return
      }
      setGrading(false)
    } else {
      const graded = gradeObjective(item, response)
      outcome = { score: graded.score, correct: graded.correct, partial: !graded.correct && graded.score > 0, errorTag: graded.correct ? '' : wrongLabel(item, response) }
    }
    finish(outcome, timeMs)
  }

  // Given by mistake: what the answer changed is put back first, then the
  // question is open again.
  async function takeBack() {
    if (undoing) return
    setUndoing(true)
    setError(null)
    try {
      await onTakeBack()
      setResult(null)
      setDoubt(null)
    } catch (failure) {
      setError(failure)
    }
    setUndoing(false)
  }

  function sendDoubt(event) {
    event?.preventDefault()
    if (doubt === null) return
    const note = doubt.trim()
    setDoubt(null)
    onChallenge?.(note)
  }

  const toggle = id => setResponse(current => (current.includes(id) ? current.filter(value => value !== id) : [...current, id]))

  // The keyboard reads the latest state through a ref, so the listener is
  // registered once per item.
  const keys = useRef(null)
  keys.current = { result, ready, answered, confidence, hints, submit, toggle, onContinue }
  useEffect(() => {
    if (!keyboard) return undefined
    const onKey = event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      const state = keys.current
      const target = event.target
      const typing = target instanceof HTMLElement && (/^(input|textarea|select)$/iu.test(target.tagName) || target.isContentEditable)
      if (event.key === 'Enter') {
        // Inputs submit on their own; a textarea takes the newline.
        if (typing || (target instanceof HTMLElement && target.closest('.aha-answerBox, .aha-turnPictures, .aha-modal'))) return
        if (state.result) {
          if (state.onContinue) {
            event.preventDefault()
            state.onContinue()
          }
        } else if (state.ready) {
          event.preventDefault()
          state.submit()
        } else if (state.answered && asksSure && !state.confidence) {
          setNudge(true)
        }
        return
      }
      if (typing || state.result) return
      if (/^[1-9]$/u.test(event.key) && (item.kind === 'choice' || item.kind === 'multi')) {
        const option = item.options[Number(event.key) - 1]
        if (!option) return
        event.preventDefault()
        if (item.kind === 'multi') state.toggle(option.id)
        else setResponse(option.id)
      } else if ((event.key === 'h' || event.key === 'H') && state.hints < (item.hints?.length ?? 0)) {
        event.preventDefault()
        setHints(count => count + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keyboard, item, asksSure])
  const move = (index, delta) => setResponse(current => {
    const next = [...current]
    const target = index + delta
    if (target < 0 || target >= next.length) return current
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  })

  const optionState = option => {
    if (!result) return undefined
    const expected = Array.isArray(item.answer) ? item.answer : [item.answer]
    if (expected.includes(option.id)) return 'right'
    const picked = Array.isArray(response) ? response.includes(option.id) : response === option.id
    return picked ? 'wrong' : undefined
  }

  const checking = check?.status === 'checking'
  const flags = {
    explain: Boolean(onExplain),
    challenge: Boolean(onChallenge) && doubt === null && !checking,
    takeBack: Boolean(onTakeBack) && canTakeBack(result) && doubt === null && !checking,
  }

  const methods = useMethods(from, Boolean(result))
  const named = useMemo(() => (result ? namedMethods([itemWords(item), result.feedback, result.why].filter(Boolean).join('\n'), methods) : []), [item, result, methods])
  const card = useContext(MethodsContext)
  const about = () => questionWords(item, { given: result.given, told: result.feedback })
  const improve = card && methods.some(method => method.on) ? () => card.open({ id: named.find(method => method.on)?.id ?? null, scope: from, about, view: 'try' }) : null

  // A question of a paper to learn from, or a variant of one, has parts on lines
  // of their own.
  const printed = Boolean(item.key || item.context?.paperId)
  const fixed = item.fixed ? fixedLines(t, item) : []
  const fixedTitle = fixed.length ? `${t('fixedWasItem')}\n${fixed.join('\n')}` : ''

  return <div className="aha-col" style={{ gap: compact ? 8 : 12 }}>
    {item.fixed ? <div><span className="aha-itemFixed" tabIndex={0} title={fixedTitle} aria-label={`${t('fixed')}. ${fixedTitle}`}>✎ {t('fixed')}</span></div> : null}
    <RichText text={item.prompt} lines={printed} compact className="aha-itemPrompt" />
    {item.svg ? <ItemFigure svg={item.svg} /> : item.plot ? <ItemFigure plot={item.plot} /> : null}
    {item.scan ? <ScanFigure scan={item.scan} /> : null}
    {/* Options look the same either way, so a multi-select question says so. */}
    {item.kind === 'multi' ? <span className="aha-hint">{t('pickSeveral')}</span> : null}
    {(item.kind === 'choice' || item.kind === 'multi') ? <div className="aha-col aha-options" style={{ gap: 6 }} data-grid={item.options.every(option => option.text.length <= 22)}>
      {item.options.map(option => {
        const selected = item.kind === 'multi' ? response.includes(option.id) : response === option.id
        const state = optionState(option)
        return <button key={option.id} type="button" className="aha-option" data-quote="true" data-active={selected} disabled={Boolean(result)}
          style={state === 'right' ? { borderColor: 'var(--aha-ok)' } : state === 'wrong' ? { borderColor: 'var(--aha-bad)' } : undefined}
          onClick={() => (item.kind === 'multi' ? toggle(option.id) : setResponse(option.id))}>
          <span className="aha-row" style={{ gap: 8, flexWrap: 'nowrap' }}><b>{option.id.toUpperCase()}.</b><RichText text={option.text} compact /></span>
        </button>
      })}
    </div> : null}
    {item.kind === 'order' ? <div className="aha-col" style={{ gap: 6 }}>
      {response.map((id, index) => {
        const option = item.options.find(entry => entry.id === id)
        return <div key={id} className="aha-option" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}><RichText text={option?.text ?? id} compact /></span>
          {!result ? <><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => move(index, -1)} aria-label={t('moveUp')}>↑</button><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => move(index, 1)} aria-label={t('moveDown')}>↓</button></> : null}
        </div>
      })}
    </div> : null}
    {item.kind === 'blank' || item.kind === 'number' ? <div className="aha-row">
      <input className="aha-input" style={{ maxWidth: 360 }} value={response} disabled={Boolean(result)} placeholder={t('yourAnswer')} inputMode={item.kind === 'number' ? 'decimal' : undefined}
        onChange={event => setResponse(event.currentTarget.value)} onKeyDown={event => { if (event.key === 'Enter') submit() }} />
      {item.unit ? <span className="aha-hint">{item.unit}</span> : null}
    </div> : null}
    {written ? <div className="aha-col aha-answerBox" style={{ gap: 6 }} {...(canAttach ? drop.box : {})}>
      {!result?.pictures?.length || response.trim() ? <textarea className={item.kind === 'work' ? 'aha-textarea aha-work' : 'aha-textarea'} rows={item.kind === 'work' ? 6 : undefined}
        value={response} disabled={Boolean(result) || grading} aria-label={t('yourAnswer')} placeholder={t(readable ? 'answerSupplement' : item.kind === 'work' ? 'workPlaceholder' : 'yourAnswer')}
        onPaste={canAttach ? drop.paste : undefined} onChange={event => setResponse(event.currentTarget.value)} /> : null}
      {canAttach ? <>
        <PictureChips uploads={uploads} answer disabled={grading} />
        <div className="aha-row aha-answerTools">
          <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={pick} />
          <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={pick} />
          <button type="button" className="aha-btn" data-size="sm" disabled={grading || uploads.ready.length >= QUESTION_PICTURES} onClick={() => picker.current?.click()}><Icon name="upload" size={15} />{t('attachAnswer')}</button>
          <button type="button" className="aha-btn aha-camera" data-size="sm" disabled={grading || uploads.ready.length >= QUESTION_PICTURES} onClick={() => camera.current?.click()}>{t('takeAnswerPhoto')}</button>
          <span className="aha-hint">{t('answerPicturesHint', { max: QUESTION_PICTURES })}</span>
        </div>
        {drop.box['data-over'] ? <div className="aha-dropCover" aria-hidden="true">{t('dropToAttach')}</div> : null}
      </> : null}
      {result?.pictures?.length ? <TurnPictures answer pictures={result.pictures} /> : null}
      {item.kind === 'work' && !result && /\$[^$\n]+\$/u.test(response) ? <div className="aha-workPreview" aria-label={t('workPreview')}>
        {response.split('\n').filter(line => line.trim()).map((line, index) => <RichText key={index} text={line} compact />)}
      </div> : null}
    </div> : null}

    {item.hints?.length && !result ? <div className="aha-col" style={{ gap: 4 }}>
      {item.hints.slice(0, hints).map((hint, index) => <div key={index} className="aha-hint aha-itemHint"><span aria-hidden="true">💡</span><RichText text={hint} compact /></div>)}
      {hints < item.hints.length ? <div><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setHints(count => count + 1)}>{t('hint')} ({hints + 1}/{item.hints.length})</button></div> : null}
    </div> : null}

    {asksSure && !result ? <div className="aha-row aha-confidence" style={{ gap: 6 }} data-nudge={nudge && !confidence ? 'true' : undefined}>
      <span className="aha-hint">{t('confidence')}</span>
      {CONFIDENCE.map(([value, key]) => <button key={value} type="button" className="aha-chip" data-active={confidence === value} onClick={() => { setConfidence(value); setNudge(false) }}>{t(key)}</button>)}
    </div> : null}

    <ErrorLine error={error} />
    {asking && !result ? <div ref={said} className="aha-feedback aha-askBack" role="status">
      <b>{t('unsureTitle')}</b>
      <RichText text={asking.question} compact />
      <span className="aha-hint">{t('unsureHint')}</span>
    </div> : reopened ? <div ref={said} className="aha-feedback aha-takenBack" role="status">
      <b>{t('takenBack')}</b>
      <span className="aha-hint">{t(comesBack ? 'takenBackHint' : 'takenBackHintPlain')}</span>
    </div> : null}
    {result ? <div ref={said} className="aha-feedback" data-ok={result.unscored ? undefined : result.correct ? 'true' : result.partial ? undefined : 'false'}>
      <b>{result.unscored ? t('unsureResult') : result.correct ? t('correct') : result.partial ? t('partial') : t('incorrect')}{result.regraded ? t('regraded') : ''}{result.takenBack && !result.unscored ? t('notCounted') : ''}</b>
      {result.feedback ? <RichText text={result.feedback} compact /> : null}
      {result.unscored && item.answer ? <div className="aha-modelAnswer"><span className="aha-hint">{t('reportModelAnswer')}</span><RichText text={String(item.answer)} lines={printed} compact /></div> : null}
      {item.explanation ? <RichText text={item.explanation} lines={printed} compact /> : null}
      {result.wrongStep ? <div className="aha-wrongStep">
        <span className="aha-hint">{t('wrongStep')}</span>
        <RichText text={result.wrongStep} compact />
        {result.why ? <RichText text={result.why} compact /> : null}
        {result.fix ? <><span className="aha-hint">{t('fixedStep')}</span><RichText text={result.fix} compact /></> : null}
      </div> : null}
      {item.kind !== 'short' && item.kind !== 'work' && !result.correct ? <RichText text={answerLabel(item)} compact className="aha-hint" /> : null}
      {item.key ? <span className="aha-hint">{t(item.key.from === 'paper' ? 'tpKeyPaper' : 'tpKeyTeacher')}{item.key.differs ? <RichText text={t('tpDiffers', { text: item.key.differs })} compact /> : null}</span> : null}
      {named.length ? <div className="aha-methodTags"><MethodTags methods={named} scope={from} about={about} /></div> : null}
      {flags.explain || flags.challenge || flags.takeBack || improve ? <div className="aha-feedbackActions">
        {flags.explain ? <button type="button" className="aha-itemFlag aha-explainFlag" data-strong={result.correct || result.unscored ? undefined : 'true'} onClick={() => onExplain()}>👩‍🏫 {t('explainThis')}</button> : null}
        {flags.challenge ? <button type="button" className="aha-itemFlag" data-strong={result.unscored ? 'true' : undefined} onClick={() => setDoubt('')}>🧐 {t(result.unscored ? 'unsureCheck' : 'itemChallenge')}</button> : null}
        {improve ? <button type="button" className="aha-itemFlag" title={t('methodImproveHint')} onClick={improve}>📐 {t('methodImprove')}</button> : null}
        {flags.takeBack ? <button type="button" className="aha-itemFlag" title={t(comesBack ? 'takeBackTip' : 'takeBackTipPlain')} disabled={undoing} onClick={takeBack}>↩ {t('takeBack')}</button> : null}
      </div> : null}
    </div> : null}

    {result && doubt !== null ? <form className="aha-challengeBox aha-itemChallenge" onSubmit={sendDoubt}>
      <b>{t(result.unscored ? 'unsureCheckTitle' : 'itemChallengeTitle')}</b>
      <textarea className="aha-textarea" rows={2} autoFocus value={doubt} placeholder={t(result.unscored ? 'unsureCheckPlaceholder' : 'itemChallengePlaceholder')}
        onChange={event => { const note = event.currentTarget.value; setDoubt(current => (current === null ? current : note)) }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) sendDoubt(event); if (event.key === 'Escape') setDoubt(null) }} />
      <div className="aha-challengeActions">
        <VoiceButton onText={said => setDoubt(current => (current === null ? current : current.trim() ? `${current.trimEnd()} ${said}` : said))} />
        <span className="aha-challengeHint">{t('itemChallengeHint')}</span>
        <button type="button" className="aha-btn" data-kind="ghost" onClick={() => setDoubt(null)}>{t('cancel')}</button>
        <button type="submit" className="aha-btn" data-kind="primary">{t('challengeSend')}</button>
      </div>
    </form> : null}

    {result && check?.status ? <div className="aha-itemCheck" data-verdict={check.status === 'done' ? check.verdict : undefined} role="status">
      <span className="aha-hint">{t('itemCheckTitle')}</span>
      {check.status === 'checking' ? <span className="aha-row" style={{ gap: 6 }}><span className="aha-spinner" />{t('itemChecking')}</span> : null}
      {check.status === 'done' ? <>
        <b>{t(ITEM_VERDICT_KEYS[check.verdict] ?? ITEM_VERDICT_KEYS.right)}</b>
        {check.summary ? <RichText text={check.summary} compact /> : null}
        {check.explanation ? <RichText text={check.explanation} compact /> : null}
        {check.earlier ? <span className="aha-hint">{t('itemCheckEarlier', { count: check.earlier }).trim()}</span> : null}
      </> : null}
      {check.status === 'failed' ? <div className="aha-row" style={{ gap: 6 }}>
        <ErrorLine error={check.error} />
        <button type="button" className="aha-btn" data-size="sm" onClick={() => onChallenge?.(check.note ?? '')}>{t('retry')}</button>
      </div> : null}
    </div> : null}

    <div className="aha-row aha-itemActions">
      {!result ? <button type="button" className="aha-btn" data-kind="primary" disabled={!ready || Boolean(grading)} onClick={submit}>{grading ? <><span className="aha-spinner" />{t(grading === 'again' ? 'gradingAgain' : 'grading')}</> : t(asking ? 'unsureResubmit' : 'submit')}</button> : null}
      {!result && asking ? <button type="button" className="aha-btn" disabled={Boolean(grading)} onClick={reveal}>{t('unsureReveal')}</button> : null}
      {result && onContinue ? <button type="button" className="aha-btn" data-kind="primary" onClick={onContinue}>{continueLabel ?? t('continue')}</button> : null}
      {!result && !asking && onContinue ? <button type="button" className="aha-btn" data-kind={takenBack ? undefined : 'ghost'} disabled={Boolean(grading)} onClick={onContinue}>{takenBack ? continueLabel ?? t('continue') : skipLabel ?? t('skip')}</button> : null}
    </div>
  </div>
}

// Above the next question: the last answer (to question n) was not right,
// and can still be taken back until the next one is given. onTakeBack()
// takes the learner back to it.
export function SlipLine({ n, onTakeBack }) {
  const { t } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function takeBack() {
    setBusy(true)
    setError(null)
    try {
      await onTakeBack()
    } catch (failure) {
      setError(failure)
      setBusy(false)
    }
  }
  return <div className="aha-slip" role="status">
    <span className="aha-hint">{t('takeBackAsk', { n })}</span>
    <button type="button" className="aha-itemFlag" disabled={busy} onClick={takeBack}>↩ {t('takeBackDo')}</button>
    <ErrorLine error={error} />
  </div>
}

// A figure drawn by the model, only through the SVG allow-list, or a plot
// computed from its formulas, on paper so its ink stays readable in the dark
// theme.
export function ItemFigure({ svg, plot }) {
  const safe = useMemo(() => sanitizeSvg(plot ? plotSvg(plot) : svg), [svg, plot])
  return safe ? <div className="aha-itemFigure" dangerouslySetInnerHTML={{ __html: safe }} /> : null
}

function answerLabel(item) {
  if (item.kind === 'choice') return `✔ ${item.answer.toUpperCase()}. ${item.options.find(option => option.id === item.answer)?.text ?? ''}`
  if (item.kind === 'multi') return `✔ ${item.answer.map(id => id.toUpperCase()).join(', ')}`
  if (item.kind === 'order') return `✔ ${item.answer.map(id => item.options.find(option => option.id === id)?.text ?? id).join(' → ')}`
  if (item.kind === 'number') return `✔ ${item.answer}${item.unit ? ` ${item.unit}` : ''}`
  if (item.kind === 'blank') return `✔ ${item.answer.join(' / ')}`
  return ''
}
