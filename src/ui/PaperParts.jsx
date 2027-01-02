// Parts of the page of a paper to learn from (screens/TestPaper.jsx): a question
// in the list, its words opened up, and the form to mend or add one.

import { useState } from 'react'

import { quoteLine } from '../core/quote.js'
import { groupOf, isAsked, QUESTION_KINDS, scanOf } from '../core/test-paper.js'
import { paperMaterialId } from '../core/test-paper-material.js'
import { Confirm, ErrorLine, Modal, MoreMenu, Spinner } from './components.jsx'
import { ExplainLayer } from './ExplainLayer.jsx'
import { useApp, useJob } from './hooks.js'
import { RichText } from './markdown.jsx'
import { ScanFigure } from './ScanFigure.jsx'
import { STATE_TONES } from './test-paper.js'

export function StateChip({ question }) {
  const { t } = useApp()
  const { state } = question
  return <span className="aha-tag aha-tpState" data-tone={STATE_TONES[state]} title={state === 'hinted' ? t('tpState_hintedTip') : undefined}>{t(`tpState_${state}`)}</span>
}

// 会做 / 要学: what the learner says of a question.
function MarkToggle({ question, onMark }) {
  const { t } = useApp()
  return <span className="aha-tpMark" role="group" aria-label={t('tpMarkLabel', { number: question.number })}>
    {[['can', 'tpCan'], ['learn', 'tpLearn']].map(([mark, label]) => <button key={mark} type="button" data-active={question.mark === mark} aria-pressed={question.mark === mark} onClick={() => onMark(question.id, mark)}>{t(label)}</button>)}
  </span>
}

// A formula cut in two by the end of the line would show its source.
const firstLine = prompt => String(prompt ?? '').split('\n').find(line => line.trim()) ?? ''

// One question in the list. marking: what to learn is still being said, so its
// row says it; open: its words are shown under it.
export function QuestionRow({ paper, question, marking, open, onToggle, onMark, children }) {
  const { t } = useApp()
  const ideas = (question.ideas ?? []).map(id => paper.ideas.find(idea => idea.id === id)?.name).filter(Boolean)
  return <div className="aha-tpQuestion" data-open={open ? 'true' : undefined} data-question={question.id}>
    <div className="aha-tpRow">
      <button type="button" className="aha-tpHead" aria-expanded={open} onClick={onToggle}>
        <b className="aha-tpNumber">{question.number}</b>
        <span className="aha-tpWords">
          <RichText text={firstLine(question.prompt) || t('tpNoWords')} compact />
          <span className="aha-hint">{[t(`tpKind_${question.kind}`), question.points ? t('tpPoints', { points: question.points }) : '', ...ideas].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
      {marking && isAsked(question) ? <MarkToggle question={question} onMark={onMark} /> : <StateChip question={question} />}
    </div>
    {open ? children : null}
  </div>
}

// The answer, once the learner asks to see it: whose it is, how one gets there,
// and a second look by the teacher.
function Answer({ paperId, question, value, onValue }) {
  const { t } = useApp()
  const job = useJob()
  const look = async again => {
    try {
      onValue(await job.run('testpaper/answer-of', { paperId, questionId: question.id, ...(again ? { again } : {}) }))
    } catch {
      // shown below
    }
  }
  if (!value && !job.running && !job.error) return <div><button type="button" className="aha-btn" data-size="sm" onClick={() => look(false)}>{t('tpSeeAnswer')}</button></div>
  return <div className="aha-feedback aha-tpAnswer">
    {job.running ? <Spinner label={t(value ? 'tpAnsweringAgain' : 'tpAnswering')} /> : null}
    {value ? <>
      <RichText text={value.answer} lines compact className="aha-tpKey" />
      <span className="aha-hint">{t(value.from === 'paper' ? 'tpFrom_paper' : 'tpFrom_teacher')}</span>
      {value.differs ? <div className="aha-hint"><RichText text={t('tpDiffers', { text: value.differs })} compact /></div> : null}
      {value.explanation ? <RichText text={value.explanation} lines compact /> : null}
      {value.again && !job.running ? <div className="aha-hint" role="status"><RichText text={value.was ? t('tpAgainOther', { was: value.was }) : t('tpAgainSame')} compact /></div> : null}
    </> : null}
    <ErrorLine error={job.error} />
    {!job.running ? <div><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => look(Boolean(value))}>{t(value ? 'tpAgain' : 'retry')}</button></div> : null}
  </div>
}

