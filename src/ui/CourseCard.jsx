import { Progress } from './components.jsx'
import { useApp } from './hooks.js'

// A course in a card grid (首页's 继续学习 and 示例课程, 我的课程): its
// emoji beside a title of at most two lines, a subtitle of at most three,
// and a foot (children) held to the card's bottom edge, so the feet of a row
// line up however long the titles and subtitles above them run. The full
// title and subtitle show on hover. menu goes beside the title; onOpen makes
// the whole card open the course.
export function CourseCard({ emoji, title, subtitle, menu, onOpen, children }) {
  return <div className="aha-card aha-courseCard" data-click={onOpen ? 'true' : undefined} onClick={onOpen}>
    <div className="aha-courseHead">
      {emoji ? <span className="aha-courseEmoji">{emoji}</span> : null}
      <span className="aha-cardTitle aha-courseTitle" title={title}>{title}</span>
      {menu ?? null}
    </div>
    {subtitle ? <p className="aha-hint aha-courseSub" title={subtitle}>{subtitle}</p> : null}
    {children ? <div className="aha-cardFoot aha-courseFoot">{children}</div> : null}
  </div>
}

// Where a course stands, for its card's foot: a ready course's progress bar
// and one line, cut short when it does not fit, with the lessons done and the
// next one; a course still being made says what it waits for.
export function CourseStatus({ course }) {
  const { t } = useApp()
  if (course.status !== 'ready') return <span className="aha-tag">{course.status === 'intake' ? t('statusIntake') : course.status === 'skeleton' ? t('statusSkeleton') : t('statusBlueprint')}</span>
  const done = t('lessonsCount', course.progress)
  const line = course.next ? `${done} · ${t('nextUp', { title: course.next.title })}` : done
  return <>
    <Progress value={course.progress.percent} />
    <span className="aha-hint aha-courseMeta" title={line}>{line}</span>
  </>
}
