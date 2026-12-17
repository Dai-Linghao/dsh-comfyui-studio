/** One cancellable probe at a time. Only a mounted panel owns a monitor. */
import { postJson } from './api.ts'

export type Connection = { status: 'checking' } | { status: 'online'; version: string } | { status: 'offline'; reason: string; retrying: boolean }

export function watchConnection(publish: (value: Connection) => void) {
  let stopped = false
  let pending: AbortController | undefined
  let next: ReturnType<typeof setTimeout> | undefined
  let failure: string | undefined

  async function check(manual = false): Promise<void> {
    if (stopped) return
    if (manual && failure !== undefined) publish({ status: 'offline', reason: failure, retrying: true })
    if (pending) return
    clearTimeout(next)
    const controller = new AbortController()
    pending = controller
    const timeout = setTimeout(() => controller.abort(), 12_000)
    try {
      const result = await postJson('/comfyui/test', {}, controller.signal) as { ok?: boolean; version?: string; error?: string }
      if (stopped) return
      if (result.ok !== true) throw new Error(result.error ?? '')
      failure = undefined
      publish({ status: 'online', version: result.version ?? '' })
    } catch (error) {
      if (stopped) return
      failure = error instanceof Error ? error.message : String(error)
      publish({ status: 'offline', reason: failure, retrying: false })
    } finally {
      clearTimeout(timeout)
      pending = undefined
      if (!stopped) next = setTimeout(() => void check(), failure === undefined ? 30_000 : 5_000)
    }
  }
  void check()
  return {
    retry: () => void check(true),
    stop() {
      stopped = true
      clearTimeout(next)
      pending?.abort()
    },
  }
}
