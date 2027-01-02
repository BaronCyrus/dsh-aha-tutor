// 备考: one exam of the plan. What the school said about it (text, photos,
// past papers, the textbook), the structure of its paper as a table to
// check and change, the review round before it, its mock papers, and the
// questions it got wrong.

import { useEffect, useMemo, useRef, useState } from 'react'

import { LIMITS } from '../../core/course-model.js'
import { effectiveMix, LEVELS, MULTI_RULES, SECTION_KINDS, UNWRITTEN_KINDS } from '../../core/exam.js'
import { isPictureFile, QUESTION_PICTURES } from '../../core/pictures.js'
import { parseDay, toDay } from '../../core/planner.js'
import { AnkiButton } from '../AnkiExport.jsx'
import { Askable } from '../ask-about.jsx'
import { Confirm, Empty, ErrorLine, JobProgress, MaterialPicker, Modal, Progress, SourceList, Spinner, UploadZone, useMaterialTitles } from '../components.jsx'
import { addSection, daysLeft, editSection, moveSection, removeSection, roundPhase, roundShort, settled, structureDiff, structureRows } from '../exam.js'
import { useApp, useJob, useLoad } from '../hooks.js'
import { Icon } from '../icons.jsx'
import { RichText } from '../markdown.jsx'
import { usePaperStart } from '../PaperStart.jsx'
import { PictureChips, useFileDrop, usePictureUploads } from '../pictures.jsx'
import { dayName, mistakesDue } from '../practice.js'

const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'

export function ExamScreen({ examId }) {
  const { api, t, navigate } = useApp()
  const detail = useLoad(() => api.call('exam/get', { examId }), [examId])
  const plan = useLoad(() => api.call('plan/get', { today: toDay(new Date()) }), [examId])
  const job = useJob()
  const [working, setWorking] = useState(null)
  const [error, setError] = useState(null)
  const view = detail.value

  // Work still going on when the page opens is followed, not started again.
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current || !view?.jobs) return
    resumed.current = true
    const running = Object.entries(view.jobs).find(([, value]) => value)
    if (running) follow(running[0], null, null, running[1])
  }, [view])

  async function follow(kind, endpoint, payload, existing) {
    setError(null)
    setWorking(kind)
    try {
      const result = await job.run(endpoint, payload, existing ? { existing } : undefined)
      detail.reload()
      plan.reload()
      return result
    } catch (failure) {
      setError(failure)
      return null
    } finally {
      setWorking(null)
    }
  }

  if (detail.error && !view) return <div className="aha-page"><ErrorLine error={detail.error} /><div><button type="button" className="aha-btn" onClick={() => navigate('plan')}>← {t('backToPlan')}</button></div></div>
  if (!view) return <div className="aha-page"><Spinner label={t('loading')} /></div>

  const today = toDay(new Date())
  const left = daysLeft(view.exam.day, today)
  const slots = (plan.value?.calendar ?? []).flatMap(entry => entry.items.filter(item => item.kind === 'mock' && item.examId === examId && entry.day >= today && !item.checked).map(item => ({ day: entry.day, n: item.n })))
  return <div className="aha-page aha-examPage">
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 2 }}>
        <span className="aha-hint">{t('examPrep')}</span>
        <h2 className="aha-title">{view.exam.title}</h2>
        <span className="aha-hint">{[view.exam.day, left === null ? '' : left > 0 ? t('examDaysLeft', { count: left }) : left === 0 ? t('examToday') : t('examPast'), view.course ? `${view.course.emoji ? `${view.course.emoji} ` : ''}${view.course.title}` : ''].filter(Boolean).join(' · ')}</span>
      </div>
      <button type="button" className="aha-btn" data-kind="ghost" onClick={() => navigate('plan')}>← {t('backToPlan')}</button>
    </div>
    <ErrorLine error={error} />
    <Requirements key={`req:${view.requirements.text}:${view.requirements.pictures.map(item => item.id).join(',')}`} examId={examId} view={view} busy={Boolean(working)}
      onSaved={value => detail.setValue(value)} onStructure={() => follow('structure', 'exam/structure', { examId })} />
    {working === 'structure' ? <section className="aha-card"><JobProgress progress={job.progress} label={t('examStructuring')} detail={job.progress?.label ? t(`examStage_${job.progress.label}`) : null} onCancel={job.cancel} /></section> : null}
    {view.structure ? <StructureCard examId={examId} view={view} busy={Boolean(working)} revising={working === 'revise' ? job : null}
      onSaved={value => { detail.setValue(value); plan.reload() }}
      onRevise={instruction => follow('revise', 'exam/revise', { examId, instruction })} /> : null}
    <ReviewRound examId={examId} round={plan.value?.rounds?.find(entry => entry.examId === examId)} today={today} />
    <PapersCard examId={examId} view={view} slots={slots} creating={working === 'paper' ? job : null} busy={Boolean(working)}
      onCreate={async () => {
        const made = await follow('paper', 'exam/paper', { examId })
        if (made?.paperId) navigate('paper', { examId, paperId: made.paperId })
      }} />
    <ExamMistakes examId={examId} view={view} />
  </div>
}

