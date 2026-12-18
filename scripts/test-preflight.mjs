/** Offline Studio service tests. Nothing here opens a socket or uses a real store. */
import assert from 'node:assert/strict'
import { ComfyUIError } from '../lib/comfyui.js'
import { prepareRun, submitRun } from '../lib/preflight.js'

const body = (...plans) => ({ id: 'wf', updatedAt: 'revision-1', plans })
const parameter = (name, value, extra = {}) => ({
  id: name, name, label: name, nodeId: '2', inputKey: name, type: typeof value, default: value, ...extra,
})

function fixture() {
  const saved = {
    id: 'wf', updatedAt: 'revision-1', name: 'Example', description: '',
    workflow: {
      1: { class_type: 'LoadImage', inputs: { image: 'original.png' } },
      2: { class_type: 'Render', inputs: {
        source: ['1', 0], prompt: 'old', seed: 0, width: 1024, height: 1024, enabled: true,
        mode: 'basic', ckpt_name: 'base.safetensors',
      } },
      3: { class_type: 'SaveImage', inputs: { images: ['2', 0] } },
    },
    parameters: [
      parameter('image', '', { nodeId: '1', upload: 'image', options: ['original.png'] }),
      parameter('prompt', 'default'), parameter('seed', 1, { random: true }),
      parameter('width', 512), parameter('height', 512), parameter('enabled', true),
      parameter('mode', 'basic', { options: ['basic'] }),
      parameter('source', ''), // exposed link: omission must leave the wire intact
    ],
  }
  const dimension = ['INT', { min: 64, max: 4096 }]
  const info = {
    LoadImage: { input: { required: { image: [['original.png', 'slot.png'], { image_upload: true }] } }, output: ['IMAGE'] },
    Render: { input: { required: {
      source: ['IMAGE'], prompt: ['STRING'], seed: ['INT', { min: 0 }], width: dimension, height: dimension,
      enabled: ['BOOLEAN'], mode: ['COMBO', { options: ['basic', 'new'] }], ckpt_name: [['base.safetensors']],
    } }, output: ['IMAGE'] },
    SaveImage: { input: { required: { images: ['IMAGE'] } }, output: [], output_node: true },
  }
  const slots = [null, { name: 'slot.png', kind: 'image', source: 'imported' }]
  const sizes = { 'slot.png': { width: 768, height: 640 } }
  const config = { baseUrl: 'https://offline.invalid', apiKeyEnv: 'KEY' }
  const queued = []
  const reads = { info: 0, slots: 0, sizes: 0 }
  const runtime = {
    getWorkflow: async id => id === saved.id ? saved : undefined,
    getConfig: () => config,
    getApiKey: async () => 'mock-secret',
    createClient: () => ({ objectInfo: async () => { reads.info++; return info } }),
    loadSlots: async () => { reads.slots++; return slots },
    listMediaSizes: async () => { reads.sizes++; return sizes },
    queue: async (graph, meta) => { queued.push({ graph, meta }); return `prompt-${queued.length}` },
  }
  return { runtime, saved, info, slots, sizes, config, queued, reads }
}

async function rejected(f, request, match, index) {
  const result = await prepareRun(f.runtime, request)
  assert.equal(result.ok, false)
  assert.equal(result.prepared, undefined)
  assert.ok(result.issues.some(i => i.level === 'error' && match.test(i.message) && i.index === index), JSON.stringify(result.issues))
  assert.equal(f.queued.length, 0)
}

{
  const f = fixture()
  const before = structuredClone(f.saved)
  const random = Math.random
  let draws = 0
  try {
    Math.random = () => { draws++; return 0.25 }
    const request = body({ mode: 'new', enabled: false, width: 800 }, { seed: 0, prompt: 'p2', image: 'original.png' })
    const result = await prepareRun(f.runtime, request)
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(result.issues, [])
    assert.deepEqual(result.previews, [
      { image: 'slot.png', prompt: 'default', seed: 2 ** 30, width: 800, height: 640, enabled: false, mode: 'new' },
      { image: 'original.png', prompt: 'p2', seed: 0, width: 512, height: 512, enabled: true, mode: 'basic' },
    ])
    assert.ok(!JSON.stringify(result).includes('mock-secret'))
    assert.equal(f.queued.length, 0)
    assert.equal(draws, 1)
    f.slots.length = 0
    f.sizes['slot.png'].height = 123
    request.plans[0].width = 700
    result.previews[0].seed = 777
    const submitted = await submitRun(f.runtime, result.prepared)
    assert.deepEqual(submitted, { ok: true, results: [
      { index: 1, status: 'queued', promptId: 'prompt-1' }, { index: 2, status: 'queued', promptId: 'prompt-2' },
    ] })
    assert.equal(draws, 1)
    assert.deepEqual(f.reads, { info: 1, slots: 1, sizes: 1 })
    assert.deepEqual(f.queued[0].meta, { workflowId: 'wf', workflowName: 'Example', source: 'studio' })
    assert.deepEqual(f.queued[0].graph[2].inputs, {
      source: ['1', 0], prompt: 'default', seed: 2 ** 30, width: 800, height: 640, enabled: false, mode: 'new', ckpt_name: 'base.safetensors',
    })
    assert.equal(f.queued[0].graph[1].inputs.image, 'slot.png')
    assert.equal(f.queued[1].graph[2].inputs.prompt, 'p2')
    assert.deepEqual(f.saved, before)
  } finally {
    Math.random = random
  }
}

