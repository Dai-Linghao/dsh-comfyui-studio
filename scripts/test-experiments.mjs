/** Offline: exercise the same draft expansion and response checks as Create. */
import assert from 'node:assert/strict'
import { buildPlans, newExperiment, promptRoles, readPreview, readResults, restoreValues, RUN_LIMIT, toggleMatrix } from '../src/client/experiments.ts'

const param = (name, value, extra = {}) => ({
  id: name, name, label: name, type: typeof value, nodeId: name, inputKey: name, default: value, ...extra,
})
const params = [
  param('prompt', 'keep'), param('prompt_2', ''), param('image', '', { upload: 'image' }),
  param('enabled', true), param('width', 768), param('mode', 'normal', { options: ['normal', 'fast'] }),
  param('steps', 20, { numberKind: 'int', min: 1, max: 100 }), param('cfg', 7, { numberKind: 'float', min: 0 }),
  param('seed', 71, { numberKind: 'int', random: true, min: 0, max: 99 }),
]
const fresh = newExperiment(params)
const build = patch => buildPlans(params, { ...fresh, ...patch }, () => .32)
assert.deepEqual(build({}).plans, [{}]) // omit defaults, random seeds, linked inputs, implicit image and size
assert.deepEqual(build({ random: [] }).plans, [{ seed: 71 }])
assert.deepEqual(build({ values: { prompt: '', enabled: false, image: 'a.png', cfg: '0', mode: 'fast' } }).plans,
  [{ prompt: '', enabled: false, image: 'a.png', cfg: 0, mode: 'fast' }])
const fromGallery = newExperiment(params, { seed: 0, enabled: false, prompt: 'source', cfg: '7', other: 'unbound' })
assert.deepEqual(fromGallery.random, [])
assert.deepEqual(buildPlans(params, fromGallery).plans, [{ seed: 0, enabled: false, prompt: 'source' }])
assert.deepEqual(build({ repeat: 2 }).plans, [{}, {}])
assert.deepEqual(build({ repeat: 2, shared: true }).plans, [{ seed: 32 }, { seed: 32 }])
assert.deepEqual(buildPlans(params, { ...fresh, repeat: 2 }).plans, [{}, {}]) // rendering is deterministic
const manual = [param('noise_seed', 9, { max: 9 })]
let n = 0
assert.deepEqual(buildPlans(manual, { ...newExperiment(manual), repeat: 2, random: ['noise_seed'], shared: false },
  () => [0, .99][n++]).plans, [{ noise_seed: 0 }, { noise_seed: 9 }])

