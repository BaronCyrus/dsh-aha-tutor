import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { AskProvider } from './AskLayer.jsx'
import { CrashNotice, ErrorBoundary } from './boundary.js'
import { UpdatedNotice } from './components.jsx'
import { forgetRoute, ROUTE_EVENT, useAppValue, useRoute } from './context.js'
import { AppContext, usePersistentState } from './hooks.js'
import { Icon } from './icons.jsx'
import { MethodsProvider } from './MethodCard.jsx'
import { FOLDING_SCREENS, foldNav, NAV_NARROW, navState, tipPlace } from './nav.js'
import { PagesProvider } from './PageLayer.jsx'
import { AboutScreen } from './screens/About.jsx'
import { AssistScreen } from './screens/Assist.jsx'
import { CourseScreen } from './screens/Course.jsx'
import { CoursesScreen } from './screens/Courses.jsx'
import { CraftScreen } from './screens/Craft.jsx'
import { HandoutScreen } from './screens/Handout.jsx'
import { HomeScreen } from './screens/Home.jsx'
import { LessonScreen } from './screens/Lesson.jsx'
import { MaterialsScreen } from './screens/Materials.jsx'
import { PlanScreen } from './screens/Plan.jsx'
import { ProfileScreen } from './screens/Profile.jsx'
import { ProjectScreen } from './screens/Project.jsx'
import { SettingsScreen } from './screens/Settings.jsx'
import { ShortsScreen } from './screens/Shorts.jsx'
import { StudioScreen } from './screens/Studio.jsx'
import { CardsScreen, ItemScreen, PracticeScreen, SheetScreen } from './screens/Study.jsx'
import { ExamScreen } from './screens/Exam.jsx'
import { PaperScreen } from './screens/Paper.jsx'
import { TestPaperScreen } from './screens/TestPaper.jsx'
import { UpgradeScreen } from './screens/Upgrade.jsx'

const NAV = [
  ['home', 'navHome', 'home'],
  ['courses', 'navCourses', 'courses'],
  ['assist', 'navAssist', 'assist'],
  ['materials', 'navMaterials', 'library'],
  ['studio', 'navStudio', 'studio'],
  ['shorts', 'navShorts', 'shorts'],
  ['plan', 'navPlan', 'plan'],
  ['profile', 'navProfile', 'profile'],
  ['settings', 'navSettings', 'settings'],
  ['about', 'navAbout', 'heart'],
]

const SCREENS = {
  home: HomeScreen,
  courses: CoursesScreen,
  craft: CraftScreen,
  upgrade: UpgradeScreen,
  handout: HandoutScreen,
  course: CourseScreen,
  lesson: LessonScreen,
  practice: PracticeScreen,
  cards: CardsScreen,
  sheet: SheetScreen,
  item: ItemScreen,
  project: ProjectScreen,
  materials: MaterialsScreen,
  studio: StudioScreen,
  assist: AssistScreen,
  shorts: ShortsScreen,
  plan: PlanScreen,
  exam: ExamScreen,
  paper: PaperScreen,
  testpaper: TestPaperScreen,
  profile: ProfileScreen,
  settings: SettingsScreen,
  about: AboutScreen,
}

const ROOT_OF = { craft: 'courses', upgrade: 'courses', course: 'courses', lesson: 'courses', handout: 'courses', practice: 'courses', project: 'courses', cards: 'studio', sheet: 'studio', item: 'studio', exam: 'plan', paper: 'plan', testpaper: 'materials' }
// Flashcards and cheat sheets of a course belong to the courses, not the library.
// A round of an exam's own mistakes belongs to the plan, where exams are, and
// the questions of a paper to learn from to the library, where that is.
const rootOf = route => (route.params?.courseId && ['cards', 'sheet'].includes(route.screen) ? 'courses' : route.screen === 'practice' && route.params?.examId ? 'plan' : route.screen === 'practice' && route.params?.paperId ? 'materials' : ROOT_OF[route.screen] ?? route.screen)

// The materials that pages named on a screen are in: those of its course,
// the lesson's own pages first. A screen about something else names its own
// (PageScope).
const pagesOf = ({ params }) => (params?.courseId ? { kind: 'course', courseId: params.courseId, ...(params.lessonId ? { lessonId: params.lessonId } : {}) } : null)

// What something selected on a screen belongs to, for the teacher who
// explains it.
const askedIn = ({ params }) => Object.fromEntries(['courseId', 'lessonId', 'unitId'].filter(key => params?.[key]).map(key => [key, params[key]]))

// A screen that crashes is replaced by a notice while the navigation keeps
// working. A crash anywhere else replaces the whole page, and only a fresh
// start from the home page is offered.
export function App(props) {
  const [restarts, setRestarts] = useState(0)
  return <ErrorBoundary key={restarts} onError={forgetRoute} fallback={({ error }) => <div className="aha">
    <main className="aha-main"><CrashNotice t={props.t} error={error} onHome={() => setRestarts(value => value + 1)} /></main>
  </div>}>
    <Page {...props} />
  </ErrorBoundary>
}

