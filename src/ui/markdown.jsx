import { useMemo } from 'react'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'

import { useApp } from './hooks.js'
import { usePageText } from './page-links.jsx'
import { keepLines, showGaps } from './test-paper.js'

// DSH's own Markdown renderer (GFM + KaTeX, raw HTML disabled) for prompts,
// explanations, notes and feedback, in the size and colour of the text
// around it (styles.js), or of className. lines: every line of it is one on the
// page, as on the paper it is from.
export function RichText({ text: given, compact = false, streaming = false, className = '', lines = false }) {
  const { t } = useApp()
  const text = showGaps(lines ? keepLines(given) : given)
  const labels = useMemo(() => ({ code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('footnotes') }), [t])
  // Page numbers in it open their page, where there are books to open.
  const pages = usePageText(text)
  return <div className={className ? `aha-markdown ${className}` : 'aha-markdown'} {...pages}><MarkdownText text={String(text ?? '')} labels={labels} streaming={streaming} variant={compact ? 'compact' : 'body'} /></div>
}
