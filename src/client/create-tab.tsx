/** Window-local Create drafts. Nothing entered here is written back into the
 * workflow library, the load area, or browser storage. */
import { createElement as h, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { getJson, getList, postJson } from './api.ts'
import { buildPlans, newExperiment, promptRoles, readPreview, readResults, restoreValues, RUN_LIMIT, seedField, toggleMatrix,
  type Experiment, type Preview, type Values } from './experiments.ts'
import { parseGraph, type Scalar } from './graph-model.ts'
import { getLang } from './i18n.ts'
import { panelStore } from './panel-store.ts'
import type { WorkflowParameter as Param } from './panel.tsx'
import { recordMediaSize, uploadDedup } from './upload.ts'

type Handoff = { id: string; values?: Values; token: number }
interface Props {
  t: (key: string, ...rest: unknown[]) => string
  online: boolean
  request?: Handoff
  onQueue: () => void
  onResults?: (rows: { index: number; promptId?: string }[]) => void
}
interface Flow {
  id: string; name: string; updatedAt: string; description?: string; parameters?: Param[]; workflow: unknown
}

const words = {
  begin: ['从 API 工作流开始', 'Start with an API workflow'],
  empty: ['先新建、导入或提取一个工作流，再回到这里调整参数并预检。', 'Create, import or extract a workflow, then come back here to adjust and preview it.'],
  library: ['打开工作流库', 'Open workflow library'],
  missing: ['找不到之前选择的工作流，请重新选择。', 'The selected workflow is no longer available. Choose another.'],
  select: ['选择工作流', 'Select a workflow'],
  loading: ['正在读取工作流…', 'Loading workflows…'],
  refresh: ['工作流版本已变化，请刷新。', 'The workflow changed. Refresh to load its latest version.'],
  changed: ['工作流已更新，已载入新版本的默认参数。', 'This workflow changed. Its new defaults are loaded.'],
  fromLibrary: ['来自工作流库', 'From library'], fromAsset: ['从图片回填', 'From image'],
  skippedValues: ['未匹配的参数', 'Unmatched values'],
  paused: ['回填值与矩阵轴重叠，已关闭矩阵并保留轴设置。', 'Restored values overlap an axis. The matrix is off; axis settings are preserved.'],
  reset: ['重置全部', 'Reset all'], revert: ['恢复默认', 'Restore default'],
  none: ['未绑定可调参数。可按原工作流预检，或在节点编辑器中添加参数。', 'No exposed parameters. Preview the workflow as saved or add parameters in the editor.'],
  positive: ['正向提示词', 'Positive prompt'], negative: ['反向提示词', 'Negative prompt'], prompt: ['提示词', 'Prompt'],
  width: ['宽度', 'Width'], height: ['高度', 'Height'], steps: ['采样步数', 'Steps'], aspect: ['宽高比', 'Aspect ratio'],
  size: ['尺寸', 'Size'], duration: ['时长', 'Duration'], image: ['图片', 'Image'], video: ['视频', 'Video'], audio: ['音频', 'Audio'],
  seed: ['种子', 'Seed'], fixed: ['固定', 'Locked'], random: ['随机', 'Random'],
  roll: ['预检时生成', 'Set at preview'], value: ['参数值', 'Value'],
  auto: ['自动 · 加载区或默认值', 'Auto · load area or default'],
  loader: ['未指定的素材按加载区顺序取用，否则使用默认值。图片有尺寸记录时，未修改的宽高会随图调整。',
    'Unset inputs use load-area slots in order, then saved defaults. Untouched dimensions follow known image sizes.'],
  areaFailed: ['加载区暂不可用，可上传或保留默认值。', 'Load area unavailable. Upload a file or keep the default.'],
  upload: ['上传', 'Upload'], badUpload: ['没有收到文件名，请检查上传结果。', 'No filename returned. Check the upload.'],
  plan: ['运行计划', 'Run plan'], repeat: ['运行次数', 'Runs'], perCell: ['每组次数', 'Runs per combination'],
  runs: ['次运行', 'runs'], matrix: ['参数矩阵', 'Parameter matrix'], optional: ['不启用', 'Off'],
  axesHint: ['用逗号或空格分隔数值，如 10, 20, 30。Y 轴可选。', 'Separate values with commas or spaces, e.g. 10, 20, 30. Y is optional.'],
  share: ['所有组合共用同一随机种子', 'Share a random seed across combinations'],
  identical: ['重复运行使用相同参数，结果可能完全相同。', 'Repeated runs use identical settings and may yield the same result.'],
  limit: ['每次最多运行 16 次，请减少数值或次数。', 'Limit: 16 runs. Reduce axis values or repeats.'],
  axes: ['请为各轴选择不同的数值参数。', 'Select distinct numeric parameters for the axes.'],
  axisValues: ['请填写不重复、符合范围的数值', 'Enter distinct, in-range numbers'],
  number: ['请检查数值、类型和范围', 'Check the numeric value, type and range'],
  duplicate: ['工作流含重名参数，请先在工作流库修正。', 'Duplicate parameter names. Fix them in the library first.'],
  details: ['计划明细', 'Planned runs'], defaults: ['沿用工作流设置', 'Workflow settings'],
  check: ['预检', 'Preview'], recheck: ['重新预检', 'Preview again'], checking: ['正在预检…', 'Checking…'],
  explain: ['预检不会入队。确认参数后再提交。', 'Preview does not queue anything. Review before submitting.'],
  ready: ['预检通过 · 尚未提交', 'Preview ready · not submitted'], review: ['实际参数', 'Resolved parameters'],
  blocked: ['预检未通过', 'Preview blocked'], warning: ['注意', 'Warning'],
  invalid: ['预检结果不完整，请刷新后重新预检。', 'Incomplete preview. Refresh and preview again.'],
  expired: ['预检已过期，请重新预检。', 'Preview expired. Preview again.'],
  confirm: ['确认提交', 'Confirm & queue'], sending: ['正在提交…', 'Submitting…'],
  receipt: ['提交回执', 'Submission receipt'], find: ['找回回执', 'Retrieve receipt'], finding: ['正在查找回执…', 'Retrieving receipt…'],
  queued: ['已入队', 'Queued'], failed: ['失败', 'Failed'], unknown: ['状态未知', 'Unknown'], skipped: ['已跳过', 'Skipped'],
  uncertain: ['部分任务可能已入队。请先查看队列，避免重复提交。', 'Some runs may already be queued. Check the queue before trying again.'],
  queue: ['查看队列', 'View queue'], allAgain: ['再次提交会运行整个计划，包括已入队的任务。', 'Submitting again runs the entire plan, including previously queued jobs.'],
} as const
type Local = (key: keyof typeof words) => string
const presetNames = ['width', 'height', 'steps', 'aspect', 'size', 'duration', 'image', 'video', 'audio'] as const
const builtInLabels = new Map<string, keyof typeof words>(presetNames.map(key => [words[key][0], key]))
const message = (e: unknown) => e instanceof Error ? e.message : String(e)
const button = (text: string, action: () => void, disabled = false, primary = false) => h('button', {
  type: 'button', className: primary ? 'dsc-btn dsc-btn--primary' : 'dsc-btn', onClick: action, disabled,
}, text)
const note = (text: string) => h('div', { className: 'dsc-meta' }, text)
const errorNote = (text: string) => h('div', { role: 'alert', className: 'dsc-err' }, text)
const progress = (label: string) => h('div', { className: 'dsc-cr-row', role: 'status' }, label, h('progress', { 'aria-label': label }))

// The floating window and the wide page can mount separately. They must see
// the same draft and, importantly, cannot spend the same preview ticket twice.
interface Saved {
  version: string; draft: Experiment; origin?: 'fromLibrary' | 'fromAsset' | 'changed'; imported?: Values; skipped?: number; paused?: boolean
}
interface Form {
  saved: Saved; busy?: 'checking' | 'upload'; error?: string; checked?: Preview & { expires: number }
}
interface Receipt {
  name: string; count: number; ticket?: string; busy?: 'sending' | 'finding'; outcome?: ReturnType<typeof readResults>
}
interface Session { id?: string; request?: Handoff; form?: Form; receipt?: Receipt }
const drafts = new Map<string, Saved>()
const listeners = new Set<() => void>()
let session: Session = {}
let lastToken: number | undefined
const read = () => session
function subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } }
function update(patch: Partial<Session>) {
  session = { ...session, ...patch }
  for (const listener of listeners) listener()
}
function select(id: string, request?: Handoff) {
  if (session.id && session.form) drafts.set(session.id, session.form.saved)
  update({ id, request, form: undefined })
}
function bind(flow: Flow) {
  if (session.id && session.id !== flow.id) return
  if (session.form?.saved.version === flow.updatedAt) return
  const previous = session.form?.saved ?? drafts.get(flow.id)
  const request = session.request
  let saved: Saved
  if (request?.values !== undefined) {
    const prior = previous?.version === flow.updatedAt ? previous.draft : undefined
    saved = { version: flow.updatedAt, origin: 'fromAsset', ...restoreValues(flow.parameters ?? [], prior, request.values) }
  } else if (previous && previous.version === flow.updatedAt) {
    saved = request ? { ...previous, origin: 'fromLibrary' } : previous
  } else {
    saved = { version: flow.updatedAt, draft: newExperiment(flow.parameters ?? []),
      origin: previous ? 'changed' : request ? 'fromLibrary' : undefined }
  }
  drafts.delete(flow.id)
  update({ id: flow.id, request: undefined, form: { saved } })
}

