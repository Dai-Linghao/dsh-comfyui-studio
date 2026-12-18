/** Local asset inspection. The browser receives only the PNG projection;
 * matching a saved workflow produces a draft, never a command or a run. */
import { createElement as h, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from 'react'
import { getList, postJson } from './api.ts'
import { getLang } from './i18n.ts'
import type { Graph, Scalar } from './graph-model.ts'
import type { WorkflowParameter } from './panel.tsx'

type Item = { relativePath: string; version: string; url: string }
type Values = Record<string, Scalar>
interface AssetReviewProps {
  items: Item[]
  onReuse: (id: string, values: Values) => void
  onClose: () => void
}
interface Info {
  fields: Values
  inputs: { nodeId: string; classType: string; key: string; value: Scalar }[]
  workflowId?: string
  workflowName?: string
}
interface Workflow { id: string; name: string; workflow: Graph; parameters?: WorkflowParameter[] }
interface Match { id: string; name: string; values: Values; count: number }

const zh = {
  details: '图片详情', compare: '图片对比', close: '关闭', slide: '滑杆', side: '并排',
  drag: '拖动分界线或用左右方向键对比', broken: '图片加载失败', loading: '正在读取生成信息…',
  failed: '未能读取生成信息，请刷新资产列表后重试。', empty: '未找到可显示的 PNG 生成参数。',
  parameters: '生成参数', key: '参数', value: '值', differences: '只看差异', same: '可见参数相同',
  reuse: '复用参数', choose: '选择目标工作流', fetching: '正在匹配已保存的工作流…',
  none: '没有匹配的可调参数。请检查工作流的节点编号、类型和输入绑定。',
  unavailable: '未能读取工作流列表，请重试。', sameId: '工作流 ID 相同',
  confirm: '确认回填', note: '仅回填以下匹配项，不会运行工作流或发送给模型。',
  labels: {
    workflow: '工作流', workflowId: '工作流 ID', prompt: '提示词', negative_prompt: '负面提示词',
    seed: '种子', noise_seed: '噪声种子', steps: '采样步数', cfg: 'CFG', denoise: '降噪强度', width: '宽度', height: '高度',
    sampler_name: '采样器', scheduler: '调度器', ckpt_name: '模型', batch_size: '批次大小', aspect_ratio: '宽高比',
    start_at_step: '起始步数', end_at_step: '结束步数', cfg_scale: 'CFG 强度', guidance: '引导', guidance_scale: '引导强度',
    strength: '强度', strength_model: '模型强度', strength_clip: 'CLIP 强度', scale_by: '缩放倍数', megapixels: '百万像素',
    duration: '时长', length: '长度', frames: '帧数', fps: '帧率', frame_rate: '帧率', shift: '偏移', sampler: '采样器',
    model_name: '模型名称', unet_name: 'UNet', vae_name: 'VAE', clip_name: 'CLIP', lora_name: 'LoRA',
    upscale_method: '放大方式', 'aspect_ratio.size': '尺寸', resolution: '分辨率', text_g: '提示词 G', text_l: '提示词 L',
    add_noise: '添加噪声', return_with_leftover_noise: '保留剩余噪声', enabled: '启用', tile: '分块', tiled: '分块', normalize: '归一化',
  },
}
const en: typeof zh = {
  details: 'Image details', compare: 'Compare images', close: 'Close', slide: 'Slider', side: 'Side by side',
  drag: 'Drag the divider or use the left and right arrow keys', broken: 'Image unavailable', loading: 'Reading generation details…',
  failed: 'Could not read generation details. Refresh the asset list and try again.', empty: 'No readable PNG generation parameters.',
  parameters: 'Generation parameters', key: 'Parameter', value: 'Value', differences: 'Differences only', same: 'Visible parameters match',
  reuse: 'Reuse parameters', choose: 'Choose a target workflow', fetching: 'Matching saved workflows…',
  none: 'No matching parameters. Check the node IDs, types and input bindings of your saved workflows.',
  unavailable: 'Could not load workflows. Please try again.', sameId: 'Same workflow ID',
  confirm: 'Confirm and fill', note: 'Only the matches below will be filled in. Nothing will run or be sent to the model.',
  labels: {
    workflow: 'Workflow', workflowId: 'Workflow ID', prompt: 'Prompt', negative_prompt: 'Negative prompt',
    seed: 'Seed', noise_seed: 'Noise seed', steps: 'Steps', cfg: 'CFG', denoise: 'Denoise', width: 'Width', height: 'Height',
    sampler_name: 'Sampler', scheduler: 'Scheduler', ckpt_name: 'Checkpoint', batch_size: 'Batch size', aspect_ratio: 'Aspect ratio',
    start_at_step: 'Start step', end_at_step: 'End step', cfg_scale: 'CFG scale', guidance: 'Guidance', guidance_scale: 'Guidance scale',
    strength: 'Strength', strength_model: 'Model strength', strength_clip: 'CLIP strength', scale_by: 'Scale factor', megapixels: 'Megapixels',
    duration: 'Duration', length: 'Length', frames: 'Frames', fps: 'FPS', frame_rate: 'Frame rate', shift: 'Shift', sampler: 'Sampler',
    model_name: 'Model name', unet_name: 'UNet', vae_name: 'VAE', clip_name: 'CLIP', lora_name: 'LoRA',
    upscale_method: 'Upscale method', 'aspect_ratio.size': 'Size', resolution: 'Resolution', text_g: 'Prompt G', text_l: 'Prompt L',
    add_noise: 'Add noise', return_with_leftover_noise: 'Keep residual noise', enabled: 'Enabled', tile: 'Tile', tiled: 'Tiled', normalize: 'Normalize',
  },
}
const words = () => getLang() === 'en' ? en : zh
const letter = (i: number) => i === 0 ? 'A' : 'B'
const display = (v?: Scalar) => v === undefined ? '—' : v === '' ? '""' : String(v)

function Images({ items }: { items: Item[] }) {
  const t = words()
  const pair = items.length === 2
  const [side, setSide] = useState(false)
  const [position, setPosition] = useState(50)
  const [sizes, setSizes] = useState<Record<number, string>>({})
  const swipe = pair && !side
  return h('div', { className: 'dsc-ar-images' },
    pair && h('div', { className: 'dsc-row' },
      [t.slide, t.side].map((label, i) => h('button', {
        key: label, type: 'button', className: 'dsc-btn', 'aria-pressed': side === Boolean(i), onClick: () => setSide(Boolean(i)),
      }, label)),
      swipe && h('span', { className: 'dsc-meta' }, t.drag)),
    h('div', { className: `dsc-ar-frame${side ? ' dsc-ar-side' : ''}` },
      items.map((item, i) => h('img', {
        key: i, src: item.url, alt: item.relativePath, decoding: 'async', draggable: false,
        style: swipe ? { clipPath: i === 0 ? `inset(0 ${100 - position}% 0 0)` : `inset(0 0 0 ${position}%)` } : undefined,
        onLoad: (e: SyntheticEvent<HTMLImageElement>) => {
          const { naturalWidth, naturalHeight } = e.currentTarget
          setSizes(s => ({ ...s, [i]: `${naturalWidth} × ${naturalHeight}` }))
        },
        onError: () => setSizes(s => ({ ...s, [i]: t.broken })),
      })),
      swipe && h('input', {
        type: 'range', min: 0, max: 100, value: position, className: 'dsc-ar-range', 'aria-label': t.drag,
        'aria-valuetext': `A ${position}% · B ${100 - position}%`,
        onChange: (e: ChangeEvent<HTMLInputElement>) => setPosition(e.currentTarget.valueAsNumber),
      }),
      swipe && h('span', { className: 'dsc-ar-line', 'aria-hidden': true, style: { left: `${position}%` } })),
    h('div', { className: 'dsc-ar-captions' }, items.map((item, i) => h('div', { key: i },
      pair && h('strong', null, `${letter(i)} · `), h('bdi', { title: item.relativePath }, item.relativePath),
      sizes[i] && h('div', { className: sizes[i] === t.broken ? 'dsc-err' : 'dsc-meta' }, sizes[i])))))
}

/** Image-provided names/IDs are not authority to choose a workflow, bind an
 * input, replace a link or upload a file. Match each exposed scalar exactly. */
function matching(workflows: Workflow[], info: Info): Match[] {
  const input = new Map(info.inputs.map(v => [JSON.stringify([v.nodeId, v.classType, v.key]), v.value]))
  const matches: Match[] = []
  for (const w of workflows) {
    if (!w?.id || typeof w.id !== 'string' || typeof w.name !== 'string' || !w.workflow || !Array.isArray(w.parameters)) continue
    const names = new Set<string>(), duplicates = new Set<string>()
    for (const p of w.parameters) {
      if (!p) continue
      if (names.has(p.name)) duplicates.add(p.name)
      names.add(p.name)
    }
    const values: Values = {}
    for (const p of w.parameters) {
      if (!p || p.upload || duplicates.has(p.name) || typeof p.name !== 'string' || !/^[\w.-]{1,96}$/.test(p.name)
        || /__proto__|prototype|constructor|api[_-]?key|token|secret|password|credential|auth|cookie|path|filename/i.test(p.name)) continue
      const node = w.workflow[p.nodeId]
      if (!Object.hasOwn(w.workflow, p.nodeId) || !node?.inputs || !Object.hasOwn(node.inputs, p.inputKey)) continue
      const value = input.get(JSON.stringify([p.nodeId, node.class_type, p.inputKey]))
      if (value === undefined || typeof value !== p.type || typeof node.inputs[p.inputKey] !== p.type) continue
      if (p.options?.length && (!Array.isArray(p.options) || !p.options.some(v => v === value))) continue
      if (typeof value === 'number' && (!Number.isFinite(value) || (p.numberKind === 'int' && !Number.isSafeInteger(value))
        || (p.min !== undefined && value < p.min) || (p.max !== undefined && value > p.max))) continue
      values[p.name] = value
    }
    const count = Object.keys(values).length
    if (count) matches.push({ id: w.id, name: w.name, values, count })
  }
  return matches.sort((a, b) => Number(b.id === info.workflowId) - Number(a.id === info.workflowId) || b.count - a.count)
}

function Reuse({ info, onReuse }: { info: Info; onReuse: AssetReviewProps['onReuse'] }) {
  const t = words()
  const [matches, setMatches] = useState<Match[] | null>()
  const [id, setId] = useState('')
  useEffect(() => {
    let active = true
    void getList<Workflow>('/comfyui/workflows', 'workflows').then(rows => {
      if (active) setMatches(matching(rows, info))
    }).catch(() => { if (active) setMatches(null) })
    return () => { active = false }
  }, [info])
  if (!matches?.length) return h('div', { className: matches === null ? 'dsc-err' : 'dsc-meta', role: 'status' },
    matches === undefined ? t.fetching : matches === null ? t.unavailable : t.none)
  const selected = matches.find(m => m.id === id)
  return h('div', { className: 'dsc-ar-reuse' },
    h('select', {
      className: 'dsc-input', value: id, 'aria-label': t.choose,
      onChange: (e: ChangeEvent<HTMLSelectElement>) => setId(e.currentTarget.value),
    }, h('option', { value: '' }, t.choose), matches.map(m => h('option', { key: m.id, value: m.id },
      `${m.name} · ${m.count}${m.id === info.workflowId ? ` · ${t.sameId}` : ''}`))),
    selected && h('div', null,
      h('div', { className: 'dsc-meta' }, t.note),
      h('dl', null, Object.entries(selected.values).map(([key, value]) => h('div', { key }, h('dt', null, key), h('dd', null, display(value))))),
      h('button', { type: 'button', className: 'dsc-btn', onClick: () => onReuse(selected.id, selected.values) }, `${t.confirm} (${selected.count})`)))
}

function Parameters({ infos, onReuse }: { infos: (Info | null)[]; onReuse: AssetReviewProps['onReuse'] }) {
  const t = words()
  const pair = infos.length === 2
  const [source, setSource] = useState<number | null>(null)
  const [diff, setDiff] = useState(false)
  const columns: Values[] = infos.map(info => ({
    ...(info?.workflowName && { workflow: info.workflowName }), ...(info?.workflowId && { workflowId: info.workflowId }), ...info?.fields,
  }))
  const keys = [...new Set(columns.flatMap(c => Object.keys(c)))]
  const canCompare = pair && infos.every(info => info && Object.keys(info.fields).length > 0)
  const changed = new Set(canCompare ? keys.filter(k => columns[0]![k] !== columns[1]![k]) : [])
  const labels: Record<string, string> = t.labels
  const selected = source !== null && infos[source]
  return h('div', { className: 'dsc-ar-data' },
    infos.map((info, i) => (!info || !Object.keys(info.fields).length) && h('div', {
      key: i, className: info ? 'dsc-meta' : 'dsc-err', role: 'status',
    }, pair && `${letter(i)} · `, info ? t.empty : t.failed)),
    keys.length > 0 && h('div', { className: 'dsc-row' },
      h('strong', null, t.parameters),
      canCompare && (changed.size === 0 ? h('span', { className: 'dsc-meta' }, t.same) : h('label', null,
        h('input', { type: 'checkbox', checked: diff, onChange: (e: ChangeEvent<HTMLInputElement>) => setDiff(e.currentTarget.checked) }),
        ` ${t.differences} (${changed.size})`)),
      infos.map((info, i) => info?.inputs.length ? h('button', {
        key: i, type: 'button', className: 'dsc-btn', 'aria-expanded': source === i,
        onClick: () => setSource(source === i ? null : i),
      }, pair ? `${t.reuse} · ${letter(i)}` : t.reuse) : null)),
    selected && h(Reuse, { key: source, info: selected, onReuse }),
    keys.length > 0 && h('table', { 'aria-label': t.parameters },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, t.key), columns.map((_, i) => h('th', { key: i, scope: 'col' }, pair ? letter(i) : t.value)))),
      h('tbody', null, keys.filter(k => !diff || changed.has(k)).map(key => {
        const [base, suffix] = key.split(' #')
        return h('tr', { key, className: changed.has(key) ? 'dsc-ar-changed' : undefined },
          h('th', { scope: 'row' }, labels[base!] ?? base, suffix && ` #${suffix}`),
          columns.map((row, i) => h('td', { key: i, dir: 'auto' }, display(row[key]))))
      }))))
}

