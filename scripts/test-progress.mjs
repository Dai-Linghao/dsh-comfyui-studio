/** Offline protocol/lifecycle tests. No server or wall-clock waits. */
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { ProgressTracker } from '../lib/progress.js'

const originals = { WebSocket: globalThis.WebSocket, setTimeout, clearTimeout }
const sockets = []
const retries = new Set()
let refuseNext = false
class FakeSocket extends EventTarget {
  closes = 0
  constructor(url) {
    super()
    if (refuseNext) {
      refuseNext = false
      throw new Error('offline')
    }
    this.url = url
    sockets.push(this)
  }
  close() { this.closes++ } // no guarantee that a close event follows an error
  raw(data) { this.dispatchEvent(Object.assign(new Event('message'), { data })) }
  sendEvent(type, data) { this.raw(JSON.stringify({ type, data })) }
  assertDetached() {
    for (const type of ['message', 'close', 'error']) assert.equal(getEventListeners(this, type).length, 0)
  }
}
function retry() {
  assert.equal(retries.size, 1)
  const [timer] = retries
  assert.ok(timer.delay > 0)
  retries.delete(timer)
  timer.fn()
  return sockets.at(-1)
}

const tracker = new ProgressTracker()
const url = 'ws://first.invalid/ws'
const nextUrl = 'ws://second.invalid/ws'
try {
  globalThis.WebSocket = FakeSocket
  globalThis.setTimeout = (fn, delay) => {
    const timer = { fn, delay }
    retries.add(timer)
    return timer
  }
  globalThis.clearTimeout = timer => retries.delete(timer)
  tracker.attach(url)
  tracker.attach(url)
  assert.equal(sockets.length, 1)
  const [ws] = sockets
  const a = { prompt_id: 'a', node: 3, value: 0, max: 20 }
  const b = { prompt_id: 'b', node: '9', value: 2, max: 8 }
  ws.sendEvent('progress', a)
  ws.sendEvent('progress', b)
  assert.deepEqual(tracker.get('a'), { node: 3, value: 0, max: 20 })
  assert.deepEqual(tracker.get('b'), { node: 9, value: 2, max: 8 })

  const running = { state: 'running', value: 7, max: 20 }
  ws.sendEvent('progress_state', { prompt_id: 'a', nodes: {
    1: { ...running, state: 'finished', value: 20 },
    2: { ...running, prompt_id: 'b', value: 15 },
    3: { ...running, value: 0, max: 1 },
    4: { ...running, node_id: '12:4' },
    5: { ...running, state: 'pending' },
  } })
  assert.deepEqual(tracker.get('a'), { node: null, nodeId: '12:4', value: 7, max: 20 })
  assert.deepEqual(tracker.get('b'), { node: 9, value: 2, max: 8 })
  ws.sendEvent('progress_state', { nodes: {
    8: { ...running, prompt_id: 'a', state: 'Running' },
    9: { ...running, prompt_id: 'b', node_id: 10, value: 11 },
    11: { ...running, value: 13 },
  } })
  assert.deepEqual(tracker.get('a'), { node: 8, value: 7, max: 20 })
  assert.deepEqual(tracker.get('b'), { node: 10, value: 11, max: 20 })

  ws.raw('{broken JSON')
  ws.raw(Buffer.from(JSON.stringify({ type: 'progress', data: a })))
  ws.raw('{"type":"progress","data":{"prompt_id":"a","value":1,"max":1e999}}')
  for (const bad of [{ value: -1 }, { value: 21 }, { value: '5' }, { value: null }, { max: 0 }, { max: -1 }, { max: '20' }]) {
    ws.sendEvent('progress', { ...a, ...bad })
    ws.sendEvent('progress_state', { prompt_id: 'a', nodes: { 1: { ...running, ...bad } } })
  }
  ws.sendEvent('progress', { ...a, prompt_id: ' ' })
  ws.sendEvent('progress_state', { prompt_id: 'a', nodes: { 1: null, 2: { ...running, prompt_id: 'b' } } })
  ws.sendEvent('executing', { prompt_id: 'a', node: '8' })
  ws.sendEvent('executed', { prompt_id: 'a', node: '8' })
  assert.equal(tracker.get(' '), undefined)
  assert.deepEqual(tracker.get('a'), { node: 8, value: 7, max: 20 })
  assert.deepEqual(tracker.get('b'), { node: 10, value: 11, max: 20 })

  // A finished node is not the end of its prompt; the next sampler may start.
  ws.sendEvent('progress_state', { prompt_id: 'a', nodes: { 8: { ...running, state: 'finished' } } })
  assert.equal(tracker.get('a'), undefined)
  ws.sendEvent('progress', { ...a, node: 'sub:1' })
  assert.equal(tracker.get('a').nodeId, 'sub:1')
  ws.sendEvent('progress_state', { prompt_id: 'a', nodes: {} })
  assert.equal(tracker.get('a'), undefined)
  for (const type of ['execution_success', 'execution_error', 'execution_interrupted', 'executing']) {
    ws.sendEvent('progress', a)
    assert.equal(tracker.get('a').node, 3)
    ws.sendEvent(type, { prompt_id: 'a', node: null })
    ws.sendEvent('progress', a)
    ws.sendEvent('progress_state', { prompt_id: 'a', nodes: { 8: running } })
    assert.equal(tracker.get('a'), undefined, type)
    assert.equal(tracker.get('b').value, 11)
    ws.sendEvent('execution_start', { prompt_id: 'a' })
  }
  for (let i = 0; i < 600; i++) {
    ws.sendEvent('progress', { ...a, prompt_id: `lost-${i}` })
    ws.sendEvent('progress', b)
  }
  assert.equal(tracker.get('lost-0'), undefined)
  assert.equal(tracker.get('lost-599').node, 3)
  assert.equal(tracker.get('b').value, 2)

  ws.dispatchEvent(new Event('error'))
  assert.equal(ws.closes, 1)
  ws.assertDetached()
  assert.equal(tracker.get('b'), undefined)
  ws.dispatchEvent(new Event('close'))
  tracker.attach(url)
  assert.equal(sockets.length, 1)
  const reconnected = retry()
  assert.equal(reconnected.url, url)
  reconnected.sendEvent('progress', b)
  assert.equal(tracker.get('b').value, 2)
  tracker.attach(nextUrl)
  assert.equal(reconnected.closes, 1)
  reconnected.assertDetached()
  reconnected.sendEvent('progress', b)
  reconnected.dispatchEvent(new Event('close'))
  assert.equal(tracker.get('b'), undefined)
  assert.equal(retries.size, 0)
  const next = sockets.at(-1)
  assert.equal(next.url, nextUrl)
  next.dispatchEvent(new Event('close'))
  next.assertDetached()
  refuseNext = true
  retry() // constructor failure also schedules exactly one reconnect
  const last = retry()
  assert.equal(last.url, nextUrl)
  last.sendEvent('progress', a)
  tracker.dispose()
  tracker.dispose()
  assert.equal(last.closes, 1)
  last.assertDetached()
  assert.equal(tracker.get('a'), undefined)
  tracker.attach(url)
  sockets.at(-1).dispatchEvent(new Event('close'))
  assert.equal(retries.size, 1)
  tracker.attach(nextUrl)
  assert.equal(retries.size, 0)
  assert.equal(sockets.at(-1).url, nextUrl)
  sockets.at(-1).dispatchEvent(new Event('close'))
  assert.equal(retries.size, 1)
  tracker.dispose()
  assert.equal(retries.size, 0)
} finally {
  tracker.dispose()
  Object.assign(globalThis, originals)
}
console.log('PASS: ComfyUI progress snapshots, prompt isolation, cleanup and reconnects')