// A question opened up: all of its words, its figure as it is printed, where it
// is taught, and what can be done with it.
export function QuestionWords({ detail, question, onMark, onChange, onEdit, onPages }) {
  const { api, t, navigate } = useApp()
  const { paper, course } = detail
  const [answer, setAnswer] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState(null)
  // 「讲这题」: the question as it is asked, once the teacher has worked it out.
  const working = useJob()
  const [explaining, setExplaining] = useState(null)
  const [explained, setExplained] = useState(null)
  const group = groupOf(paper, question)
  const asked = isAsked(question)
  // A page is there to be seen once the browser has drawn it.
  const drawn = new Set(paper.pages.filter(page => page.width).map(page => page.n))
  const scan = drawn.size ? scanOf(paper, question) : null
  const seen = drawn.has(question.page)
  const round = (run, questionIds = [question.id]) => navigate('practice', { paperId: paper.id, run, questionIds })

  async function explain() {
    setError(null)
    try {
      const first = await api.call('testpaper/round', { paperId: paper.id, run: 'back', questionIds: [question.id] })
      const { round: value } = first.job ? await working.run(null, null, { existing: first.job }) : first
      setExplaining(value.items[0])
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    }
  }
  async function remove() {
    setRemoving(false)
    try {
      await api.call('testpaper/question-remove', { paperId: paper.id, questionId: question.id })
      onChange()
    } catch (failure) {
      setError(failure)
    }
  }
  const again = ['back', 'wrong', 'hinted'].includes(question.state)
  return <div className="aha-tpOpen">
    {group ? <details className="aha-tpPassage" open={group.stem.length < 400}><summary>{t('tpPassage')}</summary><RichText text={group.stem} lines compact /></details> : null}
    <RichText text={question.prompt || t('tpNoWords')} lines compact />
    {question.options?.length ? <ol className="aha-tpOptions">{question.options.map((option, index) => <li key={index}><b>{String.fromCharCode(65 + index)}.</b><RichText text={option} compact /></li>)}</ol> : null}
    {scan ? <ScanFigure scan={scan} /> : null}
    {question.cut ? <p className="aha-hint">{t('tpGap_cut', { questions: t('tpNumber', { numbers: question.number }) })}</p> : null}
    {question.lessons?.length ? <p className="aha-hint">{t('tpTaughtIn')}{question.lessons.map((lesson, index) => <span key={lesson.id}>{index ? t('listJoin') : ''}<button type="button" className="aha-link" onClick={() => navigate('lesson', { courseId: course.id, lessonId: lesson.id })}>{lesson.done ? '✓ ' : ''}{lesson.title}</button></span>)}</p> : null}
    {asked ? <Answer paperId={paper.id} question={question} value={answer} onValue={setAnswer} /> : <p className="aha-hint">{t('tpListedHint')}</p>}
    <div className="aha-row" style={{ gap: 6 }}>
      {asked ? <button type="button" className="aha-btn" data-size="sm" data-kind={again ? 'primary' : undefined} onClick={() => round(question.state === 'open' ? 'first' : 'back')}>{t(again ? 'tpDoBack' : 'tpDo')}</button> : null}
      {asked && ['variant', 'done'].includes(question.state) ? <button type="button" className="aha-btn" data-size="sm" data-kind={question.state === 'variant' ? 'primary' : undefined} onClick={() => round('variant')}>{t('tpDoVariant')}</button> : null}
      {asked ? <button type="button" className="aha-btn" data-size="sm" disabled={working.running} onClick={explain}>{working.running ? <span className="aha-spinner" /> : '👩‍🏫 '}{t(working.running ? 'tpAnswering' : 'explainThis')}</button> : null}
      {seen ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => onPages(question)}>{t('tpOnPage', { page: question.page })}</button> : null}
      {asked ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => onMark(question.id, question.mark === 'can' ? 'learn' : 'can')}>{t(question.mark === 'can' ? 'tpMarkLearn' : 'tpMarkCan')}</button> : null}
      <MoreMenu items={[{ label: t('tpEdit'), onSelect: () => onEdit({ question }) }, { label: t('tpAddAfter'), onSelect: () => onEdit({ after: question }) }, { label: t('tpDelete'), danger: true, onSelect: () => setRemoving(true) }]} />
    </div>
    <ErrorLine error={error} />
    {removing ? <Confirm danger text={t('tpDeleteConfirm', { number: question.number })} onCancel={() => setRemoving(false)} onConfirm={remove} /> : null}
    {explaining ? <ExplainLayer request={{ source: explaining.context.source, response: '', shown: { unanswered: true }, sig: explaining.context.sig }} title={quoteLine(explaining.prompt, 80)} language={paper.language}
      record={explaining.context.courseId ? { courseId: explaining.context.courseId, lessonId: explaining.context.lessonId, conceptIds: explaining.conceptIds ?? [] } : null}
      explained={explained} onStarted={setExplained} onClose={() => setExplaining(null)} /> : null}
  </div>
}

