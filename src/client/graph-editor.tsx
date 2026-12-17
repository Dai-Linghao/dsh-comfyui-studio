/** API prompt canvas and typed inspector. No original ComfyUI web app or remote iframe required. */
import { createElement as h, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointer } from 'react'
import { postJson } from './api.ts'
import { boundParams, editInput, HEIGHT, isScalar, isWire, layoutGraph, numericValue, sourcesFor, WIDTH, type Graph, type GraphNode, type Point, type Scalar } from './graph-model.ts'
import type { NodeMeta } from './graph-model.ts'
import type { ComfyUIPanelProps, WorkflowParameter } from './panel.tsx'

type T = ComfyUIPanelProps['t']
type Props = { t: T; online: boolean; graph: Graph; params: WorkflowParameter[]; onEdit: (change: { workflow: Graph; parameters: WorkflowParameter[] }, key: string) => void }
const titleOf = (n: GraphNode) => typeof n._meta?.title === 'string' && n._meta.title.trim() ? n._meta.title : n.class_type
const clamp = (n: number) => Math.min(2, Math.max(.12, n))
const matching = (s: string, needle: string) => s.toLowerCase().includes(needle.trim().toLowerCase())
const accents = ['var(--dsw-alias-brand-primary)', 'var(--dsw-alias-state-success-primary)', 'var(--dsw-alias-state-warn-primary)']
function tone(name: string) {
  return accents[/sampl|detail|flux/i.test(name) ? 2 : /encode|decode|save/i.test(name) ? 1 : 0]
}
function summary(node: GraphNode, id: string, params: WorkflowParameter[]) {
  return Object.entries(node.inputs).filter(([, v]) => isScalar(v)).slice(0, 2).map(([key, raw]) => {
    const p = boundParams(params, id, key).at(-1)
    return `${key}  ·  ${p?.random ? '↻' : String(p?.default ?? raw).slice(0, 60)}`
  })
}

const socketY = (index: number, count: number) => 14 + (HEIGHT - 28) * (index + 1) / (count + 1)
/** Only commit a complete number, never a valid prefix of an invalid value. */
function NumberField({ t, value, label, min, max, integer, change }: {
  t: T; value: number; label: string; min?: number; max?: number; integer: boolean; change: (v: number) => void
}) {
  const [raw, setRaw] = useState<string | null>(null)
  const invalid = raw !== null && numericValue(raw, integer, min, max) === null
  return h('div', null, h('input', {
    type: 'number', className: 'dsc-input', 'aria-label': label, value: raw ?? String(value), min, max,
    step: integer ? 1 : 'any', required: true, 'aria-invalid': invalid,
    onChange: (e: { currentTarget: HTMLInputElement }) => setRaw(e.currentTarget.value),
    onKeyDown: (e: { key: string; currentTarget: HTMLInputElement }) => {
      if (e.key === 'Enter') e.currentTarget.blur()
      if (e.key === 'Escape') setRaw(null)
    },
    onBlur: () => {
      if (raw === null) return
      const n = numericValue(raw, integer, min, max)
      if (n !== null) { change(n); setRaw(null) }
    },
  }), invalid ? h('div', { className: 'dsc-err', role: 'alert' }, `${t(integer ? 'geInt' : 'geNum')} · ${min ?? '−∞'} – ${max ?? '∞'}`) : null)
}

