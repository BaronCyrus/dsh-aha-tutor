import { useEffect, useMemo, useRef, useState } from 'react'

import { contentsTree, entrySource } from '../../core/contents.js'
import { courseMaterialId } from '../../core/course-material.js'
import { materialRoom } from '../../core/course-parts.js'
import { blueprintDiff, diffIsEmpty, LESSON_DEPTHS, LIMITS, outlineOverflow } from '../../core/course-model.js'
import { insertInBook } from '../../core/coverage.js'
import { BlueprintMap } from '../BlueprintMap.jsx'
import { Confirm, DraftMenu, ErrorLine, errorText, JobProgress, LessonSources, MaterialPicker, RowTools, SourceList, Spinner, useMaterialTitles } from '../components.jsx'
import { useApp, useJob, useLoad, useOnce } from '../hooks.js'
import { outlineTree } from '../mindmap.js'
import { isSystemCourse, prerequisiteGaps } from '../../core/syllabus.js'
import { TocCheck } from '../TocCheck.jsx'
import { UnitPart } from '../UnitPart.jsx'
import { EstimateLine, Skeleton } from './Skeleton.jsx'

const PACES = [['intensive', 'paceIntensive', 'paceIntensiveHint'], ['balanced', 'paceBalanced', 'paceBalancedHint'], ['relaxed', 'paceRelaxed', 'paceRelaxedHint']]
const SIZES = [['auto', 'sizeAuto', 'sizeAutoHint'], ['short', 'sizeShort', 'sizeShortHint'], ['standard', 'sizeStandard', 'sizeStandardHint'], ['full', 'sizeFull', 'sizeFullHint'], ['system', 'sizeSystem', 'sizeSystemHint']]
const WEEKLY = [60, 120, 180, 300, 420, 600]

// Course crafting: intake questions → blueprint (edit / revise) → confirm.
// `edit` reopens the editor for a course that is already running; `add`
// opens it with the panel for adding materials, `toc` with the list of what
// its materials have and it leaves out. tidy: a merged course is looked over
// by the teacher at once (once for each token).
export function CraftScreen({ jobId, courseId, edit = false, add = false, toc = false, tidy = false, token }) {
  const { api, t, navigate, toast } = useApp()
  const [error, setError] = useState(null)
  const [stage, setStage] = useState('questions')

  // Arriving from Home with a start job: wait for it, then switch to the
  // course. A cancelled start leaves no course behind: back to Home.
  useEffect(() => {
    if (!jobId || courseId) return undefined
    const controller = new AbortController()
    api.follow({ job: { id: jobId, status: 'running' } }, { signal: controller.signal, onProgress: progress => setStage(progress?.label === 'research' ? 'research' : 'questions') })
      .then(result => navigate('craft', { courseId: result.courseId }, { replace: true }))
      .catch(failure => {
        if (controller.signal.aborted) return
        if (failure?.code !== 'cancelled') return setError(failure)
        toast(t('craftCancelled'))
        navigate('home', {}, { replace: true })
      })
    return () => controller.abort()
  }, [jobId, courseId])

  if (!courseId) {
    return <div className="aha-page">
      <h2 className="aha-title">{t('craftQuestionsTitle')}</h2>
      {error ? <><ErrorLine error={error} /><button type="button" className="aha-btn" onClick={() => navigate('home')}>{t('back')}</button></> : <div className="aha-row" style={{ gap: 8 }}>
        <Spinner label={stage === 'research' ? t('researching') : t('thinkingQuestions')} />
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => api.cancel(jobId)}>{t('cancel')}</button>
      </div>}
    </div>
  }
  return <CraftCourse courseId={courseId} edit={edit} add={add} toc={toc} tidyToken={tidy ? token : null} />
}

