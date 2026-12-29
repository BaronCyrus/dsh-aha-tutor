// 对照教材: which sections of a course's materials its lessons teach (worked
// out in core/coverage.js from the materials' contents, without a model).
// The outline editor lists what is left out and what can be done about it,
// the course page says how much that is, and a 系统课's skeleton lists the
// chapters no unit is on.

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { isMissing, skeletonGaps, tocCoverage } from '../core/coverage.js'
import { isSystemCourse } from '../core/syllabus.js'
import { PageRef, Spinner } from './components.jsx'
import { useApp, useLoad } from './hooks.js'

const total = (list, field) => list.reduce((sum, item) => sum + item[field], 0)
const chapterOf = section => section.chapter?.n ?? section.n
// Whether a section is on the list of what is left: optional ones are too,
// marked 选学.
const isLeft = section => !section.skipped && !section.lessons.length

// "48 节中 45 节已讲到", over all the materials given; nothing when there is
// nothing to count.
function countWords(t, coverages) {
  const counts = { total: total(coverages, 'total'), taught: total(coverages, 'taught') }
  if (!counts.total) return ''
  const complete = counts.taught === counts.total
  if (coverages.every(item => item.chapters)) return t(complete ? 'tocCountAllChapters' : 'tocCountChapters', counts)
  return t(complete ? 'tocCountAll' : 'tocCount', counts)
}