{
  const f = fixture()
  for (const request of [body(), body(...Array(17).fill({}))]) await rejected(f, request, /1–16/)
  await rejected(f, { ...body({}), updatedAt: 'old' }, /changed/)
  await rejected(f, { ...body({}), id: 'deleted' }, /deleted/)
  await rejected(f, { ...body({}), updatedAt: undefined }, /updatedAt/)
  f.saved.workflow[2].inputs.prompt = 'x'.repeat(600_000)
  await rejected(f, body(...Array(16).fill({})), /too large/)
  assert.equal(f.reads.info, 0)
}

for (const [plan, match] of [
  [null, /parameter object/], [[], /parameter object/], [{ bad: 1 }, /Unknown parameter/],
  [JSON.parse('{"__proto__":{}}'), /Unknown parameter/], [{ width: '900' }, /number/], [{ width: NaN }, /number/],
  [{ width: 64.1 }, /integer/], [{ seed: Number.MAX_SAFE_INTEGER + 1 }, /integer/], [{ width: 4097 }, /range/],
  [{ width: 63 }, /range/], [{ enabled: 'false' }, /boolean/], [{ mode: 'bad' }, /option/], [{ image: '' }, /Missing image/],
  [{ source: 'not a wire' }, /connection/],
]) await rejected(fixture(), body({}, plan), match, 2)

for (const [change, match, index] of [
  [f => { delete f.info.Render }, /Missing node/, undefined],
  [f => { f.saved.parameters[0].nodeId = '99' }, /target/, undefined],
  [f => { f.saved.workflow[2].inputs.ckpt_name = 'gone.safetensors' }, /Model/, 1],
  [f => { f.info.Render.input.required.ckpt_name = ['COMBO', { options: [] }] }, /model/, 1],
  [f => { delete f.saved.workflow[2].inputs.ckpt_name }, /required/, 1],
  [f => { f.sizes['slot.png'].height = 9000 }, /range/, 1],
  [f => { f.saved.workflow[3].inputs.images = ['42', 0] }, /Missing source/, 1],
  [f => { f.info.Render.output = ['LATENT'] }, /Incompatible ports/, 1],
  [f => { f.saved.workflow[3].inputs.images = ['2', 3] }, /Missing output/, 1],
  [f => { f.saved.workflow[3].inputs.images = ['2', -1] }, /Invalid link/, 1],
  [f => { f.saved.workflow[1].inputs.back = ['2', 0] }, /cycle/, 1],
  [f => { f.runtime.createClient = () => ({ objectInfo: async () => { throw new Error('mock-secret') } }) }, /connection/, undefined],
]) {
  const f = fixture()
  change(f)
  await rejected(f, body({}), match, index)
}

{
  const f = fixture()
  f.info.Render.input.required.seed = ['INT', { min: 7, max: 12 }]
  const out = await prepareRun(f.runtime, body(...Array(16).fill({})))
  assert.equal(out.ok, true, out.error)
  assert.equal(out.previews.length, 16)
  assert.ok(out.previews.every(p => Number.isInteger(p.seed) && p.seed >= 7 && p.seed <= 12))
}

{
  const f = fixture()
  f.slots.length = 0
  const out = await prepareRun(f.runtime, body({}, { image: 'folder/recent.png [output]' }))
  assert.equal(out.ok, true)
  assert.equal(out.previews[0].image, 'original.png')
  assert.deepEqual(out.issues.map(i => [i.level, i.index]), [['warning', 2]])
  assert.equal(f.queued.length, 0)
}