function CraftCourse({ courseId, edit, add, toc, tidyToken }) {
  const { api, t, navigate, toast } = useApp()
  const detail = useLoad(() => api.call('course/get', { courseId }), [courseId])
  const job = useJob()
  const course = detail.value?.course
  // A start that failed took its draft with it: why, and the way back.
  const [startFailed, setStartFailed] = useState(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  // Resume a generation that was running when the screen was left.
  useEffect(() => {
    const running = detail.value?.jobs?.questions ?? detail.value?.jobs?.blueprint ?? detail.value?.jobs?.confirm
    if (!running || job.running) return
    job.run(null, null, { existing: running }).then(() => { if (mounted.current) detail.reload() }).catch(failure => {
      if (!mounted.current || running.kind !== 'craft/start') return
      if (failure?.code !== 'cancelled') return setStartFailed(failure)
      toast(t('craftCancelled'))
      navigate('home', {}, { replace: true })
    })
  }, [detail.value])

  useEffect(() => {
    if (course?.status === 'ready' && !job.running && !edit) navigate('course', { courseId }, { replace: true })
  }, [course?.status])

  if (startFailed) return <div className="aha-page">
    <h2 className="aha-title">{t('craftQuestionsTitle')}</h2>
    <ErrorLine error={startFailed} />
    <div className="aha-row"><button type="button" className="aha-btn" onClick={() => navigate('home', {}, { replace: true })}>{t('back')}</button></div>
  </div>
  if (detail.loading && !detail.value) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (detail.error && !detail.value) return <div className="aha-page"><ErrorLine error={detail.error} /></div>
  if (!course) return null

  if (course.status === 'intake') {
    return <Intake course={course} intake={detail.value.intake} job={job} starting={Boolean(detail.value.jobs?.questions)} onDone={() => detail.reload()} />
  }
  if (course.status === 'skeleton') return <Skeleton course={course} proposal={detail.value.proposal} job={job} onChange={() => detail.reload()} />
  return <Blueprint course={course} proposal={detail.value.proposal} progress={detail.value.progress} boards={detail.value.ready?.boards ?? []} job={job} onChange={() => detail.reload()} adding={add} checking={toc} tidyToken={tidyToken} />
}

// starting: the questions are still being written (the draft's start job);
// cancelling it deletes the draft.
function Intake({ course, intake, job, starting, onDone }) {
  const { t } = useApp()
  const questions = intake?.questionnaire?.questions ?? []
  const [answers, setAnswers] = useState({})
  const [timeline, setTimeline] = useState('balanced')
  const [size, setSize] = useState('auto')
  const [weekly, setWeekly] = useState(180)
  const [deadline, setDeadline] = useState('')

  const pick = (question, optionId) => setAnswers(current => {
    const previous = current[question.id] ?? { choice: [], other: '' }
    const choice = question.multi
      ? (previous.choice.includes(optionId) ? previous.choice.filter(id => id !== optionId) : [...previous.choice, optionId])
      : [optionId]
    return { ...current, [question.id]: { ...previous, choice } }
  })

  async function submit() {
    try {
      await job.run('course/intake', { courseId: course.id, answers, timeline, size, weeklyMinutes: weekly, deadline: deadline || undefined })
      onDone()
    } catch {
      // shown below
    }
  }

  if (job.running) {
    if (starting) return <div className="aha-page"><h2 className="aha-title">{course.goal}</h2><JobProgress progress={job.progress} label={job.progress?.label === 'research' ? t('researching') : t('thinkingQuestions')} onCancel={job.cancel} /></div>
    return <BuildLog course={course} job={job} research={intake?.research} system={size === 'system'} />
  }

  return <div className="aha-page">
    <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
      <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 'min(260px, 100%)' }}>
        <h2 className="aha-title">{t('craftQuestionsTitle')}</h2>
        <p className="aha-subtitle">{course.goal}</p>
        <p className="aha-hint">{t('craftQuestionsHint')}</p>
        {intake?.research ? <ResearchNote research={intake.research} /> : null}
      </div>
      <DraftMenu course={course} />
    </div>
    {questions.map((question, index) => <section key={question.id} className="aha-card">
      <div className="aha-cardTitle">{index + 1}. {question.prompt}</div>
      <div className="aha-grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(220px,1fr))' }}>
        {question.options.map(option => <button key={option.id} type="button" className="aha-option" data-active={answers[question.id]?.choice?.includes(option.id) ?? false} onClick={() => pick(question, option.id)}>
          <b>{option.label}</b>{option.detail ? <small>{option.detail}</small> : null}
        </button>)}
      </div>
      <input className="aha-input" placeholder={t('craftOther')} value={answers[question.id]?.other ?? ''} onChange={event => {
        const value = event.currentTarget.value
        setAnswers(current => ({ ...current, [question.id]: { choice: current[question.id]?.choice ?? [], other: value } }))
      }} />
    </section>)}
    <section className="aha-card">
      <div className="aha-cardTitle">{t('craftSize')}</div>
      <div className="aha-grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))' }}>
        {SIZES.map(([value, label, hint]) => <button key={value} type="button" className="aha-option" data-active={size === value} onClick={() => setSize(value)}><b>{t(label)}</b><small>{t(hint)}</small></button>)}
      </div>
    </section>
    <section className="aha-card">
      <div className="aha-cardTitle">{t('craftPace')}</div>
      <div className="aha-grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))' }}>
        {PACES.map(([value, label, hint]) => <button key={value} type="button" className="aha-option" data-active={timeline === value} onClick={() => setTimeline(value)}><b>{t(label)}</b><small>{t(hint)}</small></button>)}
      </div>
      <div className="aha-row">
        <label className="aha-label" style={{ flex: 1, minWidth: 220 }}>{t('weeklyMinutes')}
          <select className="aha-select" value={weekly} onChange={event => setWeekly(Number(event.currentTarget.value))}>
            {WEEKLY.map(value => <option key={value} value={value}>{t('minutesUnit', { minutes: value })}</option>)}
          </select>
        </label>
        <label className="aha-label" style={{ flex: 1, minWidth: 220 }}>{t('deadline')}
          <input className="aha-input" type="date" value={deadline} onChange={event => setDeadline(event.currentTarget.value)} />
        </label>
      </div>
    </section>
    <ErrorLine error={job.error} />
    <div className="aha-row"><button type="button" className="aha-btn" data-kind="primary" onClick={submit}>{t('makeBlueprint')}</button></div>
  </div>
}