// The list in the outline editor. units: the outline as it is being edited;
// skips: the sections the learner said not to teach; writing: the section a
// lesson is being written on, { materialId, n }; locked: the outline cannot
// be changed now; full: the course holds no more lessons.
export function TocCheck({ course, units, skips, materials, startOpen = false, writing, locked, full, onLesson, onFill, onSkip }) {
  const { t } = useApp()
  const coverages = useMemo(() => tocCoverage({ ...course, units, tocSkips: skips }, materials), [course, units, skips, materials])
  const checked = coverages.filter(item => item.checked)
  const unchecked = coverages.filter(item => !item.checked)
  const missing = total(checked, 'missing')
  const warn = missing > 0 && isSystemCourse(course)
  const [open, setOpen] = useState(startOpen || warn)
  const [all, setAll] = useState(false)
  // With nothing left the list is of what is taught.
  const left = checked.some(item => item.sections.some(isLeft))
  const card = useRef(null)
  useEffect(() => { if (startOpen) card.current?.scrollIntoView?.({ block: 'nearest' }) }, [])
  if (!coverages.length) return null

  const reason = unchecked.length ? <p className="aha-hint">{t('tocUnchecked', { titles: unchecked.map(item => `《${item.title}》`).join('') })}</p> : null
  if (!checked.length) return <section className="aha-card"><b>{t('tocTitle')}</b>{reason}</section>
  const row = { all: all || !left, writing, locked: locked || Boolean(writing), full, onLesson, onFill, onSkip }
  return <section ref={card} className="aha-card" data-warn={warn ? 'true' : undefined}>
    <div className="aha-spread">
      <button type="button" className="aha-tocHead" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span><b>{t('tocTitle')}</b> <span className={warn ? 'aha-tocWarn' : 'aha-hint'}>{countWords(t, checked)}</span></span>
      </button>
      {missing ? <button type="button" className="aha-btn" data-size="sm" title={t(full ? 'outlineFull' : 'tocFillAllHint')} disabled={row.locked || full} onClick={() => onFill()}>{t('tocFillAll')}</button> : null}
    </div>
    {open ? <>
      {checked.map(coverage => <TocList key={coverage.id} coverage={coverage} named={checked.length > 1} {...row} />)}
      {reason}
      {left ? <div className="aha-row"><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" onClick={() => setAll(value => !value)}>{all ? t('tocShowMissing') : t('tocShowAll')}</button></div> : null}
      <p className="aha-hint">{t('tocNote')}</p>
    </> : null}
  </section>
}

// One material's sections, under their chapters: those left, or all of them
// with the lessons that teach them; then those the learner dismissed.
function TocList({ coverage, named, all, writing, locked, full, onLesson, onFill, onSkip }) {
  const { t } = useApp()
  const shown = coverage.sections.filter(section => (all ? !section.skipped : isLeft(section)))
  const skipped = coverage.sections.filter(section => section.skipped)
  const refs = sections => sections.map(section => ({ materialId: coverage.id, n: section.n }))
  // A chapter nothing teaches is added or left out whole: the sections it
  // needs, and all that is left of it, the optional ones too.
  const untaught = n => {
    const inside = coverage.sections.filter(section => chapterOf(section) === n && !section.skipped)
    const needed = inside.filter(section => !section.optional)
    return needed.length > 1 && needed.every(isMissing) ? { needed, left: inside.filter(isLeft) } : null
  }
  const tools = (name, { chapter, onAdd, skip }) => <span className="aha-row" style={{ gap: 4 }}>
    <button type="button" className="aha-btn" data-size="sm" aria-label={`${t(chapter ? 'tocChapter' : 'tocLesson')} · ${name}`} title={full ? t('outlineFull') : undefined} disabled={locked || full} onClick={onAdd}>{t(chapter ? 'tocChapter' : 'tocLesson')}</button>
    <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={`${t(chapter ? 'tocSkipChapter' : 'tocSkip')} · ${name}`} disabled={locked} onClick={() => onSkip(refs(skip), true)}>{t(chapter ? 'tocSkipChapter' : 'tocSkip')}</button>
  </span>
  const groups = [...new Set(shown.map(chapterOf))].map(n => ({ n, sections: shown.filter(section => chapterOf(section) === n) }))
  return <div className="aha-col" style={{ gap: 4 }}>
    {named ? <span><b>《{coverage.title}》</b> <span className="aha-hint">{countWords(t, [coverage])}</span></span> : null}
    {groups.length ? <ul className="aha-toc">
      {groups.map(({ n, sections }) => {
        const chapter = sections[0].chapter
        const whole = chapter ? untaught(n) : null
        return <Fragment key={n}>
          {chapter ? <li data-chapter="true">
            <span className="aha-tocName">{chapter.title}</span>
            {whole ? tools(chapter.title, { chapter: true, onAdd: () => onFill(refs(whole.needed)), skip: whole.left }) : null}
          </li> : null}
          {sections.map(section => {
            const taught = section.lessons.length > 0
            const busy = writing?.materialId === coverage.id && writing.n === section.n
            // A chapter seen only as a chapter is filled section by section.
            const large = !section.chapter && section.inside > 1
            return <li key={section.n} data-inside={section.chapter ? 'true' : undefined}>
              <span className="aha-tocName">
                <span>{taught ? <span className="aha-ok" aria-label={t('tocTaught')}>✓ </span> : null}{section.title}{section.page ? <> <PageRef materialId={coverage.id} page={section.page} end={section.end} label={section.label} endLabel={section.endLabel} /></> : null}{section.optional ? <> <span className="aha-tag">{t('tocOptional')}</span></> : null}</span>
                {taught ? <small className="aha-hint">{section.lessons.map(lesson => lesson.title).join(t('listJoin'))}</small> : null}
              </span>
              {taught ? null : busy ? <Spinner label={t('tocWriting')} /> : tools(section.title, { chapter: large, onAdd: () => (large ? onFill(refs([section])) : onLesson(coverage.id, section)), skip: [section] })}
            </li>
          })}
        </Fragment>
      })}
    </ul> : null}
    {coverage.unread ? <p className="aha-hint">{t('tocUnread', { count: coverage.unread })}</p> : null}
    {skipped.length ? <details className="aha-tocSkipped">
      <summary>{t('tocSkipped', { count: skipped.length })}</summary>
      <ul className="aha-toc">{skipped.map(section => <li key={section.n}>
        <span className="aha-tocName">{section.title}</span>
        <button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={`${t('tocRestore')} · ${section.title}`} disabled={locked} onClick={() => onSkip(refs([section]), false)}>{t('tocRestore')}</button>
      </li>)}</ul>
    </details> : null}
  </div>
}

// One line on the course page, which opens the editor's list.
export function TocLine({ course }) {
  const { api, t, navigate } = useApp()
  const toc = useLoad(() => api.call('course/toc', { courseId: course.id }), [course.id])
  const checked = useMemo(() => tocCoverage(course, toc.value?.materials).filter(item => item.checked && item.total), [course, toc.value])
  if (!checked.length) return null
  const warn = isSystemCourse(course) && total(checked, 'missing') > 0
  return <button type="button" className={`aha-tocLine ${warn ? 'aha-tocWarn' : 'aha-hint'}`} onClick={() => navigate('craft', { courseId: course.id, edit: true, toc: true })}>{t('tocLine', { count: countWords(t, checked) })} ›</button>
}

// The chapters of its materials a skeleton has no unit on, to be put into it
// without asking the teacher. full: the skeleton has no room for a unit.
export function SkeletonGaps({ course, units, full, onFill }) {
  const { api, t } = useApp()
  const toc = useLoad(() => api.call('course/toc', { courseId: course.id }), [course.id])
  const materials = toc.value?.materials
  const gaps = useMemo(() => skeletonGaps(units, materials, course.materialIds.length), [units, materials, course])
  if (!gaps.length) return null
  const named = new Set(gaps.map(gap => gap.materialId)).size > 1
  return <section className="aha-card" data-warn="true">
    <b className="aha-tocWarn">{t('skeletonGaps')}</b>
    <p className="aha-hint">{t('skeletonGapsHint')}</p>
    <ul className="aha-toc">{gaps.map(gap => <li key={`${gap.materialId}.${gap.chapter.n}`}>
      <span className="aha-tocName">
        <span>{named ? `《${gap.material}》` : ''}{gap.chapter.title}</span>
        {gap.whole ? null : <small className="aha-hint">{gap.sections.map(section => section.title).join(t('listJoin'))}</small>}
      </span>
      <button type="button" className="aha-btn" data-size="sm" aria-label={`${t(gap.whole ? 'skeletonGapUnit' : 'skeletonGapPoints')} · ${gap.chapter.title}`} disabled={gap.whole && full} onClick={() => onFill(gap, materials.find(item => item.id === gap.materialId).outline)}>{t(gap.whole ? 'skeletonGapUnit' : 'skeletonGapPoints')}</button>
    </li>)}</ul>
  </section>
}