{
  const f = fixture()
  f.saved.workflow[2].inputs.ratio = { key: 'square', inputs: { size: 'small' } }
  f.saved.parameters.push(parameter('ratio', 'square'), parameter('size', 'small', { inputKey: 'ratio.size', options: ['small'] }))
  f.info.Render.input.required.ratio = ['COMFY_DYNAMICCOMBO_V3', { options: [
    { key: 'square', inputs: { required: { size: ['COMBO', { default: 'small', options: ['small'] }] } } },
    { key: 'wide', inputs: { required: { size: ['COMBO', { default: 'large', options: ['large', 'xl'] }] } } },
  ] }]
  const out = await prepareRun(f.runtime, body({ ratio: 'wide' }, { ratio: 'wide', size: 'xl' }))
  assert.equal(out.ok, true, out.error)
  assert.deepEqual(out.previews.map(p => p.size), ['large', 'xl'])
  await rejected(f, body({ ratio: 'wide', size: 'small' }), /option/, 1)
}

{
  const f = fixture()
  f.info.Render.input.required.prompt = ['INT,STRING']
  f.info.Render.input.required.extra = ['COMFY_AUTOGROW_V3', {}]
  f.saved.workflow[2].inputs['extra.hidden'] = 'value'
  f.info.Render.output = ['COMFY_MATCHTYPE_V3']
  f.saved.workflow[3].inputs.images = ['2', 3]
  const out = await prepareRun(f.runtime, body({ prompt: 'unchanged' }))
  assert.equal(out.ok, true, out.error)
  assert.deepEqual(out.issues.map(i => i.level), ['warning'])
  assert.match(out.issues[0].message, /Missing output/)
}

{
  const f = fixture()
  f.saved.workflow[2].inputs.media_state = '[{"name":"old.png"},{"name":"second.png"}]'
  const slot = { inputKey: 'media_state', upload: 'media', subfolder: 'refs' }
  f.saved.parameters.push(parameter('first', 'old.png', slot), parameter('second', 'second.png', slot))
  const out = await prepareRun(f.runtime, body({ first: '', second: 'recent.png' }))
  assert.equal(out.ok, true, out.error)
  assert.equal(out.previews[0].first, '')
  assert.equal(out.previews[0].second, 'recent.png')
  const items = JSON.parse(out.prepared.graphs[0][2].inputs.media_state)
  assert.deepEqual(items.map(item => item.file), ['refs/recent.png [input]'])
  f.saved.workflow[2].inputs.media_state = 'invalid'
  await rejected(f, body({}), /media list/)
}

for (const change of [
  f => { f.saved.updatedAt = 'revision-2' }, f => { f.runtime.getWorkflow = async () => undefined },
  f => { f.config.baseUrl = 'https://other.invalid' }, f => { f.config.apiKeyEnv = 'OTHER' },
  f => { f.runtime.getApiKey = async () => 'rotated' },
]) {
  const f = fixture()
  const { prepared } = await prepareRun(f.runtime, body({}, {}))
  change(f)
  const out = await submitRun(f.runtime, prepared)
  assert.equal(out.ok, false)
  assert.ok(out.results.every(r => r.status === 'skipped' && r.error))
  assert.equal(f.queued.length, 0)
}

for (const [failure, status] of [
  [new ComfyUIError('invalid prompt', 400), 'failed'], [new ComfyUIError('timeout', 408), 'unknown'],
  [new ComfyUIError('proxy', 502), 'unknown'], [new Error('network'), 'unknown'], ['', 'unknown'],
]) {
  const f = fixture()
  const { prepared } = await prepareRun(f.runtime, body({}, {}, {}))
  let attempts = 0
  f.runtime.queue = async () => {
    if (++attempts === 1) return 'accepted'
    if (typeof failure === 'string') return failure
    throw failure
  }
  const out = await submitRun(f.runtime, prepared)
  assert.equal(out.ok, false)
  assert.deepEqual(out.results.map(r => [r.index, r.status]), [[1, 'queued'], [2, status], [3, 'skipped']])
  assert.equal(out.results[0].promptId, 'accepted')
  assert.ok(out.results[1].error && out.results[2].error)
  assert.equal(attempts, 2)
}

{
  const f = fixture()
  const { prepared } = await prepareRun(f.runtime, body({}, {}, {}))
  f.runtime.queue = async () => { f.config.baseUrl = 'https://changed.invalid'; return 'first' }
  const out = await submitRun(f.runtime, prepared)
  assert.deepEqual(out.results.map(r => r.status), ['queued', 'skipped', 'skipped'])
}

console.log('PASS: Studio preflight, effective previews, version and endpoint checks, conservative queue outcomes')