function Review({ items, onReuse, onClose }: AssetReviewProps) {
  const t = words()
  const title = items.length === 2 ? t.compare : t.details
  const root = useRef<HTMLElement>(null)
  const [infos, setInfos] = useState<(Info | null)[]>()
  useEffect(() => {
    root.current?.focus({ preventScroll: true })
    root.current?.scrollIntoView({ block: 'start', inline: 'nearest' })
    const controller = new AbortController()
    void Promise.all(items.map(async ({ relativePath, version }) => {
      try {
        const info = await postJson('/comfyui/studio/asset-info', { relativePath, version }, controller.signal) as Info
        if (info?.fields && Array.isArray(info.inputs)) return info
      } catch { /* Keep the preview and the other image available. */ }
      return null
    })).then(rows => { if (!controller.signal.aborted) setInfos(rows) })
    return () => controller.abort()
  }, []) // The parent key owns this exact ordered path/version snapshot.
  return h('section', {
    className: 'dsc-ar', ref: root, tabIndex: -1, 'aria-label': title,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target instanceof HTMLSelectElement)) { e.stopPropagation(); onClose() } },
  },
  h('div', { className: 'dsc-row' }, h('strong', null, title), h('button', { className: 'dsc-btn', type: 'button', onClick: onClose }, t.close)),
  h(Images, { items }),
  infos ? h(Parameters, { infos, onReuse }) : h('div', { className: 'dsc-meta', role: 'status' }, t.loading))
}

