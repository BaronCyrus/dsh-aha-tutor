import { useContext, useMemo, useRef, useState } from 'react'

import { AnkiDialog } from '../AnkiExport.jsx'
import { downloadText } from '../api.js'
import { Askable } from '../ask-about.jsx'
import { Confirm, courseNames, Empty, ErrorLine, errorText, LessonSources, MasteryMeter, MasteryNeeds, Modal, Progress, SourceList, Spinner } from '../components.jsx'
import { useApp, useLoad, usePersistentState } from '../hooks.js'
import { ExplainLayer } from '../ExplainLayer.jsx'
import { SubjectTag, useFiling } from '../Filing.jsx'
import { CourseStyle } from '../TeachingStyle.jsx'
import { usageOf } from '../folders.js'
import { TocLine } from '../TocCheck.jsx'
import { UnitPart } from '../UnitPart.jsx'
import { Icon } from '../icons.jsx'
import { courseMaterialId, taughtLessons } from '../../core/course-material.js'
import { conceptIndex, courseProgress, findLesson, flattenLessons, nextLesson } from '../../core/course-model.js'
import { lessonStage, masteryNeeds, masteryPercent, masteryStage } from '../../core/mastery.js'
import { quoteLine } from '../../core/quote.js'
import { RichText } from '../markdown.jsx'
import { MethodsContext, useMethods } from '../methods.jsx'
import { TurnPictures } from '../pictures.jsx'
import { CoursePapers } from '../CoursePapers.jsx'
import { courseNextStep, dayName, mistakesDue, mistakeWhen, reviewText, STAGE_LABELS } from '../practice.js'
import { daysLeft, roundPhase } from '../exam.js'
import { parseDay, toDay } from '../../core/planner.js'

// Flashcards live in the practice tab, per unit; links to the old tab land there.
const TABS = [['outline', 'tabOutline'], ['practice', 'tabPractice'], ['sheets', 'tabSheets'], ['projects', 'tabProjects'], ['progress', 'tabProgress']]