// What the web search before the questions found, or why there was none.
function ResearchNote({ research }) {
  const { t } = useApp()
  if (research.skipped) return <p className="aha-hint">{t('researchSkipped', { reason: t(`researchSkipped_${research.skipped}`) })}</p>
  return <details className="aha-sources">
    <summary>{t('researchFound', { count: research.sources.length })}</summary>
    <SourceList sources={research.sources} />
  </details>
}

// While the blueprint is written: what the teacher is doing, and the outline
// growing as a mind map that follows what is written last. A 系统课 (system)
// reads syllabi first and plans its units only: the skeleton page follows.
function BuildLog({ course, job, research, system: chosen = false }) {
  const { t } = useApp()
  const units = job.preview?.units ?? []
  const tree = useMemo(() => outlineTree(job.preview, course.goal), [job.preview, course.goal])
  const lessons = units.reduce((sum, unit) => sum + unit.lectures.reduce((count, lecture) => count + lecture.lessons.length, 0), 0)
  const label = job.progress?.label
  // A page opened while the skeleton is planned knows it by the job's progress.
  const system = chosen || label === 'reading' || label === 'skeleton'
  const phase = label === 'materials' ? 'materials' : system ? (label === 'skeleton' ? 'skeleton' : label === 'reading' ? 'reading' : 'answers') : units.length ? 'lessons' : 'units'
  const steps = [
    ...(research?.sources?.length ? [['research', t('buildResearch', { count: research.sources.length })]] : []),
    ['answers', t('buildAnswers')],
    ...(course.materialIds?.length ? [['materials', t('buildMaterials')]] : []),
    ...(system
      ? [...(research?.sources?.length ? [['reading', t('buildReading')]] : []), ['skeleton', job.progress?.done ? t('buildSkeletonSoFar', { count: job.progress.done }) : t('buildSkeleton')]]
      : [['units', t('buildUnits')], ['lessons', lessons ? t('buildLessonsSoFar', { count: lessons }) : t('buildLessons')]]),
  ]
  const at = steps.findIndex(([key]) => key === phase)
  return <div className="aha-page">
    <div className="aha-spread" style={{ alignItems: 'flex-start' }}>
      <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 'min(260px, 100%)' }}>
        <h2 className="aha-title">{job.preview?.title || course.goal}</h2>
        <p className="aha-hint">{t('designingBlueprint')} {t('keepsRunning')}</p>
      </div>
      <DraftMenu course={course} />
    </div>
    <ol className="aha-buildLog">
      {steps.map(([key, label], index) => <li key={key} data-state={index < at ? 'done' : index === at ? 'current' : 'todo'}>
        <span className="aha-buildMark" aria-hidden="true">{index < at ? '✓' : index === at ? <span className="aha-spinner" /> : ''}</span>
        <span>{label}</span>
      </li>)}
    </ol>
    {units.length ? <BlueprintMap tree={tree} live /> : null}
    <div className="aha-row"><button type="button" className="aha-btn" data-kind="ghost" onClick={job.cancel}>{t('cancel')}</button></div>
  </div>
}

function cloneUnits(units) {
  return JSON.parse(JSON.stringify(units ?? []))
}

