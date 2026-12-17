/** Offline roundtrip from editor state to actual saved API graph and execution defaults. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseGraph, editInput, layoutGraph, sourcesFor, numericValue } from '../src/client/graph-model.ts'
import { applyWorkflowParameters } from '../lib/params.js'
import { nodeMetadata } from '../lib/node-metadata.js'
import { ComfyUIStore } from '../lib/store.js'
import { SkillPackStore } from '../lib/skillpack.js'

for (const s of ['', ' ', 'NaN', '120', '0.5', '-1']) assert.equal(numericValue(s, true, 0, 100), null)
assert.equal(numericValue('0', true, 0, 100), 0)
assert.equal(numericValue('1.75', false), 1.75)
const graph = {
  '2': { class_type: 'Source', inputs: { path: 'first', flag: true }, _meta: { title: 'Source A' } },
  '3': { class_type: 'Source', inputs: { path: 'other' } },
  '4': { class_type: 'Step', inputs: { model: ['2', 0], steps: 18, cfg: 1.5, seed: 10, user: { x: 1 } } },
  '5': { class_type: 'Step', inputs: { model: ['4', 0] } },
}
const params = [
  { id: 'steps', name: 'steps', label: 'Steps', type: 'number', nodeId: '4', inputKey: 'steps', default: 21 },
  { id: 'seed', name: 'seed', label: 'Seed', type: 'number', nodeId: '4', inputKey: 'seed', default: 10, random: true },
]
const src = JSON.stringify({ graph, params })
assert.deepEqual(parseGraph(JSON.stringify(graph)), graph)
for (const bad of ['{', null, [], { nodes: [], links: [] }, { 1: { inputs: {} } }]) assert.equal(parseGraph(bad), null)
const g = layoutGraph(graph)
assert.equal(g.cyclic, false)
assert.equal(g.edges.length, 2)
assert.equal(g.positions.size, 4)
assert(g.positions.get('2').x < g.positions.get('4').x)
assert(g.positions.get('2').y !== g.positions.get('3').y)
assert(layoutGraph({ ...graph, '2': { ...graph['2'], inputs: { back: ['5', 0] } } }).cyclic)
assert.equal(layoutGraph({ '4': graph['4'] }).missing.length, 1)
const meta = nodeMetadata({
  Source: { input: { required: { path: [['first', 'second']] } }, output: ['MODEL', 'OTHER'] },
  Step: { input: { required: { model: ['MODEL'], steps: ['INT', {min: 1, max: 99}] } }, output: ['MODEL'] },
  Unused: { input: { required: {} } },
}, ['Source', 'Step'])
assert.deepEqual(meta.Source.inputs.path.options, ['first', 'second'])
assert.equal(meta.Step.inputs.steps.number.kind, 'int')
assert.equal(meta.Unused, undefined)
assert.deepEqual(sourcesFor(graph, meta, '4', 'model', g.children), [['2', 0], ['3', 0]])
assert.deepEqual(sourcesFor(graph, {}, '4', 'model', g.children), [])
let next = editInput(graph, params, '4', 'steps', 29)
const change = (id, key, value) => { next = editInput(next.workflow, next.parameters, id, key, value) }
change('4', 'cfg', 2.25); change('4', 'seed', 0); change('2', 'flag', false); change('2', 'path', 'second'); change('4', 'model', ['3', 0])
assert.equal(next.parameters[1].random, false)
assert.equal(next.parameters[0].default, 29)
assert.equal(next.workflow['2']._meta.title, 'Source A')
assert.equal(next.workflow['2'].inputs.flag, false)
assert.deepEqual(next.workflow['4'].inputs.user, { x: 1 })
assert.equal(JSON.stringify({ graph, params }), src)
assert.throws(() => change('4', 'model', 'str'))
assert.throws(() => change('4', 'steps', Number.NaN))
assert.throws(() => change('4', 'steps', '42'))
const dir = await mkdtemp(join(tmpdir(), 'studio-graph-'))
try {
  const store = new ComfyUIStore(dir, 100)
  await store.init()
  const skills = new SkillPackStore(join(dir, 'skills'))
  assert((await skills.create('fixture', 'fixture')).ok)
  assert((await skills.write('fixture', 'references/check.md', 'keep', true)).ok)
  assert.equal((await skills.write('fixture', 'references/check.md', '', true)).ok, false)
  assert.equal((await skills.read('fixture', 'references/check.md')).value, 'keep')
  const original = await store.saveWorkflow({ name: 'fixture', workflow: graph, parameters: params })
  assert(original.ok)
  await store.updateWorkflowSkill(original.workflow.id, { skillDir: 'fixture', requireSkill: true })
  const saved = await store.saveWorkflow({ id: original.workflow.id, name: 'fixture', ...next })
  assert(saved.ok)
  const row = (await store.listWorkflows())[0]
  assert(row.requireSkill && row.skillDir === 'fixture')
  const actual = applyWorkflowParameters(row.workflow, row.parameters, {})
  assert.deepEqual(actual['4'].inputs, { model: ['3', 0], steps: 29, cfg: 2.25, seed: 0, user: { x: 1 } })
  assert.equal(applyWorkflowParameters(row.workflow, row.parameters, { steps: 36 })['4'].inputs.steps, 36)
  const copy = await store.saveWorkflow({ name: 'copy', ...next })
  assert(copy.ok && copy.workflow.id !== original.workflow.id && !copy.workflow.skillDir)
  console.log('PASS: graph parsing, layout, schema, source compatibility, edits, save/reopen, defaults, copy and skill binding')
} finally { await rm(dir, { recursive: true, force: true }) }