const matrix = { matrix: true, shared: true, x: { name: 'steps', text: '10， 20' }, y: { name: 'cfg', text: '.5  0' } }
const activated = toggleMatrix(params, { ...fresh, values: { width: '1024' } })
assert.equal(activated.shared, true)
assert.deepEqual(activated.x, { name: 'width', text: '1024' })
assert.deepEqual(toggleMatrix(params, activated), { ...fresh, values: { width: '1024' }, x: activated.x })
const existing = { ...fresh, ...matrix, repeat: 2, values: { prompt: 'writing', enabled: false, steps: '10' } }
const restored = restoreValues(params, existing, { steps: 35, seed: 0, enabled: 'invalid', unknown: 'skip' })
assert.deepEqual(restored.draft.values, { prompt: 'writing', enabled: false, steps: 35, seed: 0 })
assert.equal(restored.skipped, 2)
assert.equal(restored.paused, true)
assert.deepEqual(restored.draft.random, [])
assert.equal(restored.draft.matrix, false)
assert.equal(restored.draft.shared, false)
assert.equal(restored.draft.repeat, 2)
assert.equal(restored.draft.x.text, matrix.x.text)
assert.equal(existing.matrix, true)
assert.equal(existing.values.steps, '10')
assert.equal(restoreValues(params, existing, { prompt: 'image' }).draft.matrix, true)
assert.equal(restoreValues(params, existing, { cfg: 0 }).paused, true)
const result = build({ ...matrix, values: { prompt: 'ink', steps: '99', cfg: '' } })
assert.deepEqual(result.plans, [[10, .5], [20, .5], [10, 0], [20, 0]].map(([steps, cfg]) => ({ prompt: 'ink', steps, cfg, seed: 32 })))
assert.equal(result.count, 4)
const full = build({ ...matrix, repeat: 4 })
assert.equal(full.plans.length, RUN_LIMIT)
assert.notEqual(full.plans[0], full.plans[1])
assert.equal(full.plans[4].steps, 20)
assert.equal(full.plans[8].cfg, 0)
const overflow = build({ ...matrix, repeat: 5 })
assert.equal(overflow.problem, 'limit')
assert.equal(overflow.count, 20)
assert.deepEqual(overflow.plans, [])
for (const repeat of [0, -1, 1.5, NaN, Infinity, 17]) assert.equal(build({ repeat }).problem, 'limit')
for (const name of ['steps', 'prompt', 'deleted']) assert.equal(build({ ...matrix, y: { name, text: '3' } }).problem, 'axes')
for (const text of ['', '1,', '1,,3', '1，1.0', '0', '101', '20.5', '2e400', '0x10', '12x']) {
  assert.equal(build({ ...matrix, x: { name: 'steps', text } }).problem, 'axisValues', text)
}
for (const steps of [' ', '-1', '0', '102', '2.1', '1x', 'Infinity']) assert.equal(build({ values: { steps } }).problem, 'number')
assert.equal(build({ ...matrix, x: { name: 'cfg', text: '1 '.repeat(1000) }, y: fresh.y }).problem, 'limit')
assert.deepEqual(build({ matrix: true, x: { name: 'seed', text: '0,7' } }).plans, [{ seed: 0 }, { seed: 7 }])
assert.equal(buildPlans([...params, params[0]], fresh).problem, 'duplicate')
assert.deepEqual(build({}).plans, [{}])

// Reversed node IDs, intermediate conditioning, shared upstream, and a cycle.
const roles = promptRoles([...params, param('other_prompt', '')], {
  sampler: { inputs: { positive: ['helper', 0], negative: ['prompt', 0] } },
  helper: { inputs: { c: ['prompt_2', 0], cycle: ['helper', 1], shared: ['other_prompt', 0] } },
  prompt: { inputs: { shared: ['other_prompt', 0] } },
})
assert.equal(roles.get('prompt'), 'negative')
assert.equal(roles.get('prompt_2'), 'positive')
assert.equal(roles.get('other_prompt'), 'prompt')
assert.equal(roles.has('image'), false)

const checked = { ok: true, ticket: 'once', previews: [{ seed: 9 }], issues: [{ index: 1, level: 'warning', message: 'note' }] }
assert.equal(readPreview(checked, 1).ticket, 'once')
assert.equal(readPreview(checked, 2), null)
for (const patch of [{ ticket: '' }, { ok: false }, { issues: null }, { previews: [null] }, { previews: [{ x: [] }] },
  { issues: [{ level: 'error', message: 'blocked' }] }, { issues: [{ level: 'warning', index: 0, message: 'bad index' }] }, { error: 'blocked' }]) {
  assert.equal(readPreview({ ...checked, ...patch }, 1)?.ticket, undefined)
}
assert.equal(readPreview({ ok: false, error: 'changed' }, 1).error, 'changed')
assert.deepEqual(readResults({}, 2).results.map(row => row.status), ['unknown', 'unknown'])
assert.equal(readResults({ pending: true, results: [] }, 1).incomplete, true)
assert.equal(readResults({ results: [{ index: 1, status: 'unknown' }] }, 1).incomplete, false)
const submitted = readResults({ ok: false, results: [
  { index: 3, status: 'skipped' }, { index: 1, status: 'queued', promptId: 'id' }, { index: 2, status: 'failed', error: 'bad' },
  { index: 4, status: 'queued' }, { index: 4, status: 'failed' }, { index: 5, status: 'oops' },
] }, 6)
assert.deepEqual(submitted.results.map(row => row.status), ['queued', 'failed', 'skipped', 'unknown', 'unknown', 'unknown'])
assert.equal(submitted.results[0].promptId, 'id')
assert.equal(submitted.results[1].error, 'bad')
console.log('PASS: sparse overrides, prompt roles, seed modes, matrix order, bounds, preview and per-run results')