export function GraphEditor({ t, online, graph, params, onEdit }: Props) {
  const ids = Object.keys(graph)
  const [selected, select] = useState(() => ids.find(id => graph[id]?.class_type === 'KSampler') ?? ids[0] ?? '')
  const current = Object.hasOwn(graph, selected) ? selected : ids[0]!
  const node = graph[current]!
  const [query, search] = useState('')
  const [highlight, mark] = useState<string | null>(null)
  const [inputFilter, filter] = useState('')
  const [meta, setMeta] = useState<Record<string, NodeMeta>>({})
  const [metaFailed, setMetaFailed] = useState(false)
  const [offsets, place] = useState(new Map<string, Point>())
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; id?: string; start: Point; origin: Point } | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const layout = useMemo(() => layoutGraph(graph), [graph])
  const classes = JSON.stringify([...new Set(Object.values(graph).map(n => n.class_type))])
  const pos = (id: string) => offsets.get(id) ?? layout.positions.get(id)!
  const topology = JSON.stringify(ids)
  useEffect(() => {
    if (!online) { setMeta({}); setMetaFailed(false); return }
    const controller = new AbortController()
    setMetaFailed(false)
    void postJson('/comfyui/workflows/node-metadata', { classes: JSON.parse(classes) }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setMeta((data as { nodes: Record<string, NodeMeta> }).nodes ?? {}) })
      .catch(() => { if (!controller.signal.aborted) setMetaFailed(true) })
    return () => controller.abort()
  }, [online, classes])

  function fit(reset = false) {
    const el = stage.current
    if (!el || !el.clientWidth || !el.clientHeight) return
    const pts = ids.map(id => reset ? layout.positions.get(id)! : pos(id))
    const left = Math.min(...pts.map(p => p.x)), top = Math.min(...pts.map(p => p.y))
    const w = Math.max(...pts.map(p => p.x)) - left + WIDTH, h = Math.max(...pts.map(p => p.y)) - top + HEIGHT
    const k = clamp(Math.min(1.12, (el.clientWidth - 40) / w, (el.clientHeight - 40) / h))
    setView({ x: (el.clientWidth - w * k) / 2 - left * k, y: (el.clientHeight - h * k) / 2 - top * k, k })
  }
  function focus(id: string, center = false) {
    if (!Object.hasOwn(graph, id)) return
    select(id); filter(''); mark(null)
    const el = stage.current
    if (center && el) {
      const { x, y } = pos(id)
      const k = Math.max(view.k, .85)
      setView({ x: el.clientWidth / 2 - (x + WIDTH / 2) * k, y: el.clientHeight / 2 - (y + HEIGHT / 2) * k, k })
    }
  }
  function zoom(multiplier: number, x = (stage.current?.clientWidth ?? 0) / 2, y = (stage.current?.clientHeight ?? 0) / 2) {
    setView(v => {
      const k = clamp(v.k * multiplier)
      return { x: x - (x - v.x) * k / v.k, y: y - (y - v.y) * k / v.k, k }
    })
  }
  const fitRef = useRef(fit)
  fitRef.current = fit
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    const observer = new ResizeObserver(() => fitRef.current())
    observer.observe(el)
    return () => { el.removeEventListener('wheel', wheel); observer.disconnect() }
  }, [topology])
  function start(e: ReactPointer<HTMLElement>, id?: string) {
    if (e.button !== 0 || drag.current) return
    e.stopPropagation()
    if (id) focus(id)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointer: e.pointerId, id, origin: id ? pos(id) : view, start: { x: e.clientX, y: e.clientY } }
  }
  function move(e: ReactPointer<HTMLElement>) {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const scale = d.id ? view.k : 1
    const p = { x: d.origin.x + (e.clientX - d.start.x) / scale, y: d.origin.y + (e.clientY - d.start.y) / scale }
    const id = d.id
    if (id) place(prev => new Map(prev).set(id, p))
    else setView(prev => ({ ...prev, ...p }))
  }
  const stop = () => { drag.current = null }
  const button = (label: string, text: string, action: () => void) => h('button', { type: 'button', title: label, 'aria-label': label, className: 'dsc-btn', onClick: action }, text)
  const matches = ids.filter(id => matching(`#${id} ${titleOf(graph[id]!)} ${graph[id]!.class_type} ${Object.keys(graph[id]!.inputs).join(' ')}`, query))
  const selectedMeta = meta[node.class_type]
  function field(key: string, raw: unknown) {
    const bindings = boundParams(params, current, key)
    const binding = bindings.at(-1)
    const spec = selectedMeta?.inputs?.[key]
    const path = `${current}:${key}`
    const choices = spec?.options ?? binding?.options
    const update = (v: Scalar) => onEdit(editInput(graph, params, current, key, v, spec?.options), path)
    if (isWire(raw)) {
      const available = sourcesFor(graph, meta, current, key, layout.children)
      const sourceName = (id: string, slot: number) => `#${id} · ${graph[id] ? titleOf(graph[id]!) : '?'} [${slot}]`
      const value = JSON.stringify(raw)
      const options = available.some(pair => JSON.stringify(pair) === value) ? available : [raw, ...available]
      return h('div', { key, className: 'dsc-ge-field', onPointerEnter: () => mark(key), onPointerLeave: () => mark(null), onFocus: () => mark(key), onBlur: () => mark(null) }, h('span', null, `#${raw[0]}[${raw[1]}] → #${current}.${key}`),
        h('div', { className: 'dsc-ge-source' },
          options.length > 1 && !binding ? h('select', {
            className: 'dsc-input', value, 'aria-label': key, title: t('geRewire'),
            onChange: (e: { target: { value: string } }) => {
              const next = available.find(pair => JSON.stringify(pair) === e.target.value)
              if (next) onEdit(editInput(graph, params, current, key, next), path)
            },
          }, options.map(pair => h('option', { key: JSON.stringify(pair), value: JSON.stringify(pair) }, sourceName(...pair))))
            : h('span', { title: sourceName(...raw) }, sourceName(...raw)),
          button(t('geLocate'), '↗', () => focus(raw[0], true)),
        ))
    }
    if (!isScalar(raw) || bindings.some(p => p.type !== typeof raw || p.upload === 'media') || spec?.type === 'COMFY_DYNAMICCOMBO_V3') {
      return h('div', { key, className: 'dsc-ge-field' }, key, h('span', { className: 'dsc-meta' }, t('geAdvanced')))
    }
    const value = binding?.default ?? raw
    const common = { className: 'dsc-input', 'aria-label': key }
    const selectable = choices?.length && typeof value !== 'boolean' && choices.every(v => typeof v === typeof raw) ? choices : null
    const fieldControl = selectable ? h('select', { ...common, value: String(value), onChange: (e: { target: { value: string } }) => {
      const choice = selectable.find(v => String(v) === e.target.value)
      if (choice !== undefined) update(choice)
    } }, !selectable.includes(value as string | number) ? h('option', { value: String(value) }, String(value) || '—') : null,
    selectable.map((v, i) => h('option', { key: i, value: String(v) }, String(v))))
      : typeof raw === 'boolean' ? h('input', { type: 'checkbox', 'aria-label': key, checked: /^(true|1|yes|on)$/i.test(String(value)), onChange: (e: { target: { checked: boolean } }) => update(e.target.checked) })
        : typeof raw === 'number' ? h(NumberField, { t, label: key, value: Number(value), change: update,
          integer: (spec?.number?.kind ?? binding?.numberKind) === 'int' || /^(seed|steps|width|height|batch_size|noise_seed)$/.test(key),
          min: spec?.number?.min ?? binding?.min, max: spec?.number?.max ?? binding?.max })
          : h('textarea', { ...common, rows: /text|prompt|wildcard/i.test(key) ? 4 : 1, value: String(value), onChange: (e: { target: { value: string } }) => update(e.target.value) })
    return h('div', { key: path, className: 'dsc-ge-field' },
      h('div', { className: 'dsc-ge-label' }, h('span', null, binding ? `${binding.label} · ${key}` : key),
        binding ? h('small', { title: binding.name }, t('geBound')) : null), fieldControl,
      binding?.type === 'number' && (binding.random !== undefined || /seed/i.test(key)) ? h('label', { className: 'dsc-ge-check' },
        h('input', { type: 'checkbox', checked: !!binding.random, onChange: () => onEdit({ workflow: graph, parameters: params.map(p => p === binding ? { ...p, random: !p.random } : p) }, `${path}:random`) }), t('geRandom')) : null,
    )
  }
  const fields = Object.entries(node.inputs).filter(([key]) => matching(`${key} ${boundParams(params, current, key)[0]?.label ?? ''}`, inputFilter))
  const widgets = fields.filter(([, v]) => !isWire(v)), links = fields.filter(([, v]) => isWire(v))
  return h('div', { className: 'dsc-ge' },
    h('div', { className: 'dsc-ge-left' },
      h('div', { className: 'dsc-ge-tools' },
        h('input', { type: 'search', className: 'dsc-input', placeholder: t('geSearch'), 'aria-label': t('geSearch'), value: query,
          onChange: (e: { target: { value: string } }) => search(e.target.value), onKeyDown: (e: { key: string }) => { if (e.key === 'Enter' && matches[0]) focus(matches[0], true) } }),
        h('select', { className: 'dsc-input', 'aria-label': t('geNode'), value: matches.includes(current) ? current : '', onChange: (e: { target: { value: string } }) => focus(e.target.value, true) },
          h('option', { value: '', disabled: true }, matches.length ? `${matches.length} ${t('geNode')}` : t('geNoMatches')),
          matches.map(id => h('option', { key: id, value: id }, `#${id} ${titleOf(graph[id]!)}`)))),
      h('div', { ref: stage, className: 'dsc-ge-stage', onPointerDown: (e: ReactPointer<HTMLElement>) => start(e), onPointerMove: move, onPointerUp: stop, onPointerCancel: stop, onLostPointerCapture: stop },
        h('div', { className: 'dsc-ge-world', style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` } },
          h('svg', { width: 1, height: 1, 'aria-hidden': true, style: { overflow: 'visible', position: 'absolute', pointerEvents: 'none' } },
            layout.edges.map(({ from, to, key, slot }) => {
              const a = pos(from), b = pos(to), x = a.x + WIDTH
              const outs = layout.outputs.get(from)!, ins = layout.inputs.get(to)!
              const y = a.y + socketY(outs.indexOf(slot), outs.length), endY = b.y + socketY(ins.indexOf(key), ins.length)
              const bend = Math.max(30, Math.abs(b.x - x) / 2)
              const strong = highlight === null ? current === from || current === to : current === to && highlight === key
              return h('path', { key: `${to}:${key}`, fill: 'none', stroke: tone(graph[from]!.class_type), opacity: strong ? 1 : highlight ? .12 : .38, strokeWidth: strong ? 3 : 2, vectorEffect: 'non-scaling-stroke',
                d: `M${x},${y} C${x + bend},${y} ${b.x - bend},${endY} ${b.x},${endY}` }, h('title', null, `#${from}[${slot}] → #${to}.${key}`))
            })),
          ids.map(id => {
            const n = graph[id]!, p = pos(id)
            return h('button', { key: id, type: 'button', className: 'dsc-ge-node', title: `#${id} ${titleOf(n)}`, 'aria-pressed': current === id,
              style: { left: p.x, top: p.y, width: WIDTH, height: HEIGHT, '--pin': tone(n.class_type), opacity: matches.includes(id) ? 1 : .42 },
              onPointerDown: (e: ReactPointer<HTMLElement>) => start(e, id), onClick: () => focus(id), onDoubleClick: () => focus(id, true),
              onFocus: (e: { currentTarget: HTMLElement }) => { if (e.currentTarget.matches(':focus-visible')) focus(id, true) },
            }, h('b', null, `#${id}  ${titleOf(n)}`), h('em', null, n.class_type),
            summary(n, id, params).map((s, index) => h('span', { key: index }, s)),
            layout.inputs.get(id)?.map((key, i, pins) => h('i', { key: `in${key}`, style: { top: socketY(i, pins.length), left: 0 } })),
            layout.outputs.get(id)?.map((slot, i, pins) => h('i', { key: `out${slot}`, style: { top: socketY(i, pins.length), left: '100%' } })))
          }))),
      h('div', { className: 'dsc-ge-controls' }, button(t('geOut'), '−', () => zoom(.8)),
        button(t('geFit'), `${Math.round(view.k * 100)}%`, () => fit()), button(t('geIn'), '+', () => zoom(1.25)),
        button(t('geFit'), t('geFit'), () => fit()), button(t('geReset'), t('geReset'), () => { place(new Map()); fit(true) })),
      h('div', { className: 'dsc-meta' }, t('geHelp', { n: ids.length, e: layout.edges.length }))),
    h('section', { className: 'dsc-ge-inspector', key: current },
      h('div', { className: 'dsc-ge-cap' }, h('strong', null, `#${current} · ${titleOf(node)}`),
        h('div', { className: 'dsc-meta' }, node.class_type),
        Object.keys(node.inputs).length > 7 ? h('input', { className: 'dsc-input', type: 'search', placeholder: t('geFilter'), 'aria-label': t('geFilter'), value: inputFilter, onChange: (e: { target: { value: string } }) => filter(e.target.value) }) : null),
      metaFailed ? h('div', { className: 'dsc-hint' }, t('geMetaFailed')) : null,
      !fields.length ? h('div', { className: 'dsc-meta' }, t('geNoMatches')) : null,
      widgets.map(([key, raw]) => field(key, raw)),
      links.length ? h('div', { className: 'dsc-ge-caption' }, t('geLinks')) : null,
      links.map(([key, raw]) => field(key, raw))))
}
