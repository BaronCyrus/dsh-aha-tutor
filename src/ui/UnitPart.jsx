import { partOf } from '../core/course-parts.js'
import { useApp } from './hooks.js'

// The course a unit came from, above the first of its units in a row.
export function UnitPart({ course, units = course.units, index }) {
  const { t } = useApp()
  const part = partOf(course, units[index].id)
  if (!part || (index > 0 && partOf(course, units[index - 1].id) === part)) return null
  return <div className="aha-unitPart">{part.emoji ? `${part.emoji} ` : ''}{t('unitFrom', { title: part.title })}</div>
}
