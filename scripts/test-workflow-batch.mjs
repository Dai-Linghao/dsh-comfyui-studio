import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

// HTTP is stubbed below. Keep the independent progress channel offline too.
globalThis.WebSocket = class extends EventTarget { close() {} }
delete process.env.COMFYUI_API_KEY

let passed = 0
let failed = 0
function check(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  ok   ${name}`) }
  else { failed += 1; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
}

function hostStub(jobs) {
  const tools = []
  const routes = []
  const ctx = {
    fiber: { id: 'batch-test' },
    tools: { register(def) { tools.push(def); return () => {} } },
    effect(fn) { return fn() },
    on() { return () => {} },
    get(name) {
      if (name === 'jobs') return jobs
      if (name === 'settings') return { configure: () => () => {} }
      if (name === 'skills') return { register: () => () => {} }
      if (name === 'credentials') return { resolve: async () => undefined }
      if (name === 'webServer') return { port: 3080, register(route) { routes.push(route); return () => {} }, tapIndex: () => () => {} }
      return undefined
    },
    inject() { return () => {} },
  }
  return { ctx, tools }
}

const dataDir = mkdtempSync(join(tmpdir(), 'dsh-comfyui-run-batch-'))
const workflow = (text) => ({
  6: { class_type: 'CLIPTextEncode', inputs: { text, clip: ['4', 1] } },
  9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'batch-test' } },
})
writeFileSync(join(dataDir, 'workflows.json'), JSON.stringify([
  {
    id: 'wf-a', name: 'Workflow A', description: '', workflow: workflow('default a'),
    parameters: [{ id: 'a-prompt', name: 'prompt', label: '提示词', type: 'string', nodeId: '6', inputKey: 'text', default: 'default a' }],
  },
  {
    id: 'wf-b', name: 'Workflow B', description: '', workflow: workflow('default b'),
    parameters: [{ id: 'b-prompt', name: 'prompt', label: '提示词', type: 'string', nodeId: '6', inputKey: 'text', default: 'default b' }],
  },
]))

const submitted = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (path === '/prompt' && init?.method === 'POST') {
    submitted.push(JSON.parse(init.body))
    return json({ prompt_id: `batch-${submitted.length}`, number: submitted.length })
  }
  if (path === '/history/batch-1') {
    return json({ 'batch-1': { status: { status_str: 'success', completed: true, messages: [] }, outputs: { 9: { images: [{ filename: 'batch-1.png', subfolder: '', type: 'output' }] } } } })
  }
  if (path === '/history/batch-2') {
    return json({ 'batch-2': { status: { status_str: 'error', completed: false, messages: [['execution_error', { exception_message: 'planned failure' }]] }, outputs: {} } })
  }
  return new Response('not found', { status: 404 })
}

const specs = []
const jobs = {
  readAt: () => undefined,
  start(spec) { specs.push(spec); return 'batch-job-1' },
}
const { ctx, tools } = hostStub(jobs)
try {
  await apply(ctx, { baseUrl: 'http://127.0.0.1:8188', dataDir, pollIntervalMs: 5, timeoutMs: 5_000 })
  const tool = tools.find((entry) => entry.name === 'comfyui_workflow')
  const exec = { agent: { id: 'batch-session' }, signal: new AbortController().signal }
  check('schema exposes action run_batch', tool.parameters.properties.action.enum.includes('run_batch'))
  check('schema caps one batch at 100 plans', tool.parameters.properties.plans.maxItems === 100)

  for (const [name, plans, fragment] of [
    ['empty batch', [], '1–100'],
    ['duplicate image_index', [{ image_index: 1, id: 'wf-a' }, { image_index: 1, id: 'wf-b' }], 'duplicate image_index'],
    ['unknown plan field', [{ image_index: 1, id: 'wf-a', audit: {} }], 'unsupported field'],
    ['unknown workflow parameter', [{ image_index: 1, id: 'wf-a', parameters: { promt: 'x' } }], 'has no parameter'],
  ]) {
    let error = ''
    try { await tool.execute({ action: 'run_batch', plans }, exec) }
    catch (value) { error = value instanceof Error ? value.message : String(value) }
    check(`${name} is rejected before any prompt submission`, error.includes(fragment) && submitted.length === 0, error)
  }

  const value = await tool.execute({
    action: 'run_batch', mode: 'async', result_detail: 'media_only',
    plans: [
      { image_index: 2, workflow_id: 'wf-b', parameters: { prompt: 'second prompt must not be echoed' } },
      { image_index: 1, id: 'wf-a', parameters: { prompt: 'first prompt must not be echoed' } },
    ],
  }, exec)
  check('one run_batch call queues both plans', submitted.length === 2, `submitted=${submitted.length}`)
  check('plans are queued in image_index order', submitted[0]?.prompt?.['6']?.inputs?.text === 'first prompt must not be echoed' && submitted[1]?.prompt?.['6']?.inputs?.text === 'second prompt must not be echoed')
  check('the whole batch starts exactly one host job', value.batchBackground?.jobId === 'batch-job-1' && specs.length === 1, JSON.stringify(value))
  check('receipt promises one aggregate completion notice', tool.output.render({}, value)[0]?.text.includes('One completion notice will arrive for the whole batch'))

  const progress = []
  const outcome = await specs[0].run({ updateProgress: (line) => progress.push(line) }).done
  const report = outcome.result ?? outcome.output ?? ''
  check('aggregate job completes even when one item fails', outcome.status === 'completed' && report.includes('1/2 succeeded, 1 failed'), report)
  check('aggregate report is ordered by image_index', report.indexOf('[image_index 1]') < report.indexOf('[image_index 2]'), report)
  check('successful media is ready-to-paste Markdown', /^!\[image 1\]\(\S*batch-1\.png\S*\)$/m.test(report), report)
  check('failed image_index is explicit and is not retried', report.includes('[image_index 2] FAILED') && submitted.length === 2, report)
  check('media_only does not echo prompts', !report.includes('first prompt must not be echoed') && !report.includes('second prompt must not be echoed'), report)
  check('batch publishes aggregate progress', progress.some((line) => line.includes('/2 completed')), JSON.stringify(progress))
} catch (error) {
  failed += 1
  console.log(`  FAIL unexpected exception — ${error?.stack ?? error}`)
} finally {
  globalThis.fetch = realFetch
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })
}

if (failed > 0) {
  console.log(`\n${failed} check(s) failed; ${passed} passed`)
  process.exit(1)
}
console.log(`\nall ${passed} batch workflow checks passed`)
process.exit(0)
