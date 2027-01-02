// The library's second page: the learner's courses as materials of others
// (core/course-material.js). Nothing is put there by hand: every course is
// listed, can be built on from its first lesson on, and holds more as more of
// it is taught.

import { useState } from 'react'

import { Empty, ErrorLine } from './components.jsx'
import { SubjectTag } from './Filing.jsx'
import { useApp, usePersistentState } from './hooks.js'
import { PageLink } from './page-links.jsx'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, subjectGroups } from './subjects.js'

export function LibraryCourses({ courses, filing }) {
  const { api, t, navigate } = useApp()
  const [saved, setSubject] = usePersistentState('library-courses-subject', ANY)
  const subject = knownGroup(saved, subjectGroups(courses))
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  async function build(course) {
    setBusy(course.id)
    setError(null)
    try {
      const { job } = await api.call('course/start', { goal: t('courseFromCourseGoal', { title: course.title }), materialIds: [course.id] })
      navigate('craft', { jobId: job.id })
    } catch (failure) {
      setError(failure)
      setBusy(null)
    }
  }
  return <>
    <p className="aha-hint">{t('libraryCoursesHint')}</p>
    <SubjectBar items={courses} view={subject} onChange={setSubject} />
    <ErrorLine error={error} />
    {courses.length ? <div className="aha-col">
      {inSubject(courses, subject).map(course => <div key={course.id} className="aha-card">
        <b>{course.emoji ? `${course.emoji} ` : ''}{course.title}</b>
        <div className="aha-row" style={{ gap: 6 }}>
          <SubjectTag item={course} own={filing.own} onSet={value => filing.setCourse(course.courseId, value)} />
          <span className="aha-hint">{t(course.taught ? 'courseTaught' : 'courseUntaughtYet', course)}</span>
        </div>
        {course.brief.summary ? <p className="aha-hint">{course.brief.summary}</p> : null}
        <div className="aha-row" style={{ gap: 6 }}>
          {course.taught ? <>
            <button type="button" className="aha-btn" data-size="sm" data-kind="primary" disabled={Boolean(busy)} onClick={() => build(course)}>{busy === course.id ? <span className="aha-spinner" /> : null}{t('makeCourse')}</button>
            <PageLink className="aha-btn" data-size="sm" target={{ materialId: course.id, place: 1 }}>{t('courseRead')}</PageLink>
          </> : null}
          <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={() => navigate('course', { courseId: course.courseId })}>{t('courseOpen')}</button>
        </div>
      </div>)}
    </div> : <Empty>{t('libraryCoursesEmpty')}</Empty>}
  </>
}
