// The library's page of papers to learn from (从卷子学): each with how far it is,
// and the place to put another.

import { useState } from 'react'

import { Empty, ErrorLine, Spinner } from './components.jsx'
import { useApp, usePersistentState } from './hooks.js'
import { PaperDrop, usePaperStart } from './PaperStart.jsx'
import { SubjectBar } from './SubjectBar.jsx'
import { ANY, inSubject, knownGroup, subjectGroups, subjectName } from './subjects.js'
import { standingWords } from './test-paper.js'

// state: useLoad() of testpaper/list.
export function LibraryPapers({ state }) {
  const { t, navigate } = useApp()
  const starter = usePaperStart()
  const papers = state.value?.papers ?? []
  const [saved, setSubject] = usePersistentState('library-papers-subject', ANY)
  const subject = knownGroup(saved, subjectGroups(papers))
  const [now] = useState(() => Date.now())
  const facts = paper => [paper.filing?.subject ? subjectName(t, paper.filing.subject) : '', paper.questions ? t('tpCount', { count: paper.questions }) : '', paper.pages ? t('tpPages', { count: paper.pages }) : '', Date.parse(paper.createdAt) > now - 60_000 ? t('tpJustNow') : ''].filter(Boolean).join(' · ')
  return <>
    <p className="aha-hint">{t('tpLibraryHint')}</p>
    <PaperDrop starter={starter} compact />
    {starter.status}
    <SubjectBar items={papers} view={subject} onChange={setSubject} />
    <ErrorLine error={state.error} />
    {state.loading && !state.value ? <Spinner label={t('loading')} /> : papers.length ? <div className="aha-col">
      {inSubject(papers, subject).map(paper => <div key={paper.id} className="aha-card" data-click="true" role="button" tabIndex={0} onClick={() => navigate('testpaper', { paperId: paper.id })} onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) navigate('testpaper', { paperId: paper.id }) }}>
        <b>📝 {paper.title}</b>
        <span className="aha-hint">{facts(paper)}</span>
        <div className="aha-row" style={{ gap: 6 }}>
          {paper.job ? <span className="aha-tag" data-tone="brand">{t('tpReadingNow')}</span> : !paper.read ? <span className="aha-tag">{t('tpUnread')}</span> : standingWords(t, paper.states).map(words => <span key={words} className="aha-tag">{words}</span>)}
          {paper.course ? <button type="button" className="aha-btn" data-size="sm" data-kind="ghost" onClick={event => { event.stopPropagation(); navigate(paper.course.status === 'ready' ? 'course' : 'craft', { courseId: paper.course.id }) }}>📘 {paper.course.title}</button> : null}
        </div>
      </div>)}
    </div> : <Empty>{t('tpLibraryEmpty')}</Empty>}
  </>
}
