/** The header toggles the floating view. Only the panel owns connection state. */
import { createElement as h } from 'react'
import { panelStore, usePanelOpen } from './panel-store.ts'

export interface ComfyUITriggerProps {
  t: (key: string, ...rest: unknown[]) => string
}

/** Original Studio mark: two graph nodes connected through a landscape. */
export function ComfyUIIcon({ size = '1em' }: { size?: number | string }): ReturnType<typeof h> {
  return h('svg', {
    viewBox: '0 0 24 24', width: size, height: size,
    fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    strokeLinecap: 'round', strokeLinejoin: 'round',
    style: { flex: 'none', lineHeight: 1 }, 'aria-hidden': true,
  },
    h('path', { d: 'M3 12V6a2 2 0 0 1 2-2h10M21 12v6a2 2 0 0 1-2 2H9' }),
    h('path', { d: 'M5.5 16.5 10 10l4 4 4.5-6.5' }),
    h('circle', { cx: 4, cy: 18, r: 2.2 }),
    h('circle', { cx: 20, cy: 6, r: 2.2 }),
  )
}

export function ComfyUITrigger({ t }: ComfyUITriggerProps): ReturnType<typeof h> {
  const open = usePanelOpen()
  return h('button', {
    type: 'button', className: 'dsc-trigger',
    title: t('panelTitle'), 'aria-label': t('panelTitle'),
    'aria-pressed': open, onClick: panelStore.toggle,
  },
    h('span', { className: 'dsc-trigger-glyph' }, h(ComfyUIIcon)),
    h('span', null, t('panelTitle')),
  )
}