// ── the requirements ───────────────────────────────────────────────────────

function Requirements({ examId, view, busy, onSaved, onStructure }) {
  const { api, t } = useApp()
  const known = useMemo(() => [...view.requirements.materials, ...view.requirements.samples], [view])
  const library = useMaterialTitles(known)
  const { titles } = library
  const [text, setText] = useState(view.requirements.text)
  const uploads = usePictureUploads(view.requirements.pictures, { answer: false })
  const [materialIds, setMaterialIds] = useState(view.requirements.materials.map(item => item.id))
  const [sampleIds, setSampleIds] = useState(view.requirements.samples.map(item => item.id))
  const [picking, setPicking] = useState(null)
  const [sampleFolder, setSampleFolder] = useState(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const picker = useRef(null)
  const camera = useRef(null)
  const drop = useFileDrop(({ files }) => uploads.add(files.filter(file => isPictureFile(file))))
  const pictureIds = uploads.ready.map(picture => picture.id)
  const saved = view.requirements
  const dirty = text !== saved.text || pictureIds.join() !== saved.pictures.map(item => item.id).join() || materialIds.join() !== saved.materials.map(item => item.id).join() || sampleIds.join() !== saved.samples.map(item => item.id).join()
  const empty = !text.trim() && !pictureIds.length && !sampleIds.length

  async function save() {
    setError(null)
    setSaving(true)
    try {
      onSaved(await api.call('exam/requirements', { examId, text, pictureIds, materialIds, sampleIds }))
      return true
    } catch (failure) {
      setError(failure)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function structure() {
    setAsking(false)
    if (dirty && !(await save())) return
    onStructure()
  }

  // Past papers go into the library, in a folder named after the exam.
  async function uploadSamples() {
    setError(null)
    try {
      const { folder } = await api.call('folder/create', { name: t('examFolderName', { title: view.exam.title, day: view.exam.day }), reuse: true })
      setSampleFolder(folder)
    } catch (failure) {
      setError(failure)
    }
  }

  // 从卷子学: a past paper to learn from, question by question. What was typed
  // here is kept first, since its page opens.
  const starter = usePaperStart()
  async function learnFrom(id) {
    if (dirty && !(await save())) return
    await starter.from([id])
  }

  const list = (ids, remove, learn) => <div className="aha-attachRow">{ids.map(id => <span key={id} className="aha-tag">{titles.get(id) ?? '…'}{learn ? <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={t('tpFromHint')} disabled={starter.busy || saving} onClick={() => learn(id)}>📝 {t('tpFrom')}</button> : null}<button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('remove')} onClick={() => remove(id)}>✕</button></span>)}</div>

  return <section className="aha-card" {...drop.box}>
    <div className="aha-spread"><b>{t('examRequirements')}</b><span className="aha-hint">{t('examRequirementsHint')}</span></div>
    <textarea className="aha-textarea" rows={5} value={text} placeholder={t('examRequirementsPlaceholder')} onPaste={drop.paste} onChange={event => setText(event.currentTarget.value)} />
    <PictureChips uploads={uploads} disabled={saving} />
    <div className="aha-row aha-answerTools">
      <input ref={picker} hidden type="file" accept={PICTURE_ACCEPT} multiple onChange={event => { uploads.add([...event.currentTarget.files]); event.currentTarget.value = '' }} />
      <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={event => { uploads.add([...event.currentTarget.files]); event.currentTarget.value = '' }} />
      <button type="button" className="aha-btn" data-size="sm" disabled={uploads.ready.length >= QUESTION_PICTURES} onClick={() => picker.current?.click()}><Icon name="upload" size={15} />{t('examAddPhotos')}</button>
      <button type="button" className="aha-btn aha-camera" data-size="sm" disabled={uploads.ready.length >= QUESTION_PICTURES} onClick={() => camera.current?.click()}>{t('takeAnswerPhoto')}</button>
      <span className="aha-hint">{t('examPhotosHint', { max: QUESTION_PICTURES })}</span>
    </div>
    <div className="aha-col" style={{ gap: 4 }}>
      <div className="aha-row" style={{ gap: 8 }}>
        <b className="aha-hint">{t('examSamples')}</b>
        <button type="button" className="aha-btn" data-size="sm" disabled={sampleIds.length >= 3} onClick={uploadSamples}><Icon name="upload" size={15} />{t('examUploadSamples')}</button>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setPicking('samples')}>{t('examPickFromLibrary')}</button>
      </div>
      {sampleIds.length ? list(sampleIds, id => setSampleIds(current => current.filter(value => value !== id)), learnFrom) : <span className="aha-hint">{t('examSamplesHint')}</span>}
    </div>
    <div className="aha-col" style={{ gap: 4 }}>
      <div className="aha-row" style={{ gap: 8 }}>
        <b className="aha-hint">{t('examMaterials')}</b>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setPicking('materials')}>{t('examPickFromLibrary')}</button>
      </div>
      {materialIds.length ? list(materialIds, id => setMaterialIds(current => current.filter(value => value !== id))) : <span className="aha-hint">{view.course ? t('examMaterialsCourse', { course: view.course.title }) : t('examMaterialsHint')}</span>}
    </div>
    <ErrorLine error={error} />
    {starter.status}
    <div className="aha-row">
      {dirty ? <button type="button" className="aha-btn" disabled={saving || uploads.busy} onClick={save}>{t('save')}</button> : null}
      <button type="button" className="aha-btn" data-kind={view.structure ? undefined : 'primary'} disabled={busy || saving || uploads.busy} onClick={() => (view.structure ? setAsking(true) : structure())}>
        {view.structure ? t('examRestructure') : t('examStructure')}
      </button>
      {empty && !view.structure ? <span className="aha-hint">{t('examNothingGiven')}</span> : null}
    </div>
    {asking ? <Confirm text={t('examRestructureConfirm')} onConfirm={structure} onCancel={() => setAsking(false)} /> : null}
    {picking ? <MaterialPicker selected={picking === 'samples' ? sampleIds : materialIds} max={picking === 'samples' ? 3 : LIMITS.materials} courses={picking !== 'samples'}
      exclude={picking === 'samples' ? materialIds : sampleIds}
      onChange={ids => (picking === 'samples' ? setSampleIds(ids) : setMaterialIds(ids))} onClose={() => { setPicking(null); library.reload() }} /> : null}
    {sampleFolder ? <Modal title={t('examUploadSamples')} onClose={() => { setSampleFolder(null); library.reload() }} width={560}
      footer={<button type="button" className="aha-btn" data-kind="primary" onClick={() => { setSampleFolder(null); library.reload() }}>{t('confirm')}</button>}>
      <p className="aha-hint">{t('examSamplesFolder', { folder: sampleFolder.name })}</p>
      <UploadZone compact folderId={sampleFolder.id} folderName={sampleFolder.name} onAdded={added => { setSampleIds(current => [...new Set([...current, ...added.map(item => item.id)])].slice(0, 3)); library.reload() }} />
    </Modal> : null}
    {drop.box['data-over'] ? <div className="aha-dropCover" aria-hidden="true">{t('dropToAttach')}</div> : null}
  </section>
}

