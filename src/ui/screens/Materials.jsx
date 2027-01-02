import { Fragment, useEffect, useState } from 'react'

import { LIMITS } from '../../core/course-model.js'
import { MATERIAL_REMOVE_BATCH } from '../../core/library.js'
import { genreOf } from '../../core/subjects.js'
import { introOnly } from '../../core/video.js'
import { Confirm, courseNames, describeMaterial, Empty, ErrorLine, FolderBar, LibraryTabs, Modal, MoreMenu, OutlineList, PageRef, readingNotes, Spinner, StudyJobLine, UploadZone, videoNote } from '../components.jsx'
import { FilingLine, GenreTag, SubjectTag, useFiling } from '../Filing.jsx'
import { ALL, inView, knownView, UNFILED, usageOf } from '../folders.js'
import { useApp, useJob, useLoad, usePersistentState } from '../hooks.js'
import { AttachOriginal, fileSize } from '../originals.jsx'
import { LibraryCourses } from '../LibraryCourses.jsx'
import { LibraryMethods } from '../LibraryMethods.jsx'
import { LibraryPapers } from '../LibraryPapers.jsx'
import { PageLink } from '../page-links.jsx'
import { usePaperStart } from '../PaperStart.jsx'
import { SubjectBar } from '../SubjectBar.jsx'
import { ANY, genreGroups, inGenre, inSubject, knownGroup, NONE, subjectGroups, subjectName } from '../subjects.js'
import { TranscriptDialog } from '../Transcript.jsx'

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

// The query's words marked in an excerpt.
function Marked({ text, query }) {
  const words = [...new Set(query.split(/\s+/u).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!words.length) return text
  const pattern = new RegExp(`(${words.map(escapeRegExp).join('|')})`, 'giu')
  return text.split(pattern).map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>))
}

// What deleting takes from courses: the courses that use the materials, by
// name (three at most).
function inUseText({ scope, usage }, t) {
  if (!usage.used) return null
  const names = courseNames(t, usage.courses)
  return scope === 'one' ? t('materialInUse', { courses: usage.courses.length, names }) : t('materialsInUse', { count: usage.used, courses: usage.courses.length, names })
}

// A folder's name, new or changed: refused names (one already used) are
// said under the box.
function FolderName({ folder, onDone, onCancel }) {
  const { api, t } = useApp()
  const [name, setName] = useState(folder?.name ?? '')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  async function save(event) {
    event?.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      const result = folder ? await api.call('folder/rename', { id: folder.id, name }) : await api.call('folder/create', { name })
      onDone(result.folder)
    } catch (failure) {
      setError(failure)
      setSaving(false)
    }
  }
  return <Modal title={t(folder ? 'folderRenameTitle' : 'folderNewTitle')} onClose={onCancel} width={420} footer={<>
    <button type="button" className="aha-btn" onClick={onCancel}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={!name.trim() || saving} onClick={save}>{t('confirm')}</button>
  </>}>
    <form onSubmit={save}>
      <input className="aha-input" style={{ width: '100%' }} autoFocus value={name} maxLength={60} placeholder={t('folderNamePlaceholder')} aria-label={t('folderNamePlaceholder')} onChange={event => setName(event.currentTarget.value)} />
    </form>
    <ErrorLine error={error} />
  </Modal>
}

// Opens a material at its beginning: its pages, or the text read from it. A
// PDF from before its file was kept can be given it back.
function LookInside({ material, onError, onChange }) {
  const { t } = useApp()
  // A video opens where the talking starts, behind the words about it.
  const at = material.transcript ? { chunk: material.transcript.after + 1 } : { place: 1 }
  return <>
    <PageLink className="aha-btn" data-size="sm" target={{ materialId: material.id, ...at }}>{t(material.kind === 'image' ? 'photoOpen' : material.original ? 'pageOpen' : 'readText')}</PageLink>
    {material.pages && !material.original ? <AttachOriginal id={material.id} kind="ghost" onError={onError} onDone={onChange} /> : null}
  </>
}

