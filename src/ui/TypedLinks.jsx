// Web addresses typed into a composer (a course's goal, a question) are only
// text to the model. Before it starts, the learner is asked whether to read
// the pages first: they go into the library and come along as materials, and
// the text names them by their titles where their addresses stood. Any that
// could not be read stop it, and the learner decides how to go on.

import { useRef, useState } from 'react'

import { LIMITS } from '../core/course-model.js'
import { linkKey, LINKS_MAX, linksIn, nameLinks, planLinks } from '../core/links.js'
import { introOnly } from '../core/video.js'
import { ErrorLine, errorText, Modal, Spinner, uploadLabel, useMaterialUpload } from './components.jsx'
import { shortList } from './folders.js'
import { useApp } from './hooks.js'

// A title in the text: whole for a few pages, short in a list of many, whose
// materials name them anyway (a course's goal holds 2,000 characters).
const FEW = 5
const SHORT_CHARS = 20
const nameOf = (title, many) => (many && title.length > SHORT_CHARS ? `${title.slice(0, SHORT_CHARS)}…` : title)

// attached: the ids of the materials the composer has. go(text, ids, how):
// start with this text and these materials. stop(text, ids): what the
// composer holds after pages that could not be read (the text names those
// that could). asking: the button says Ask, not Start.
export function useTypedLinks({ attached, go, stop, asking = false }) {
  const { api, t } = useApp()
  const uploads = useMaterialUpload()
  const [pending, setPending] = useState(null)
  const [stopped, setStopped] = useState(null)
  const [error, setError] = useState(null)
  const words = name => t(`${name}${asking ? 'Ask' : 'Start'}`)
  // Reading takes a while, and the composer goes on changing meanwhile (more
  // materials, a picture, another mode): what it is then is what starts.
  const composer = useRef(null)
  composer.current = { attached, go, stop }

  // Whether something has to be asked before this text can start; if so, it
  // is asked, and go() is called once the learner has answered. how: passed on.
  async function check(text, how) {
    const found = linksIn(text)
    setStopped(null)
    setError(null)
    if (!found.length) return false
    try {
      const { known, links } = planLinks(found, await api.call('material/list'), { max: Infinity })
      // The pages the library has come first, then as many as there is room for.
      const room = Math.max(0, LIMITS.materials - new Set([...attached, ...known.map(material => material.id)]).size)
      const fresh = links.slice(0, Math.min(room, LINKS_MAX))
      setPending({ text, how, count: found.length, known, links: fresh, over: links.length - fresh.length })
    } catch (failure) {
      setError(failure)
    }
    return true
  }

  async function read() {
    const { text, how, known, links } = pending
    setPending(null)
    const report = links.length ? await uploads.addUrls(links.map(link => link.url)) : { pages: [], failed: [], left: [], cancelled: false }
    const pages = [...known.map(material => ({ url: material.url, material })), ...report.pages]
    const titles = new Map(pages.map(({ url, material }) => [linkKey(url), material.title]))
    const named = nameLinks(text, url => (titles.has(linkKey(url)) ? t('linkNamed', { title: nameOf(titles.get(linkKey(url)), titles.size > FEW) }) : null))
    const ids = [...new Set([...composer.current.attached, ...pages.map(({ material }) => material.id)])].slice(0, LIMITS.materials)
    if (!report.failed.length && !report.cancelled) return composer.current.go(named, ids, how)
    composer.current.stop(named, ids)
    return setStopped({ how, count: pages.length, failed: report.failed, cancelled: report.cancelled })
  }

  const { busy, batch, progress, cancel } = uploads
  // Videos nobody has heard: those to read, and those the library has.
  const unread = pending?.links.filter(link => link.video).length ?? 0
  const videos = unread + (pending?.known.filter(introOnly).length ?? 0)
  const asIs = () => { const { text, how } = pending; setPending(null); go(text, attached, how) }
  // current: the composer's text and materials ({ text, ids }) as they are by
  // now, and what of `how` shows on it (how): the learner may have changed
  // them since it stopped.
  const status = current => <>
    {busy ? <div className="aha-row" style={{ gap: 8 }}>
      <Spinner label={uploadLabel(t, busy, progress, batch)} />
      {cancel ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={cancel}>{t('cancel')}</button> : null}
    </div> : null}
    {stopped && !busy ? <div className="aha-uploadReport" role="status">
      <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
        <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          {stopped.failed.length ? <span className="aha-error aha-linkList">{t('typedFailed', { count: stopped.failed.length, list: shortList(stopped.failed.map(entry => `${entry.url}（${errorText(t, entry.error)}）`), t, 3) })}</span> : null}
          {stopped.cancelled ? <span>{t('typedCancelled')}</span> : null}
          {stopped.count ? <span>{t('typedAttached', { count: stopped.count })}</span> : null}
          <span className="aha-hint">{words('typedRetry')}</span>
          <div className="aha-row"><button type="button" className="aha-btn" data-size="sm" onClick={() => { setStopped(null); go(current.text, current.ids, { ...stopped.how, ...current.how }) }}>{words('typedWithout')}</button></div>
        </div>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setStopped(null)} aria-label={t('close')}>✕</button>
      </div>
    </div> : null}
    <ErrorLine error={error} />
    {pending ? <Modal title={t('typedTitle', { count: pending.count })} onClose={() => setPending(null)} width={560} footer={<>
      <button type="button" className="aha-btn" onClick={asIs}>{words('typedAsIs')}</button>
      {pending.links.length || pending.known.length ? <button type="button" className="aha-btn" data-kind="primary" onClick={read}>{words(pending.links.length ? 'typedImport' : 'typedKnown')}</button> : null}
    </>}>
      {pending.links.length || pending.known.length ? <p>{words('typed')}</p> : null}
      {videos ? <p>{t('linksVideos', { count: videos })}</p> : null}
      {pending.known.length ? <p className="aha-hint">{t('typedKnown', { count: pending.known.length, list: shortList(pending.known.map(material => material.title), t, 3) })}</p> : null}
      {pending.over ? <p className="aha-hint">{t('typedOver', { max: LIMITS.materials, count: pending.over })}</p> : null}
      {pending.links.length > unread ? <p className="aha-hint">{t('linksCost', { count: pending.links.length - unread })}</p> : null}
    </Modal> : null}
  </>
  return { check, status, busy: Boolean(busy) }
}
