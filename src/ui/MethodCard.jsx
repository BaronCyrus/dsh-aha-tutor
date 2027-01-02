// A method, opened from where it is at work or from the library: what it says
// and where it is from, a question tried on it that may change it, and what it
// was before each change, which can be taken back (host/methods.js).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { changesOf, methodMark } from '../core/methods.js'
import { isPictureFile } from '../core/pictures.js'
import { ErrorLine, Modal, Spinner } from './components.jsx'
import { useApp, useJob, useLoad, useTopLayer } from './hooks.js'
import { RichText } from './markdown.jsx'
import { MethodBody, MethodChanges, MethodForm, MethodSources } from './MethodParts.jsx'
import { MethodsContext, methodsChanged, useMethods } from './methods.jsx'
import { PagesProvider } from './PageLayer.jsx'
import { PictureChips, useFileDrop, usePictureUploads } from './pictures.jsx'
import { subjectName } from './subjects.js'
import { typingInto } from './talk-key.js'

// Opens a method over whatever names it. screen: a new value closes it.
export function MethodsProvider({ screen, children }) {
  const [request, setRequest] = useState(null)
  const opened = useRef(0)
  const value = useMemo(() => ({ open: wanted => { opened.current += 1; setRequest(wanted) } }), [])
  const close = useCallback(() => setRequest(null), [])
  useEffect(() => setRequest(null), [screen])
  return <MethodsContext.Provider value={value}>
    {children}
    {request ? <MethodCard key={opened.current} {...request} onClose={close} /> : null}
  </MethodsContext.Provider>
}