function moveIn(list, index, delta) {
  const next = [...list]
  const target = index + delta
  if (target < 0 || target >= next.length) return list
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

// Materials added to a course: chosen (or uploaded) here, then the teacher
// proposes how the outline should use them.
function AddMaterials({ course, job, onDone, onClose }) {
  const { api, t } = useApp()
  const library = useMaterialTitles()
  const { titles } = library
  const [chosen, setChosen] = useState([])
  const [picking, setPicking] = useState(false)
  const [note, setNote] = useState('')
  const used = course.materialIds?.length ?? 0
  const room = materialRoom(course, LIMITS.materials)
  async function send() {
    try {
      await job.run('course/add-materials', { courseId: course.id, materialIds: chosen, instruction: note.trim() })
      onDone()
    } catch {
      // shown below
    }
  }
  return <section className="aha-card aha-addMaterials">
    <div className="aha-spread"><b>{t('addMaterialsTitle')}</b><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={onClose}>{t('cancel')}</button></div>
    <p className="aha-hint">{t('addMaterialsHint')}</p>
    {used ? <p className="aha-hint">{room ? t('courseMaterialsRoom', { count: used, room }) : t('courseMaterialsFull', { count: used })}</p> : null}
    <div className="aha-row" style={{ gap: 6 }}>
      {chosen.map(id => <span key={id} className="aha-tag">{titles.get(id) ?? '…'}</span>)}
      <button type="button" className="aha-btn" data-size="sm" disabled={!room} onClick={() => { library.reload(); setPicking(true) }}>{chosen.length ? t('changeMaterials') : t('pickMaterials')}</button>
    </div>
    <input className="aha-input" value={note} placeholder={t('addMaterialsPlaceholder')} aria-label={t('addMaterialsPlaceholder')} onChange={event => setNote(event.currentTarget.value)} />
    <div className="aha-row"><button type="button" className="aha-btn" data-kind="primary" disabled={!chosen.length} onClick={send}>{t('addMaterialsSend')}</button></div>
    {picking ? <MaterialPicker selected={chosen} max={room} exclude={[...(course.materialIds ?? []), courseMaterialId(course.id)]} onChange={value => { setChosen(value); library.reload() }} onClose={() => setPicking(false)} /> : null}
  </section>
}

function Blueprint({ course, proposal, progress, boards, job, onChange, adding: startAdding = false, checking = false, tidyToken = null }) {
  const { api, t, toast, navigate } = useApp()
  const ready = course.status === 'ready'
  const [units, setUnits] = useState(() => cloneUnits(course.units))
  // What is being edited now, for work that ends after it was started.
  const latest = useRef(units)
  latest.current = units
  const [title, setTitle] = useState(course.title)
  const [dirty, setDirty] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [reworkMenu, setReworkMenu] = useState(null)
  const [reworking, setReworking] = useState(null)
  // A new blueprint opens as a map; a course being edited, as the list.
  const [view, setView] = useState(ready ? 'list' : 'map')
  const [adding, setAdding] = useState(startAdding)
  const [flash, setFlash] = useState(null)
  const tree = useRef(null)
  const rework = useJob()
  // 补一讲: a lesson for an idea a lesson builds on that nothing before taught.
  const bridge = useJob()
  const [bridging, setBridging] = useState(null)
  // 对照教材: the contents of the course's materials, the sections not to
  // teach (saved apart from the outline), and the one being written.
  const toc = useLoad(() => (course.materialIds?.length ? api.call('course/toc', { courseId: course.id }) : null), [course.id, course.materialIds?.join()])
  const [skips, setSkips] = useState(course.tocSkips ?? [])
  const sectionJob = useJob()
  const [writing, setWriting] = useState(null)
  useEffect(() => {
    setUnits(cloneUnits(course.units))
    setTitle(course.title)
    setSkips(course.tocSkips ?? [])
    setDirty(false)
  }, [course])

  const edit = mutate => {
    setUnits(current => {
      const next = cloneUnits(current)
      mutate(next)
      return next.filter(unit => unit.lectures.length).map(unit => ({ ...unit, lectures: unit.lectures.filter(lecture => lecture.lessons.length) }))
    })
    setDirty(true)
  }

  const lessonCount = useMemo(() => units.reduce((sum, unit) => sum + unit.lectures.reduce((inner, lecture) => inner + lecture.lessons.length, 0), 0), [units])
  // What a course holds (LIMITS): adding stops there, and an outline past it
  // (a split can do that) says so and cannot be saved (the host refuses it too).
  const over = useMemo(() => outlineOverflow(units), [units])
  const lessonsFull = lessonCount >= LIMITS.lessons
  // In a 系统课, lessons that build on what nothing before them taught.
  const gaps = useMemo(() => (isSystemCourse(course) ? prerequisiteGaps({ ...course, units }) : {}), [course, units])
  const minutes = useMemo(() => units.reduce((sum, unit) => sum + unit.lectures.reduce((inner, lecture) => inner + lecture.lessons.reduce((acc, lesson) => acc + (lesson.estMinutes || 15), 0), 0), 0), [units])
  const diff = useMemo(() => (proposal?.blueprint?.units ? blueprintDiff(course, proposal.blueprint) : null), [course, proposal])
  // A lesson that has been started (or already has a board) has something to lose.
  const started = lesson => Boolean(lesson.id) && ((progress?.lessons?.[lesson.id]?.status ?? 'new') !== 'new' || boards.includes(lesson.id))
  const locked = Boolean(diff) || Boolean(reworking)

  const mapTree = useMemo(() => ({
    title,
    units: units.map((unit, unitIndex) => ({
      key: `u${unitIndex}`,
      title: unit.title,
      lectures: unit.lectures.map((lecture, lectureIndex) => ({
        key: `u${unitIndex}.${lectureIndex}`,
        title: lecture.title,
        lessons: lecture.lessons.map((lesson, lessonIndex) => ({ key: `u${unitIndex}.${lectureIndex}.${lessonIndex}`, title: lesson.title, meta: { depth: lesson.depth, minutes: lesson.estMinutes } })),
      })),
    })),
  }), [units, title])
  const mapMeta = meta => <>
    {meta.depth ? <span className="aha-depth" data-depth={meta.depth}>{t(`depth_${meta.depth}`)}</span> : null}
    <span>{t('estMinutes', { minutes: meta.minutes })}</span>
  </>

  // A lesson picked on the map is shown, and its title ready to edit, in the list.
  useEffect(() => {
    if (!flash || view !== 'list') return undefined
    const row = tree.current?.querySelector(`[data-path="${flash}"]`)
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    row?.querySelector('input')?.focus({ preventScroll: true })
    const timer = setTimeout(() => setFlash(null), 1700)
    return () => clearTimeout(timer)
  }, [flash, view])

  async function save() {
    setSaving(true)
    setError(null)
    try {
      await api.call('course/save-blueprint', { courseId: course.id, blueprint: { ...course, title, units } })
      setDirty(false)
      toast(t('saved'))
      onChange()
      return true
    } catch (failure) {
      setError(failure)
      return false
    } finally {
      setSaving(false)
    }
  }

  // AI changes come back as a proposal: the learner sees the difference first.
  async function revise(event, preset) {
    event?.preventDefault()
    const request = preset ?? instruction.trim()
    if (!request) return
    if (dirty && !(await save())) return
    try {
      await job.run('course/revise', { courseId: course.id, instruction: request })
      setInstruction('')
      onChange()
    } catch {
      // shown below
    }
  }

  // 让老师整理: an order for a merged course's units, and its repeats.
  async function tidy() {
    if (dirty && !(await save())) return
    try {
      await job.run('course/tidy', { courseId: course.id })
      onChange()
    } catch {
      // shown below
    }
  }
  // A change still waiting for the learner comes first.
  const tidyAtOnce = useOnce(tidyToken)
  useEffect(() => { if (tidyAtOnce && !proposal && !job.running) tidy() }, [])

  async function settle(endpoint, message) {
    setError(null)
    try {
      await api.call(endpoint, { courseId: course.id })
      if (message) toast(message)
      onChange()
    } catch (failure) {
      setError(failure)
    }
  }

  // A lesson written into the outline can be far from the error line: that
  // it failed is said where that it is done would be.
  const notWritten = failure => { if (failure?.code !== 'cancelled') toast(errorText(t, failure)) }

  // Split a lesson in two or take it deeper; the result is an unsaved edit.
  async function reworkLesson(unitIndex, lectureIndex, lessonIndex, mode) {
    setReworkMenu(null)
    const unit = units[unitIndex]
    const lecture = unit.lectures[lectureIndex]
    setReworking(`${unitIndex}.${lectureIndex}.${lessonIndex}`)
    try {
      const result = await rework.run('course/rework-lesson', { courseId: course.id, lesson: lecture.lessons[lessonIndex], unitTitle: unit.title, lectureTitle: lecture.title, mode })
      edit(next => { next[unitIndex].lectures[lectureIndex].lessons.splice(lessonIndex, 1, ...result.lessons) })
      toast(t(mode === 'split' ? 'splitDone' : 'deepenDone'))
    } catch (failure) {
      notWritten(failure)
    } finally {
      setReworking(null)
    }
  }

  async function bridgeFor(lessonId, idea) {
    setBridging(`${lessonId}:${idea}`)
    try {
      const result = await bridge.run('course/bridge-lesson', { courseId: course.id, lessonId, idea })
      edit(next => {
        for (const unit of next) {
          for (const lecture of unit.lectures) {
            const at = lecture.lessons.findIndex(entry => entry.id === lessonId)
            if (at >= 0) return void lecture.lessons.splice(at, 0, result.lesson)
          }
        }
      })
      toast(t('bridgeDone'))
    } catch (failure) {
      notWritten(failure)
    } finally {
      setBridging(null)
    }
  }

  // 补一讲 for a section of the materials: an unsaved edit, in the book's order.
  async function lessonOn(materialId, { n, title: name }) {
    const { outline } = toc.value.materials.find(material => material.id === materialId)
    const place = lesson => {
      const placed = insertInBook(latest.current, lesson, materialId, outline)
      if (!placed.units) toast(t('tocNoRoom', { unit: latest.current[placed.unit].title }))
      return placed
    }
    // Asked before the teacher writes, so that nothing is written in vain.
    if (!place({ title: name, sources: [entrySource(contentsTree(outline).nodes[n - 1], materialId)] }).units) return
    setWriting({ materialId, n })
    try {
      const { lesson } = await sectionJob.run('course/toc-lesson', { courseId: course.id, materialId, n, units: latest.current })
      const placed = place(lesson)
      if (!placed.units) return
      edit(next => next.splice(0, next.length, ...placed.units))
      toast(t('tocLessonDone', { title: lesson.title, unit: placed.units[placed.unit].title }))
    } catch (failure) {
      notWritten(failure)
    } finally {
      setWriting(null)
    }
  }

  // 全部补上 (or some sections): written from the saved outline, and
  // proposed like any other change.
  async function fill(sections) {
    if (dirty && !(await save())) return
    try {
      await job.run('course/toc-fill', { courseId: course.id, sections })
      onChange()
    } catch {
      // shown below
    }
  }

  async function skipSections(sections, skipped) {
    setError(null)
    try {
      setSkips((await api.call('course/toc-skip', { courseId: course.id, sections, skipped })).tocSkips)
    } catch (failure) {
      setError(failure)
    }
  }

  async function confirm() {
    if (dirty && !(await save())) return
    try {
      await job.run('course/confirm', { courseId: course.id })
      onChange()
    } catch {
      // shown below
    }
  }

  async function backToCourse() {
    if (dirty && !(await save())) return
    navigate('course', { courseId: course.id })
  }

  if (job.running) {
    const label = job.progress?.label === 'practice' || job.progress?.label === 'projects'
      ? t('confirming', { done: job.progress.done, total: job.progress.total })
      : job.progress?.label === 'tidy' ? t('mergeTidying')
      : job.progress?.label === 'toc' ? t('tocFilling', { done: job.progress.done, total: job.progress.total })
      : job.progress?.done ? t('revisingSoFar', { count: job.progress.done })
        : t('revising')
    return <div className="aha-page">
      <div className="aha-spread" style={{ alignItems: 'flex-start' }}><h2 className="aha-title" style={{ flex: 1, minWidth: 0 }}>{course.emoji} {course.title}</h2><DraftMenu course={course} /></div>
      <JobProgress progress={job.progress} label={label} onCancel={job.cancel} />
    </div>
  }

  const askRemove = (text, run) => setRemoving({ text, run })
  // The lesson that teaches the same as one the teacher would leave out.
  const sameAs = entry => proposal?.tidy?.dropped.find(({ title: dropped, unit }) => dropped === entry.title && unit === entry.unit)?.same

  return <div className="aha-page">
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 4, flex: 1 }}>
        <span className="aha-hint">{ready ? t('editOutline') : t('blueprintTitle')}</span>
        <div className="aha-row" style={{ flexWrap: 'nowrap' }}>
          <span style={{ fontSize: 28 }}>{course.emoji}</span>
          <input className="aha-input aha-title" style={{ border: 'none', padding: '2px 4px' }} value={title} disabled={locked} onChange={event => { setTitle(event.currentTarget.value); setDirty(true) }} />
        </div>
        {course.subtitle ? <p className="aha-subtitle">{course.subtitle}</p> : null}
        <p className="aha-hint">{t('lessonsCount', { done: 0, total: lessonCount })} · {t('minutesLeft', { minutes })}</p>
        <EstimateLine course={{ ...course, units }} />
        {over ? <p className="aha-error" role="alert">{t('outlineOver')}</p> : null}
      </div>
      <div className="aha-row">
        {dirty ? <button type="button" className="aha-btn" disabled={saving || locked || Boolean(over)} onClick={save}>{t('saveEdits')}</button> : null}
        {ready
          ? <button type="button" className="aha-btn" data-kind="primary" disabled={saving || locked || (dirty && Boolean(over))} onClick={backToCourse}>{dirty ? t('saveAndBack') : t('backToCourse')}</button>
          : <button type="button" className="aha-btn" data-kind="primary" disabled={locked || Boolean(over)} onClick={confirm}>{t('confirmCourse')}</button>}
        <DraftMenu course={course} />
      </div>
    </div>
    {course.summary ? <p>{course.summary}</p> : null}

    {diff ? <section className="aha-card aha-proposal">
      <div className="aha-col" style={{ gap: 2 }}>
        <b>{t('proposalTitle')}</b>
        {proposal.materials?.length ? <span className="aha-hint">{t('proposalMaterials', { titles: proposal.materials.map(item => `《${item.title}》`).join('') })}</span> : null}
        {proposal.toc ? <span className="aha-hint">{t('tocProposal', { count: proposal.toc.filled })}</span> : null}
        {proposal.toc?.left ? <span className="aha-tocWarn">{t('tocProposalLeft', { count: proposal.toc.left })}</span> : null}
        {proposal.toc?.error ? <ErrorLine error={{ code: proposal.toc.error }} /> : null}
        {proposal.instruction ? <span className="aha-hint">“{proposal.instruction}”</span> : null}
        {proposal.tidy?.why ? <span className="aha-hint">{proposal.tidy.why}</span> : null}
      </div>
      {diffIsEmpty(diff) ? <p className="aha-hint">{t('proposalNoChange')}</p> : <ul className="aha-diff">
        {diff.title ? <li data-kind="renamed"><span className="aha-diffTag">{t('diffRenamed')}</span>{diff.title.from} → {diff.title.to}</li> : null}
        {diff.unitOrder ? <li data-kind="changed"><span className="aha-diffTag">{t('diffMoved')}</span>{t('diffOrder', { units: diff.unitOrder.map((unitTitle, index) => `${index + 1}. ${unitTitle}`).join(t('listJoin')) })}</li> : null}
        {diff.unitsRenamed.map((entry, index) => <li key={`un${index}`} data-kind="renamed"><span className="aha-diffTag">{t('diffRenamed')}</span>{t('diffUnit', { title: entry.from })} → {entry.to}</li>)}
        {diff.unitsAdded.map((unitTitle, index) => <li key={`ua${index}`} data-kind="added"><span className="aha-diffTag">{t('diffAdded')}</span>{t('diffUnit', { title: unitTitle })}</li>)}
        {diff.unitsRemoved.map((unitTitle, index) => <li key={`ur${index}`} data-kind="removed"><span className="aha-diffTag">{t('diffRemoved')}</span>{t('diffUnit', { title: unitTitle })}</li>)}
        {diff.added.map((entry, index) => <li key={`a${index}`} data-kind="added"><span className="aha-diffTag">{t('diffAdded')}</span>{entry.title}<span className="aha-hint"> · {entry.unit}</span></li>)}
        {diff.removed.map((entry, index) => <li key={`r${index}`} data-kind="removed"><span className="aha-diffTag">{t('diffRemoved')}</span>{entry.title}<span className="aha-hint"> · {entry.unit}{sameAs(entry) ? ` · ${t('tidyDropped', { title: sameAs(entry) })}` : ''}</span></li>)}
        {diff.renamed.map((entry, index) => <li key={`n${index}`} data-kind="renamed"><span className="aha-diffTag">{t('diffRenamed')}</span>{entry.from} → {entry.to}</li>)}
        {diff.changed.map((entry, index) => <li key={`c${index}`} data-kind="changed"><span className="aha-diffTag">{t('diffChanged')}</span>{entry.title}<span className="aha-hint"> · {entry.unit}</span></li>)}
      </ul>}
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => settle('course/proposal-apply', t('proposalApplied'))}>{t('applyProposal')}</button>
        <button type="button" className="aha-btn" onClick={() => settle('course/proposal-discard')}>{t('discardProposal')}</button>
      </div>
    </section> : <>
      <p className="aha-hint">{t('blueprintHint')}</p>
      <form className="aha-row" onSubmit={revise}>
        <input className="aha-input" style={{ flex: '1 1 260px', width: 'auto' }} value={instruction} placeholder={t('revisePlaceholder')} onChange={event => setInstruction(event.currentTarget.value)} aria-label={t('reviseLabel')} />
        <button type="submit" className="aha-btn" disabled={!instruction.trim() || locked}>{t('revise')}</button>
        {ready ? <button type="button" className="aha-btn" disabled={locked} onClick={() => revise(null, t('extendInstruction'))}>{t('extendCourse')}</button> : null}
        <button type="button" className="aha-btn" disabled={locked} aria-expanded={adding} onClick={() => setAdding(value => !value)}>{t('addMaterials')}</button>
        {course.origin?.kind === 'merged' ? <button type="button" className="aha-btn" disabled={locked} title={t('mergeTidyHint')} onClick={tidy}>{t('mergeTidy')}</button> : null}
      </form>
      {adding ? <AddMaterials course={course} job={job} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChange() }} /> : null}
    </>}
    <ErrorLine error={error ?? job.error ?? rework.error ?? bridge.error ?? sectionJob.error} />
    {!diff && toc.value?.materials.length ? <TocCheck course={course} units={units} skips={skips} materials={toc.value.materials} startOpen={checking} writing={writing} locked={locked} full={lessonsFull} onLesson={lessonOn} onFill={fill} onSkip={skipSections} /> : null}

    <div className="aha-viewToggle" role="group" aria-label={t('outlineView')}>
      <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>{t('viewList')}</button>
      <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>{t('viewMap')}</button>
    </div>
    {view === 'map' ? <BlueprintMap tree={mapTree} renderMeta={mapMeta} onPick={key => { setFlash(key); setView('list') }} /> : <fieldset ref={tree} className="aha-tree" disabled={locked}>
      {units.map((unit, unitIndex) => <div key={unit.id ?? unitIndex} className="aha-unit">
        <UnitPart course={course} units={units} index={unitIndex} />
        <div className="aha-lesson" style={{ fontWeight: 650 }}>
          <span className="aha-tag">{t('unitN', { n: unitIndex + 1 })}</span>
          {unit.prerequisite ? <span className="aha-tag" data-tone="brand">{t('prerequisiteTag')}</span> : null}
          <input value={unit.title} onChange={event => { const value = event.currentTarget.value; edit(next => { next[unitIndex].title = value }) }} />
          <RowTools onUp={() => edit(next => { next.splice(0, next.length, ...moveIn(next, unitIndex, -1)) })} onDown={() => edit(next => { next.splice(0, next.length, ...moveIn(next, unitIndex, 1)) })} onRemove={() => askRemove(t('confirmRemoveUnit', { title: unit.title }), () => edit(next => { next.splice(unitIndex, 1) }))} />
        </div>
        {unit.lectures.map((lecture, lectureIndex) => <div key={lecture.id ?? lectureIndex} className="aha-lecture">
          <div className="aha-lesson" style={{ fontWeight: 600 }}>
            <span className="aha-hint">{t('lectureN', { n: lectureIndex + 1 })}</span>
            <input value={lecture.title} onChange={event => { const value = event.currentTarget.value; edit(next => { next[unitIndex].lectures[lectureIndex].title = value }) }} />
            <RowTools onUp={() => edit(next => { const list = next[unitIndex].lectures; list.splice(0, list.length, ...moveIn(list, lectureIndex, -1)) })} onDown={() => edit(next => { const list = next[unitIndex].lectures; list.splice(0, list.length, ...moveIn(list, lectureIndex, 1)) })} onRemove={() => askRemove(t('confirmRemoveLecture', { title: lecture.title }), () => edit(next => { next[unitIndex].lectures.splice(lectureIndex, 1) }))} />
          </div>
          {lecture.lessons.map((lesson, lessonIndex) => {
            const key = `${unitIndex}.${lectureIndex}.${lessonIndex}`
            const remove = () => edit(next => { next[unitIndex].lectures[lectureIndex].lessons.splice(lessonIndex, 1) })
            return <div key={lesson.id ?? lessonIndex} className="aha-lesson" data-path={`u${key}`} data-flash={flash === `u${key}` ? 'true' : undefined}>
              <span className="aha-dot" />
              <span className="aha-lessonName">
                <input value={lesson.title} title={lesson.summary} onChange={event => { const value = event.currentTarget.value; edit(next => { next[unitIndex].lectures[lectureIndex].lessons[lessonIndex].title = value }) }} />
                <LessonSources sources={(lesson.sources ?? []).filter(source => course.materialIds?.includes(source.materialId))} />
              </span>
              <select className="aha-depthSelect" data-depth={lesson.depth || undefined} value={lesson.depth ?? ''} title={t('depthTitle')} aria-label={t('depthTitle')}
                onChange={event => { const value = event.currentTarget.value; edit(next => { const target = next[unitIndex].lectures[lectureIndex].lessons[lessonIndex]; if (value) target.depth = value; else delete target.depth }) }}>
                <option value="">{t('depthNone')}</option>
                {LESSON_DEPTHS.map(depth => <option key={depth} value={depth}>{t(`depth_${depth}`)}</option>)}
              </select>
              <span className="aha-hint">{t('estMinutes', { minutes: lesson.estMinutes })}</span>
              {reworking === key ? <Spinner /> : !started(lesson) ? <span className="aha-menuAnchor">
                <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" title={t('reworkLesson')} aria-label={t('reworkLesson')} aria-expanded={reworkMenu === key} onClick={() => setReworkMenu(open => (open === key ? null : key))}>✦</button>
                {reworkMenu === key ? <div className="aha-card aha-menu" onMouseLeave={() => setReworkMenu(null)}>
                  <button type="button" className="aha-btn" data-kind="ghost" onClick={() => reworkLesson(unitIndex, lectureIndex, lessonIndex, 'split')}>{t('splitLesson')}</button>
                  <button type="button" className="aha-btn" data-kind="ghost" onClick={() => reworkLesson(unitIndex, lectureIndex, lessonIndex, 'deepen')}>{t('deepenLesson')}</button>
                </div> : null}
              </span> : null}
              <RowTools onUp={() => edit(next => { const list = next[unitIndex].lectures[lectureIndex].lessons; list.splice(0, list.length, ...moveIn(list, lessonIndex, -1)) })} onDown={() => edit(next => { const list = next[unitIndex].lectures[lectureIndex].lessons; list.splice(0, list.length, ...moveIn(list, lessonIndex, 1)) })} onRemove={() => (started(lesson) ? askRemove(t('confirmRemoveStarted', { title: lesson.title }), remove) : remove())} />
              {lesson.id && gaps[lesson.id]?.length ? <span className="aha-gap">
                {gaps[lesson.id].map(idea => <span key={idea} className="aha-row" style={{ gap: 6 }}>
                  <span>⚠ {t('prereqGap', { idea })}</span>
                  {bridging === `${lesson.id}:${idea}` ? <Spinner /> : <button type="button" className="aha-btn" data-size="sm" disabled={Boolean(bridging) || locked} onClick={() => bridgeFor(lesson.id, idea)}>{t('bridgeLesson')}</button>}
                </span>)}
              </span> : null}
            </div>
          })}
          <div><AddButton full={lessonsFull || lecture.lessons.length >= LIMITS.lessonsPerLecture} onClick={() => edit(next => { next[unitIndex].lectures[lectureIndex].lessons.push({ title: t('untitled'), objectives: [], concepts: [], estMinutes: 15 }) })}>+ {t('addLesson')}</AddButton></div>
        </div>)}
        <div><AddButton full={lessonsFull || unit.lectures.length >= LIMITS.lecturesPerUnit} onClick={() => edit(next => { next[unitIndex].lectures.push({ title: t('untitled'), lessons: [{ title: t('untitled'), objectives: [], concepts: [], estMinutes: 15 }] }) })}>+ {t('addLecture')}</AddButton></div>
      </div>)}
      <div><AddButton size={null} full={lessonsFull || units.length >= LIMITS.units} onClick={() => edit(next => { next.push({ title: t('untitled'), objectives: [], lectures: [{ title: t('untitled'), lessons: [{ title: t('untitled'), objectives: [], concepts: [], estMinutes: 15 }] }] }) })}>+ {t('addUnit')}</AddButton></div>
    </fieldset>}

    {course.projects?.length ? <section className="aha-col">
      <h3 className="aha-cardTitle">{t('projects')}</h3>
      <div className="aha-grid">{course.projects.map(project => <div key={project.id} className="aha-card"><b>{project.title}</b><p className="aha-hint">{project.brief}</p></div>)}</div>
    </section> : null}
    {removing ? <Confirm danger text={removing.text} onConfirm={() => { removing.run(); setRemoving(null) }} onCancel={() => setRemoving(null)} /> : null}
  </div>
}

// An editor button that adds to the outline, off once the course is full.
function AddButton({ full, size = 'sm', onClick, children }) {
  const { t } = useApp()
  return <button type="button" className="aha-btn" data-kind="ghost" data-size={size ?? undefined} disabled={full} title={full ? t('outlineFull') : undefined} onClick={onClick}>{children}</button>
}
