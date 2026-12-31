import { useRef, useState } from 'react'

import { Confirm, courseName, Empty, ErrorLine, MoreMenu, Spinner } from '../components.jsx'
import { CourseCard, CourseStatus } from '../CourseCard.jsx'
import { FilingLine, SubjectTag, useFiling } from '../Filing.jsx'
import { useApp, useLoad, usePersistentState } from '../hooks.js'
import { canMerge, MergeCourses } from '../MergeCourses.jsx'
import { SubjectBar } from '../SubjectBar.jsx'
import { ANY, inSubject, knownGroup, subjectGroups } from '../subjects.js'

const FILTERS = [['all', 'filterAll'], ['active', 'filterActive'], ['done', 'filterDone'], ['archived', 'filterArchived']]

export function CoursesScreen() {
  const { api, t, navigate, toast } = useApp()
  const courses = useLoad(() => api.call('course/list'), [])
  const [filter, setFilter] = useState('all')
  const [savedSubject, setSubject] = usePersistentState('courses-subject', ANY)
  const filing = useFiling(() => courses.reload())
  const [query, setQuery] = useState('')
  const [error, setError] = useState(null)
  // A course still being made (questions or blueprint) can be deleted here.
  const [removing, setRemoving] = useState(null)
  const [merging, setMerging] = useState(false)
  const input = useRef(null)

  const inFilter = (courses.value ?? []).filter(course => {
    if (filter === 'archived') return course.archived
    if (course.archived) return false
    if (filter === 'active') return course.status !== 'ready' || course.progress.percent < 100
    if (filter === 'done') return course.status === 'ready' && course.progress.percent >= 100
    return true
  })
  const subject = knownGroup(savedSubject, subjectGroups(inFilter))
  const rows = inSubject(inFilter, subject).filter(course => !query.trim() || `${course.title} ${course.subtitle}`.toLowerCase().includes(query.trim().toLowerCase()))

  async function importPack(file) {
    setError(null)
    try {
      const json = await file.text()
      const course = await api.call('course/import', { json })
      toast(t('courseReady'))
      navigate('course', { courseId: course.id })
    } catch (failure) {
      setError(failure)
    }
  }

  async function remove(course) {
    setRemoving(null)
    setError(null)
    courses.setValue(list => (list ?? []).filter(row => row.id !== course.id))
    try {
      await api.call('course/remove', { courseId: course.id })
      toast(t('courseDeleted', { title: courseName(course) }))
    } catch (failure) {
      setError(failure)
    }
    courses.reload()
  }

  return <div className="aha-page">
    <div className="aha-spread">
      <h2 className="aha-title">{t('coursesTitle')}</h2>
      <div className="aha-row">
        {(courses.value ?? []).filter(canMerge).length > 1 ? <button type="button" className="aha-btn" onClick={() => setMerging(true)}>{t('mergeCourses')}</button> : null}
        <button type="button" className="aha-btn" onClick={() => input.current?.click()}>{t('importPack')}</button>
        <button type="button" className="aha-btn" data-kind="primary" onClick={() => navigate('home')}>+ {t('modeCourse')}</button>
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={event => { const file = event.currentTarget.files?.[0]; if (file) importPack(file); event.currentTarget.value = '' }} />
      </div>
    </div>
    <div className="aha-spread">
      <div className="aha-row" style={{ gap: 6 }}>{FILTERS.map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={filter === value} onClick={() => setFilter(value)}>{t(label)}</button>)}</div>
      <input className="aha-input" style={{ maxWidth: 260 }} value={query} placeholder={t('searchCourses')} onChange={event => setQuery(event.currentTarget.value)} />
    </div>
    <SubjectBar items={inFilter} view={subject} onChange={setSubject} />
    <FilingLine filing={filing} />
    <ErrorLine error={error ?? courses.error} />
    {courses.loading && !courses.value ? <Spinner label={t('loading')} /> : rows.length ? <div className="aha-grid">
      {rows.map(course => <CourseCard key={course.id} emoji={course.emoji} title={course.title} subtitle={course.subtitle}
        menu={course.status !== 'ready' ? <MoreMenu items={[{ label: t('deleteCourse'), danger: true, onSelect: () => setRemoving(course) }]} /> : null}
        onOpen={() => navigate(course.status === 'ready' ? 'course' : 'craft', { courseId: course.id })}>
        <SubjectTag item={course} own={filing.own} onSet={value => filing.setCourse(course.id, value)} />
        <CourseStatus course={course} />
        {course.mergedInto ? <span className="aha-hint aha-courseMeta" title={course.mergedInto.title}>{t('mergedInto', { title: course.mergedInto.title })}</span> : null}
      </CourseCard>)}
    </div> : <Empty>{t('noCourses')}</Empty>}
    {merging ? <MergeCourses courses={courses.value ?? []} view={subject} onClose={() => setMerging(false)} onDone={made => {
      setMerging(false)
      toast(t('mergeDone', { count: made.courses, title: made.title }))
      navigate('course', { courseId: made.courseId })
    }} /> : null}
    {removing ? <Confirm danger text={t('deleteConfirm', { title: courseName(removing) })} onCancel={() => setRemoving(null)} onConfirm={() => remove(removing)} /> : null}
  </div>
}