export function CourseScreen({ courseId, tab: initialTab = 'outline' }) {
  const { api, t, navigate, toast } = useApp()
  const detail = useLoad(() => api.call('course/get', { courseId }), [courseId])
  // The exams ahead of this course, with their review rounds.
  const today = toDay(new Date())
  const ahead = useLoad(() => api.call('exam/for-course', { courseId, today }), [courseId])
  const exams = ahead.value?.exams
  const filing = useFiling(() => detail.reload())
  const [tab, setTab] = useState(initialTab === 'cards' ? 'practice' : initialTab)
  const [menu, setMenu] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [anki, setAnki] = useState(false)
  // The course is about to be deleted: { users }, the courses that use it as
  // a material.
  const [deleting, setDeleting] = useState(null)
  const [splitting, setSplitting] = useState(false)
  // The way back from an upgrade is about to be taken: 'undo' in the course
  // itself, 'back' from a 进阶版 to the course it was made from.
  const [leaving, setLeaving] = useState(null)
  const [styling, setStyling] = useState(false)
  const course = detail.value?.course
  const progress = detail.value?.progress
  const cards = detail.value?.ready?.cards
  const mistakes = detail.value?.mistakes

  const stats = useMemo(() => (course?.units ? courseProgress(course, progress) : null), [course, progress])
  const next = useMemo(() => (course?.units ? nextLesson(course, progress) : null), [course, progress])
  const step = useMemo(() => (course?.units ? courseNextStep(course, progress, { mistakes: mistakesDue(mistakes), exam: (exams ?? []).flatMap(exam => exam.round?.today ?? []) }) : null), [course, progress, mistakes, exams])

  if (detail.loading && !detail.value) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  if (!course) return <div className="aha-page"><ErrorLine error={detail.error} /></div>
  if (course.status !== 'ready') {
    navigate('craft', { courseId }, { replace: true })
    return null
  }

  const conceptMastery = id => masteryPercent(progress?.concepts?.[id] ?? { pKnown: 0.2 })
  const status = lessonId => progress?.lessons?.[lessonId]?.status ?? 'new'

  async function exportPack(includeProgress) {
    setExporting(false)
    try {
      const pack = await api.call('course/export', { courseId, includeProgress })
      downloadText(pack.fileName, pack.json)
    } catch (failure) {
      toast(errorText(t, failure))
    }
  }

  // Those are looked up first, so that the confirmation can name them.
  async function askDelete() {
    try {
      const { courses } = await api.call('material/usage')
      setDeleting({ users: usageOf([courseMaterialId(courseId)], courses).courses })
    } catch (failure) {
      toast(errorText(t, failure))
    }
  }

  // Made of others, and standing for them now: not split again, nor joined
  // with others itself.
  const merged = course.origin?.kind === 'merged' && !course.archived
  // Whether there is something taught to distill methods from.
  const taught = taughtLessons(course, progress, detail.value.ready?.boards ?? []).length > 0
  const tidy = () => navigate('craft', { courseId, edit: true, tidy: true, token: Date.now().toString(36) })
  async function split() {
    setSplitting(false)
    try {
      const { courses } = await api.call('course/split', { courseId })
      toast(t('splitDoneCourses', { count: courses.length }))
      navigate('courses', {}, { replace: true })
    } catch (failure) {
      toast(errorText(t, failure))
    }
  }

  // 按新目标升级 (Upgrade.jsx): on the way, done to this course, or this is the
  // 进阶版 made with it.
  const toUpgrade = () => navigate('upgrade', { courseId })
  const planned = Boolean(detail.value.proposal?.upgrade)
  const advancedFrom = course.origin?.kind === 'advanced' ? course.origin.from : null
  async function leave() {
    const way = leaving
    setLeaving(null)
    try {
      const made = await api.call(way === 'undo' ? 'course/upgrade-undo' : 'course/go-back', { courseId })
      toast(way === 'undo' ? t('upUndone') : t('upBackDone', { title: made.title }))
      if (way === 'undo') detail.reload()
      else navigate('course', { courseId: made.courseId }, { replace: true })
    } catch (failure) {
      toast(errorText(t, failure))
    }
  }

  return <div className="aha-page">
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 4, flex: 1, minWidth: 'min(260px, 100%)' }}>
        <div className="aha-row" style={{ flexWrap: 'nowrap' }}><span style={{ fontSize: 30 }}>{course.emoji}</span><h2 className="aha-title">{course.title}</h2></div>
        {course.subtitle ? <p className="aha-subtitle">{course.subtitle}</p> : null}
        {advancedFrom ? <span><button type="button" className="aha-textLink" style={{ textAlign: 'start' }} onClick={() => navigate('course', { courseId: advancedFrom.id })}>{t('upFrom', { title: advancedFrom.title })}</button></span> : null}
        {stats ? <div className="aha-col" style={{ gap: 4, maxWidth: 480 }}><Progress value={stats.percent} /><div className="aha-row" style={{ gap: 8 }}><SubjectTag item={course} own={filing.own} onSet={value => filing.setCourse(courseId, value)} /><span className="aha-hint">{t('lessonsCount', stats)} · {t('minutesLeft', { minutes: stats.minutesLeft })}</span></div></div> : null}
      </div>
      {/* With the menu alone, which opens to the left, it keeps to the right where the row is one of its own. */}
      <div className="aha-row" style={{ position: 'relative', marginLeft: next ? undefined : 'auto' }}>
        {next ? <button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('lesson', { courseId, lessonId: next.lesson.id })}><Icon name="play" size={14} />{t('continueLearning')}</button> : null}
        <button type="button" className="aha-btn" onClick={() => setMenu(value => !value)}>⋯</button>
        {menu ? <div className="aha-card" style={{ position: 'absolute', right: 0, top: '110%', zIndex: 20, padding: 6, gap: 2, minWidth: 180 }} onMouseLeave={() => setMenu(false)}>
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); navigate('craft', { courseId, edit: true }) }}>{t('editOutline')}</button>
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); navigate('craft', { courseId, edit: true, add: true }) }}>{t('addMaterials')}</button>
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setStyling(true) }}>{t('styleCourse')}</button>
          {course.archived ? null : <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); toUpgrade() }}>{t('upTitle')}</button>}
          {course.upgraded?.undo ? <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setLeaving('undo') }}>{t('upUndo')}</button> : null}
          {advancedFrom && !course.archived ? <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setLeaving('back') }}>{t('upBack')}</button> : null}
          {taught ? <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); navigate('materials', { page: 'methods', distill: [courseMaterialId(courseId)] }) }}>{t('methodDistillCourse')}</button> : null}
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setExporting(true) }}>{t('exportPack')}</button>
          {merged ? <>
            <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); tidy() }}>{t('mergeTidy')}</button>
            <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setSplitting(true) }}>{t('mergeSplit')}</button>
          </> : null}
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); setAnki(true) }}>{t('ankiExport')}</button>
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start' }} onClick={async () => { setMenu(false); await api.call('course/update', { courseId, archived: !course.archived }); detail.reload() }}>{course.archived ? t('unarchive') : t('archive')}</button>
          <button type="button" className="aha-btn" data-kind="ghost" style={{ justifyContent: 'flex-start', color: 'var(--aha-bad)' }} onClick={() => { setMenu(false); askDelete() }}>{t('deleteCourse')}</button>
        </div> : null}
      </div>
    </div>

    {merged ? <MergedNote course={course} onTidy={tidy} onSplit={() => setSplitting(true)} /> : null}
    {(planned || detail.value.upgrade) && !course.archived ? <div className="aha-card aha-nextStep">
      <span className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(220px, 100%)' }}>
        <b>{t('upGoing', { goal: (detail.value.proposal?.upgrade ?? detail.value.upgrade).goal })}</b>
        <span className="aha-hint">{t(planned ? 'upGoingPlan' : 'upGoingTable')}</span>
      </span>
      <button type="button" className="aha-btn" data-kind="primary" onClick={toUpgrade}>{t('upGoOn')}</button>
    </div> : null}
    <CourseExams exams={exams ?? []} today={today} />
    <CoursePapers course={course} />
    {step ? <NextStep step={step} courseId={courseId} onUpgrade={course.archived || planned || detail.value.upgrade ? null : toUpgrade} /> : null}

    <div className="aha-tabs">{TABS.map(([value, label]) => <button key={value} type="button" className="aha-tab" data-active={tab === value} onClick={() => setTab(value)}>{t(label)}</button>)}</div>

    {tab === 'outline' && course.materialIds?.length ? <TocLine course={course} /> : null}
    {tab === 'outline' ? <div className="aha-tree">
      {course.units.map((unit, unitIndex) => <div key={unit.id} className="aha-unit">
        <UnitPart course={course} index={unitIndex} />
        <div className="aha-spread"><b>{t('unitN', { n: unitIndex + 1 })} · {unit.title}{unit.prerequisite ? <> <span className="aha-tag" data-tone="brand">{t('prerequisiteTag')}</span></> : null}</b><span className="aha-row" style={{ gap: 4 }}>
          <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('sheet', { courseId, unitId: unit.id })}>{t('unitSheet')}</button>
          <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('practice', { courseId, unitId: unit.id })}>{t('unitQuiz')}</button>
          <UnitCardsButton courseId={courseId} unitId={unit.id} status={cards?.units?.[unit.id]} ghost />
        </span></div>
        {unit.summary ? <p className="aha-hint">{unit.summary}</p> : null}
        {unit.lectures.map((lecture, lectureIndex) => <div key={lecture.id} className="aha-lecture">
          <div className="aha-hint" style={{ fontWeight: 600 }}>{t('lectureN', { n: lectureIndex + 1 })} · {lecture.title}</div>
          {lecture.lessons.map(lesson => <div key={lesson.id} className="aha-lesson">
            <span className="aha-dot" data-state={status(lesson.id)} />
            <span className="aha-lessonName" style={{ cursor: 'pointer' }} onClick={() => navigate('lesson', { courseId, lessonId: lesson.id })} title={lesson.summary}>
              <span>{lesson.title}</span>
              <LessonSources sources={(lesson.sources ?? []).filter(source => course.materialIds?.includes(source.materialId))} />
            </span>
            {lesson.kind === 'remedial' ? <span className="aha-tag">{t('remedial')}</span> : null}
            {lesson.depth ? <span className="aha-depth" data-depth={lesson.depth} title={t('depthTitle')}>{t(`depth_${lesson.depth}`)}</span> : null}
            <span className="aha-hint">{t('estMinutes', { minutes: lesson.estMinutes })}</span>
            <LessonMeter lesson={lesson} progress={progress} />
            <button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('lesson', { courseId, lessonId: lesson.id })}>{t('learn')}</button>
            <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('practice', { courseId, lessonId: lesson.id })}>{t('practice')}</button>
          </div>)}
        </div>)}
      </div>)}
    </div> : null}

    {tab === 'outline' && course.sources?.length ? <section className="aha-card">
      <b>{t('courseSources')}</b>
      <SourceList sources={course.sources} />
    </section> : null}

    {tab === 'practice' ? <div className="aha-col">
      <MistakeBook courseId={courseId} course={course} rows={mistakes ?? []} />
      <div className="aha-row">
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('practice', { courseId, review: true })}>{t('startReview')}</button>
        {cards?.decks ? <button type="button" className="aha-btn" disabled={!cards.review} onClick={() => navigate('cards', { courseId })}>{cards.review ? t('cardReviewDue', { count: cards.review }) : t('cardReviewNone')}</button> : null}
        <button type="button" className="aha-btn" data-kind="ghost" onClick={() => setAnki(true)}>{t('ankiExport')}</button>
      </div>
      {course.units.map((unit, unitIndex) => <div key={unit.id} className="aha-card">
        <div className="aha-spread"><b>{t('unitN', { n: unitIndex + 1 })} · {unit.title}</b><span className="aha-row" style={{ gap: 4 }}>
          <button type="button" className="aha-btn" data-size="sm" onClick={() => navigate('practice', { courseId, unitId: unit.id })}>{t('unitQuiz')}</button>
          <UnitCardsButton courseId={courseId} unitId={unit.id} status={cards?.units?.[unit.id]} />
        </span></div>
        <div className="aha-row" style={{ gap: 6 }}>{unit.lectures.flatMap(lecture => lecture.lessons).map(lesson => <button key={lesson.id} type="button" className="aha-chip" onClick={() => navigate('practice', { courseId, lessonId: lesson.id })}>{lesson.title}</button>)}</div>
      </div>)}
    </div> : null}

    {tab === 'sheets' ? <div className="aha-grid">
      {course.units.map((unit, unitIndex) => <div key={unit.id} className="aha-card" data-click="true" onClick={() => navigate('sheet', { courseId, unitId: unit.id })}>
        <span className="aha-hint">{t('unitN', { n: unitIndex + 1 })}</span><b>{unit.title}</b>
        <span className="aha-tag aha-cardFoot">{detail.value.ready.sheets.includes(unit.id) ? t('open') : t('generate')}</span>
      </div>)}
    </div> : null}

    {tab === 'projects' ? (course.projects?.length ? <div className="aha-grid">
      {course.projects.map(project => <div key={project.id} className="aha-card" data-click="true" onClick={() => navigate('project', { courseId, projectId: project.id })}>
        <b>{project.title}</b><p className="aha-hint">{project.brief.slice(0, 160)}</p>
        <span className="aha-tag aha-cardFoot">{progress?.projects?.[project.id]?.status === 'passed' ? '✔' : project.kind}</span>
      </div>)}
    </div> : <Empty>{t('empty')}</Empty>) : null}

    {tab === 'progress' ? <div className="aha-card">
      <b>{t('conceptMastery')}</b>
      <div className="aha-col" style={{ gap: 4 }}>
        {flattenLessons(course).flatMap(({ lesson }) => lesson.concepts.map(concept => ({ concept, lesson }))).map(({ concept, lesson }) => {
          const state = progress?.concepts?.[concept.id]
          const stage = masteryStage(state)
          return <div key={concept.id} className="aha-spread" style={{ padding: '3px 0', borderBottom: '1px solid var(--aha-border)' }}>
            <span className="aha-conceptName">{concept.name} <span className="aha-hint">· {lesson.title}</span><MasteryNeeds needs={masteryNeeds(state)} /></span>
            <span className="aha-row" style={{ gap: 8 }}>
              {state?.misconceptions?.length ? <span className="aha-tag" title={state.misconceptions.join('\n')}>⚠ {state.misconceptions.length}</span> : null}
              <span className="aha-level" data-level={stage}>{t(STAGE_LABELS[stage])}</span>
              <MasteryMeter value={conceptMastery(concept.id)} stage={stage} label={t(STAGE_LABELS[stage])} />
              <span className="aha-hint" style={{ width: 36, textAlign: 'right' }}>{stage === 'none' ? '—' : `${conceptMastery(concept.id)}%`}</span>
              <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('practice', { courseId, conceptId: concept.id })}>{t('drillThis')}</button>
            </span>
          </div>
        })}
      </div>
    </div> : null}

    {exporting ? <Modal title={t('exportPack')} onClose={() => setExporting(false)} footer={<>
      <button type="button" className="aha-btn" onClick={() => exportPack(false)}>{t('exportPack')}</button>
      <button type="button" className="aha-btn" data-kind="primary" onClick={() => exportPack(true)}>{t('exportWithProgress')}</button>
    </>}><p className="aha-hint">{course.title}</p></Modal> : null}
    {anki ? <AnkiDialog course={course} cards={cards} mistakes={mistakes ?? []} onClose={() => setAnki(false)} /> : null}
    {styling ? <CourseStyle course={course} onClose={() => setStyling(false)} onSaved={() => { setStyling(false); detail.reload() }} /> : null}
    {leaving ? <Confirm text={leaving === 'undo' ? t('upUndoConfirm') : t('upBackConfirm', { title: advancedFrom.title })} detail={t(leaving === 'undo' ? 'upUndoDetail' : 'upBackDetail')} onCancel={() => setLeaving(null)} onConfirm={leave} /> : null}
    {splitting ? <Confirm text={t('mergeSplitConfirm', { count: course.origin.courses.length })} detail={t('mergeSplitDetail')} onCancel={() => setSplitting(false)} onConfirm={split} /> : null}
    {deleting ? <Confirm danger text={t('deleteConfirm', { title: course.title })} detail={[deleting.users.length ? t('courseInUse', { courses: deleting.users.length, names: courseNames(t, deleting.users) }) : '', merged ? t('mergeDeleteNote') : '', advancedFrom && !course.archived ? t('upDeleteNote', { title: advancedFrom.title }) : ''].filter(Boolean).join(t('sentenceJoin')) || null} onCancel={() => setDeleting(null)} onConfirm={async () => {
      await api.call('course/remove', { courseId })
      navigate('courses', {}, { replace: true })
    }} /> : null}
  </div>
}

