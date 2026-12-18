/** Offline fixtures: only a freshly created output directory, no user images. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { readPngInfo } from '../lib/png-info.js'
import { OutputError, outputRoot, outputVersion, safeOutputPath } from '../lib/output.js'

function chunk(type, data) {
  const bytes = Buffer.alloc(12 + data.length)
  bytes.writeUInt32BE(data.length)
  bytes.write(type, 4)
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const header = chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex'))
const image = chunk('IDAT', deflateSync(Buffer.from([0, 10, 20, 30])))
const end = chunk('IEND', Buffer.alloc(0))
const png = (...chunks) => Buffer.concat([signature, header, ...chunks, image, end])
const empty = { fields: {}, inputs: [] }
function text(type, key, data, zip = type === 'zTXt') {
  const flags = type === 'iTXt' ? [Number(zip), 0, 101, 110, 0, 0] : type === 'zTXt' ? [0] : []
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data))
  return chunk(type, Buffer.concat([Buffer.from(`${key}\0`), Buffer.from(flags), zip ? deflateSync(bytes) : bytes]))
}

const dir = await mkdtemp(join(tmpdir(), 'studio-png-info-'))
try {
  const root = await outputRoot(dir)
  const file = 'demo.PNG'
  async function save(bytes, rel = file) {
    await writeFile(join(root, rel), bytes)
    return outputVersion(root, rel, (await safeOutputPath(root, rel)).stat)
  }
  async function inspect(bytes, rel = file) {
    return readPngInfo(dir, rel, await save(bytes, rel))
  }
  const graph = {
    1: { class_type: 'KSampler', inputs: {
      negative: ['2', 0], positive: ['3', 0], model: ['5', 0], seed: 0, steps: 23, cfg: 6.5,
      sampler_name: 'euler', scheduler: 'normal', denoise: 0.8,
    } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: 'blur' } },
    3: { class_type: 'CLIPTextEncode', inputs: { text: '暮色中的湖面\n"[{}]"' } },
    4: { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 768, batch_size: 1 } },
    5: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'studio.safetensors' } },
    6: { class_type: 'CustomSampler', inputs: { enabled: false, seed: 42 } },
  }
  const expected = {
    seed: 0, steps: 23, cfg: 6.5, sampler_name: 'euler', scheduler: 'normal', denoise: 0.8,
    negative_prompt: 'blur', prompt: graph[3].inputs.text, width: 1024, height: 768, batch_size: 1,
    ckpt_name: 'studio.safetensors', enabled: false, 'seed #6.seed': 42,
  }
  const workflow = { id: 'saved-123', name: '夜景', nodes: [{ widgets_values: ['hidden'] }] }
  for (const [type, zip] of [['tEXt', false], ['zTXt', true], ['iTXt', false], ['iTXt', true]]) {
    const bytes = png(text(type, 'prompt', graph, zip), text(type, 'workflow', workflow, zip))
    const info = await inspect(bytes)
    assert.deepEqual(info.fields, expected)
    assert.equal(info.workflowId, workflow.id)
    assert.equal(info.workflowName, workflow.name)
    assert.equal(info.inputs.length, Object.keys(expected).length)
    assert.deepEqual(info.inputs.find(v => v.nodeId === '3'), {
      nodeId: '3', classType: 'CLIPTextEncode', key: 'text', value: graph[3].inputs.text,
    })
    assert.deepEqual(await readFile(join(root, file)), bytes)
    assert(!JSON.stringify(info).includes('hidden'))
  }
  const afterPixels = Buffer.concat([signature, header, image, text('tEXt', 'workflow', Buffer.from('{"name":"café"}', 'latin1')), end])
  assert.deepEqual(await inspect(afterPixels), { ...empty, workflowName: 'café' })
  const privateGraph = {
    1: { class_type: 'Sample', inputs: {
      apiKey: 'hidden', access_token: 'hidden', credentials: 'hidden', private_key: 'hidden',
      filename_prefix: 'hidden', image: 'hidden.png', media_state: '["hidden"]', width: [], cfg: { a: 'hidden' },
      prompt: 'Bearer hidden', negative: 'token=hidden', text: 'sk-123456hidden', clip_name: '../hidden',
      model_name: 'D:\\hidden', lora_name: '/home/hidden', ckpt_name: 'https://hidden', seed: 2 ** 60,
    }, _meta: { title: 'hidden' } },
    2: { class_type: 'ApiKeyInput', inputs: { text: 'hidden' } },
    3: { class_type: 'PrimitiveString', inputs: { value: 'hidden' } },
    ['__proto__']: { class_type: 'Other', inputs: { text: 'hidden' } },
  }
  assert.deepEqual(await inspect(png(text('tEXt', 'prompt', privateGraph),
    text('iTXt', 'workflow', { id: '../hidden', name: 'C:\\hidden', nodes: ['hidden'] }))), empty)

  const marker = text('tEXt', 'workflow', workflow)
  const corrupt = Buffer.from(marker)
  corrupt[corrupt.length - 1] ^= 1
  const largeCorrupt = text('tEXt', 'prompt', Buffer.alloc(400_000))
  largeCorrupt[largeCorrupt.length - 1] ^= 1
  const huge = { ...workflow, ignored: 'a'.repeat(600_000) }
  const deep = Buffer.from(`{"id":"bad","x":${'['.repeat(80)}0${']'.repeat(80)}}`)
  for (const bytes of [
    Buffer.alloc(0), Buffer.from('not png'), png(), png(corrupt), png(text('tEXt', 'comment', graph)),
    png(text('tEXt', 'prompt', Buffer.from('{bad json'))), png(text('tEXt', 'workflow', deep)),
    png(text('tEXt', 'workflow', huge)), png(text('zTXt', 'workflow', huge)), png(text('iTXt', 'workflow', huge, true)),
    png(text('tEXt', 'workflow', { ...workflow, nodes: Array(40_000).fill(0) })),
    png(chunk('iTXt', Buffer.from('workflow\0\x02\0\0\0{}'))), png(chunk('zTXt', Buffer.from('workflow\0\0broken'))),
    png(largeCorrupt, largeCorrupt, text('tEXt', 'workflow', { ...workflow, extra: 'x'.repeat(300_000) })),
    png(...Array(1100).fill(chunk('tEXt', Buffer.from('x\0y'))), marker),
    Buffer.concat([signature, header, Buffer.from('ffffffff7445587400000000', 'hex'), marker]),
    Buffer.concat([png(), marker]),
  ]) assert.deepEqual(await inspect(bytes), empty)
  const comment = text('tEXt', 'Comment', Buffer.alloc(400_000))
  assert.equal((await inspect(png(comment, comment, comment, marker))).workflowId, workflow.id)
  assert.deepEqual(await inspect(png(marker), 'other.jpg'), empty)
  assert.deepEqual(await inspect(png(text('zTXt', 'prompt', huge), marker)), {
    ...empty, workflowId: workflow.id, workflowName: workflow.name,
  })
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, n) => [n, { class_type: 'Sampler', inputs: { seed: n } }]))
  assert.equal((await inspect(png(text('tEXt', 'prompt', many)))).inputs.length, 128)

  const original = await save(png(marker))
  await save(png())
  for (const stale of [original, '']) await assert.rejects(readPngInfo(dir, file, stale), { status: 409 })
  for (const rel of ['../outside.png', 'C:\\outside.png', 'bad.png:alt', 'foo/../bar.png']) {
    await assert.rejects(readPngInfo(dir, rel, original), OutputError)
  }
  await assert.rejects(readPngInfo(dir, 'missing.png', original), err => err.status === 404 && !err.message.includes(dir))
  console.log('PASS: PNG metadata, scalar projection, privacy, resource limits, path and version guards')
} finally { await rm(dir, { recursive: true, force: true }) }