function Page({ rpc, t, language, dsh }) {
  const { route, setRoute, crashed } = useRoute()
  const history = useRef([])

  const navigate = useCallback((screen, params = {}, { replace = false } = {}) => {
    setRoute(current => {
      if (!replace) {
        history.current.push(current)
        if (history.current.length > 40) history.current.shift()
      }
      return { screen, params }
    })
  }, [setRoute])
  const back = useCallback(() => {
    const previous = history.current.pop()
    setRoute(previous ?? { screen: 'home', params: {} })
  }, [setRoute])

  // Conversation cards ask the page to show a screen.
  useEffect(() => {
    const onRoute = event => {
      const next = event.detail
      if (next?.screen && SCREENS[next.screen]) navigate(next.screen, next.params ?? {})
    }
    window.addEventListener(ROUTE_EVENT, onRoute)
    return () => window.removeEventListener(ROUTE_EVENT, onRoute)
  }, [navigate])

  const { value, toastText, textSize } = useAppValue({ rpc, t, language, dsh, fullPage: true, navigate, back })
  const nav = useNav(FOLDING_SCREENS.includes(route.screen))
  const Screen = SCREENS[route.screen] ?? HomeScreen
  const activeRoot = rootOf(route)
  // Opening a screen starts a new history. Opening the one on show again
  // retries it after a crash, since every route object is new.
  const open = screen => { history.current = []; setRoute({ screen, params: {} }) }

  return <AppContext.Provider value={value}>
    <div className="aha" ref={nav.root} data-nav={nav.state} data-text={textSize}>
      <nav className="aha-nav" aria-label={t('appName')} onScroll={nav.hideTip}>
        <div className="aha-brand"><Icon name="logo" size={24} /><span>{t('appName')}<small>{t('appTagline')}</small></span></div>
        {NAV.map(([screen, label, icon]) => <button key={screen} type="button" className="aha-navItem" data-active={activeRoot === screen} onClick={() => { nav.close(); open(screen) }} aria-label={t(label)} {...nav.tipFor(t(label))}>
          <Icon name={icon} size={17} /><span>{t(label)}</span>
        </button>)}
        <button type="button" className="aha-navItem aha-navFold" aria-expanded={nav.state !== 'folded'} aria-label={nav.state === 'folded' ? t('navUnfold') : t('navFold')} onClick={nav.fold} {...nav.tipFor(t('navUnfold'))}>
          <Icon name={nav.state === 'folded' ? 'unfold' : 'fold'} size={17} /><span>{t('navFold')}</span>
        </button>
      </nav>
      {nav.state === 'peek' ? <div className="aha-navShade" onClick={nav.close} /> : null}
      {nav.tip ? <div className="aha-navTip" role="tooltip" style={{ top: nav.tip.top, left: nav.tip.left }}>{nav.tip.label}</div> : null}
      <div className="aha-body">
        {value.updatedTo && route.screen !== 'lesson' ? <UpdatedNotice className="aha-updated" version={value.updatedTo} /> : null}
        <main className="aha-main">
          <ErrorBoundary resetKey={route} onError={crashed} fallback={({ error }) => <CrashNotice t={t} error={error} onRetry={() => setRoute(current => ({ ...current }))} onHome={() => open('home')} />}>
            <MethodsProvider screen={route}>
              <AskProvider scope={askedIn(route)} screen={route}>
                <PagesProvider scope={pagesOf(route)} screen={route}>
                  <Screen key={`${route.screen}:${JSON.stringify(route.params)}`} {...route.params} />
                </PagesProvider>
              </AskProvider>
            </MethodsProvider>
          </ErrorBoundary>
        </main>
      </div>
      {toastText ? <div className="aha-toast" role="status">{toastText}</div> : null}
    </div>
  </AppContext.Provider>
}

// The navigation's state (nav.js), with the bubble that names a folded icon.
// root goes on the page, whose width decides whether the page is narrow;
// folding: a screen that folds the navigation (a lesson) is on show.
function useNav(folding) {
  const [choice, setChoice] = usePersistentState('nav', 'open')
  const [narrow, setNarrow] = useState(false)
  const [peek, setPeek] = useState(false)
  const [tip, setTip] = useState(null)
  const root = useRef(null)
  // Measured before the first paint, so a narrow page never shows the names
  // for a moment.
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return undefined
    const measure = () => setNarrow(element.getBoundingClientRect().width < NAV_NARROW)
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setPeek(false), [narrow, folding])
  const state = navState({ choice, narrow, folding, peek })
  // A bubble belongs to the state it was shown in; Esc closes the navigation
  // opened over the page.
  useEffect(() => {
    setTip(null)
    if (state !== 'peek') return undefined
    const onKey = event => { if (event.key === 'Escape') setPeek(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state])
  const showTip = (element, label) => {
    if (state === 'folded' && root.current) setTip({ label, ...tipPlace(element.getBoundingClientRect(), root.current.getBoundingClientRect()) })
  }
  const hideTip = () => setTip(null)
  return {
    root,
    state,
    tip,
    hideTip,
    fold() {
      const next = foldNav({ choice, narrow, folding, peek })
      setChoice(next.choice)
      setPeek(next.peek)
    },
    close: () => setPeek(false),
    // A mouse shows the name on hover; the keyboard, on focus.
    tipFor: label => ({
      onMouseEnter: event => showTip(event.currentTarget, label),
      onMouseLeave: hideTip,
      onFocus: event => { if (event.currentTarget.matches(':focus-visible')) showTip(event.currentTarget, label) },
      onBlur: hideTip,
    }),
  }
}