// page, distill: the page to open and the materials to distill methods from,
// when another screen sends the learner here for that.
export function MaterialsScreen({ page: asked, distill } = {}) {
  const { api, t, navigate, toast } = useApp()
  const materials = useLoad(() => api.call('material/list'), [])
  const folderList = useLoad(() => api.call('folder/list'), [])
  const folders = folderList.value?.folders ?? []
  // The learner's courses, on a page of their own.
  const taken = useLoad(() => api.call('library/courses'), [])
  const courses = taken.value?.courses ?? []
  // The papers they learn from, on another; a past paper of the library can be
  // taken as one.
  const papers = useLoad(() => api.call('testpaper/list'), [])
  const paperStart = usePaperStart()
  const [lastPage, keepPage] = usePersistentState('library-page', 'materials')
  const [page, showPage] = useState(asked ?? lastPage)
  useEffect(() => { if (asked) keepPage(asked) }, [])
  // The learner's own methods, on another. distilling: what to begin with.
  const methods = useLoad(() => api.call('method/list'), [])
  const [distilling, setDistilling] = useState(distill ?? null)
  const setPage = (next, materialIds = null) => {
    setDistilling(materialIds)
    showPage(next)
    keepPage(next)
  }
  // The view last shown (every material, the unfiled ones, or a folder).
  const [savedView, setView] = usePersistentState('library-view', ALL)
  const view = folderList.value ? knownView(savedView, folders) : ALL
  const folder = folders.find(entry => entry.id === view) ?? null
  // Within that view: one subject, one genre.
  const [savedSubject, setSubject] = usePersistentState('library-subject', ANY)
  const [savedGenre, setGenre] = usePersistentState('library-genre', ANY)
  const filing = useFiling(() => { materials.reload(); taken.reload() })
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const job = useJob()
  // What is about to be deleted: { materials, scope, usage }, scope being
  // 'one', 'all' (every unfiled material) or 'shown' (those the title
  // filter shows there).
  const [removing, setRemoving] = useState(null)
  const [checking, setChecking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [naming, setNaming] = useState(null)
  const [dropping, setDropping] = useState(null)
  // The PDF whose file (not its text) is about to be deleted.
  const [lightening, setLightening] = useState(null)
  // The video whose transcript is being added.
  const [telling, setTelling] = useState(null)
  const [tooMany, setTooMany] = useState(null)
  // Typing filters by title and topic; Enter searches the text of everything
  // in the view.
  const [query, setQuery] = useState('')
  const [found, setFound] = useState(null)
  const [searching, setSearching] = useState(false)
  const [flash, setFlash] = useState(null)
  const all = materials.value ?? []
  const inFolder = inView(all, view)
  const subject = knownGroup(savedSubject, subjectGroups(inFolder))
  const ofSubject = inSubject(inFolder, subject)
  const genre = knownGroup(savedGenre, genreGroups(ofSubject))
  const listed = inGenre(ofSubject, genre)

  const reload = () => {
    materials.reload()
    folderList.reload()
  }

  function show(next) {
    setView(next)
    setFound(null)
  }

  async function searchText(event) {
    event?.preventDefault()
    const wanted = query.trim()
    if (!wanted) return
    setSearching(true)
    setError(null)
    try {
      const filed = value => (value === NONE ? null : value)
      const { results } = await api.call('material/search', { query: wanted, ...(view === ALL ? {} : { folder: view }), ...(subject === ANY ? {} : { subject: filed(subject) }), ...(genre === ANY ? {} : { genre: filed(genre) }) })
      setFound({ query: wanted, results })
    } catch (failure) {
      setError(failure)
    } finally {
      setSearching(false)
    }
  }

  // A passage chosen in the results shows its material, lit for a moment.
  useEffect(() => {
    if (!flash) return undefined
    document.querySelector(`[data-material="${flash}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const timer = setTimeout(() => setFlash(null), 1700)
    return () => clearTimeout(timer)
  }, [flash])

  const wanted = query.trim().toLowerCase()
  // What the library says a material is about. Of a video nobody has heard,
  // older versions had the model guess: that is not shown.
  const briefOf = material => (introOnly(material) ? null : material.brief)
  const shown = listed.filter(material => found || !wanted
    || material.title.toLowerCase().includes(wanted)
    || (briefOf(material)?.topics ?? []).some(topic => topic.toLowerCase().includes(wanted))
    || (briefOf(material)?.summary ?? '').toLowerCase().includes(wanted))

  async function make(kind, material) {
    setBusy(`${kind}:${material.id}`)
    setError(null)
    try {
      if (kind === 'course') {
        const { job } = await api.call('course/start', { goal: material.brief?.suggestedGoal ?? '', materialIds: [material.id] })
        navigate('craft', { jobId: job.id })
        return
      }
      const endpoint = { sheet: 'studio/sheet', cards: 'studio/cards', notes: 'studio/notes', quiz: 'studio/quiz' }[kind]
      const result = await job.run(endpoint, { materialIds: [material.id] })
      toast(t('saved'))
      if (kind === 'sheet') navigate('sheet', { sheetId: result.item.id })
      else if (kind === 'cards') navigate('cards', { deckId: result.item.id })
      else if (kind === 'notes') navigate('item', { kind: 'notes', id: result.item.id })
      else navigate('item', { kind: 'quiz', id: result.item.id })
    } catch (failure) {
      if (failure?.code !== 'cancelled') setError(failure)
    } finally {
      setBusy(null)
    }
  }

  // A course from the whole folder, or from what the subject and the genre
  // leave of it, in its order: at most LIMITS.materials, which the learner is
  // told first when there are more.
  async function folderCourse(confirmed = false) {
    if (listed.length > LIMITS.materials && !confirmed) return setTooMany(folder)
    setTooMany(null)
    setBusy('folder-course')
    setError(null)
    try {
      const { job } = await api.call('course/start', { goal: t('folderCourseGoal', { name: subject === ANY || subject === NONE ? folder.name : `${folder.name} · ${subjectName(t, subject)}` }), materialIds: listed.slice(0, LIMITS.materials).map(material => material.id) })
      navigate('craft', { jobId: job.id })
    } catch (failure) {
      setError(failure)
      setBusy(null)
    }
  }

  async function move(material, folderId) {
    setError(null)
    try {
      await api.call('material/move', { id: material.id, folderId })
      const into = folders.find(entry => entry.id === folderId)
      toast(into ? t('movedToFolder', { title: material.title, name: into.name }) : t('movedToUnfiled', { title: material.title }))
      materials.reload()
    } catch (failure) {
      setError(failure)
    }
  }

  // The courses that use what is to be deleted are looked up first, so the
  // confirmation can name them.
  async function askRemove(list, scope) {
    if (!list.length || checking) return
    setChecking(true)
    setError(null)
    try {
      const { courses } = await api.call('material/usage')
      setRemoving({ materials: list, scope, usage: usageOf(list.map(material => material.id), courses) })
    } catch (failure) {
      setError(failure)
    } finally {
      setChecking(false)
    }
  }

  // Many go in turns of as many as one call takes; a turn that fails does
  // not stop the others, and the list then shows what is left.
  async function remove() {
    const { materials: list, scope } = removing
    const ids = list.map(material => material.id)
    const turns = scope === 'one' ? [['material/remove', { id: ids[0] }]] : []
    for (let start = 0; scope !== 'one' && start < ids.length; start += MATERIAL_REMOVE_BATCH) turns.push(['material/remove-many', { ids: ids.slice(start, start + MATERIAL_REMOVE_BATCH) }])
    setDeleting(true)
    let failure = null
    for (const [endpoint, payload] of turns) {
      try {
        await api.call(endpoint, payload)
      } catch (error) {
        failure = error
      }
    }
    setDeleting(false)
    setRemoving(null)
    if (scope === 'one') {
      const gone = ids[0]
      setFound(value => (value ? { ...value, results: value.results.filter(hit => hit.materialId !== gone) } : value))
    } else {
      setQuery('')
      setFound(null)
    }
    if (failure) setError(failure)
    else if (scope !== 'one') toast(t('materialsDeleted', { count: ids.length }))
    materials.reload()
  }

  async function dropFolder() {
    const target = dropping
    setDropping(null)
    try {
      await api.call('folder/remove', { id: target.id })
      toast(t('folderDeleted', { name: target.name }))
      show(ALL)
      reload()
    } catch (failure) {
      setError(failure)
    }
  }

  // Its text and what was made from it stay; its pages can no longer be seen.
  async function dropOriginal() {
    const target = lightening
    setLightening(null)
    setError(null)
    try {
      await api.call('material/drop-original', { id: target.id })
      toast(t('originalDropped', { size: fileSize(target.original.bytes) }))
      materials.reload()
    } catch (failure) {
      setError(failure)
    }
  }

  // Some of the view is left out: by subject or genre, or by the title filter
  // (the text search's results list every material).
  const picked = listed.length < inFolder.length
  const filtering = picked || (Boolean(wanted) && !found)
  const emptyText = inFolder.length ? t('libraryNoTitleMatch') : folder ? t('folderEmpty') : view === UNFILED && all.length ? t('unfiledEmpty') : t('noMaterials')

  const shownPage = page === 'methods' || page === 'papers' || (page === 'courses' && courses.length) ? page : 'materials'
  const tabs = <LibraryTabs page={shownPage} onChange={next => setPage(next)} materials={all.length} papers={papers.value?.papers?.length ?? 0} courses={courses.length} methods={methods.value?.methods?.length ?? 0} />
  if (shownPage !== 'materials') return <div className="aha-page">
    <h2 className="aha-title">{t('materialsTitle')}</h2>
    {tabs}
    {shownPage === 'papers' ? <LibraryPapers state={papers} /> : shownPage === 'methods' ? <LibraryMethods state={methods} own={filing.own} distill={distilling} /> : <>
      <FilingLine filing={filing} />
      <LibraryCourses courses={courses} filing={filing} />
    </>}
  </div>
  return <div className="aha-page">
    <div className="aha-col" style={{ gap: 4 }}>
      <h2 className="aha-title">{t('materialsTitle')}</h2>
      <p className="aha-hint">{t('materialsHint')}</p>
    </div>
    {tabs}
    <UploadZone folderId={folder?.id ?? null} folderName={folder?.name ?? ''} onAdded={(added, { folders: into = [] } = {}) => { reload(); if (into[0]) show(into[0].id) }} />
    {all.length || folders.length ? <FolderBar folders={folders} materials={all} view={view} onChange={show} onCreate={() => setNaming({})} /> : null}
    <SubjectBar items={inFolder} view={subject} onChange={next => { setSubject(next); setFound(null) }} genre={genre} genreItems={ofSubject} onGenre={next => { setGenre(next); setFound(null) }} />
    <FilingLine filing={filing} />
    {folder ? <div className="aha-spread aha-folderHead">
      <div className="aha-row" style={{ gap: 6, minWidth: 0 }}><b className="aha-folderName">{folder.name}</b><span className="aha-hint">{t('folderCount', { count: inFolder.length })}</span></div>
      <div className="aha-row" style={{ gap: 6 }}>
        <button type="button" className="aha-btn" data-size="sm" data-kind="primary" disabled={!inFolder.length || Boolean(busy)} onClick={() => folderCourse()}>{busy === 'folder-course' ? <span className="aha-spinner" /> : null}{picked ? t('folderCourseShown', { count: listed.length }) : t('folderCourse')}</button>
        <MoreMenu items={[{ label: t('folderRename'), onSelect: () => setNaming({ folder }) }, { label: t('folderDelete'), danger: true, onSelect: () => setDropping(folder) }]} />
      </div>
    </div> : null}
    {view === UNFILED && inFolder.length ? <div className="aha-spread aha-folderHead">
      <div className="aha-row" style={{ gap: 6, minWidth: 0 }}><b className="aha-folderName">{t('foldersUnfiled')}</b><span className="aha-hint">{t('folderCount', { count: inFolder.length })}</span></div>
      {shown.length ? <button type="button" className="aha-btn" data-size="sm" data-kind="danger" disabled={checking || deleting} onClick={() => askRemove(shown, filtering ? 'shown' : 'all')}>{filtering ? t('unfiledDeleteShown', { count: shown.length }) : t('unfiledDeleteAll')}</button> : null}
    </div> : null}
    {inFolder.length ? <form className="aha-row aha-librarySearch" onSubmit={searchText} role="search">
      <input className="aha-input" type="search" value={query} placeholder={folder ? t('librarySearchFolder', { name: folder.name }) : t('librarySearch')} aria-label={t('librarySearch')}
        onChange={event => { setQuery(event.currentTarget.value); setFound(null) }} />
      <button type="submit" className="aha-btn" disabled={!query.trim() || searching}>{searching ? <span className="aha-spinner" /> : null}{t('librarySearchText')}</button>
    </form> : null}
    {found ? <section className="aha-card aha-libraryHits" aria-live="polite">
      <div className="aha-spread">
        <b>{found.results.length ? t('libraryFound', { count: found.results.length }) : t('libraryNotFound', { query: found.query })}</b>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => { setFound(null); setQuery('') }}>{t('close')}</button>
      </div>
      {found.results.map((hit, index) => <div key={index} className="aha-libraryHitRow">
        <button type="button" className="aha-libraryHit" onClick={() => setFlash(hit.materialId)}>
          <span className="aha-libraryHitWhere"><b>{hit.title}</b>{hit.page ? <> · <PageRef page={hit.page} label={hit.label ?? undefined} /></> : hit.slide ? ` · ${t('slideN', { slide: hit.slide })}` : hit.time ? ` · ${hit.time}` : ''}</span>
          <span className="aha-libraryHitText"><Marked text={hit.snippet} query={found.query} /></span>
        </button>
        <PageLink className="aha-btn" data-size="sm" target={{ materialId: hit.materialId, ...(hit.page ? { place: hit.page } : { chunk: hit.chunk }), quote: hit.snippet }}>{t(hit.page ? 'pageOpen' : 'readText')}</PageLink>
      </div>)}
    </section> : null}
    <ErrorLine error={error ?? materials.error ?? folderList.error} />
    {paperStart.status}
    {materials.loading && !materials.value ? <Spinner label={t('loading')} /> : shown.length ? <div className="aha-col">
      {shown.map(material => <div key={material.id} className="aha-card" data-material={material.id} data-flash={flash === material.id ? 'true' : undefined}>
        <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
          <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(220px, 100%)' }}>
            <b>{material.title}</b>
            <span className="aha-hint">{describeMaterial(material, t)}{material.original ? ` · ${t('originalSize', { size: fileSize(material.original.bytes) })}` : ''}</span>
            <div className="aha-row" style={{ gap: 6 }}>
              <SubjectTag item={material} own={filing.own} onSet={value => filing.setMaterial(material.id, value)} />
              <GenreTag item={material} onSet={value => filing.setMaterial(material.id, value)} />
            </div>
          </div>
          <div className="aha-row" style={{ gap: 6 }}>
            {folders.length ? <select className="aha-select aha-moveFolder" value={material.folderId ?? ''} aria-label={t('moveToFolder')} title={t('moveToFolder')} onChange={event => move(material, event.currentTarget.value || null)}>
              <option value="">{t('foldersUnfiled')}</option>
              {folders.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select> : null}
            {introOnly(material) ? null : <MoreMenu items={[
              { label: t('tpFrom'), onSelect: () => paperStart.from([material.id]) },
              ...(material.transcript ? [{ label: t('transcriptChange'), onSelect: () => setTelling(material) }] : []),
              ...(material.original ? [{ label: t('originalDrop'), danger: true, onSelect: () => setLightening(material) }] : []),
            ]} />}
            <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" disabled={checking || deleting} onClick={() => askRemove([material], 'one')}>{t('delete')}</button>
          </div>
        </div>
        {readingNotes(material, t).map(note => <p key={note} className="aha-hint aha-readingNote">{note}</p>)}
        {videoNote(material, t) ? <p className={`aha-hint ${introOnly(material) ? 'aha-videoNote' : 'aha-readingNote'}`}>{videoNote(material, t)}</p> : null}
        {briefOf(material)?.summary ? <p className="aha-hint">{material.brief.summary}</p> : null}
        {briefOf(material)?.topics?.length ? <div className="aha-row" style={{ gap: 4 }}>{material.brief.topics.slice(0, 10).map(topic => <span key={topic} className="aha-tag" data-clip title={topic}>{topic}</span>)}</div> : null}
        <OutlineList material={material} />
        {introOnly(material) ? <div className="aha-row" style={{ gap: 6 }}>
          <button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={() => setTelling(material)}>{t('transcriptAdd')}</button>
          <LookInside material={material} onError={setError} onChange={materials.reload} />
        </div> : material.kind !== 'image' || material.chars > 0 ? <div className="aha-row" style={{ gap: 6 }}>
          {genreOf(material) === 'paper' ? <button type="button" className="aha-btn" data-size="sm" disabled={paperStart.busy} title={t('tpFromHint')} onClick={() => paperStart.from([material.id])}>📝 {t('tpFrom')}</button> : null}
          {[['course', 'makeCourse'], ['sheet', 'makeSheet'], ['cards', 'makeCards'], ['notes', 'makeNotes'], ['quiz', 'makeQuiz']].map(([kind, label]) => <button key={kind} type="button" className="aha-btn" data-size="sm" data-kind={kind === 'course' ? 'primary' : undefined} disabled={Boolean(busy)} onClick={() => make(kind, material)}>{busy === `${kind}:${material.id}` ? <span className="aha-spinner" /> : null}{t(label)}</button>)}
          <button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('item', { kind: 'digest', materialId: material.id })}>{t('digest')}</button>
          <button type="button" className="aha-btn" data-size="sm" onClick={() => setPage('methods', [material.id])}>{t('methodDistill')}</button>
          <LookInside material={material} onError={setError} onChange={materials.reload} />
        </div> : <><p className="aha-hint">{t('imageNeedsVision')}</p><div className="aha-row" style={{ gap: 6 }}><LookInside material={material} onError={setError} onChange={materials.reload} /></div></>}
        {busy?.endsWith(`:${material.id}`) && !busy.startsWith('course:') ? <StudyJobLine kind={busy.split(':')[0]} job={job} /> : null}
      </div>)}
    </div> : <Empty>{emptyText}</Empty>}
    {removing ? <Confirm danger busy={deleting}
      text={removing.scope === 'one' ? `${t('delete')}「${removing.materials[0].title}」?` : t(removing.scope === 'all' ? 'unfiledDeleteAllConfirm' : 'unfiledDeleteShownConfirm', { count: removing.materials.length })}
      detail={inUseText(removing, t)} onCancel={() => setRemoving(null)} onConfirm={remove} /> : null}
    {lightening ? <Confirm danger text={t('originalDropConfirm', { title: lightening.title, size: fileSize(lightening.original.bytes) })} detail={t('originalDropDetail')} onCancel={() => setLightening(null)} onConfirm={dropOriginal} /> : null}
    {telling ? <TranscriptDialog material={telling} onClose={() => setTelling(null)} onDone={() => { setTelling(null); materials.reload() }} /> : null}
    {naming ? <FolderName folder={naming.folder} onCancel={() => setNaming(null)} onDone={made => { setNaming(null); folderList.reload(); if (!naming.folder) show(made.id) }} /> : null}
    {dropping ? <Confirm danger text={t('folderDeleteConfirm', { name: dropping.name, count: inView(all, dropping.id).length })} onCancel={() => setDropping(null)} onConfirm={dropFolder} /> : null}
    {tooMany ? <Confirm text={t(picked ? 'folderCourseTooManyShown' : 'folderCourseTooMany', { count: listed.length, max: LIMITS.materials })} onCancel={() => setTooMany(null)} onConfirm={() => folderCourse(true)} /> : null}
  </div>
}