/** A receipt lookup is read-only. Never retry a POST to submit on a transport
 * error; retain its ticket only for a deliberate lookup by the user. */
async function send(receipt: Receipt, onResults: Props['onResults'], form?: Form) {
  if (!receipt.ticket || session.receipt?.busy) return
  const lookup = !form
  if (lookup ? session.receipt !== receipt : session.form !== form) return
  const pending: Receipt = { ...receipt, busy: lookup ? 'finding' : 'sending' }
  update({ receipt: pending, ...(form ? { form: { saved: form.saved } } : {}) })
  let outcome: ReturnType<typeof readResults>
  try {
    const body = await postJson(lookup ? '/comfyui/studio/receipt' : '/comfyui/studio/submit', { ticket: receipt.ticket }, AbortSignal.timeout(120_000))
    outcome = readResults(body, receipt.count)
  } catch (cause) {
    outcome = readResults({ error: message(cause) }, receipt.count)
  }
  if (session.receipt !== pending) return
  update({ receipt: { name: receipt.name, count: receipt.count, outcome, ticket: outcome.incomplete ? receipt.ticket : undefined } })
  onResults?.(outcome.results)
}

function ReceiptView({ receipt, l, onQueue, onResults }: Pick<Props, 'onQueue' | 'onResults'> & { receipt: Receipt; l: Local }) {
  const { outcome, busy, count } = receipt
  const queued = outcome?.results.filter(row => row.status === 'queued').length ?? 0
  return h('section', { className: 'dsc-cr-box dsc-cr-stack', 'aria-live': 'polite' },
    h('strong', null, `${l('receipt')} · ${receipt.name}`),
    busy ? progress(l(busy)) : null,
    outcome ? h('details', { open: queued < count },
      h('summary', null, `${l('queued')} ${queued}/${count}`),
      h('div', { className: 'dsc-cr-scroll' }, outcome.results.map(row => h('div', {
        key: row.index, className: row.status === 'failed' ? 'dsc-err' : 'dsc-meta',
      }, `#${row.index} · ${l(row.status)}`, row.promptId ? ` · ${row.promptId}` : '', row.error ? ` · ${row.error}` : '')))) : null,
    outcome?.error ? errorNote(outcome.error) : null,
    outcome?.results.some(row => row.status === 'unknown') ? h('div', { className: 'dsc-cr-warn' }, l('uncertain')) : null,
    queued > 0 && queued < count ? note(l('allAgain')) : null,
    h('div', { className: 'dsc-cr-row' }, button(l('queue'), onQueue),
      receipt.ticket && outcome ? button(l('find'), () => void send(receipt, onResults), !!busy) : null))
}