// What marks an answer on a paper without a course: its subject.
export const paperScope = paperId => ({ materialIds: [paperMaterialId(paperId)] })

const PICKED = ['choice', 'multi']

// Mends a question that was read wrongly, or adds one that was missed (after:
// the one it comes behind).
export function QuestionForm({ paperId, question = null, after = null, onDone, onClose }) {
  const { api, t } = useApp()
  const [value, setValue] = useState(() => ({ number: question?.number ?? '', kind: question?.kind ?? after?.kind ?? 'choice', prompt: question?.prompt ?? '', options: (question?.options ?? []).join('\n'), points: question?.points ? String(question.points) : '', answer: null }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const set = field => event => { const { value: next } = event.currentTarget; setValue(current => ({ ...current, [field]: next })) }
  const options = value.options.split('\n').map(line => line.trim()).filter(Boolean)
  const ready = value.number.trim() && (value.prompt.trim() || options.length > 1) && (!PICKED.includes(value.kind) || options.length > 1)
  async function save(event) {
    event?.preventDefault()
    if (!ready || saving) return
    setSaving(true)
    setError(null)
    try {
      await api.call('testpaper/question', { paperId, question: { ...(question ? { id: question.id } : {}), number: value.number, kind: value.kind, prompt: value.prompt, options: PICKED.includes(value.kind) ? options : [], points: value.points, ...(value.answer === null ? {} : { answer: value.answer }) }, ...(after ? { after: after.id } : {}) })
      onDone()
    } catch (failure) {
      setError(failure)
      setSaving(false)
    }
  }
  return <Modal title={t(question ? 'tpEdit' : 'tpAddTitle')} onClose={onClose} width={640} footer={<>
    <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!ready || saving} onClick={save}>{t('save')}</button>
  </>}>
    <form className="aha-col" onSubmit={save}>
      <div className="aha-row aha-tpFields">
        <label>{t('tpFieldNumber')}<input className="aha-input" value={value.number} maxLength={8} autoFocus={!question} onChange={set('number')} /></label>
        <label>{t('tpFieldKind')}<select className="aha-select" value={value.kind} onChange={set('kind')}>{QUESTION_KINDS.map(kind => <option key={kind} value={kind}>{t(`tpKind_${kind}`)}</option>)}</select></label>
        <label>{t('tpFieldPoints')}<input className="aha-input" value={value.points} inputMode="decimal" maxLength={6} onChange={set('points')} /></label>
      </div>
      <label className="aha-col" style={{ gap: 4 }}>{t('tpFieldPrompt')}<textarea className="aha-textarea" rows={5} value={value.prompt} onChange={set('prompt')} /><span className="aha-hint">{t('tpFieldPromptHint')}</span></label>
      {/\$[^$\n]+\$/u.test(value.prompt) ? <div className="aha-workPreview" aria-label={t('workPreview')}><RichText text={value.prompt} compact /></div> : null}
      {PICKED.includes(value.kind) ? <label className="aha-col" style={{ gap: 4 }}>{t('tpFieldOptions')}<textarea className="aha-textarea" rows={4} value={value.options} onChange={set('options')} /></label> : null}
      <label className="aha-col" style={{ gap: 4 }}>{t('tpFieldAnswer')}<textarea className="aha-textarea" rows={2} value={value.answer ?? ''} placeholder={t(question?.answer === 'paper' ? 'tpFieldAnswerKept' : 'tpFieldAnswerHint')} onChange={set('answer')} /></label>
      {question?.tries ? <p className="aha-hint">{t('tpEditAnew')}</p> : null}
      <ErrorLine error={error} />
    </form>
  </Modal>
}