// ── the structure ──────────────────────────────────────────────────────────

const Guessed = ({ on }) => {
  const { t } = useApp()
  return on ? <span className="aha-tag aha-guessed" title={t('examGuessedHint')}>{t('examGuessed')}</span> : null
}

const pointsText = points => (points.every(value => value === points[0]) ? String(points[0]) : points.join(', '))
const parsePoints = value => String(value).split(/[,，、\s]+/u).map(Number).filter(number => number > 0)

function StructureCard({ examId, view, busy, revising, onSaved, onRevise }) {
  const { api, t } = useApp()
  const [draft, setDraft] = useState(view.structure)
  const [topic, setTopic] = useState('')
  const [instruction, setInstruction] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => setDraft(view.structure), [view.structure])
  const dirty = JSON.stringify(draft) !== JSON.stringify(view.structure)
  const table = structureRows(draft)
  const mix = effectiveMix(draft)
  const proposal = view.proposal?.structure ? view.proposal : null
  const diff = proposal ? structureDiff(view.structure, proposal.structure) : []

  async function call(endpoint, payload) {
    setError(null)
    setSaving(true)
    try {
      onSaved(await api.call(endpoint, payload))
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }

  const edit = (index, patch) => setDraft(current => editSection(current, index, patch))
  const research = view.research
  return <section className="aha-card">
    <div className="aha-spread">
      <b>{t('examStructureTitle')} <Guessed on={draft.guessed?.sections || draft.guessed?.points} /></b>
      <span className="aha-hint">{t('examTotal', { total: table.total })}{table.unwritten.length ? ` · ${t('examWrittenTotal', { points: table.written })}` : ''} · {t('examQuestions', { count: table.questions })}</span>
    </div>
    <div className="aha-structTable" role="table" aria-label={t('examStructureTitle')}>
      <div className="aha-structRow aha-structHead" role="row">
        <span role="columnheader">{t('examColTitle')}</span>
        <span role="columnheader">{t('examColKind')}</span>
        <span role="columnheader">{t('examColCount')}</span>
        <span role="columnheader">{t('examColPoints')}</span>
        <span role="columnheader">{t('examColSubtotal')}</span>
        <span role="columnheader" aria-label={t('examColActions')} />
      </div>
      {table.rows.map((row, index) => <div key={row.id} className="aha-structRow" role="row" data-unwritten={row.unwritten ? 'true' : undefined}>
        <span role="cell" data-label={t('examColTitle')}><input className="aha-input" value={row.title} placeholder={t(`sectionKind_${row.kind}`)} aria-label={t('examColTitle')} onChange={event => edit(index, { title: event.currentTarget.value })} /></span>
        <span role="cell" data-label={t('examColKind')}><select className="aha-select" value={row.kind} aria-label={t('examColKind')} onChange={event => edit(index, { kind: event.currentTarget.value })}>
          {SECTION_KINDS.map(kind => <option key={kind} value={kind}>{t(`sectionKind_${kind}`)}</option>)}
        </select></span>
        <span role="cell" data-label={t('examColCount')} className="aha-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <input className="aha-input aha-numInput" type="number" min={1} max={40} value={row.count} aria-label={t('examColCount')} onChange={event => edit(index, { count: event.currentTarget.value })} />
          {row.passages ? <label className="aha-hint aha-row" style={{ gap: 2, flexWrap: 'nowrap' }}><input className="aha-input aha-numInput" type="number" min={1} max={6} value={row.passages} aria-label={t('examColPassages')} onChange={event => edit(index, { passages: event.currentTarget.value })} />{t('examPassagesUnit')}</label> : null}
        </span>
        <span role="cell" data-label={t('examColPoints')}><PointsInput key={`${row.id}:${pointsText(row.points)}`} points={row.points} onChange={points => edit(index, points.length > 1 ? { points, count: points.length } : { points: points[0] })} /></span>
        <span role="cell" data-label={t('examColSubtotal')}>{row.unwritten ? <span className="aha-tag" title={t('examUnwrittenHint')}>{t('examUnwritten', { points: row.subtotal })}</span> : <b>{row.subtotal}</b>}</span>
        <span role="cell" className="aha-row" style={{ gap: 0, flexWrap: 'nowrap' }}>
          <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('moveUp')} disabled={index === 0} onClick={() => setDraft(current => moveSection(current, index, -1))}>↑</button>
          <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('moveDown')} disabled={index === table.rows.length - 1} onClick={() => setDraft(current => moveSection(current, index, 1))}>↓</button>
          <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('delete')} disabled={table.rows.filter(entry => !entry.unwritten).length <= 1 && !row.unwritten} onClick={() => setDraft(current => removeSection(current, index))}>✕</button>
        </span>
      </div>)}
    </div>
    <div className="aha-row"><button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setDraft(current => addSection(current, 'choice'))}>＋ {t('examAddSection')}</button><span className="aha-hint">{t('examPointsHint')}</span></div>

    <div className="aha-examSettings">
      <label className="aha-label"><span className="aha-labelLine">{t('examMinutes')}<Guessed on={draft.guessed?.minutes} /></span>
        <span className="aha-row" style={{ gap: 6, flexWrap: 'nowrap' }}><input className="aha-input aha-numInput" type="number" min={10} max={300} value={draft.minutes} onChange={event => setDraft(current => settled(current, 'minutes', { minutes: Math.min(300, Math.max(10, Math.round(Number(event.currentTarget.value)) || 10)) }))} />{t('minutesShort')}</span>
      </label>
      <label className="aha-label"><span className="aha-labelLine">{t('examLevel')}<Guessed on={draft.guessed?.mix} /></span>
        <select className="aha-select" value={draft.level} onChange={event => setDraft(current => ({ ...current, level: event.currentTarget.value }))}>{LEVELS.map(level => <option key={level} value={level}>{t(`examLevel_${level}`)}</option>)}</select>
        <span className="aha-hint">{t('examMix', mix)}</span>
      </label>
      <label className="aha-label"><span className="aha-labelLine">{t('examMultiRule')}<Guessed on={draft.guessed?.rules} /></span>
        <select className="aha-select" value={draft.rules.multi} onChange={event => setDraft(current => settled(current, 'rules', { rules: { ...current.rules, multi: event.currentTarget.value } }))}>{MULTI_RULES.map(rule => <option key={rule} value={rule}>{t(`examMulti_${rule}`)}</option>)}</select>
      </label>
      <label className="aha-label">{t('examCalculator')}
        <select className="aha-select" value={String(draft.rules.calculator)} onChange={event => setDraft(current => settled(current, 'rules', { rules: { ...current.rules, calculator: event.currentTarget.value === 'null' ? null : event.currentTarget.value === 'true' } }))}>
          <option value="null">{t('examCalculator_null')}</option><option value="true">{t('examCalculator_true')}</option><option value="false">{t('examCalculator_false')}</option>
        </select>
      </label>
    </div>
    <label className="aha-label">{t('examRuleNotes')}<input className="aha-input" value={draft.rules.notes} placeholder={t('examRuleNotesPlaceholder')} onChange={event => setDraft(current => ({ ...current, rules: { ...current.rules, notes: event.currentTarget.value.slice(0, 300) } }))} /></label>

    <div className="aha-col" style={{ gap: 6 }}>
      <b className="aha-hint">{t('examTopics')} <Guessed on={draft.guessed?.topics} /></b>
      <div className="aha-attachRow">{draft.topics.map((entry, index) => <span key={`${entry.id}:${entry.name}`} className="aha-tag aha-topic" data-weight={entry.weight}>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={t('examTopicWeight')} onClick={() => setDraft(current => settled(current, 'topics', { topics: current.topics.map((item, at) => (at === index ? { ...item, weight: (item.weight % 3) + 1 } : item)) }))}>{'★'.repeat(entry.weight)}</button>
        {entry.name}{entry.where ? <small> · {entry.where}</small> : null}
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('remove')} onClick={() => setDraft(current => settled(current, 'topics', { topics: current.topics.filter((_, at) => at !== index) }))}>✕</button>
      </span>)}</div>
      <form className="aha-row" onSubmit={event => {
        event.preventDefault()
        const name = topic.trim().slice(0, 60)
        if (!name || draft.topics.length >= 30) return
        setDraft(current => settled(current, 'topics', { topics: [...current.topics, { id: `t${current.topics.length + 1}`, name, weight: 1, conceptIds: [] }] }))
        setTopic('')
      }}>
        <input className="aha-input" style={{ flex: 1 }} value={topic} placeholder={t('examTopicPlaceholder')} onChange={event => setTopic(event.currentTarget.value)} />
        <button type="submit" className="aha-btn" data-size="sm" disabled={!topic.trim()}>{t('add')}</button>
      </form>
    </div>
    {draft.style ? <p className="aha-hint">{t('examStyle')}{draft.style}</p> : null}
    {research?.sources?.length ? <details><summary className="aha-hint">{t('examResearched', { count: research.sources.length })}</summary><SourceList sources={research.sources} /></details> : null}
    {research?.skipped && research.skipped !== 'not-unified' ? <p className="aha-hint">{t('researchSkipped', { reason: t(`researchSkipped_${research.skipped}`) })}</p> : null}

    <ErrorLine error={error} />
    {dirty ? <div className="aha-row">
      <button type="button" className="aha-btn" data-kind="primary" disabled={saving} onClick={() => call('exam/save-structure', { examId, structure: draft })}>{t('examSaveStructure')}</button>
      <button type="button" className="aha-btn" data-kind="ghost" disabled={saving} onClick={() => setDraft(view.structure)}>{t('cancel')}</button>
    </div> : null}

    {proposal ? <div className="aha-card aha-proposal">
      <b>{t('examProposal', { request: proposal.instruction })}</b>
      {diff.length ? <ul className="aha-diffList">{diff.map((line, index) => <li key={index}>{diffText(t, line)}</li>)}</ul> : <p className="aha-hint">{t('examProposalSame')}</p>}
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" disabled={saving || !diff.length} onClick={() => call('exam/proposal-apply', { examId })}>{t('applyProposal')}</button>
        <button type="button" className="aha-btn" data-kind="ghost" disabled={saving} onClick={() => call('exam/proposal-discard', { examId })}>{t('discardProposal')}</button>
      </div>
    </div> : <form className="aha-row" onSubmit={event => {
      event.preventDefault()
      if (!instruction.trim()) return
      onRevise(instruction.trim())
      setInstruction('')
    }}>
      <input className="aha-input" style={{ flex: 1 }} value={instruction} placeholder={t('examRevisePlaceholder')} disabled={busy || dirty} onChange={event => setInstruction(event.currentTarget.value)} />
      <button type="submit" className="aha-btn" disabled={busy || dirty || !instruction.trim()}>{t('examRevise')}</button>
    </form>}
    {revising ? <JobProgress progress={revising.progress} label={t('examRevising')} onCancel={revising.cancel} /> : null}
  </section>
}

