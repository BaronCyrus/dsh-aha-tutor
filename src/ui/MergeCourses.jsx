// 合并课程: picks the courses to join, puts them in order and names the new
// one (host/merge.js does the rest, without a model). What it will be, and
// whether it is too big, shows before anything happens.

import { useState } from 'react'

import { shortCourseTitle, LIMITS } from '../core/course-model.js'
import { commonSubject } from '../core/subjects.js'
import { ErrorLine, JobProgress, Modal, RowTools } from './components.jsx'
import { useApp, useJob } from './hooks.js'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, subjectGroups, subjectName } from './subjects.js'

// The name a merged course starts out with: the subject all of the courses
// are of, else the first one's and how many there are, or its name alone when
// it was merged itself and has one for a whole.
export function mergedName(t, courses) {
  const subject = commonSubject(courses)
  if (subject) return subjectName(t, subject)
  if (courses[0]?.mergedFrom) return courses[0].title
  return courses.length ? t('mergeName', { title: shortCourseTitle(courses[0].title), count: courses.length }) : ''
}

export const canMerge = course => course.status === 'ready' && !course.archived

// courses: the course list's rows; view: the subject its page shows.
// onDone({ courseId, … }): what the host says of the new course.
export function MergeCourses({ courses, view = ANY, onDone, onClose }) {
  const { t } = useApp()
  const ready = courses.filter(canMerge)
  const [chosen, setSubject] = useState(view)
  const subject = knownGroup(chosen, subjectGroups(ready))
  // In the order they will be taught.
  const [picked, setPicked] = useState([])
  const [title, setTitle] = useState(null)
  // What was tried last: why it failed is said until other courses are picked.
  const [tried, setTried] = useState(null)
  const job = useJob()
  const list = picked.map(id => ready.find(course => course.id === id)).filter(Boolean)
  const lessons = list.reduce((sum, course) => sum + course.progress.total, 0)
  const units = list.reduce((sum, course) => sum + (course.units ?? 0), 0)
  const over = lessons > LIMITS.lessons || units > LIMITS.units
  const name = title ?? mergedName(t, list)
  const toggle = id => setPicked(current => (current.includes(id) ? current.filter(value => value !== id) : [...current, id]))
  const move = (index, by) => setPicked(current => {
    const next = [...current]
    if (next[index + by] === undefined) return current
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    return next
  })
  async function merge() {
    setTried(picked)
    try {
      onDone(await job.run('course/merge', { courseIds: picked, title: name.trim() }))
    } catch {
      // shown below
    }
  }
  if (job.running) return <Modal title={t('mergeTitle')} width={640}><JobProgress progress={job.progress} label={t('mergeRunning')} /></Modal>
  return <Modal title={t('mergeTitle')} onClose={onClose} width={640} footer={<>
    <button type="button" className="aha-btn" onClick={onClose}>{t('cancel')}</button>
    <button type="button" className="aha-btn" data-kind="primary" disabled={list.length < 2 || over || !name.trim()} onClick={merge}>{t('mergeRun')}</button>
  </>}>
    <p className="aha-hint">{t('mergeHint')}</p>
    <SubjectBar items={ready} view={subject} onChange={setSubject} />
    <div className="aha-col aha-pickList" role="group" aria-label={t('mergePick')}>
      {inSubject(ready, subject).map(course => <label key={course.id} className="aha-option aha-pickRow">
        <input type="checkbox" checked={picked.includes(course.id)} onChange={() => toggle(course.id)} />
        <span className="aha-col" style={{ gap: 0 }}><b>{course.emoji ? `${course.emoji} ` : ''}{course.title}</b><small>{t('lessonsCount', course.progress)}</small></span>
      </label>)}
    </div>
    {list.length ? <div className="aha-col" style={{ gap: 6 }}>
      <b>{t('mergeOrder')}</b>
      <ol className="aha-mergeOrder">{list.map((course, index) => <li key={course.id}>
        <span className="aha-mergeName">{index + 1}. {course.title}</span>
        <RowTools onUp={() => move(index, -1)} onDown={() => move(index, 1)} onRemove={() => toggle(course.id)} />
      </li>)}</ol>
      <label className="aha-label">{t('mergeNameLabel')}
        <input className="aha-input" value={name} maxLength={120} onChange={event => setTitle(event.currentTarget.value)} />
      </label>
      <p className={over ? 'aha-error' : 'aha-hint'} role="status">{over ? t('mergeOver', { lessons, units, maxLessons: LIMITS.lessons, maxUnits: LIMITS.units }) : list.length < 2 ? t('mergeTwo') : t('mergeSize', { lessons, units })}</p>
    </div> : null}
    <ErrorLine error={tried === picked ? job.error : null} />
  </Modal>
}
