/** Verify the actual monitor with a controlled clock and transport. Never touch a live server. */
import { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settled } from 'node:timers/promises'
import { watchConnection } from '../src/client/connection-monitor.ts'

const requests = []
const snapshots = []
const original = globalThis.fetch
mock.timers.enable({ apis: ['setTimeout'] })
globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
  assert.equal(url, '/comfyui/test')
  assert.equal(options.method, 'POST')
  assert.equal(options.body, '{}')
  requests.push({ signal: options.signal, reject, respond: data => resolve(Response.json(data)) })
  options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
})
const tick = async ms => { mock.timers.tick(ms); await settled() }
const start = () => watchConnection(s => snapshots.push(s))
let monitor = start()
try {
  requests[0].respond({ ok: false, error: 'offline' })
  await settled()
  assert.equal(snapshots.at(-1).status, 'offline')
  await tick(4999)
  assert.equal(requests.length, 1)
  await tick(1)
  assert.equal(requests.length, 2)
  monitor.retry()
  assert.equal(snapshots.at(-1).retrying, true)
  assert.equal(requests.length, 2)
  requests[1].respond({ ok: true, version: '0.44.0' })
  await settled()
  assert.deepEqual(snapshots.at(-1), { status: 'online', version: '0.44.0' })
  await tick(30000)
  requests[2].reject(new Error('network down'))
  await settled()
  assert.equal(snapshots.at(-1).reason, 'network down')
  monitor.retry()
  monitor.retry()
  assert.equal(requests.length, 4)
  await tick(12000)
  assert.equal(requests[3].signal.aborted, true)
  assert.equal(snapshots.at(-1).retrying, false)
  monitor.retry()
  requests[4].respond({ ok: true })
  await settled()
  assert.equal(snapshots.at(-1).status, 'online')
  monitor.stop()
  await tick(60000)
  assert.equal(requests.length, 5)
  monitor = start()
  const count = snapshots.length
  monitor.stop()
  await tick(60000)
  assert.equal(requests[5].signal.aborted, true)
  assert.equal(requests.length, 6)
  assert.equal(snapshots.length, count)
  console.log('PASS: offline, auto recovery, deduplication, manual retry, timeout, cleanup, stale results')
} finally {
  monitor.stop()
  mock.timers.reset()
  globalThis.fetch = original
}