// Points of a section's questions: one number for all, or a list.
function PointsInput({ points, onChange }) {
  const { t } = useApp()
  const [value, setValue] = useState(pointsText(points))
  return <input className="aha-input aha-pointsInput" value={value} aria-label={t('examColPoints')} title={t('examPointsHint')}
    onChange={event => setValue(event.currentTarget.value)}
    onBlur={() => {
      const parsed = parsePoints(value)
      if (parsed.length) onChange(parsed)
      else setValue(pointsText(points))
    }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

function diffText(t, line) {
  const kind = value => t(`sectionKind_${value}`)
  const mark = index => t('examSectionN', { n: index + 1 })
  switch (line.kind) {
    case 'minutes': return t('examDiffMinutes', line)
    case 'level': return t('examDiffLevel', { from: t(`examLevel_${line.from}`), to: t(`examLevel_${line.to}`) })
    case 'multi': return t('examDiffMulti', { from: t(`examMulti_${line.from}`), to: t(`examMulti_${line.to}`) })
    case 'calculator': return t('examDiffCalculator', { from: t(`examCalculator_${line.from}`), to: t(`examCalculator_${line.to}`) })
    case 'mix': return t('examDiffMix', line)
    case 'section-added': return t('examDiffSectionAdded', { section: mark(line.index), title: line.title, count: line.count, points: line.points })
    case 'section-removed': return t('examDiffSectionRemoved', { section: mark(line.index), title: line.title })
    case 'section-changed': return t('examDiffSectionChanged', {
      section: mark(line.index),
      title: line.title,
      changes: line.changes.map(change => (change === 'kind' ? `${kind(line.from.kind)} → ${kind(line.to.kind)}` : change === 'points' ? `${pointsText(line.from.points)} → ${pointsText(line.to.points)} ${t('pointsUnit')}` : `${line.from[change] ?? '—'} → ${line.to[change] ?? '—'}`)).join(t('listJoin')),
    })
    case 'topics-added': return t('examDiffTopicsAdded', { names: line.names.join(t('listJoin')) })
    case 'topics-removed': return t('examDiffTopicsRemoved', { names: line.names.join(t('listJoin')) })
    default: return ''
  }
}

// ── the papers ─────────────────────────────────────────────────────────────

// ── the review round ───────────────────────────────────────────────────────

const UNREADY_SHOWN = 8
const OUTSIDE_SHOWN = 12

// The concepts learned for the exam, each asked once more in the last days
// before it: how far the round is, a way in that does not wait for the days
// the plan gives them, and what it cannot ask yet.
function ReviewRound({ examId, round, today }) {
  const { t, navigate } = useApp()
  const [all, setAll] = useState(false)
  if (!round) return null
  const phase = roundPhase(round, today)
  const start = parseDay(round.start)
  const text = {
    none: () => t('examRoundNone'),
    before: () => t('examRoundBefore', { day: t('monthDay', { month: start.getMonth() + 1, day: start.getDate() }), total: round.total }),
    now: () => (round.pending ? `${t('examRoundLeft', { left: round.total - round.done })}${round.today.length ? t('examRoundToday', { count: round.today.length }) : ''}` : t('examRoundWait', { left: round.total - round.done })),
    done: () => t('examRoundDone', { total: round.total }),
  }[phase]()
  const short = roundShort(t, round)
  const chips = (kind, label, go) => {
    const entries = round.unready.filter(entry => entry.kind === kind)
    if (!entries.length) return null
    return <div className="aha-col" style={{ gap: 6 }}>
      <span className="aha-hint">{t(label, { count: entries.length })}</span>
      <div className="aha-attachRow">
        {(all ? entries : entries.slice(0, UNREADY_SHOWN)).map(entry => <button key={entry.conceptId} type="button" className="aha-chip" onClick={() => go(entry)}>{entry.name}</button>)}
        {!all && entries.length > UNREADY_SHOWN ? <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setAll(true)}>{t('examRoundShowAll', { count: entries.length })}</button> : null}
      </div>
    </div>
  }
  return <section className="aha-card aha-examRound" data-phase={phase}>
    <div className="aha-spread"><b>{t('examReviewItem')}</b>{phase === 'now' || phase === 'done' ? <span className="aha-hint">{t('examRoundCount', { done: round.done, total: round.total })}</span> : null}</div>
    {phase === 'now' || phase === 'done' ? <Progress value={(round.done / round.total) * 100} /> : null}
    <p>{text}</p>
    {short ? <div className="aha-feedback" data-ok="false">{short}</div> : null}
    {round.pending ? <div><button type="button" className="aha-btn" data-kind={phase === 'now' ? 'primary' : undefined} onClick={() => navigate('practice', { courseId: round.courseId, examId, review: true })}>{t(phase === 'now' ? 'startReview' : 'examRoundEarly')}</button></div> : null}
    {chips('lesson', 'examRoundLessons', entry => navigate('lesson', { courseId: round.courseId, lessonId: entry.lessonId }))}
    {chips('questions', 'examRoundQuestions', entry => navigate('practice', { courseId: round.courseId, conceptId: entry.conceptId }))}
    {round.whole ? <span className="aha-hint">{t('examRoundWhole')}</span> : null}
    {round.outside.length ? <span className="aha-hint">{t('examRoundOutside', { count: round.outside.length, names: `${round.outside.slice(0, OUTSIDE_SHOWN).join(t('listJoin'))}${round.outside.length > OUTSIDE_SHOWN ? '…' : ''}` })}{round.partial ? t('examRoundPartial') : ''}</span> : null}
    {round.unmatched.length ? <span className="aha-hint">{t('examRoundUnmatched', { names: round.unmatched.join(t('listJoin')) })}</span> : null}
  </section>
}

function PapersCard({ examId, view, slots, creating, busy, onCreate }) {
  const { t, navigate } = useApp()
  const status = paper => {
    if (paper.status === 'graded') return paper.withinTime !== undefined && paper.withinTime !== paper.score.points ? t('paperScoreWithin', { points: paper.score.points, max: paper.score.max, within: paper.withinTime }) : t('paperScore', { points: paper.score.points, max: paper.score.max })
    if (paper.status === 'grading') return t('paperGrading')
    if (paper.status === 'started') return t('paperStarted')
    return t('paperNew')
  }
  const monthDay = day => t('monthDay', { month: parseDay(day).getMonth() + 1, day: parseDay(day).getDate() })
  return <section className="aha-card">
    <div className="aha-spread"><b>{t('examPapers')}</b>{slots.length ? <span className="aha-hint">{t('examPlanned', { slots: slots.map(slot => t('examPlannedSlot', { day: monthDay(slot.day), n: slot.n })).join(t('listJoin')) })}</span> : null}</div>
    {view.papers.length ? view.papers.map(paper => <div key={paper.id} className="aha-paperRow">
      <b>{t('paperN', { n: paper.n })}</b>
      <span className="aha-hint" style={{ flex: 1 }}>{status(paper)}</span>
      <button type="button" className="aha-btn" data-size="sm" data-kind={paper.status === 'graded' ? undefined : 'primary'} onClick={() => navigate('paper', { examId, paperId: paper.id })}>
        {paper.status === 'graded' ? t('paperOpenReport') : paper.status === 'started' ? t('paperContinue') : paper.status === 'grading' ? t('paperOpen') : t('paperStart')}
      </button>
      <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('paper', { examId, paperId: paper.id, view: 'print' })}>{t('print')}</button>
    </div>) : <p className="aha-hint">{view.structure ? t('examNoPapers') : t('examNeedStructure')}</p>}
    {creating ? <JobProgress progress={creating.progress} label={t('paperWriting')} detail={creating.progress?.total ? t('paperWritingDetail', { done: Math.floor(creating.progress.done / 2), total: creating.progress.total / 2 }) : null} onCancel={creating.cancel} /> : null}
    <div className="aha-row">
      <button type="button" className="aha-btn" data-kind={view.papers.length ? undefined : 'primary'} disabled={!view.structure || busy} onClick={onCreate}>
        {view.papers.length ? t('paperAnother') : t('paperFirst')}
      </button>
      {view.structure ? <span className="aha-hint">{t('paperOnDemand')}</span> : null}
    </div>
  </section>
}