export function CreateTab({ request, t, online, onQueue, onResults }: Props) {
  const language = getLang()
  const l: Local = key => words[key][language === 'zh' ? 0 : 1]
  const { id, form, receipt, request: incoming } = useSyncExternalStore(subscribe, read, read)
  const [list, setList] = useState<Flow[] | null>(null)
  const [failure, setFailure] = useState('')
  const [refresh, reload] = useState(0)
  useEffect(() => {
    if (request && request.token !== lastToken) {
      lastToken = request.token
      select(request.id, request)
    }
  }, [request])
  useEffect(() => {
    let active = true
    setList(null); setFailure('')
    // Even if the workflow itself is unchanged, a different page may have
    // changed the implicit load-area inputs while Create was unmounted.
    if (session.form?.checked || session.form?.busy === 'checking') update({ form: { saved: session.form.saved } })
    void getList<Flow>('/comfyui/workflows', 'workflows').then(flows => {
      if (active) setList(flows)
    }).catch(e => { if (active) setFailure(message(e)) })
    return () => { active = false }
  }, [refresh])
  const flow = id ? list?.find(item => item.id === id) : list?.[0]
  // Do not re-bind on every shared draft version change: another mounted
  // surface may still hold an older library snapshot until it refreshes.
  useEffect(() => { if (flow) bind(flow) }, [flow, incoming?.token])
  const refreshButton = button(t('refresh'), () => reload(n => n + 1), !!receipt?.busy)
  const library = () => panelStore.setTab('workflows')
  const lastReceipt = receipt ? h(ReceiptView, { receipt, l, onQueue, onResults }) : null
  if (failure) return h('div', { className: 'dsc-create dsc-cr-stack' }, errorNote(failure), refreshButton, lastReceipt)
  if (!list) return progress(l('loading'))
  if (!list.length) return h('div', { className: 'dsc-create dsc-cr-empty' },
    h('strong', null, l('begin')), note(l('empty')), h('div', { className: 'dsc-cr-row' }, button(l('library'), library, false, true), refreshButton), lastReceipt)
  return h('div', { className: 'dsc-create' },
    h('div', { className: 'dsc-cr-row dsc-cr-pick' },
      h('select', { 'aria-label': l('select'), className: 'dsc-input', value: flow?.id ?? '',
        onChange: (e: { target: HTMLSelectElement }) => select(e.target.value) },
      !flow ? h('option', { value: '', disabled: true }, l('select')) : null,
      list.map(item => h('option', { key: item.id, value: item.id }, item.name))),
      refreshButton,
      flow && form && form.saved.version === flow.updatedAt ? button(l('reset'), () => update({ form: { saved: {
        version: flow.updatedAt, draft: newExperiment(flow.parameters ?? []),
      } } }), !!receipt?.busy) : null),
    !flow ? errorNote(l('missing')) : null,
    flow && form && form.saved.version !== flow.updatedAt ? note(l('refresh')) : null,
    flow?.description ? h('div', { className: 'dsc-meta dsc-cr-desc', title: flow.description }, flow.description) : null,
    flow && form && form.saved.version === flow.updatedAt
      ? h(Editor, { key: `${flow.id}:${flow.updatedAt}`, flow, form, t, online, l, receipt, onQueue, onResults })
      : lastReceipt)
}

