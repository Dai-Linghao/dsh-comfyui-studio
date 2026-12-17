/** Panel-local feedback: no header portal, no automatic closing or job submission. */
import { createElement as h, useEffect, useRef, useState } from 'react'
import { watchConnection, type Connection } from './connection-monitor.ts'

type Translate = (key: string, ...rest: unknown[]) => string

/** The host appends the probed URL and may include arbitrary upstream body text.
 * Keep only recognized diagnostics and the origin, never credentials or URL tokens. */
export function connectionDetail(reason: string, fallback: string): string {
  const address = reason.match(/（探测地址\s+(https?:\/\/[^\r\n]+)）$/i)?.[1]
  let origin = ''
  if (address) {
    try { origin = new URL(address).origin } catch { /* omit invalid addresses */ }
  }
  const code = reason.match(/\b(?:HTTP [1-5]\d\d|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INVALID_URL|CERT_HAS_EXPIRED)\b/i)?.[0]
  const detail = code ?? (/aborted|timed? ?out/i.test(reason) ? 'Timeout / AbortError'
    : /non-JSON/i.test(reason) ? 'Invalid JSON'
      : /fetch failed|failed to fetch/i.test(reason) ? 'Fetch failed' : fallback)
  return origin ? `${detail} · ${origin}` : detail
}

export function useConnection(open: boolean) {
  const [state, setState] = useState<Connection>({ status: 'checking' })
  const [dismissed, setDismissed] = useState(false)
  const monitor = useRef<ReturnType<typeof watchConnection> | null>(null)
  useEffect(() => {
    if (!open) return
    setState({ status: 'checking' })
    setDismissed(false)
    const active = watchConnection((value) => {
      setState(value)
      if (value.status === 'online') setDismissed(false)
    })
    monitor.current = active
    return () => {
      active.stop()
      monitor.current = null
    }
  }, [open])
  return { state, dismissed, dismiss: () => setDismissed(true), retry: () => monitor.current?.retry() }
}

type Props = { t: Translate; connection: ReturnType<typeof useConnection> }

export function ConnectionBadge({ t, connection }: Props) {
  const { state, retry } = connection
  const offline = state.status === 'offline'
  const label = offline ? t('connOffline') : state.status === 'online' ? t('connOnline') : t('connChecking')
  const className = `dsc-connection dsc-connection--${state.status}`
  if (offline) return h('button', {
    type: 'button', className, onClick: retry, disabled: state.retrying,
    title: `${t('connRetry')} · ${connectionDetail(state.reason, label)}`, 'aria-label': `${label} · ${t('connRetry')}`,
  }, state.retrying ? t('connChecking') : label)
  return h('span', { className, role: 'status', title: state.status === 'online' ? `ComfyUI ${state.version}` : label }, label)
}

export function ConnectionNotice({ t, connection }: Props) {
  const { state, dismissed, dismiss, retry } = connection
  if (state.status !== 'offline' || dismissed) return null
  return h('div', { className: 'dsc-offline' },
    h('div', { className: 'dsc-offline-info' },
      h('div', { role: 'status' }, t('connHint')),
      h('details', null,
        h('summary', null, t('connDetails')),
        h('div', { className: 'dsc-meta' }, connectionDetail(state.reason, t('connOffline'))),
      ),
    ),
    h('button', { className: 'dsc-btn', type: 'button', onClick: retry, disabled: state.retrying },
      t(state.retrying ? 'connChecking' : 'connRetry')),
    h('button', { className: 'dsc-panel-close', type: 'button', onClick: dismiss, title: t('connDismiss'), 'aria-label': t('connDismiss') }, '✕'),
  )
}