// ── mistakes ───────────────────────────────────────────────────────────────

function ExamMistakes({ examId, view }) {
  const { t, navigate } = useApp()
  const rows = view.mistakes ?? []
  const open = rows.filter(row => !row.resolvedAt)
  const due = mistakesDue(rows)
  if (!rows.length) return null
  return <section className="aha-card">
    <div className="aha-spread">
      <b>{t('examMistakes', { count: open.length })}</b>
      {view.course
        ? <button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('course', { courseId: view.course.id, tab: 'practice' })}>{t('examMistakesInCourse', { course: view.course.title })}</button>
        : <span className="aha-row" style={{ gap: 4 }}>
          {open.length ? <AnkiButton request={{ examId, missed: 'open' }} name={`${view.exam.title} ${t('mistakeBook')}`} /> : null}
          {due ? <button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={() => navigate('practice', { examId, mistakes: true })}>{t('practiceMistakesDue', { count: due })}</button> : null}
        </span>}
    </div>
    {!view.course && open.length && !due ? <p className="aha-hint">{t('noMistakesDue')}</p> : null}
    {!view.course ? <div className="aha-col" style={{ gap: 0 }}>
      {open.slice(0, 6).map(row => <div key={`${row.key}~${row.sig}`} className="aha-examMistake">
        <Askable as="span" from="mistake" title={view.exam.title} className="aha-mistakePrompt"><RichText text={row.prompt} compact /></Askable>
        <span className="aha-hint">{Date.parse(row.dueAt) <= Date.now() ? t('mistakeDueNow') : t('mistakeDueOn', { day: dayName(t, row.dueAt) })}</span>
      </div>)}
      {open.length > 6 ? <span className="aha-hint">{t('andMore', { count: open.length - 6 })}</span> : null}
    </div> : null}
    {!open.length ? <Empty>{t('examMistakesAllDone')}</Empty> : null}
  </section>
}