// What a merged course was made of, with what there is to do about it, until
// the learner puts it away. Both stay in the ⋯ menu.
function MergedNote({ course, onTidy, onSplit }) {
  const { t } = useApp()
  const [away, setAway] = usePersistentState(`merged:${course.id}`, false)
  if (away) return null
  return <div className="aha-card aha-mergedNote">
    <span>{t('mergedNote', { names: courseNames(t, course.origin.courses), count: course.origin.courses.length })}</span>
    <div className="aha-row" style={{ gap: 6 }}>
      <button type="button" className="aha-btn" data-size="sm" onClick={onTidy}>{t('mergeTidy')}</button>
      <span className="aha-hint">{t('mergeTidyHint')}</span>
      <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={onSplit}>{t('mergeSplit')}</button>
      <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => setAway(true)}>{t('mergedNoteAway')}</button>
    </div>
  </div>
}

// One suggested action at the top of the course: reviews that are due, then
// a set on the weakest concept, then the next lesson. Once all of it is done,
// also going on to a new goal (onUpgrade).
function NextStep({ step, courseId, onUpgrade = null }) {
  const { t, navigate } = useApp()
  const view = {
    review: [reviewText(t, step), t('startReview'), () => navigate('practice', { courseId, review: true })],
    practice: [t('nextStepWeak', { concept: step.concept }), t('drillThis'), () => navigate('practice', step.conceptId ? { courseId, conceptId: step.conceptId } : { courseId, lessonId: step.lessonId })],
    lesson: [t('nextStepLesson', { title: step.title }), t('continueLearning'), () => navigate('lesson', { courseId, lessonId: step.lessonId })],
    done: [t('nextStepDone'), t('unitQuiz'), step.unitId ? () => navigate('practice', { courseId, unitId: step.unitId }) : null],
  }[step.kind]
  if (!view) return null
  const [text, label, go] = view
  return <div className="aha-card aha-nextStep" data-kind={step.kind}>
    <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 200 }}>
      <span className="aha-hint">{t('nextStepTitle')}</span>
      <b>{text}</b>
      {step.kind === 'done' && onUpgrade ? <span className="aha-hint">{t('upDoneStep')}</span> : null}
    </div>
    {go ? <button type="button" className="aha-btn" data-kind="primary" onClick={go}>{label}</button> : null}
    {step.kind === 'done' && onUpgrade ? <button type="button" className="aha-btn" onClick={onUpgrade}>{t('upTitle')}</button> : null}
  </div>
}

