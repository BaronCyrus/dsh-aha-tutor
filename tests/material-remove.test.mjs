import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { MATERIAL_REMOVE_BATCH } from '../src/core/library.js'
import { createCourses } from '../src/host/courses.js'
import { createJobs } from '../src/host/jobs.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'
import { usageOf } from '../src/ui/folders.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })

async function until(check) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (await check()) return
    await wait(2)
  }
  throw new Error('condition not reached')
}

// A model whose digest answer waits until the test lets it go.
function heldLlm() {
  const held = { calls: 0, release: null }
  held.llm = {
    supportsImages: () => false,
    complete: () => {
      held.calls += 1
      return new Promise(resolve => { held.release = () => resolve(JSON.stringify({ overview: '导数的概要', keyIdeas: ['导数是瞬时变化率'] })) })
    },
    stream: async () => '{}',
  }
  return held
}

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'aha-remove-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const held = heldLlm()
  const studio = createStudio({ store, llm: held.llm, jobs })
  const courses = createCourses({ store, llm: held.llm, jobs })
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const material = async id => {
    await store.writeJson(store.paths.material(id), { id, title: id, kind: 'markdown', chars: 20, createdAt: new Date().toISOString() })
    await store.writeJson(store.paths.materialChunks(id), [{ id: 'c1', text: `${id} 讲导数的定义与求导法则。` }])
  }
  const exists = id => stat(store.paths.materialDir(id)).then(() => true, () => false)
  return { store, jobs, held, studio, courses, material, exists }
}

test('materials are deleted together; the rest of the library stays', async t => {
  const { studio, material, exists } = await setup(t)
  for (const id of ['mat_gone000001', 'mat_gone000002', 'mat_kept000001']) await material(id)
  const result = await studio.removeMaterials({ ids: ['mat_gone000001', 'mat_gone000002', 'mat_gone000001', 'mat_never00001'] })
  assert.deepEqual(result, { removed: ['mat_gone000001', 'mat_gone000002', 'mat_never00001'] }, 'once each; one already gone is no failure')
  assert.deepEqual(await Promise.all(['mat_gone000001', 'mat_gone000002', 'mat_kept000001'].map(exists)), [false, false, true])
  assert.deepEqual((await studio.listMaterials()).map(meta => meta.id), ['mat_kept000001'])
})

test('a digest being written for a deleted material is stopped and never writes it back', async t => {
  const { store, jobs, held, studio, material, exists } = await setup(t)

  // Deleted through the library: its digest is cancelled.
  await material('mat_digest0001')
  const first = studio.digest({ id: 'mat_digest0001' })
  await until(() => held.calls === 1)
  await studio.removeMaterials({ ids: ['mat_digest0001'] })
  held.release()
  const cancelled = await jobs.wait(first.id)
  assert.equal(cancelled.status, 'cancelled')
  await wait(20)
  assert.equal(await exists('mat_digest0001'), false)

  // Gone some other way while the answer was on its way: not written back.
  await material('mat_digest0002')
  const second = studio.digest({ id: 'mat_digest0002' })
  await until(() => held.calls === 2)
  await store.removeDir(store.paths.materialDir('mat_digest0002'))
  held.release()
  const failed = await jobs.wait(second.id)
  assert.equal(failed.error?.code, 'not-found')
  assert.equal(await exists('mat_digest0002'), false)
  assert.deepEqual(await studio.listMaterials(), [])
})

test('the courses using materials are listed, most recent first; a dead draft is not', async t => {
  const { store, courses } = await setup(t)
  const at = minutes => new Date(Date.now() - minutes * 60_000).toISOString()
  await store.writeJson(store.paths.course('crs_calculus01'), { id: 'crs_calculus01', title: '微积分', status: 'ready', materialIds: ['mat_a00000001', 'mat_b00000001'], updatedAt: at(30), createdAt: at(60) })
  await store.writeJson(store.paths.course('crs_physics001'), { id: 'crs_physics001', title: '', goal: '学力学', status: 'blueprint', archived: true, materialIds: ['mat_b00000001'], updatedAt: at(5), createdAt: at(60) })
  await store.writeJson(store.paths.course('crs_nomater001'), { id: 'crs_nomater001', title: '没有资料的课', status: 'ready', updatedAt: at(1), createdAt: at(60) })
  await store.writeJson(store.paths.course('crs_orphan0001'), { id: 'crs_orphan0001', goal: '死掉的草稿', status: 'intake', starting: true, materialIds: ['mat_a00000001'], createdAt: at(20) })

  const { courses: using } = await courses.materialUsage()
  assert.deepEqual(using, [
    { id: 'crs_physics001', title: '学力学', materialIds: ['mat_b00000001'] },
    { id: 'crs_calculus01', title: '微积分', materialIds: ['mat_a00000001', 'mat_b00000001'] },
  ], 'drafts and archived courses count, by goal when untitled')

  assert.deepEqual(usageOf(['mat_b00000001', 'mat_c00000001'], using), { used: 1, courses: using })
  assert.deepEqual(usageOf(['mat_a00000001'], using), { used: 1, courses: [using[1]] })
  assert.deepEqual(usageOf(['mat_c00000001'], using), { used: 0, courses: [] })
})

test('the delete routes take a whole list of material ids, or none of it', async () => {
  const seen = []
  const routes = createRoutes({
    studio: { removeMaterials: request => { seen.push(request.ids); return { removed: request.ids } } },
    courses: { materialUsage: () => ({ courses: [] }) },
  })
  const ids = Array.from({ length: MATERIAL_REMOVE_BATCH }, (_, index) => `mat_batch${String(index).padStart(4, '0')}`)
  routes['material/remove-many']({ ids })
  assert.deepEqual(seen, [ids])
  for (const bad of [undefined, 'mat_batch0001', [], [...ids, 'mat_extra00001'], ['mat_batch0001', '../x'], ['mat_batch0001', 7], ['fld_abcdef12']]) {
    assert.throws(() => routes['material/remove-many']({ ids: bad }), error => error.code === 'invalid', JSON.stringify(bad)?.slice(0, 40))
  }
  assert.equal(seen.length, 1, 'nothing is deleted from a refused list')
  assert.deepEqual(routes['material/usage']({}), { courses: [] })
})

test('a material that cannot be removed fails the call after the others are removed', async t => {
  const { store, material, exists } = await setup(t)
  for (const id of ['mat_stuck00001', 'mat_free000001']) await material(id)
  const removeDir = store.removeDir
  const flaky = { ...store, removeDir: path => (path.includes('mat_stuck00001') ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : removeDir(path)) }
  const studio = createStudio({ store: flaky, llm: { supportsImages: () => false, complete: async () => '{}', stream: async () => '{}' }, jobs: createJobs() })
  await assert.rejects(studio.removeMaterials({ ids: ['mat_stuck00001', 'mat_free000001'] }), error => error.code === 'materials-remove-failed')
  assert.deepEqual(await Promise.all(['mat_stuck00001', 'mat_free000001'].map(exists)), [true, false])
})
