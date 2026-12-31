import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createProjects } from '../src/host/projects.js'

const project = (id, title, ...files) => ({ id, title, brief: `${title}的说明`, milestones: [], rubric: [], starterFiles: files.map(path => ({ path, content: title })) })
// Made in the same moment, as the projects of one course are: their ids
// begin alike.
const FIRST = project('prj_mxx7gn3qaaaaaa', '三人表决器')
const SECOND = project('prj_mxx7gn3qbbbbbb', '电子骰子')

async function setup(t, course) {
  const root = await mkdtemp(join(tmpdir(), 'aha-projects-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const progress = {}
  const exists = path => stat(path).then(() => true, () => false)
  const projects = createProjects({ store: { paths: { progress: () => 'x' }, readJson: async () => progress, exists }, llm: {}, jobs: {}, courses: { readCourse: async () => course }, projectsRoot: root })
  const old = async (name, heading) => {
    await mkdir(join(root, name), { recursive: true })
    if (heading) await writeFile(join(root, name, 'PROJECT.md'), `# ${heading}\r\n\r\n说明`)
  }
  return { root, projects, old, progress, open: projectId => projects.openWorkspace({ courseId: 'crs_x', projectId }) }
}

test('each project of a course has a folder of its own', async t => {
  const { root, open } = await setup(t, { title: '数字电路', language: 'zh-CN', projects: [FIRST, SECOND] })
  const [one, two] = [await open(FIRST.id), await open(SECOND.id)]
  assert.notEqual(one.path, two.path)
  assert.match(await readFile(join(one.path, 'PROJECT.md'), 'utf8'), /^# 三人表决器/u)
  assert.match(await readFile(join(two.path, 'PROJECT.md'), 'utf8'), /^# 电子骰子/u)
  assert.deepEqual((await readdir(root)).sort(), ['数字电路-mxx7gn3qaaaaaa', '数字电路-mxx7gn3qbbbbbb'])
})

test('a course renamed or joined with others finds the folder its project had', async t => {
  const course = { title: '数字电路', language: 'zh-CN', projects: [FIRST, SECOND] }
  const { projects, open } = await setup(t, course)
  const { path } = await open(FIRST.id)
  course.title = '工程'
  assert.equal((await open(FIRST.id)).path, path)
  assert.equal((await projects.get({ courseId: 'crs_x', projectId: FIRST.id })).workspace, path)
  assert.equal((await projects.get({ courseId: 'crs_x', projectId: SECOND.id })).workspace, null)
})

test('the one folder the projects of a course shared before stays with the project whose brief is in it', async t => {
  const { root, projects, old, open } = await setup(t, { title: '数字电路', language: 'zh-CN', projects: [FIRST, SECOND] })
  await old('数字电路-mxx7gn3q', '三人表决器')
  assert.equal((await projects.get({ courseId: 'crs_x', projectId: FIRST.id })).workspace, join(root, '数字电路-mxx7gn3q'))
  assert.equal((await projects.get({ courseId: 'crs_x', projectId: SECOND.id })).workspace, null)
  assert.equal((await open(SECOND.id)).path, join(root, '数字电路-mxx7gn3qbbbbbb'))
  assert.match(await readFile(join(root, '数字电路-mxx7gn3q', 'PROJECT.md'), 'utf8'), /三人表决器/u)
})

test('a course with one project keeps its old folder, whatever its brief says by now', async t => {
  const { root, projects, old } = await setup(t, { title: '数字电路', language: 'zh-CN', projects: [FIRST] })
  await old('数字电路-mxx7gn3q')
  assert.equal((await projects.get({ courseId: 'crs_x', projectId: FIRST.id })).workspace, join(root, '数字电路-mxx7gn3q'))
})

test('a project begun in the shared folder beside another goes on there', async t => {
  const [dice, essay, code] = [project('prj_mxx7gn3qbbbbbb', '电子骰子', 'main.py', 'src/dice.py'), project('prj_mxx7gn3qcccccc', '写一篇综述'), project('prj_mxx7gn3qaaaaaa', '三人表决器', 'main.py')]
  const { root, projects, old, progress } = await setup(t, { id: 'crs_x', title: '数字电路', language: 'zh-CN', projects: [code, dice, essay] })
  await old('数字电路-mxx7gn3q', '三人表决器')
  const shared = join(root, '数字电路-mxx7gn3q')
  const folderOf = async item => (await projects.get({ courseId: 'crs_x', projectId: item.id })).workspace
  await writeFile(join(shared, 'main.py'), '')
  assert.deepEqual([await folderOf(dice), await folderOf(essay)], [null, null], 'a file both start with says nothing')
  await mkdir(join(shared, 'src'))
  await writeFile(join(shared, 'src', 'dice.py'), '')
  assert.deepEqual([await folderOf(dice), await folderOf(essay)], [shared, null])
  progress.projects = { [essay.id]: { submissions: [{ at: 'x' }] } }
  assert.equal(await folderOf(essay), shared, 'handed in from there')
})
