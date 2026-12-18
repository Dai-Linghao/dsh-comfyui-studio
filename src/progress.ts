/**
 * ComfyUI's optional WebSocket feed. Only report measured steps for prompts
 * identified by the server; the queue/history APIs remain authoritative.
 */

export interface RunProgress {
  value: number
  max: number
  node: number | null
  /** Opaque IDs (e.g. subgraph paths) cannot use the legacy numeric field. */
  nodeId?: string
}

// A disconnect or an older server can lose a terminal event. Bound both the
// active cache and the IDs used to reject late steps after completion.
const MAX_PROMPTS = 500

export class ProgressTracker {
  private readonly progress = new Map<string, RunProgress>()
  private readonly ended = new Set<string>()
  private url: string | null = null
  private connection: { socket: WebSocket; controller: AbortController } | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null

  /** Current progress for one prompt, if the server reported any. */
  get(promptId: string): RunProgress | undefined {
    return this.progress.get(promptId)
  }

  /** Start listening on the server's /ws endpoint. Idempotent per url. */
  attach(wsUrl: string): void {
    if (this.url === wsUrl) return
    this.dispose()
    this.url = wsUrl
    this.connect()
  }

  private connect(): void {
    if (this.url === null || this.connection !== null) return
    let socket: WebSocket
    try {
      socket = new WebSocket(this.url)
    } catch {
      this.scheduleRetry()
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    this.connection = { socket, controller }
    socket.addEventListener('message', (event) => {
      if (!signal.aborted) this.onMessage(event.data)
    }, { signal })
    const dropped = (event: Event) => {
      if (signal.aborted) return
      this.disconnect(event.type === 'error')
      this.scheduleRetry()
    }
    socket.addEventListener('close', dropped, { signal })
    socket.addEventListener('error', dropped, { signal })
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') return // binary previews
    let message: unknown
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    if (!isObject(message) || !isObject(message.data)) return
    const payload = message.data
    if (message.type === 'progress_state') {
      for (const [id, current] of snapshot(payload)) {
        if (current === null) this.progress.delete(id)
        else this.record(id, current)
      }
      return
    }
    const id = payload.prompt_id
    if (!isPromptId(id)) return
    switch (message.type) {
      case 'progress': {
        const current = step(payload, payload.node ?? payload.node_id)
        if (current) this.record(id, current)
        break
      }
      case 'execution_start':
        this.progress.delete(id)
        this.ended.delete(id)
        break
      case 'execution_success':
      case 'execution_error':
      case 'execution_interrupted':
      case 'executing':
        // Only executing(node=null) ends a prompt, not a node switch.
        if (message.type === 'executing' && payload.node !== null) break
        this.progress.delete(id)
        this.ended.add(id)
        bound(this.ended)
        break
    }
  }

  private record(id: string, current: RunProgress): void {
    if (this.ended.has(id)) return
    this.progress.delete(id) // keep recently updated prompts on eviction
    this.progress.set(id, current)
    bound(this.progress)
  }

  private scheduleRetry(): void {
    if (this.url === null || this.retryTimer !== null) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.connect()
    }, 3_000)
  }

  private disconnect(close: boolean): void {
    this.progress.clear()
    this.ended.clear()
    if (this.connection === null) return
    const { socket, controller } = this.connection
    this.connection = null
    controller.abort() // detach before close, which may itself dispatch events
    if (close) {
      try {
        socket.close()
      } catch {
        // already closed
      }
    }
  }

  dispose(): void {
    this.url = null
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.disconnect(true)
  }
}

function bound(cache: Set<string> | Map<string, RunProgress>): void {
  if (cache.size <= MAX_PROMPTS) return
  const oldest = cache.keys().next().value
  if (oldest !== undefined) cache.delete(oldest)
}

function isPromptId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function step(data: Record<string, unknown>, node: unknown): RunProgress | undefined {
  const { value, max } = data
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0
    || typeof max !== 'number' || !Number.isFinite(max) || max <= 0 || value > max) return
  if (typeof node === 'string' && node.trim() !== '') {
    // Never parse a subgraph path like "12:3" as node 12 or round a large ID.
    if (!/^\d+$/.test(node) || !Number.isSafeInteger(Number(node))) return { value, max, node: null, nodeId: node }
    return { value, max, node: Number(node) }
  }
  return { value, max, node: typeof node === 'number' && Number.isSafeInteger(node) ? node : null }
}

const INACTIVE_STATES = new Set(['finished', 'pending', 'error', 'failed', 'interrupted', 'cancelled'])

/** null means a valid snapshot has no running node; malformed rows are ignored. */
function snapshot(data: Record<string, unknown>): Map<string, RunProgress | null> {
  const result = new Map<string, RunProgress | null>()
  const { nodes, prompt_id: owner } = data
  if (!isObject(nodes) || (owner !== undefined && !isPromptId(owner))) return result
  const rows = Object.entries(nodes)
  if (!rows.length && isPromptId(owner)) result.set(owner, null)
  for (const [key, row] of rows) {
    if (!isObject(row) || typeof row.state !== 'string') continue
    const id: unknown = row.prompt_id === undefined ? owner : row.prompt_id
    if (!isPromptId(id) || (owner !== undefined && owner !== id)) continue
    const state = row.state.toLowerCase()
    if (state !== 'running') {
      if (!result.has(id) && INACTIVE_STATES.has(state)) result.set(id, null)
      continue
    }
    const current = step(row, row.node_id ?? row.node ?? key)
    const previous = result.get(id)
    // Parallel nodes may include a 0/1 placeholder alongside sampler steps.
    if (current && (!previous || (previous.max <= 1 && current.max > 1))) result.set(id, current)
  }
  return result
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