export function AssetReview(props: AssetReviewProps) {
  if (props.items.length < 1 || props.items.length > 2) return null
  return h(Review, { ...props, key: JSON.stringify(props.items.map(i => [i.relativePath, i.version])) })
}

export const assetReviewStyles = `
.dsc-ar, .dsc-ar-images, .dsc-ar-data, .dsc-ar-reuse { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.dsc-ar {
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; padding: 10px; margin: 8px 0 14px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px;
  line-height: 1.5; overflow-wrap: anywhere; scroll-margin-top: 8px;
}
.dsc-ar > .dsc-row { justify-content: space-between; }
.dsc-ar .dsc-btn[aria-pressed=true], .dsc-ar .dsc-btn[aria-expanded=true], .dsc-ar-reuse button {
  border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}
.dsc-ar-frame {
  position: relative; display: grid; height: clamp(180px, 42vh, 440px); border-radius: 8px; overflow: hidden;
  background: var(--dsw-alias-bg-layer-2); grid-template: minmax(0,1fr) / minmax(0,1fr); direction: ltr;
}
.dsc-ar-frame img { grid-area: 1 / 1; width: 100%; height: 100%; min-width: 0; min-height: 0; object-fit: contain; }
.dsc-ar-side { grid-template-columns: repeat(2, minmax(0,1fr)); gap: 4px; }
.dsc-ar-side img:last-of-type { grid-column: 2; }
.dsc-ar-range { position: absolute; inset: 0; height: 100%; width: 100%; margin: 0; opacity: 0; cursor: ew-resize; touch-action: pan-y; }
.dsc-ar-line {
  position: absolute; top: 0; bottom: 0; width: 2px; transform: translateX(-50%); pointer-events: none;
  display: grid; place-content: center; background: var(--dsw-alias-brand-primary);
}
.dsc-ar-line::before {
  content: '↔'; font-size: 18px; line-height: 28px; width: 28px; text-align: center; border-radius: 50%;
  border: 2px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-overlay);
}
.dsc-ar-frame:focus-within { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsc-ar-captions { display: flex; gap: 8px; font-size: 12px; }
.dsc-ar-captions > div { flex: 1; min-width: 0; }
.dsc-ar-captions, .dsc-ar table, .dsc-ar dl { user-select: text; }
.dsc-ar table { border-collapse: collapse; table-layout: fixed; width: 100%; font-size: 12px; }
.dsc-ar th, .dsc-ar td { padding: 5px 6px; vertical-align: top; text-align: start; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dsc-ar th:first-child { width: 26%; color: var(--dsw-alias-label-secondary); }
.dsc-ar-changed { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent); }
.dsc-ar-changed th { border-inline-start: 2px solid var(--dsw-alias-brand-primary); }
.dsc-ar td, .dsc-ar dd { white-space: pre-wrap; }
.dsc-ar-reuse { padding: 8px; background: var(--dsw-alias-bg-layer-2); border-radius: 8px; }
.dsc-ar-reuse dl { margin: 6px 0; font-size: 12px; }
.dsc-ar-reuse dl > div { display: grid; grid-template-columns: 27% minmax(0, 1fr); gap: 8px; padding: 3px 0; }
.dsc-ar-reuse dd { margin: 0; }
`