// id: the method, or null for the learner to say which one the question is to
// improve (scope: those that may be at work there). about: the question at hand
// ({ question, answer, response, board, pictureIds }, all optional, with what
// the teacher found missing in the method as `note`, or a function that gives
// it); without one the learner gives it here. view: what it opens at,
// 'method', 'try' or 'history'.
export function MethodCard({ id: given = null, scope = null, about = null, view: first = 'method', onClose }) {
  const { api, t } = useApp()
  const [id, setId] = useState(given)
  const [view, setView] = useState(first)
  // Asked about a question at hand, another method may be the one to improve.
  const choices = useMethods(scope, Boolean(about)).filter(method => method.on)
  const only = !id && choices.length === 1 ? choices[0].id : null
  useEffect(() => { if (only) setId(only) }, [only])
  const detail = useLoad(() => (id ? api.call('method/get', { id }) : null), [api, id])
  const method = detail.value?.method?.id === id ? detail.value.method : null
  const [editing, setEditing] = useState(false)
  // Changed just now, which can be taken back at once.
  const [fresh, setFresh] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  function took(saved, words) {
    detail.setValue(current => ({ ...current, method: saved }))
    setFresh(words)
    setError(null)
    setView('method')
    methodsChanged(api)
  }
  async function act(endpoint, payload, words) {
    setBusy(true)
    setError(null)
    try {
      took((await api.call(endpoint, { id, ...payload })).method, words)
    } catch (failure) {
      setError(failure)
    }
    setBusy(false)
  }

  // The keyboard is the card's while it is open: the lesson or the question
  // under it has keys of its own.
  const closing = useRef(onClose)
  closing.current = onClose
  const box = useRef(null)
  const onTop = useTopLayer()
  useEffect(() => {
    const before = document.activeElement
    // The card lies over the page, wherever on it this is.
    box.current?.focus?.({ preventScroll: true })
    const onKey = event => {
      if (!onTop() || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      const typing = typingInto(event.target)
      // Out of the box being typed in first, then the card; a form over the
      // card has its own buttons.
      if (event.key === 'Escape') {
        if (typing) event.target.blur()
        else if (box.current?.querySelectorAll('.aha-modal').length === 1) closing.current()
      } else if (typing) return
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  const count = method?.past?.length ?? 0
  const title = view === 'try' ? method && choices.length < 2 ? t('methodTryTitleOf', { name: t('courseQuoted', { name: method.title }) }) : t('methodTryTitle') : view === 'history' ? t('methodHistoryTitle', { title: method?.title ?? '' }) : method?.title ?? t('libraryMethods')
  const whole = <button type="button" className="aha-btn" data-kind="ghost" onClick={() => setView('method')}>{t('methodShow')}</button>
  return <div ref={box} className="aha-methodLayer" tabIndex={-1}><PagesProvider>
    <Modal title={title} onClose={onClose} width={680} footer={!method || view === 'try' ? null : view === 'history' ? whole : <>
      {count ? <button type="button" className="aha-btn" data-kind="ghost" onClick={() => setView('history')}>{t('methodHistory', { count })}</button> : null}
      <button type="button" className="aha-btn" onClick={() => setEditing(true)}>{t('methodEdit')}</button>
      <button type="button" className="aha-btn" data-kind={about ? 'primary' : undefined} onClick={() => setView('try')}>{t(about ? 'methodTryThis' : 'methodTryOne')}</button>
    </>}>
      {view === 'try' && choices.length > 1 ? <label className="aha-label">{t('methodTryWhich')}
        <select className="aha-select" value={id ?? ''} onChange={event => setId(event.currentTarget.value || null)}>
          {id ? null : <option value="">{t('methodTryPick')}</option>}
          {choices.some(entry => entry.id === id) || !method ? null : <option value={id}>{method.title}</option>}
          {choices.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </select>
      </label> : null}
      {id && detail.loading && !method ? <Spinner label={t('loading')} /> : null}
      {method ? view === 'try' ? <TryMethod key={method.id} method={method} about={about} onKept={saved => took(saved, 'methodTryKept')} onChanged={detail.reload} onShow={() => setView('method')} />
        : view === 'history' ? <History method={method} busy={busy} onBack={n => act('method/back', { n }, 'methodWentBack')} />
          : <>
            <div className="aha-row" style={{ gap: 6 }}>
              <span className="aha-tag">{method.subject ? subjectName(t, method.subject) : t('methodGeneral')}</span>
              {method.on ? null : <span className="aha-tag" data-tone="warn" title={t('methodOffHint')}>{t('methodIsOff')}</span>}
              <MethodSources sources={method.sources} gone={detail.value.gone} />
            </div>
            {fresh ? <div className="aha-feedback aha-methodFresh" data-ok="true" role="status"><span>{t(fresh)}</span>
              {count ? <button type="button" className="aha-textLink" disabled={busy} onClick={() => act('method/back', { n: method.past[0].n }, 'methodWentBack')}>{t('methodTakeBack')}</button> : null}</div> : null}
            <MethodBody method={method} />
          </> : null}
      <ErrorLine error={error ?? detail.error} />
    </Modal>
    {editing && method ? <EditMethod method={method} onSaved={saved => { setEditing(false); took(saved, 'methodEdited') }} onClose={() => setEditing(false)} /> : null}
  </PagesProvider></div>
}

// tried: the change is one a question led to ({ mark, why, question }), which
// the learner changes before keeping it.
function EditMethod({ method, tried = null, onSaved, onClose }) {
  const { api, t } = useApp()
  const filing = useLoad(() => api.call('library/filing'), [api])
  const save = async said => onSaved((await api.call('method/save', { id: method.id, method: said, ...(tried ? { tried } : {}) })).method)
  return <MethodForm title={t('methodEditTitle')} method={method} own={filing.value?.own ?? []} onSave={save} onClose={onClose} />
}

// What was changed in a method, the latest first, and the way back to what it
// was before any of it.
function History({ method, busy, onBack }) {
  const { t, language } = useApp()
  const changes = changesOf(method)
  const when = at => (at ? new Date(at).toLocaleString(language === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' }) : '')
  const now = methodMark(method)
  return <ol className="aha-methodHistory">
    {changes.map((change, index) => {
      const to = change.how === 'back' ? changes.find(entry => entry.n === change.to) : null
      return <li key={change.n}>
        <div className="aha-spread">
          <span><b>{t(`methodChange_${change.how}`)}</b> <span className="aha-hint">{when(change.at)}{to ? ` · ${t('methodBackTo', { when: when(to.at) })}` : ''}</span></span>
          {/* Nothing would change where it says now what it said then. */}
          {methodMark(change.was) === now ? null : <button type="button" className="aha-btn" data-size="sm" disabled={busy} onClick={() => onBack(change.n)}>{t(index ? 'methodGoBack' : 'methodTakeBack')}</button>}
        </div>
        {change.why ? <p className="aha-hint">{change.why}</p> : null}
        {change.question ? <p className="aha-hint">{t('methodChangeQuestion', { question: change.question })}</p> : null}
        <MethodChanges before={change.was} after={change.is} />
      </li>
    })}
  </ol>
}

const nothing = value => !value?.question && !value?.board && !value?.pictureIds?.length
// The options of a question stand in lines of their own, as they were written
// (a backslash ends a line in Markdown); the lines of a table stay together.
const inLines = text => text.replace(/(?<=[^\n|])\n(?=[^\n|])/gu, '\\\n')

// A question tried on the method: the one at hand (about), or one the learner
// gives here, in words or as photos. What would change is shown first, and
// kept, changed or dropped by the learner. onChanged: the method is another
// one by now, and has to be read again.
function TryMethod({ method, about, onKept, onChanged, onShow }) {
  const { api, t } = useApp()
  const job = useJob()
  const [given] = useState(() => (typeof about === 'function' ? about() : about))
  const mine = nothing(given)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [note, setNote] = useState(given?.note ?? '')
  const uploads = usePictureUploads()
  const picker = useRef(null)
  const addPictures = files => uploads.add(files.filter(file => isPictureFile(file)))
  const drop = useFileDrop(({ files }) => addPictures(files))
  const [tried, setTried] = useState(null)
  const [whole, setWhole] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const ready = mine ? (question.trim() || uploads.ready.length) && !uploads.busy : true
  // Photos put in here belong to nothing else.
  const left = useRef(uploads)
  left.current = uploads
  useEffect(() => () => { for (const item of left.current.items) left.current.remove(item.key) }, [])

  async function tryIt() {
    setError(null)
    setTried(null)
    setWhole(false)
    const said = mine ? { question: question.trim(), answer: answer.trim(), pictureIds: uploads.ready.map(picture => picture.id) } : given
    try {
      const result = await job.run('method/try', { id: method.id, ...said, note: note.trim() })
      setTried({ ...result, tried: { mark: result.mark, why: result.reason, question: said.question || t(said.board ? 'methodTriedBoard' : 'methodTriedPhoto') } })
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    }
  }
  async function keep() {
    setSaving(true)
    setError(null)
    try {
      onKept((await api.call('method/save', { id: method.id, method: { ...tried.method, subject: method.subject }, tried: tried.tried })).method)
    } catch (failure) {
      setError(failure)
      setSaving(false)
      // Tried on what it was: the learner tries again on what it is.
      if (failure?.code === 'method-changed') {
        setTried(null)
        onChanged()
      }
    }
  }

  if (job.running) return <div className="aha-row"><Spinner label={t('methodTrying', { name: t('courseQuoted', { name: method.title }) })} /><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={job.cancel}>{t('cancel')}</button></div>
  if (tried) {
    const change = tried.verdict === 'change'
    return <>
      <div className="aha-feedback" role="status"><b>{t(`methodTry_${tried.verdict}`)}</b><RichText text={tried.reason} compact /></div>
      {change ? <>
        <MethodChanges before={tried.before} after={tried.method} />
        <div><button type="button" className="aha-textLink" aria-expanded={whole} onClick={() => setWhole(value => !value)}>{t(whole ? 'methodHideWhole' : 'methodShowWhole')}</button></div>
        {whole ? <MethodBody method={tried.method} /> : null}
      </> : null}
      <ErrorLine error={error} />
      <div className="aha-row">
        {change ? <>
          <button type="button" className="aha-btn" data-kind="primary" disabled={saving} onClick={keep}>{t('methodTryKeep')}</button>
          <button type="button" className="aha-btn" disabled={saving} onClick={() => setEditing(true)}>{t('methodTryEdit')}</button>
        </> : null}
        <button type="button" className="aha-btn" data-kind="ghost" disabled={saving} onClick={() => setTried(null)}>{t(change ? 'methodTryDrop' : 'methodTryAgain')}</button>
      </div>
      {editing ? <EditMethod method={{ ...tried.method, id: method.id, subject: method.subject }} tried={tried.tried} onSaved={onKept} onClose={() => setEditing(false)} /> : null}
    </>
  }
  return <>
    <p className="aha-hint">{t('methodTryHint')}</p>
    {mine ? <div className="aha-col" {...drop.box}>
      <label className="aha-label">{t('methodTryQuestion')}<textarea className="aha-textarea" rows={5} value={question} placeholder={t('methodTryQuestionPlaceholder')} onPaste={drop.paste} onChange={event => setQuestion(event.currentTarget.value)} /></label>
      <PictureChips uploads={uploads} />
      <div><input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={event => { addPictures([...event.currentTarget.files]); event.currentTarget.value = '' }} />
        <button type="button" className="aha-btn" data-size="sm" onClick={() => picker.current?.click()}>{t('methodTryPhoto')}</button></div>
      <label className="aha-label">{t('methodTryAnswer')}<textarea className="aha-textarea" rows={2} value={answer} onChange={event => setAnswer(event.currentTarget.value)} /></label>
    </div> : <div className="aha-methodAbout">
      <span className="aha-hint">{t('methodTryQuestion')}</span>
      {given.question ? <RichText text={inLines(given.question)} compact /> : <p>{t(given.board ? 'methodTriedBoard' : 'methodTriedPhoto')}</p>}
    </div>}
    <label className="aha-label">{t('methodTryNote')}<textarea className="aha-textarea" rows={2} value={note} placeholder={t('methodTryNotePlaceholder')} onChange={event => setNote(event.currentTarget.value)} /></label>
    <ErrorLine error={error} />
    <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="primary" disabled={!ready} onClick={tryIt}>{t('methodTryStart')}</button>
      <span className="aha-hint">{t('filingCalls', { count: 1 })}</span>
      <button type="button" className="aha-btn" data-kind="ghost" onClick={onShow}>{t('methodShow')}</button>
    </div>
  </>
}
