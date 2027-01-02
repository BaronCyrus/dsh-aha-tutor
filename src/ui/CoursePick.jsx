// The learner's courses in the box where materials are picked (MaterialPicker
// in components.jsx): all of a course, or only some of its units and lessons
// once it is unfolded. What was taught of it goes along, and of the rest what
// it is to be about.

import { useState } from 'react'

import { useApp } from './hooks.js'
import { leavesOf, overviewTree, pickStates } from './overview.js'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, subjectGroups } from './subjects.js'
import { Tick } from './Tick.jsx'

// The units of a course, each with its lessons once it is opened. states: how
// much of each is picked (see pickStates). off(node): it cannot be picked.
function Parts({ node, states, off, onPart }) {
  const { t } = useApp()
  const [open, setOpen] = useState([])
  const flip = key => setOpen(was => (was.includes(key) ? was.filter(value => value !== key) : [...was, key]))
  return <ul className="aha-pickParts">{node.children.map(unit => <li key={unit.key}>
    <div className="aha-pickPart">
      <Tick state={states.get(unit.key)} label={t('overPick', { name: unit.title })} disabled={off(unit)} onChange={() => onPart(unit)} />
      <button type="button" className="aha-pickName" aria-expanded={open.includes(unit.key)} onClick={() => flip(unit.key)}>{unit.title} <small>{t('lessonsCount', unit)}</small> <span aria-hidden="true">{open.includes(unit.key) ? '▾' : '▸'}</span></button>
    </div>
    {open.includes(unit.key) ? <ul>{unit.children.map(lesson => <li key={lesson.key}>
      <label className="aha-pickPart"><Tick state={states.get(lesson.key)} label={lesson.title} disabled={off(lesson)} onChange={() => onPart(lesson)} /><span className="aha-dot" data-state={lesson.item.status} /><span>{lesson.title}</span></label>
    </li>)}</ul> : null}
  </li>)}</ul>
}

// courses: rows of library/courses; outlines: rows of course/map by their ids,
// for those that can be unfolded. keysOf(course): what is picked of it, null for
// all, [] for nothing. full: there is no room for another. taughtOnly: what was
// not taught yet is no use here (study tools, methods). onWhole(course);
// onPart(course, outline, leaves): a unit or a lesson was ticked.
export function CoursePick({ courses, outlines, keysOf, full, taughtOnly = false, onWhole, onPart }) {
  const { t } = useApp()
  const [chosen, setSubject] = useState(ANY)
  const [open, setOpen] = useState(null)
  const subject = knownGroup(chosen, subjectGroups(courses))
  return <>
    <p className="aha-hint">{t('coursePickHint')}</p>
    <SubjectBar items={courses} view={subject} onChange={setSubject} />
    <div className="aha-col aha-pickList">
      {inSubject(courses, subject).map(course => {
        const keys = keysOf(course)
        const whole = keys === null
        const some = !whole && keys.length > 0
        const outline = outlines.get(course.courseId)
        const picked = new Set(outline ? leavesOf(outline, keys) : [])
        // Room is taken by a course, however much of it is picked.
        const off = (full && !whole && !some) || (taughtOnly && !course.taught)
        const node = outline && open === course.id ? overviewTree({ courses: [outline] })[0].children[0] : null
        const nothing = unit => taughtOnly && !(unit.kind === 'lesson' ? [unit.item] : unit.item.lessons).some(lesson => lesson.taught)
        return <div key={course.id} className="aha-option aha-pickCourse" data-off={off ? 'true' : undefined}>
          <div className="aha-pickHead">
            <label className="aha-pickRow">
              <Tick state={whole ? 'all' : some ? 'some' : undefined} disabled={off} onChange={() => onWhole(course)} />
              <span className="aha-col" style={{ gap: 0, minWidth: 0 }}><b>{course.emoji ? `${course.emoji} ` : ''}{course.title}</b><small>{[course.taught ? t('courseTaught', course) : t(taughtOnly ? 'courseUntaught' : 'courseUntaughtYet', course), some && picked.size ? t('coursePickSome', { count: picked.size }) : ''].filter(Boolean).join(' · ')}</small></span>
            </label>
            {outline && !off ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" aria-expanded={Boolean(node)} onClick={() => setOpen(node ? null : course.id)}>{t(node ? 'coursePickClose' : 'coursePickOpen')}</button> : null}
          </div>
          {node ? <Parts node={node} states={pickStates([node], picked)} off={nothing} onPart={part => onPart(course, outline, part.leaves)} /> : null}
        </div>
      })}
    </div>
  </>
}