// Open mistakes listed before "Show all".
const MISTAKES_SHOWN = 5

// The course's mistake book: how many are due again (redone in rounds),
// each open mistake with the answer that was wrong, and the resolved ones
// folded away.
function MistakeBook({ courseId, course, rows }) {
  const { t, navigate } = useApp()
  const [all, setAll] = useState(false)
  // 「讲这题」: the mistake whose board is open over the page, and each
  // explanation started on the page, shown again when reopened.
  const [explaining, setExplaining] = useState(null)
  const explained = useRef(new Map())
  // One of the learner's methods, improved with a mistake.
  const methods = useMethods({ courseId }, rows.length > 0)
  const card = useContext(MethodsContext)
  const improve = card && methods.some(method => method.on) ? row => card.open({ scope: { courseId, ...(row.lessonId ? { lessonId: row.lessonId } : {}) }, about: aboutMistake(row, courseId), view: 'try' }) : null
  const now = Date.now()
  const open = rows.filter(row => !row.resolvedAt)
  const resolved = rows.filter(row => row.resolvedAt)
  const due = mistakesDue(rows, now)
  // Open ones come the longest due first, so the first one not due is the next.
  const later = open.find(row => Date.parse(row.dueAt) > now)
  const counts = [[due, 'mistakeCountDue'], [open.length, 'mistakeCountOpen'], [resolved.length, 'mistakeCountResolved']].filter(([count]) => count).map(([count, key]) => t(key, { count })).join(' · ')
  return <section className="aha-card aha-mistakeBook">
    <div className="aha-spread">
      <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(220px, 100%)' }}>
        <b>{t('mistakeBook')}</b>
        <span className="aha-hint">{counts || t('mistakeEmpty')}</span>
      </div>
      {open.length ? <button type="button" className="aha-btn" data-kind={due ? 'primary' : undefined} disabled={!due} onClick={() => navigate('practice', { courseId, mistakes: true })}>
        {due ? t('practiceMistakesDue', { count: due }) : t('mistakeDueOn', { day: dayName(t, later.dueAt, now) })}
      </button> : null}
    </div>
    {open.length ? <ul className="aha-mistakeList">{(all ? open : open.slice(0, MISTAKES_SHOWN)).map(row => <MistakeRow key={`${row.key}~${row.sig}`} row={row} course={course} now={now} onExplain={() => setExplaining(row)} onImprove={improve && (() => improve(row))} />)}</ul> : null}
    {open.length > MISTAKES_SHOWN ? <div><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setAll(value => !value)}>{all ? t('mistakeShowFewer') : t('mistakeShowAll', { count: open.length })}</button></div> : null}
    {resolved.length ? <details className="aha-mistakeResolved">
      <summary>{t('mistakeResolvedList', { count: resolved.length })}</summary>
      <ul className="aha-mistakeList">{resolved.map(row => <MistakeRow key={`${row.key}~${row.sig}`} row={row} course={course} now={now} onExplain={() => setExplaining(row)} onImprove={improve && (() => improve(row))} />)}</ul>
    </details> : null}
    {explaining ? <ExplainLayer key={`${explaining.key}~${explaining.sig}`} request={{ source: { ...explaining.source, courseId }, sig: explaining.sig, book: true }} about={aboutMistake(explaining, courseId)}
      record={{ courseId, lessonId: explaining.lessonId, conceptIds: [] }} title={quoteLine(explaining.prompt, 80)} language={course.language}
      explained={explained.current.get(`${explaining.key}~${explaining.sig}`) ?? null} onStarted={value => explained.current.set(`${explaining.key}~${explaining.sig}`, value)} onClose={() => setExplaining(null)} /> : null}
  </section>
}

