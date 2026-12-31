import { useApp } from './hooks.js'
import { ANY, genreGroups, genreName, NONE, subjectGroups, subjectName } from './subjects.js'

// The row of subjects above a list, with how many things each holds; genres
// beside them when onGenre is given. Shown once there is something to choose.
// none: what those without a subject are called.
export function SubjectBar({ items, view, onChange, genre = ANY, genreItems = items, onGenre, none }) {
  const { t } = useApp()
  const subjects = subjectGroups(items)
  const genres = onGenre ? genreGroups(genreItems) : []
  const chooseGenre = genres.length > 1 || genre !== ANY
  if (subjects.length < 2 && view === ANY && !chooseGenre) return null
  const chip = (key, label, count) => <button key={key} type="button" className="aha-chip" data-active={view === key} aria-pressed={view === key} onClick={() => onChange(key)}>
    <span className="aha-chipName">{label}</span><small>{count}</small>
  </button>
  return <div className="aha-row aha-folderBar" role="toolbar" aria-label={t('subjects')}>
    {chip(ANY, t('subjectAll'), items.length)}
    {subjects.map(({ key, count }) => chip(key, key === NONE ? none ?? t('subjectNone') : subjectName(t, key), count))}
    {chooseGenre ? <select className="aha-select aha-moveFolder" value={genre} aria-label={t('genres')} onChange={event => onGenre(event.currentTarget.value)}>
      <option value={ANY}>{t('genreAll')}</option>
      {genres.map(({ key, count }) => <option key={key} value={key}>{t('genreCount', { name: key === NONE ? t('genreNone') : genreName(t, key), count })}</option>)}
    </select> : null}
  </div>
}
