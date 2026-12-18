/** Integration seam: actual panel HTTP handlers with a local in-memory ComfyUI fixture.
 * No listening socket, image generation, external processes, account or personal data. */
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mountStudioRoutes } from '../lib/studio-routes.js'
import { buildPlans, newExperiment, readPreview, readResults } from '../src/client/experiments.ts'

const routes = new Map()
const saved = {
  id: 'fixture', name: 'Simple recipe', updatedAt: '2026-10-23T10:00:00Z',
  workflow: { '3': { class_type: 'TestSampler', inputs: { steps: 15, cfg: 4, seed: 7 } } },
  parameters: ['steps', 'cfg', 'seed'].map(key => ({
    name: key, label: key, id: key, nodeId: '3', inputKey: key, type: 'number',
    numberKind: key === 'cfg' ? 'float' : 'int', random: key === 'seed',
    default: ({ steps: 15, cfg: 4, seed: 7 })[key],
  })),
}
const original = structuredClone(saved)
const calls = []
const runtime = {
  getConfig: () => ({ baseUrl: 'http://localhost:8188', apiKeyEnv: 'TEST_KEY', outputDir: '' }),
  getApiKey: async () => 'fixture-key', getWorkflow: async id => id === saved.id ? saved : undefined,
  createClient: () => ({ objectInfo: async () => ({ TestSampler: { input: { required: {
    steps: ['INT', { min: 1, max: 60 }], cfg: ['FLOAT', { min: 0, max: 20 }], seed: ['INT', { min: 0 }],
  } }, output: [], output_node: true } }) }),
  listMediaSizes: async () => ({}), loadSlots: async () => [],
  queue: async graph => { calls.push(graph['3'].inputs); return `accepted-${calls.length}` },
}
const dispose = mountStudioRoutes({ register({ path, handler }) {
  assert(!routes.has(path)); routes.set(path, handler); return () => routes.delete(path)
} }, runtime)
async function post(name, data, headers = {}, method = 'POST') {
  const req = Readable.from([Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))])
  req.method = method
  req.headers = { host: 'localhost:5000', origin: 'http://localhost:5000', 'content-type': 'application/json', ...headers }
  let status, body
  await routes.get(`/comfyui/studio/${name}`)(req, {
    writeHead(code, h) { status = code; assert.equal(h['cache-control'], 'no-store') },
    end(text) { body = JSON.parse(text) },
  })
  assert(!JSON.stringify(body).includes('fixture-key'))
  return { status, body }
}
const plan = { ...newExperiment(saved.parameters), matrix: true, shared: true, x: { name: 'steps', text: '8,12' }, y: { name: 'cfg', text: '1,2' } }
const draft = { id: saved.id, updatedAt: saved.updatedAt, plans: buildPlans(saved.parameters, plan, () => .25).plans }
const preview = async () => (await post('preview', draft)).body
const oldClock = Date.now
try {
  assert.equal(routes.size, 4)
  assert.equal((await post('preview', draft, { origin: 'https://other.invalid' })).status, 403)
  assert.equal((await post('preview', draft, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post('preview', draft, {}, 'GET')).status, 405)
  assert.equal((await post('asset-info', { relativePath: '../example.png', version: 'no' })).status, 400)
  assert.equal((await post('preview', '{')).status, 400)
  assert.equal((await post('preview', 'a'.repeat(1024 * 1024 + 1))).status, 413)
  const invalid = await post('preview', { ...draft, plans: [{ steps: 10 }, { steps: 99 }] })
  assert(!invalid.body.ok && !invalid.body.ticket)
  const checked = await preview()
  assert.equal(checked.ok, true, JSON.stringify(checked.issues))
  assert(!('prepared' in checked) && !('graphs' in checked))
  const { ticket, previews } = readPreview(checked, 4)
  assert(ticket && new Set(previews.map(p => p.seed)).size === 1)
  assert.equal(calls.length, 0)
  const simultaneous = await Promise.all([post('submit', { ticket, plans: [{ steps: 42 }] }), post('submit', { ticket })])
  assert.equal(calls.length, 4)
  assert.deepEqual(calls, previews)
  assert(simultaneous.some(x => x.body.ok))
  const recovered = (await post('receipt', { ticket })).body
  assert.deepEqual(readResults(recovered, 4).results.map(row => row.promptId), ['accepted-1','accepted-2','accepted-3','accepted-4'])
  assert.deepEqual((await post('submit', { ticket })).body, recovered)
  assert.deepEqual(saved, original)
  // An ambiguous transport error stops the grid. Finding the receipt cannot retry it.
  const uncertain = await preview()
  const queue = runtime.queue
  let attempts = 0
  runtime.queue = async () => { attempts++; throw new Error('dropped upstream acknowledgement') }
  const lost = (await post('submit', { ticket: uncertain.ticket })).body
  assert.deepEqual(lost.results.map(r => r.status), ['unknown', 'skipped', 'skipped', 'skipped'])
  assert.deepEqual((await post('receipt', { ticket: uncertain.ticket })).body, lost)
  assert.deepEqual((await post('submit', { ticket: uncertain.ticket })).body, lost)
  assert.equal(attempts, 1)
  runtime.queue = queue
  const stale = await preview()
  saved.updatedAt = 'other'
  assert.equal((await post('submit', { ticket: stale.ticket })).body.results[0].status, 'skipped')
  saved.updatedAt = original.updatedAt
  const expired = await preview()
  Date.now = () => oldClock() + 11 * 60_000
  assert.equal((await post('submit', { ticket: expired.ticket })).body.ok, false)
  assert.equal((await post('receipt', { ticket })).body.ok, false)
  assert.equal(calls.length, 4)
} finally {
  Date.now = oldClock
  dispose()
}
assert.equal(routes.size, 0)
console.log('PASS: preview → confirm → recover, immutable defaults, concurrent clicks, expiry, isolation and cleanup')
