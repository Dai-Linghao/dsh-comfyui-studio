/** One preview freezes one execution plan. A lost HTTP acknowledgement must not enqueue it twice. */
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readJsonBody, sameOrigin, sendJson } from './http.js'
import { OutputError } from './output.js'
import { readPngInfo } from './png-info.js'
import { prepareRun, submitRun, type PreparedRun } from './preflight.js'
import type { ComfyUIRuntime } from './tools.js'

interface Routes {
  register(route: { kind: string; path: string; handler(req: IncomingMessage, res: ServerResponse): Promise<void> }): () => void
}
type Body = Record<string, unknown>
type Result = Awaited<ReturnType<typeof submitRun>>
const PREVIEW_TTL = 5 * 60_000
const RECEIPT_TTL = 10 * 60_000
const EXPIRED = '预检已过期或不存在，请重新预检 / Preview unavailable. Check the plan again.'
const UNCONFIRMED = '无法确认提交结果，请先查看队列，勿重复提交 / Submission unknown. Check the queue before retrying.'

/** Tickets are random capabilities scoped to a single live plugin, never put in URLs or on disk. */
export function mountStudioRoutes(web: Routes, runtime: ComfyUIRuntime): () => void {
  const plans = new Map<string, { plan: PreparedRun; expires: number }>()
  const receipts = new Map<string, { result?: Result; expires: number }>()
  let closed = false
  let preparing = 0
  const sweep = () => {
    const now = Date.now()
    for (const [id, item] of plans) if (item.expires <= now) plans.delete(id)
    for (const [id, item] of receipts) if (item.expires <= now) receipts.delete(id)
  }
  // Only schedule cleanup while a request or receipt is retained.
  let cleanup: ReturnType<typeof setTimeout> | undefined
  function scheduleCleanup() {
    if (closed || cleanup || (!plans.size && !receipts.size)) return
    cleanup = setTimeout(() => {
      cleanup = undefined
      sweep()
      scheduleCleanup()
    }, 30_000)
    cleanup.unref()
  }
  const handlers: Array<() => void> = []
  function register(action: string, fn: (body: Body) => Promise<unknown>) {
    handlers.push(web.register({
      kind: 'exact', path: `/comfyui/studio/${action}`,
      async handler(req, res) {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST required' })
        if (!sameOrigin(req) || req.headers['sec-fetch-site'] === 'cross-site') return sendJson(res, 403, { error: 'Same origin required' })
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return sendJson(res, 415, { error: 'JSON required' })
        let data: unknown
        try { data = await readJsonBody(req, action === 'preview' ? 1024 * 1024 : 16 * 1024) } catch (e) {
          return sendJson(res, e instanceof RangeError ? 413 : 400, { error: e instanceof RangeError ? 'Request too large' : 'Invalid JSON' })
        }
        if (!data || Array.isArray(data) || typeof data !== 'object') return sendJson(res, 400, { error: 'Expected an object' })
        if (closed) return sendJson(res, 503, { error: 'Plugin reloaded' })
        sweep()
        try {
          sendJson(res, 200, await fn(data as Body))
        } catch (e) {
          if (e instanceof OutputError) return sendJson(res, e.status, { error: e.message })
          sendJson(res, 502, { error: action === 'asset-info' ? '图片信息不可用 / Image data unavailable' : '无法检查工作流，请确认服务状态 / Check workflow and connection' })
        }
      },
    }))
  }
  register('asset-info', async ({ relativePath, version }) => {
    if (typeof relativePath !== 'string' || typeof version !== 'string' || !version) throw new OutputError('Invalid image reference')
    return readPngInfo(runtime.getConfig().outputDir, relativePath, version)
  })
  register('preview', async body => {
    if (preparing >= 3) return { ok: false, issues: [], previews: [], error: '请稍后再试 / Too many previews in progress' }
    preparing++
    try {
      const { prepared, ...view } = await prepareRun(runtime, body)
      if (closed || !view.ok || !prepared) return { ...view, ok: false }
      // Cap retained graphs independently of the number of callers. Old tickets fail closed.
      if (plans.size >= 6) plans.delete(plans.keys().next().value!)
      const ticket = randomUUID()
      plans.set(ticket, { plan: prepared, expires: Date.now() + PREVIEW_TTL })
      scheduleCleanup()
      return { ...view, ticket, expiresInMs: PREVIEW_TTL }
    } finally { preparing-- }
  })
  function receipt(ticket: string) {
    const row = receipts.get(ticket)
    return row?.result ?? { ok: false, results: [], pending: !!row,
      error: row ? '提交进行中，请稍后查询 / Still submitting. Check again shortly.' : UNCONFIRMED }
  }
  register('receipt', async ({ ticket }) => receipt(typeof ticket === 'string' ? ticket : ''))
  register('submit', async ({ ticket }) => {
    const key = typeof ticket === 'string' ? ticket : ''
    if (receipts.has(key)) return receipt(key)
    const frozen = plans.get(key)
    if (!frozen) return { ok: false, results: [], error: EXPIRED }
    // No await between taking the plan and installing the in-flight receipt.
    plans.delete(key)
    if (receipts.size >= 128) receipts.delete(receipts.keys().next().value!)
    const row: { result?: Result; expires: number } = { expires: Date.now() + RECEIPT_TTL }
    receipts.set(key, row)
    try { row.result = await submitRun(runtime, frozen.plan) }
    catch { row.result = { ok: false, results: [], error: UNCONFIRMED } }
    row.expires = Date.now() + RECEIPT_TTL
    return row.result
  })
  return () => {
    closed = true
    clearTimeout(cleanup)
    plans.clear(); receipts.clear()
    for (const dispose of handlers) dispose()
  }
}
