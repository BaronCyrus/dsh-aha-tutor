// 总导图: all of the learner's courses on one map that folds, subject by
// subject, down to single lessons (overview.js has what is on it, MapCanvas.jsx
// draws it). It shows how far they are and how well they know it, and what is
// picked on it can be made into a course, asked about or gone over. On a narrow
// page the same is an indented list.

import { Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { LIMITS } from '../core/course-model.js'
import { fitRect } from './board/camera.js'
import { Empty, ErrorLine, MasteryMeter, Spinner } from './components.jsx'
import { useApp, useLoad, useNarrow, usePersistentState } from './hooks.js'
import { MapCanvas } from './MapCanvas.jsx'
import { MethodsContext, useMethodsChanged } from './methods.jsx'
import { currentCourse, findNodes, folded, ideaIndex, layoutOverview, lessonsLike, nodesOf, overviewTree, pickedOf, pickStates, shownTree, STAGES, togglePick, wayTo } from './overview.js'
import { PagesContext } from './page-links.jsx'
import { STAGE_LABELS } from './practice.js'
import { inSubject, NONE, subjectName } from './subjects.js'
import { standingWords } from './test-paper.js'
import { Tick } from './Tick.jsx'

// Below this width of the page, the list.
const LIST_WIDTH = 640
// What the card of a lesson takes of the map, at its right.
const CARD_ROOM = 360

// What is picked, where the map was left and the lesson that was open stay
// while the learner looks at other pages.
const left = new WeakMap()
const leftIn = api => left.get(api) ?? left.set(api, {}).get(api)

const stop = event => event.stopPropagation()

// The map opens whole when it can be read whole, else at its beginning.
function opening(view, rect, options) {
  const whole = fitRect(view, rect, options)
  return whole.k >= 0.85 ? { ...whole, x: options.margin - rect.x * whole.k } : { k: 1, x: options.margin - rect.x, y: options.margin - rect.y }
}
const STATUS = { intake: 'statusIntake', skeleton: 'statusSkeleton', blueprint: 'statusBlueprint' }

// What a node is called.
function nameOf(t, node) {
  if (node.kind === 'subject') return node.subject === NONE ? t('subjectNone') : subjectName(t, node.subject)
  if (node.kind === 'group') return node.of === 'methods' && node.subject === NONE ? t('overCommonMethods') : t(`overOf_${node.of}`)
  return node.title
}

const ICONS = { material: '📄', paper: '📝', method: '📐' }

// What stands in the line of a node, on the map and in the list alike. A click
// anywhere on the node does what its name does.
function NodeLine({ node, name, open, pick, act }) {
  const { t } = useApp()
  const { item, kind } = node
  const icon = kind === 'course' ? item.emoji : ICONS[kind]
  return <span className="aha-overLine">
    {node.leaves.length ? <Tick state={pick} label={t('overPick', { name })} onChange={() => act.pick(node)} /> : null}
    {kind === 'lesson' ? <span className="aha-dot" data-state={item.status} title={t(`overStatus_${item.status}`)} /> : null}
    {icon ? <span className="aha-overIcon" aria-hidden="true">{icon}</span> : null}
    <button type="button" className="aha-overName" aria-expanded={node.children.length ? open : undefined} title={name}><span>{name}</span></button>
    {kind === 'lesson' ? <MasteryMeter value={item.percent} stage={item.stage} label={t(STAGE_LABELS[item.stage])} /> : null}
    {kind === 'course' ? <button type="button" className="aha-overGo" title={t('courseOpen')} aria-label={`${t('courseOpen')} ${name}`} onClick={event => { stop(event); act.go(node) }}>↗</button> : null}
  </span>
}

// What stands under the name of a node: how far what is in it is, or what it
// waits for, and how much of it is due. null for nothing.
function wordsUnder(t, { kind, item, ...node }) {
  const due = node.due ? t('overDue', { count: node.due }) : ''
  if (kind === 'paper') return { far: item.read ? standingWords(t, item.states)[0] ?? '' : t('tpUnread'), due }
  if (kind === 'method') return item.on ? null : { far: t('overMethodOff'), due }
  if (STATUS[item?.status]) return { far: t(STATUS[item.status]), due, waits: true }
  const far = node.total ? [kind === 'subject' ? t('overCourses', { count: node.courses }) : '', t('lessonsCount', node)].filter(Boolean).join(' · ') : ''
  return far || due ? { far, due } : null
}

// How well what is in a node is known, in a strip with a part for each stage.
function Strip({ node }) {
  const { t } = useApp()
  const stages = node.total ? STAGES.filter(stage => node.stages[stage]) : []
  if (!stages.length) return null
  const told = stages.map(stage => t('overStage', { stage: t(STAGE_LABELS[stage]), count: node.stages[stage] })).join(t('listJoin'))
  return <span className="aha-overStrip" role="img" aria-label={told} title={told}>{stages.map(stage => <i key={stage} data-stage={stage} style={{ flexGrow: node.stages[stage] }} />)}</span>
}

function Standing({ node }) {
  const { t } = useApp()
  const words = wordsUnder(t, node)
  return <>
    {words ? <span className="aha-overMeta">{words.waits ? <span className="aha-tag">{words.far}</span> : words.far}{words.far && words.due ? ' · ' : ''}{words.due ? <b className="aha-overDue">{words.due}</b> : null}</span> : null}
    <Strip node={node} />
  </>
}

// far: seen from too far to read anything, when the colours alone tell how well
// each box is known.
const MapNode = memo(function MapNode({ node, name, x, y, w, h, open, pick, hit, active, far, act }) {
  const inside = node.children.length
  return <div className="aha-mapNode aha-overNode" data-kind={node.kind} data-pick={pick} data-hit={hit || undefined} data-active={active || undefined} data-off={node.kind === 'method' && !node.item.on ? 'true' : undefined} data-folded={(inside && !open) || undefined} data-far={far || undefined} data-stage={(far && node.item?.stage) || undefined}
    style={{ left: x, top: y, width: w, minHeight: h }} title={far ? name : undefined} onClick={() => act.press(node)}>
    {far ? <Strip node={node} /> : <><NodeLine node={node} name={name} open={open} pick={pick} act={act} /><Standing node={node} /></>}
    {inside && !far ? <span className="aha-overKnob" data-open={open || undefined} aria-hidden="true">{open ? '−' : inside}</span> : null}
  </div>
})

const ListRow = memo(function ListRow({ node, name, depth, open, pick, hit, active, act }) {
  return <div className="aha-overRow" data-key={node.key} role="treeitem" aria-level={depth + 1} aria-expanded={node.children.length ? open : undefined} aria-selected={pick === 'all'} data-kind={node.kind} data-pick={pick} data-hit={hit || undefined} data-active={active || undefined} data-off={node.kind === 'method' && !node.item.on ? 'true' : undefined}
    style={{ paddingLeft: 6 + depth * 16 }} onClick={() => act.press(node)}>
    <span className="aha-overFold" aria-hidden="true">{node.children.length ? (open ? '▾' : '▸') : ''}</span>
    <span className="aha-overBody"><NodeLine node={node} name={name} open={open} pick={pick} act={act} /><Standing node={node} /></span>
  </div>
})

// A lesson that was clicked: where it is, how it stands, what to do about it,
// and where else what it is on is taught. like: lessonsLike's.
function LessonCard({ node, picked, like, act, onLeave, onClose }) {
  const { t } = useApp()
  const { item: lesson, course, unit } = node
  const [all, setAll] = useState(false)
  const shown = all ? like : like.slice(0, 4)
  const ids = { courseId: course.id, lessonId: lesson.id }
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape' && !event.isComposing) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return <section className="aha-overCard" aria-label={lesson.title}>
    <div className="aha-overCardHead"><b>{lesson.title}</b><button type="button" className="aha-btn" data-kind="ghost" data-size="sm" aria-label={t('close')} onClick={onClose}>✕</button></div>
    <p className="aha-hint">{[course.title, `${t('unitN', { n: course.units.indexOf(unit) + 1 })} ${unit.title}`, lesson.chapter].join(' · ')}</p>
    {lesson.summary ? <p>{lesson.summary}</p> : null}
    <p className="aha-hint">{[t(`overStatus_${lesson.status}`), t('estMinutes', { minutes: lesson.minutes }), lesson.due ? t('overDue', { count: lesson.due }) : ''].filter(Boolean).join(' · ')}</p>
    {lesson.ideas.length ? <ul className="aha-overIdeas">{lesson.ideas.map(idea => <li key={idea.name}><span>{idea.name}</span><span className="aha-level" data-level={idea.stage}>{t(STAGE_LABELS[idea.stage])}</span></li>)}</ul> : null}
    <div className="aha-row" style={{ gap: 6 }}>
      <button type="button" className="aha-btn" data-size="sm" data-kind="primary" onClick={() => onLeave('lesson', ids)}>{t('overLearn')}</button>
      <button type="button" className="aha-btn" data-size="sm" onClick={() => onLeave('practice', ids)}>{t('overPractice')}</button>
      {node.leaves.length ? <button type="button" className="aha-btn" data-size="sm" aria-pressed={picked.has(node.key)} onClick={() => act.pick(node)}>{t(picked.has(node.key) ? 'overPickedOne' : 'overPickOne')}</button> : null}
    </div>
    {like.length ? <div className="aha-overLike">
      <b>{t('overLike')}</b>
      <ul>{shown.map(entry => <li key={entry.key}>
        <button type="button" className="aha-textLink" title={t('overLikeGo')} onClick={() => act.show(entry.key)}>{t('courseQuoted', { name: entry.course.title })} {entry.lesson.title}</button>
        <span className="aha-level" data-level={entry.lesson.stage}>{t(STAGE_LABELS[entry.lesson.stage])}</span>
        <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" aria-pressed={picked.has(entry.key)} title={entry.ideas.join(t('listJoin'))} onClick={() => act.pick({ leaves: [entry.key] })}>{t(picked.has(entry.key) ? 'overPickedOne' : 'overPickOne')}</button>
      </li>)}</ul>
      {like.length > shown.length ? <button type="button" className="aha-textLink" onClick={() => setAll(true)}>{t('overLikeMore', { count: like.length - shown.length })}</button> : null}
    </div> : null}
  </section>
}

// What was picked, in words, and what can be done with it.
function PickBar({ of, onLeave, onClear }) {
  const { api, t } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const { picks, materialIds, count } = of
  const size = picks.length + materialIds.length
  const over = size > LIMITS.materials
  useEffect(() => setError(null), [of])
  if (!size) return null
  async function take(screen) {
    setBusy(true)
    setError(null)
    try {
      const parts = picks.length ? (await api.call('library/cut', { picks })).materials : []
      onLeave(screen, { draftMaterials: [...parts.map(({ id }) => id), ...materialIds] })
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }
  const what = [['whole', 'overPickedCourses'], ['units', 'overPickedUnits'], ['single', 'overPickedLessons']].filter(([key]) => count[key]).map(([key, words]) => t(words, { count: count[key] }))
  return <section className="aha-pickBar" aria-label={t('overPickedLabel')}>
    <div className="aha-col" style={{ gap: 2, flex: 1, minWidth: 'min(240px, 100%)' }}>
      <b>{t('overPicked', { what: [...what, ...(materialIds.length ? [t('overPickedMaterials', { count: materialIds.length })] : [])].join(t('listJoin')) })}</b>
      {over ? <span className="aha-error" role="alert">{t('overTooMany', { max: LIMITS.materials, count: size })}</span> : count.ahead ? <span className="aha-hint">{t('overAhead', { count: count.ahead })}</span> : null}
      <ErrorLine error={error} />
    </div>
    <div className="aha-row" style={{ gap: 6 }}>
      <button type="button" className="aha-btn" data-kind="primary" disabled={busy || over} onClick={() => take('home')}>{busy ? <span className="aha-spinner" /> : null}{t('overMakeCourse')}</button>
      <button type="button" className="aha-btn" disabled={busy || over} onClick={() => take('assist')}>{t('ask')}</button>
      <button type="button" className="aha-btn" disabled={busy || !picks.length} title={t('overReviewHint')} onClick={() => onLeave('practice', { picks })}>{t('overReview')}</button>
      <button type="button" className="aha-btn" data-kind="ghost" disabled={busy} onClick={onClear}>{t('overClear')}</button>
    </div>
  </section>
}

// The colours of the strips and meters.
function Legend() {
  const { t } = useApp()
  return <ul className="aha-overLegend" aria-label={t('overLegend')}>{STAGES.map(stage => <li key={stage}><i data-stage={stage} />{t(STAGE_LABELS[stage])}</li>)}</ul>
}

// list: every course, as course/list gave it last; ids: those the page's
// filters leave (a Set), and whole: whether that is all of them, so that what
// else there is on a subject is shown as well. subject: the one shown (see
// subjects.js). query: what to look for. onWiden(): the page shows everything
// again, for a lesson its filters hide.
export function Overview({ list, ids, whole, subject, query, onWiden }) {
  const { api, t, navigate } = useApp()
  const pages = useContext(PagesContext)
  const methods = useContext(MethodsContext)
  const map = useLoad(() => api.call('course/map'), [list])
  const library = useLoad(() => Promise.all([api.call('material/list'), api.call('testpaper/list'), api.call('method/list')]), [])
  useMethodsChanged(library.reload)
  const memory = leftIn(api)
  const [picked, setPicked] = useState(() => memory.picked ?? new Set())
  const [active, setActive] = useState(() => memory.active ?? null)
  const [folds, setFolds] = usePersistentState('overview-folds', {})
  const [searchFolds, setSearchFolds] = useState({})
  // A lesson to bring into view once the map shows it: { key }, and the map it
  // was not on when the page was asked to show everything (from).
  const [target, setTarget] = useState(null)
  const control = useRef(null)
  const root = useRef(null)
  const narrow = useNarrow(root, LIST_WIDTH)
  memory.picked = picked
  memory.active = active
  useEffect(() => setSearchFolds({}), [query])

  const all = useMemo(() => {
    const [materials, papers, kept] = library.value ?? []
    return { courses: map.value?.courses ?? [], materials: materials ?? [], papers: papers?.papers ?? [], methods: kept?.methods ?? [] }
  }, [map.value, library.value])
  const roots = useMemo(() => {
    const of = items => (whole ? inSubject(items, subject) : [])
    return overviewTree({
      courses: all.courses.filter(course => ids.has(course.id)),
      materials: of(all.materials),
      papers: of(all.papers),
      methods: of(all.methods.map(method => ({ ...method, filing: { subject: method.subject } }))),
    })
  }, [all, ids, whole, subject])
  const current = useMemo(() => currentCourse(all.courses), [all])
  const names = useMemo(() => new Map([...nodesOf(roots)].map(node => [node.key, nameOf(t, node)])), [roots, t])
  const name = node => names.get(node.key) ?? ''
  const found = useMemo(() => findNodes(roots, query, name), [names, query])
  const shown = useMemo(() => shownTree(roots, found ? { folds: searchFolds, found } : { folds, current }), [roots, found, folds, searchFolds, current])
  const layout = useMemo(() => layoutOverview(shown, name, node => { const words = wordsUnder(t, node); return words ? [words.far, words.due].filter(Boolean).join(' · ') : '' }), [shown, names])
  const states = useMemo(() => pickStates(roots, picked), [roots, picked])
  const use = useMemo(() => pickedOf(all, picked), [all, picked])
  const ideas = useMemo(() => ideaIndex(all.courses), [all])
  // The lesson whose card is open, while it is on the map.
  const open = useMemo(() => (active && [...rowsOf(shown)].find(row => row.key === active)?.node) || null, [active, shown])
  const close = useCallback(() => setActive(null), [])
  // The next page begins at its top, and this one is come back to where it was.
  const leave = (...to) => {
    const page = root.current?.closest?.('.aha-main')
    if (page) {
      memory.scroll = page.scrollTop
      page.scrollTop = 0
    }
    navigate(...to)
  }

  // What a node does, the same for as long as the page is open, so that only
  // the nodes that change are drawn again.
  const latest = useRef(null)
  latest.current = { found, folds, current, shown, leave, pages, methods }
  const [act] = useState(() => ({
    pick: node => setPicked(was => togglePick(was, node)),
    go: ({ item }) => latest.current.leave(item.status === 'ready' ? 'course' : 'craft', { courseId: item.id }),
    show: key => setTarget({ key }),
    // A lesson shows its card; what has something in it folds or unfolds;
    // anything else opens.
    press(node) {
      const now = latest.current
      if (node.kind === 'lesson') return setActive(was => (was === node.key ? null : node.key))
      if (node.kind === 'paper') return now.leave('testpaper', { paperId: node.item.id })
      if (node.kind === 'method') return now.methods?.open({ id: node.item.id, view: 'method' })
      if (node.kind === 'material') return now.pages?.open({ materialId: node.item.id, place: 1 })
      if (!node.children.length) return act.go(node)
      const unfold = ![...rowsOf(now.shown)].some(row => row.key === node.key && row.open)
      control.current?.hold(node.key)
      if (now.found) setSearchFolds(was => ({ ...was, [node.key]: unfold }))
      else setFolds(folded(now.folds, node, unfold, now.current))
    },
  }))

  // A lesson of another course was asked for: everything on the way to it is
  // unfolded, and what hides it put aside first.
  useEffect(() => {
    if (!target) return
    const way = wayTo(roots, target.key)
    if (way.length && !query) {
      setFolds(was => way.slice(0, -1).reduce((kept, node) => folded(kept, node, true, current), was))
      setActive(target.key)
    } else if (!target.from) {
      setTarget({ ...target, from: roots })
      onWiden()
    } else if (target.from !== roots) {
      setTarget(null)
    }
  }, [target, roots, query])
  useEffect(() => {
    if (!target || active !== target.key || ![...rowsOf(shown)].some(({ key }) => key === target.key)) return
    setTarget(null)
    if (narrow) root.current?.querySelector?.(`[data-key="${target.key}"]`)?.scrollIntoView?.({ block: 'center' })
    else control.current?.reveal(target.key)
  }, [target, active, shown, narrow])

  // What was found is looked at, and once the words are gone the map is back
  // where it was.
  const searching = useRef(false)
  useEffect(() => {
    if (narrow || !layout.nodes.length) return
    if (found) {
      if (!searching.current) memory.before = memory.camera
      searching.current = true
      control.current?.look(layout.nodes.find(({ key }) => found.hits.has(key))?.key)
    } else if (searching.current) {
      searching.current = false
      control.current?.put(memory.before)
    }
  }, [found, narrow])
  useLayoutEffect(() => {
    if (!narrow || !map.value || !memory.scroll) return
    const page = root.current?.closest?.('.aha-main')
    if (page) page.scrollTop = memory.scroll
    memory.scroll = 0
  }, [narrow, map.value])
  // The card does not cover the lesson it is of.
  useEffect(() => { if (active && !target && !narrow) control.current?.clear(active, CARD_ROOM) }, [active, target, narrow])

  const error = map.error ?? library.error
  const card = open ? <LessonCard key={open.key} node={open} picked={picked} like={lessonsLike(ideas, open.course.id, open.item)} act={act} onLeave={leave} onClose={close} /> : null
  const look = node => ({ node, name: name(node), pick: states.get(node.key), hit: Boolean(found?.hits.has(node.key)), active: node.key === active, act })
  const tools = Object.keys(found ? searchFolds : folds).length ? <button type="button" title={t('overFoldHint')} onClick={() => (found ? setSearchFolds({}) : setFolds({}))}>{t('overFold')}</button> : null
  const hint = <p className="aha-hint">{t('overHint')}</p>
  const any = use.picks.length > 0 || use.materialIds.length > 0
  return <div ref={root} className="aha-overview" data-list={narrow ? 'true' : undefined}>
    <ErrorLine error={error} />
    {!map.value ? (error ? null : <Spinner label={t('loading')} />) : !shown.length ? <Empty>{found ? t('overNotFound', { query: query.trim() }) : t('overEmpty')}</Empty> : narrow ? <>
      {any ? null : hint}
      <div className="aha-overTools"><Legend />{tools}</div>
      <div className="aha-overList" role="tree" aria-label={t('viewMap')} aria-multiselectable="true">
        {[...rowsOf(shown)].map(({ key, node, open: unfolded, depth }) => <Fragment key={key}>
          <ListRow {...look(node)} depth={depth} open={unfolded} />
          {open?.key === key ? card : null}
        </Fragment>)}
      </div>
    </> : <div className="aha-overMap">
      <MapCanvas map={layout} kept={memory} first={current} control={control} opening={opening} tools={tools}>
        {(nodes, far) => nodes.map(({ key, node, open: unfolded, x, y, w, h }) => <MapNode key={key} {...look(node)} x={x} y={y} w={w} h={h} open={unfolded} far={far} />)}
      </MapCanvas>
      {card}
    </div>}
    {map.value && shown.length && !narrow ? <div className="aha-overFoot">{any ? null : hint}<Legend /></div> : null}
    {any ? <PickBar of={use} onLeave={leave} onClear={() => setPicked(new Set())} /> : null}
  </div>
}

// The shown nodes one under another, each with how deep it is.
function* rowsOf(shown, depth = 0) {
  for (const entry of shown) {
    yield { ...entry, depth }
    yield* rowsOf(entry.children, depth + 1)
  }
}