// A mistake, for a method to be tried on it: the row has the beginning of it,
// the host the rest.
const aboutMistake = (row, courseId) => ({ question: row.prompt, source: { ...row.source, courseId }, sig: row.sig })

// One mistake: the question, where it was asked, the last wrong answer, how
// often it went wrong and when it comes back (or when it was resolved),
// 「讲这题」 (onExplain) and 「改进方法」 (onImprove).
function MistakeRow({ row, course, now, onExplain, onImprove }) {
  const { t } = useApp()
  const unitIndex = row.source?.kind === 'quiz' ? course.units.findIndex(unit => unit.id === row.unitId) : -1
  const where = row.source?.kind === 'quiz'
    ? `${t('mistakeFrom_quiz')} · ${unitIndex >= 0 ? `${t('unitN', { n: unitIndex + 1 })} ${course.units[unitIndex].title}` : ''}`
    : row.source?.kind === 'drill'
      ? `${t('mistakeFrom_drill')} · ${conceptIndex(course).get(row.source.conceptId)?.name ?? ''}`
      : ['paper', 'original', 'variant'].includes(row.source?.kind)
        ? t(`mistakeFrom_${row.source.kind}`)
        : `${t(row.source?.kind === 'check' ? 'mistakeFrom_check' : 'mistakeFrom_practice')} · ${findLesson(course, row.lessonId)?.lesson.title ?? ''}`
  const due = !row.resolvedAt && Date.parse(row.dueAt) <= now
  return <Askable as="li" from="mistake" title={where} scope={row.lessonId ? { lessonId: row.lessonId } : undefined} className="aha-mistakeRow" data-due={due ? 'true' : undefined}>
    <RichText text={row.prompt} compact className="aha-mistakePrompt" />
    {row.answer ? <RichText text={t('mistakeLastAnswer', { answer: row.answer })} compact className="aha-mistakeAnswer" /> : null}
    {row.pictures?.length ? <TurnPictures answer pictures={row.pictures} /> : null}
    <div className="aha-mistakeMeta">
      <span>{where}</span>
      {row.figure ? <span>{t('mistakeFigure')}</span> : null}
      <span>{t('mistakeWrongTimes', { count: row.wrong })}</span>
      <span className="aha-mistakeWhen" data-due={due ? 'true' : undefined}>{mistakeWhen(t, row, now)}</span>
      {row.source ? <span className="aha-mistakeActs">
        {onExplain ? <button type="button" className="aha-itemFlag aha-explainFlag" onClick={onExplain}>👩‍🏫 {t('explainThis')}</button> : null}
        {onImprove ? <button type="button" className="aha-itemFlag" title={t('methodImproveHint')} onClick={onImprove}>📐 {t('methodImprove')}</button> : null}
      </span> : null}
    </div>
  </Askable>
}

