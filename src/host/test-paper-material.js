// Reads a paper as a material (core/test-paper-material.js) from the paper's
// own file: its questions as passages, and as contents.

import { paperMaterial, paperOfMaterial, paperOutline, questionName, questionPassage } from '../core/test-paper-material.js'
import { chunkText } from './materials.js'

const paperAt = async (store, id) => {
  const paper = await store.readJson(store.paths.testPaper(paperOfMaterial(id)), null)
  return paper?.questions?.length ? paper : null
}

// What it is, without its text.
export async function readPaperMeta(store, id) {
  const paper = await paperAt(store, id)
  return paper && paperMaterial(paper)
}

// The material with its passages, a question after another, as readMaterials
// (context.js) gives any other.
export async function readPaperMaterial(store, id) {
  const paper = await paperAt(store, id)
  if (!paper) return null
  const chunks = []
  const spans = new Map()
  for (const question of paper.questions) {
    const first = chunks.length + 1
    for (const chunk of chunkText(questionPassage(paper, question), { section: questionName(paper.language, question.number) })) chunks.push({ id: `c${chunks.length + 1}`, ...chunk })
    if (chunks.length >= first) spans.set(question.id, { first, last: chunks.length })
  }
  return { meta: { ...paperMaterial(paper), chars: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0), outline: paperOutline(paper, spans) }, chunks }
}