type Slot = { kind: 'image' | 'video' | 'audio'; name: string }
type Media = { slots?: (Slot | null)[]; current?: Slot; ok: boolean }
function useSlots(enabled: boolean) {
  const [slots, setSlots] = useState<(Slot | null)[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setSlots([]); setFailed(false)
    if (enabled) void getJson<Media>('/comfyui/loadarea').then(data => {
      if (!active) return
      if (!data.ok) setFailed(true)
      else setSlots(Array.isArray(data.slots) ? data.slots : data.current ? [data.current] : [])
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [enabled])
  return { slots, failed }
}

function MediaField({ p, slots, label, value, l, t, online, change, upload }: {
  p: Param; slots: (Slot | null)[]; label: string; value?: Scalar; l: Local; t: Props['t']; online: boolean
  change: (v?: Scalar) => void; upload: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const accept = p.upload === 'media' ? 'image/*,video/*' : `${p.upload}/*`
  const usable = (slot: Slot | null) => slot && !p.subfolder && (slot.kind === p.upload ||
    (p.upload === 'audio' && slot.kind === 'video') || (p.upload === 'media' && slot.kind !== 'audio'))
  const names = new Set([String(p.default), ...slots.filter(usable).map(s => s!.name), ...(p.options ?? []).map(String)])
  if (value !== undefined) names.add(String(value))
  names.delete('')
  return h('div', { className: 'dsc-cr-stack' },
    h('div', { className: 'dsc-cr-row' },
      h('select', { className: 'dsc-input', 'aria-label': label, value: String(value ?? ''),
        onChange: (e: { target: HTMLSelectElement }) => change(e.target.value || undefined) },
      h('option', { value: '' }, `${p.upload === 'media' ? t('wfParamDefault') : l('auto')}${p.default ? ` · ${p.default}` : ''}`),
      [...names].map(name => h('option', { key: name, value: name }, name))),
      h('input', { type: 'file', hidden: true, accept, ref: input, disabled: !online, onChange: (e: { target: HTMLInputElement }) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) upload(file)
      } }),
      button(l('upload'), () => input.current?.click(), !online)),
    slots.some(usable) ? h('div', { className: 'dsc-cr-row dsc-cr-slots' },
      h('span', { className: 'dsc-meta' }, t('wfLoadArea')),
      slots.map((slot, i) => !slot || !usable(slot) ? null : h('button', { key: i, type: 'button',
        'aria-label': `${t('wfLoadSlotLabel')} ${i + 1} · ${slot.name}`, title: slot.name, 'aria-pressed': value === slot.name,
        onClick: () => change(slot.name) }, slot.kind === 'image'
          ? h('img', { loading: 'lazy', alt: slot.name, src: `/comfyui/media?file=${encodeURIComponent(slot.name)}&type=input` })
          : `${t(`uploadKind_${slot.kind}`)} ${i + 1}`))) : null)
}

function PlanDetails({ rows, highlights, l, resolved }: { rows: Values[]; highlights: string[]; l: Local; resolved: boolean }) {
  const [open, setOpen] = useState(resolved)
  return h('details', { className: 'dsc-cr-details', open, onToggle: (e: { currentTarget: HTMLDetailsElement }) => setOpen(e.currentTarget.open) },
    h('summary', null, `${l(resolved ? 'review' : 'details')} · ${rows.length}`),
    open ? h('div', { className: 'dsc-cr-scroll' }, rows.map((row, i) => {
      const caption = highlights.filter(name => Object.hasOwn(row, name)).map(name => `${name} ${row[name]}`)
      return h('details', { key: i, open: rows.length === 1 },
        h('summary', null, [`#${i + 1}`, ...caption].join(' · ')),
        !Object.keys(row).length ? note(l('defaults')) : h('dl', null, Object.entries(row).map(([k, value]) =>
          h('div', { key: k }, h('dt', null, k), h('dd', null, value === '' ? '“”' : String(value))))))
    })) : null)
}

function Editor({ flow, form, l, t, online, receipt, onQueue, onResults }: Omit<Props, 'request'> & {
  flow: Flow; form: Form; l: Local; receipt?: Receipt
}) {
  const { saved, checked, busy } = form
  const { draft } = saved
  const params = flow.parameters ?? []
  const roles = useMemo(() => promptRoles(flow.parameters ?? [], parseGraph(flow.workflow)), [flow])
  const loaders = params.some(p => p.upload && p.upload !== 'media')
  const { slots, failed } = useSlots(online && params.some(p => !!p.upload && !p.subfolder))
  const numbers = params.filter(p => p.type === 'number')
  const seeds = params.filter(seedField).map(p => p.name)
  const axes = draft.matrix ? [draft.x.name, draft.y.name].filter(Boolean) : []
  const rolling = draft.random.some(name => !axes.includes(name))
  const plan = buildPlans(params, draft)
  const enabled = online && !busy && !receipt?.busy && !plan.problem
  const frozen = busy === 'upload' || !!receipt?.busy
  const ticket = checked?.ticket
  const highlights = [...new Set([...axes, ...seeds])]
  const valueOf = (p: Param) => Object.hasOwn(draft.values, p.name) ? draft.values[p.name]! : p.default
  const expire = () => { if (session.form === form) update({ form: { saved, error: l('expired') } }) }
  useEffect(() => {
    if (!checked?.ticket) return
    const timer = setTimeout(expire, Math.max(0, checked.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [form])

  // A new form object invalidates the current ticket and any outstanding
  // preview/upload response, even after an edit is immediately undone.
  function edit(patch: Partial<Experiment>) {
    if (session.form !== form || frozen) return
    update({ form: { saved: { ...saved, paused: saved.paused && !patch.matrix, draft: { ...draft, ...patch } } } })
  }
  function change(p: Param, value?: Scalar) {
    const values = { ...draft.values }
    const random = draft.random.filter(name => name !== p.name)
    if (value === undefined) {
      delete values[p.name]
      if (seedField(p) && p.random) random.push(p.name)
    } else {
      edit({ values: { ...values, [p.name]: value }, random })
      return
    }
    edit({ values, random })
  }
  async function upload(p: Param, file: File) {
    if (session.form !== form || frozen || !online) return
    const pending: Form = { saved, busy: 'upload' }
    update({ form: pending })
    try {
      const name = await uploadDedup(file, p.subfolder)
      if (!name) throw new Error(l('badUpload'))
      if (p.upload === 'image') await recordMediaSize(file, name)
      if (session.form === pending) update({ form: { saved: { ...saved, draft: {
        ...draft, values: { ...draft.values, [p.name]: name },
      } } } })
    } catch (e) {
      if (session.form === pending) update({ form: { saved, error: message(e) } })
    }
  }
  async function preview() {
    if (session.form !== form || !enabled || session.receipt?.busy) return
    const pending: Form = { saved, busy: 'checking' }
    const expires = Date.now() + 300_000
    update({ form: pending })
    try {
      const { plans, problem, field } = buildPlans(params, draft, Math.random)
      if (problem) throw new Error([l(problem), field].filter(Boolean).join(' · '))
      const raw = await postJson('/comfyui/studio/preview', { id: flow.id, updatedAt: flow.updatedAt, plans }, AbortSignal.timeout(90_000))
      const result = readPreview(raw, plans.length)
      if (!result) throw new Error(l('invalid'))
      if (session.form === pending) update({ form: { saved, checked: { ...result, expires } } })
    } catch (e) {
      if (session.form === pending) update({ form: { saved, error: message(e) } })
    }
  }
  function confirm() {
    if (session.form !== form || !ticket || !checked || !enabled) return
    if (Date.now() >= checked.expires) { expire(); return }
    void send({ name: flow.name, count: checked.previews.length, ticket }, onResults, form)
  }

  function field(p: Param) {
    const role = roles.get(p.name)
    const custom = p.label && !['提示词', '文本', '随机种子'].includes(p.label) && p.label !== p.name
    const builtIn = builtInLabels.get(p.label)
    const label = role ? l(role) : seedField(p) && !custom ? l('seed') : builtIn ? l(builtIn) : p.label || p.name
    const caption = role && custom ? p.label : p.name
    const aria = `${label} · ${p.name}`
    const active = Object.hasOwn(draft.values, p.name)
    const value = valueOf(p)
    const random = draft.random.includes(p.name)
    const axis = axes.indexOf(p.name)
    const imported = active && !random && axis < 0 && saved.imported && Object.hasOwn(saved.imported, p.name) && saved.imported[p.name] === value
    const input = { className: 'dsc-input', 'aria-label': aria, value: String(value),
      onChange: (e: { target: { value: string } }) => change(p, e.target.value) }
    let control: ReactNode
    if (axis >= 0) {
      control = h('div', { className: 'dsc-cr-axis' }, axis === 0 ? `X · ${draft.x.text}` : `Y · ${draft.y.text}`)
    } else if (p.upload) {
      control = h(MediaField, { p, slots, label: aria, value: active ? value : undefined, l, t, online,
        change: v => change(p, v), upload: file => void upload(p, file) })
    } else if (p.type === 'boolean') {
      control = h('input', { type: 'checkbox', 'aria-label': aria, checked: /^(true|1|yes|on)$/i.test(String(value).trim()),
        onChange: (e: { target: HTMLInputElement }) => change(p, e.target.checked) })
    } else if (random) {
      control = h('input', { ...input, disabled: true, value: String(checked?.previews[0]?.[p.name] ?? ''), placeholder: l('roll') })
    } else if (p.options?.length) {
      const options = [...new Set([String(value), ...p.options.map(String)])]
      control = h('select', input, options.map(option => h('option', { key: option, value: option }, option || '“”')))
    } else if (p.type === 'number') {
      control = h('input', { ...input, type: 'number', step: p.step ?? (p.numberKind === 'int' ? 1 : 'any'), min: p.min, max: p.max,
        title: [p.numberKind, `${p.min ?? '−∞'} – ${p.max ?? '∞'}`].filter(Boolean).join(' · '),
        'aria-invalid': plan.field === p.name && plan.problem === 'number' })
    } else {
      control = h('textarea', { ...input, rows: role === 'negative' ? 2 : role ? 4 : 1 })
    }
    const wide = role || p.upload || seedField(p) || (p.type === 'string' && !p.options?.length)
    return h('div', { className: `dsc-cr-field${wide ? ' dsc-cr-span' : ''}`, key: p.id },
      h('div', { className: 'dsc-cr-row dsc-cr-label' },
        h('span', { title: `#${p.nodeId} · ${p.inputKey}` }, label),
        caption !== label ? h('small', null, caption) : null,
        imported ? h('small', { className: 'dsc-cr-pill' }, l('fromAsset')) : null,
        axis < 0 && (active || (seedField(p) && random !== !!p.random)) ? h('button', {
          type: 'button', className: 'dsc-cr-revert', title: l('revert'), 'aria-label': `${l('revert')} · ${aria}`,
          onClick: () => change(p),
        }, '↺') : null),
      axis < 0 && seedField(p) ? h('div', { className: 'dsc-cr-row dsc-cr-seed' }, control,
        h('select', { className: 'dsc-input', value: random ? 'random' : 'fixed', 'aria-label': `${aria} · ${t('cardMode')}`,
          onChange: (e: { target: HTMLSelectElement }) => {
            if (e.target.value === 'fixed') change(p, checked?.previews[0]?.[p.name] ?? value)
            else edit({ random: [...draft.random, p.name] })
          } }, h('option', { value: 'random' }, l('random')), h('option', { value: 'fixed' }, l('fixed')))) : control,
      p.description ? note(p.description) : null,
      plan.field === p.name && plan.problem === 'number' ? errorNote(`${l('number')} · ${p.numberKind ?? ''} ${p.min ?? '−∞'} – ${p.max ?? '∞'}`) : null)
  }

  function axis(key: 'x' | 'y') {
    const a = draft[key], other = key === 'x' ? draft.y : draft.x
    return h('div', { className: 'dsc-cr-stack' },
      h('div', { className: 'dsc-cr-row' }, h('strong', null, key.toUpperCase()),
        h('select', { className: 'dsc-input', value: a.name, 'aria-label': key.toUpperCase(),
          onChange: (e: { target: HTMLSelectElement }) => {
            const name = e.target.value, p = numbers.find(n => n.name === name)
            edit({ [key]: { name, text: p ? String(valueOf(p)) : '' } })
          } }, key === 'y' ? h('option', { value: '' }, l('optional')) : null,
        numbers.map(n => h('option', { key: n.id, value: n.name, disabled: n.name === other.name }, n.name)))),
      a.name ? h('input', { className: 'dsc-input', value: a.text, 'aria-label': `${a.name} · ${l('value')}`,
        'aria-invalid': plan.field === a.name && plan.problem === 'axisValues',
        onChange: (e: { target: HTMLInputElement }) => edit({ [key]: { ...a, text: e.target.value } }) }) : null)
  }

  const origin = saved.origin
  const count = plan.count || '–'
  const rank = (p: Param) => {
    const role = roles.get(p.name)
    return role ? { positive: 0, prompt: 1, negative: 2 }[role] : p.upload ? 3 : 4
  }
  const ordered = [...params].sort((a, b) => rank(a) - rank(b))
  return h('div', { className: 'dsc-cr-layout' },
    h('fieldset', { className: 'dsc-cr-stack', disabled: frozen },
      origin ? h('div', { className: 'dsc-cr-row', role: 'status' },
        h('span', { className: 'dsc-cr-pill' }, l(origin), origin === 'fromAsset' ? ` · ${Object.keys(saved.imported ?? {}).length}` : ''),
        saved.skipped ? note(`${l('skippedValues')} · ${saved.skipped}`) : null) : null,
      saved.paused ? h('div', { className: 'dsc-cr-warn', role: 'status' }, l('paused')) : null,
      !params.length ? note(l('none')) : h('div', { className: 'dsc-cr-grid' }, ordered.map(field)),
      loaders ? note(l('loader')) : null, failed ? note(l('areaFailed')) : null),
    h('aside', { className: 'dsc-cr-stack' },
      h('section', { className: 'dsc-cr-box dsc-cr-stack' },
        h('div', { className: 'dsc-cr-row dsc-cr-head' }, h('strong', null, l('plan')),
          h('span', { className: 'dsc-cr-pill', 'aria-live': 'polite' }, `${count} / ${RUN_LIMIT} ${l('runs')}`)),
        h('fieldset', { className: 'dsc-cr-stack', disabled: frozen },
          h('div', { className: 'dsc-cr-row dsc-cr-head' },
            h('label', { className: 'dsc-cr-row' }, l(draft.matrix ? 'perCell' : 'repeat'),
              h('select', { className: 'dsc-input', value: draft.repeat,
                onChange: (e: { target: HTMLSelectElement }) => edit({ repeat: Number(e.target.value) }) },
              Array.from({ length: RUN_LIMIT }, (_, i) => h('option', { key: i, value: i + 1 }, i + 1)))),
            numbers.length ? h('label', { className: 'dsc-cr-check' }, h('input', {
              type: 'checkbox', checked: draft.matrix,
              onChange: () => edit(toggleMatrix(params, draft)),
            }), l('matrix')) : null),
          draft.matrix ? h('div', { className: 'dsc-cr-stack' },
            note(l('axesHint')), h('div', { className: 'dsc-cr-axes' }, axis('x'), numbers.length > 1 ? axis('y') : null),
            rolling ? h('label', { className: 'dsc-cr-check' }, h('input', { type: 'checkbox', checked: draft.shared,
              onChange: () => edit({ shared: !draft.shared }) }), l('share')) : null) : null),
        draft.repeat > 1 && (!rolling || draft.shared) ? h('div', { className: 'dsc-cr-warn' }, l('identical')) : null,
        plan.problem ? errorNote([l(plan.problem), plan.field].filter(Boolean).join(' · '))
          : h(PlanDetails, { key: ticket ? 'resolved' : 'draft', l, highlights, rows: checked?.previews.length ? checked.previews : plan.plans, resolved: !!ticket }),
        busy ? progress(busy === 'checking' ? l('checking') : t('wfParamsUploading')) : null,
        form.error ? errorNote(form.error) : null,
        checked ? h('div', { role: 'status' },
          h('strong', { className: ticket ? 'dsc-ok' : 'dsc-err' }, l(ticket ? 'ready' : 'blocked')),
          checked.error && !checked.issues.some(issue => issue.message === checked.error) ? errorNote(checked.error) : null,
          checked.issues.length ? h('div', { className: 'dsc-cr-scroll' }, checked.issues.map((issue, i) => h('div', {
            className: issue.level === 'error' ? 'dsc-err' : 'dsc-cr-warn', key: i,
          }, `${issue.index ? `#${issue.index} · ` : ''}${issue.level === 'error' ? t('error') : l('warning')} · ${issue.message}`))) : null)
          : !busy && !receipt?.busy ? note(online ? l('explain') : t('connHint')) : null,
        h('div', { className: 'dsc-cr-actions' },
          button(checked || receipt ? l('recheck') : l('check'), () => void preview(), !enabled, !ticket),
          button(`${l('confirm')} · ${count}`, confirm, !ticket || !enabled, !!ticket))),
      receipt ? h(ReceiptView, { receipt, l, onQueue, onResults }) : null))
}

export const createStyles = `
.dsc-create { container: dsc-create / inline-size; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.dsc-create * { box-sizing: border-box; min-width: 0; }
.dsc-create fieldset { padding: 0; margin: 0; border: 0; }
.dsc-create :is(input,select,textarea,button,progress) { accent-color: var(--dsw-alias-brand-primary); }
.dsc-create .dsc-input { line-height: 1.5; font-family: inherit; border-radius: 7px; }
.dsc-create .dsc-input:focus-visible, .dsc-create button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsc-create .dsc-input[aria-invalid=true] { border-color: var(--dsw-alias-state-error-primary); }
.dsc-create .dsc-btn { padding: 6px 10px; border-radius: 7px; }
.dsc-create .dsc-btn:not(:disabled):hover { border-color: var(--dsw-alias-brand-primary); }
.dsc-create .dsc-btn--primary { font-weight: 600; }
.dsc-create textarea { resize: vertical; min-height: 36px; display: block; }
.dsc-create summary { cursor: pointer; padding: 2px 0; font-size: 12px; }
.dsc-create summary:hover { color: var(--dsw-alias-brand-primary); }
.dsc-cr-empty { display: flex; flex-direction: column; gap: 12px; align-items: center; text-align: center; padding: 48px 14px; }
.dsc-cr-empty strong { font-size: 16px; }
.dsc-cr-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.dsc-cr-row > .dsc-input { flex: 1 1 90px; }
.dsc-cr-pick > select { font-weight: 600; }
.dsc-cr-desc { margin-top: 6px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.dsc-cr-stack { display: flex; flex-direction: column; gap: 9px; }
.dsc-cr-layout { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 16px; margin-top: 14px; }
.dsc-cr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(142px, 100%), 1fr)); gap: 12px 10px; align-items: start; }
.dsc-cr-span { grid-column: 1 / -1; }
.dsc-cr-field .dsc-meta { margin-top: 2px; }
.dsc-cr-label { gap: 3px 6px; min-height: 21px; margin-bottom: 4px; font-weight: 550; }
.dsc-cr-label small { font-weight: 400; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsc-cr-revert { margin-inline-start: auto; padding: 0 4px; line-height: 20px; font-size: 15px; border: 0; background: none; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dsc-cr-revert:hover { color: var(--dsw-alias-brand-primary); }
.dsc-cr-seed > select.dsc-input { flex: none; width: auto; }
.dsc-cr-axis { background: var(--dsw-alias-bg-layer-2); border-radius: 6px; padding: 7px 9px; font-variant-numeric: tabular-nums; }
.dsc-cr-slots button { padding: 2px; border-radius: 7px; background: transparent; color: inherit; border: 1px solid var(--dsw-alias-border-l1); cursor: pointer; }
.dsc-cr-slots button[aria-pressed=true], .dsc-cr-slots button:hover { border-color: var(--dsw-alias-brand-primary); }
.dsc-cr-slots img { height: 42px; width: 42px; object-fit: cover; display: block; border-radius: 5px; }
.dsc-cr-box { border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); padding: 12px; }
.dsc-cr-head { justify-content: space-between; }
.dsc-cr-head label, .dsc-cr-check { cursor: pointer; font-size: 12px; }
.dsc-cr-head label .dsc-input { width: auto; flex: none; padding: 4px 6px; }
.dsc-cr-check { display: flex; align-items: center; gap: 5px; }
.dsc-cr-check input { margin: 0; flex: none; }
.dsc-cr-axes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(126px, 100%), 1fr)); gap: 8px; }
.dsc-cr-pill { font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; padding: 2px 8px; border-radius: 99px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.dsc-cr-warn { color: var(--dsw-alias-label-primary); font-size: 12px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 11%, transparent); padding: 6px 8px; border-radius: 6px; }
.dsc-cr-details { border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 7px; font-variant-numeric: tabular-nums; }
.dsc-cr-scroll { overflow-y: auto; max-height: min(280px, 30vh); user-select: text; display: grid; gap: 5px; }
.dsc-cr-scroll details { padding: 3px 6px; background: var(--dsw-alias-bg-layer-2); border-radius: 6px; }
.dsc-cr-scroll dl { margin: 4px 0; font-size: 12px; }
.dsc-cr-scroll dl > div { display: grid; grid-template-columns: minmax(60px, 30%) 1fr; gap: 6px; }
.dsc-cr-scroll dt { color: var(--dsw-alias-label-secondary); }
.dsc-cr-scroll dd { margin: 0; white-space: pre-wrap; }
.dsc-cr-actions { display: grid; grid-template-columns: 1fr 1.4fr; gap: 6px; }
.dsc-cr-actions .dsc-btn { padding: 8px 5px; }
.dsc-cr-row progress { height: 6px; flex: 1; }
@container dsc-create (min-width: 705px) {
  .dsc-cr-layout { grid-template-columns: minmax(0, 1fr) clamp(310px, 34cqw, 390px); gap: 22px; }
  .dsc-cr-layout > aside { position: sticky; top: 0; }
  .dsc-cr-box { padding: 15px; }
  .dsc-cr-stack { gap: 12px; }
}
`