// A unit's flashcards, with the cards due again when it has some.
function UnitCardsButton({ courseId, unitId, status, ghost = false }) {
  const { t, navigate } = useApp()
  const due = status?.due ?? 0
  return <button type="button" className="aha-btn" data-size="sm" data-kind={ghost ? 'ghost' : undefined} title={due ? t('unitCardsDueTitle', { count: due }) : undefined}
    onClick={() => navigate('cards', { courseId, unitId })}>{due ? t('unitCardsDue', { count: due }) : t('unitCards')}</button>
}

function LessonMeter({ lesson, progress }) {
  const { t } = useApp()
  const { stage, percent } = lessonStage(lesson, progress)
  return <MasteryMeter value={percent} stage={stage} label={t(STAGE_LABELS[stage])} />
}

// The exams ahead that belong to this course (see 备考), each with how far
// off it is and a way to prepare.
function CourseExams({ exams, today }) {
  const { t, navigate } = useApp()
  if (!exams.length) return null
  const round = value => {
    const phase = roundPhase(value, today)
    if (phase === 'before') return t('examCardRoundFrom', { day: t('monthDay', { month: parseDay(value.start).getMonth() + 1, day: parseDay(value.start).getDate() }) })
    return phase === 'none' ? '' : t('examCardRound', { done: value.done, total: value.total })
  }
  return <div className="aha-col" style={{ gap: 6 }}>
    {exams.map(exam => {
      const left = daysLeft(exam.day, today)
      return <div key={exam.id} className="aha-card aha-nextStep aha-examCard">
        <span className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(220px, 100%)' }}>
          <span className="aha-hint">{t('examPrep')}</span>
          <b>{exam.title} · {left === 0 ? t('examToday') : t('examDaysLeft', { count: left })}</b>
          <span className="aha-hint">{[round(exam.round), exam.ready ? t('examCardPapers', { count: exam.papers }) : t('examCardStart')].filter(Boolean).join(' · ')}</span>
        </span>
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('exam', { examId: exam.id })}>{t('examGoPrep')}</button>
      </div>
    })}
  </div>
}
