/** Resolve a Studio run once, then queue exactly the graphs the user previewed. */
import { createHash } from 'node:crypto'
import { ComfyUIError } from './comfyui.js'
import { flattenDynamicCombos } from './convert.js'
import {
  applyWorkflowParameters, comboChildInfo, inputOptions, numberSpecOf, uploadKindOf,
  type Workflow, type WorkflowParameter,
} from './params.js'
import { validateWorkflow } from './store.js'
import type { ComfyUIRuntime } from './tools.js'

type Values = Record<string, string | number | boolean>
type Issue = { level: 'error' | 'warning'; message: string; index?: number }
type Report = (level: Issue['level'], message: string) => void
type ObjectInfo = Record<string, {
  input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> }
  output?: unknown
}>

/** Host-only snapshot. The route retains it under a short-lived, single-use ticket. */
export type PreparedRun = {
  id: string
  name: string
  updatedAt: string
  service: string
  graphs: Workflow[]
}

type Preparation = { ok: boolean; issues: Issue[]; previews: Values[]; prepared?: PreparedRun; error?: string }
type Submission = { index: number; status: 'queued' | 'failed' | 'unknown' | 'skipped'; promptId?: string; error?: string }

const MAX_GRAPH_BYTES = 8 * 1024 * 1024
const TOO_LARGE = '工作流过大，请减少组数 / Workflow too large. Use fewer plans.'
const STALE = '工作流已删除或更改，请刷新后重新预检 / Workflow deleted or changed. Refresh and check again.'
const SERVICE_CHANGED = 'ComfyUI 服务或凭据已更改，请重新预检 / ComfyUI endpoint or credentials changed. Check again.'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function failure(error: string): Preparation {
  return { ok: false, error, issues: [{ level: 'error', message: error }], previews: [] }
}

// The runtime's config object changes in place. Snapshot the connection fields,
// including a credential rotation at the same URL, without retaining the key.
function serviceId(runtime: ComfyUIRuntime, key: string | undefined): string {
  const { baseUrl, apiKeyEnv } = runtime.getConfig()
  return createHash('sha256').update(JSON.stringify([baseUrl, apiKeyEnv, key])).digest('hex')
}

const binding = (nodeId: string, key: string) => JSON.stringify([nodeId, key])
const modelKey = /(?:^|_)(?:ckpt|checkpoint|model|unet|vae|lora|clip|control_net|diffusion_model)(?:_name|_file|_path)?\d*$/i
const coreSockets = new Set(['IMAGE', 'MASK', 'MODEL', 'CLIP', 'VAE', 'LATENT', 'CONDITIONING', 'AUDIO', 'VIDEO'])

function mediaList(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const items: unknown = JSON.parse(value)
    return Array.isArray(items) && items.every(record)
  } catch {
    return false
  }
}

/** Check the resulting literal, not just the override: defaults, linked combo
 * children and load-area dimensions may also have changed since the last run. */
function checkLiteral(
  info: ObjectInfo, node: Workflow[string], key: string, label: string,
  param: WorkflowParameter | undefined, report: Report,
): void {
  const { class_type: type, inputs } = node
  const value = inputs[key]
  const fields = info[type]?.input
  const spec = fields?.required?.[key] ?? fields?.optional?.[key]
  const kind = Array.isArray(spec) ? spec[0] : undefined
  const model = modelKey.test(key)
  const image = (type === 'LoadImage' || type === 'LoadImageMask') && key === 'image'
  const media = !model && (param?.upload ?? uploadKindOf(info, type, key) ?? (image ? 'image' : undefined))
  if (value == null && fields?.required && Object.hasOwn(fields.required, key)) {
    report('error', `${label} 缺少必填输入 / Missing required input`)
    return
  }
  if (Array.isArray(spec) && coreSockets.has(kind) && !spec[1]?.widget && !media) {
    report('error', `${label} 需要连线 / Expected a ${kind} connection`)
    return
  }
  const number = numberSpecOf(info, type, key)
  // `numberSpecOf` describes the numeric branch of a union, not other legal
  // literals such as a STRING on an INT,STRING input.
  const numericOnly = number && typeof kind === 'string' && kind.split(',').every(part => /^(INT|FLOAT)(:|$)/i.test(part.trim()))
  const expected = numericOnly ? 'number' : kind === 'BOOLEAN' ? 'boolean' : kind === 'STRING' ? 'string' : param?.type
  if (expected && typeof value !== expected) {
    report('error', `${label} 类型不符 / Expected ${expected}`)
    return
  }
  if (typeof value === 'number') {
    const min = number?.min ?? param?.min
    const max = number?.max ?? param?.max
    if (!Number.isFinite(value) || ((number?.kind ?? param?.numberKind) === 'int' && !Number.isSafeInteger(value))) {
      report('error', `${label} 不是有效数值 / Invalid number`)
    } else if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
      report('error', `${label} 超出范围 / Out of range [${min ?? '−∞'}, ${max ?? '∞'}]`)
    }
  }

  if (media === 'media') return // the JSON list is not a filename
  const live = inputOptions(info, type, key)
  if (media) {
    if (typeof value !== 'string' || !value.trim()) {
      if (!fields?.optional || !Object.hasOwn(fields.optional, key)) report('error', `${label} 缺少素材 / Missing ${media} input`)
    } else if (!live?.includes(value)) {
      // Subfolders, recent uploads and [output] references need not be listed.
      report('warning', `${label} 未能确认素材存在 / Cannot verify ${media}: ${value.slice(0, 160)}`)
    }
    return
  }

  // A nested DynamicCombo's saved list belongs to the old parent selection.
  // Never reject a child against that list when the parent was changed.
  const dot = key.lastIndexOf('.')
  const dynamic = typeof kind === 'string' && kind.startsWith('COMFY_')
  let options = live ?? (dynamic || model ? undefined : param?.options)
  if (!live && dot > 0) {
    const parent = key.slice(0, dot)
    const parentValue = inputs[parent]
    const child = typeof parentValue === 'string' ? comboChildInfo(info, type, parent, parentValue) : undefined
    options = child?.childInputKey === key ? child.options : undefined
  }
  if (!options?.length && (dynamic || dot > 0) && param?.options?.length) report('warning', `${label} 无法确认动态选项 / Cannot verify dynamic options`)
  if (options?.length && !options.some(option => option === value)) {
    report('error', model ? `${label} 模型不在服务端列表中 / Model not available: ${String(value).slice(0, 160)}`
      : `${label} 不是可用选项 / Invalid option`)
  } else if (model && !live && typeof value === 'string') {
    const list = Array.isArray(spec) && kind === 'COMBO' && record(spec[1]) ? spec[1].options : kind
    const empty = Array.isArray(list) && !list.length
    if (!value.trim() || empty) report('error', `${label} 缺少模型 / Missing model`)
    else report('warning', `${label} 无法确认模型存在 / Cannot verify model: ${value.slice(0, 160)}`)
  }
}

/** API graphs use [nodeId, outputIndex] references. A non-recursive topological
 * pass also catches disconnected cycles, without a recursion limit on long chains. */
function checkGraph(graph: Workflow, info: ObjectInfo, bound: Map<string, WorkflowParameter>, report: Report): void {
  const ids = Object.keys(graph)
  const outgoing = new Map(ids.map(id => [id, [] as string[]]))
  const incoming = new Map(ids.map(id => [id, 0]))
  for (const [id, node] of Object.entries(graph)) {
    const type = node.class_type
    const required = info[type]?.input?.required ?? {}
    for (const [key, spec] of Object.entries(required)) {
      if (Object.hasOwn(node.inputs, key)) continue
      const dynamic = Array.isArray(spec) && typeof spec[0] === 'string' && spec[0].startsWith('COMFY_')
      if (dynamic && Object.keys(node.inputs).some(name => name.startsWith(`${key}.`))) continue
      report(dynamic ? 'warning' : 'error', `#${id} ${type}.${key} 缺少必填输入 / Missing required input`)
    }
    for (const [key, value] of Object.entries(node.inputs)) {
      const param = bound.get(binding(id, key))
      const label = `#${id} ${type}.${key}${param ? ` (${param.name})` : ''}`
      if (!Array.isArray(value)) {
        checkLiteral(info, node, key, label, param, report)
        continue
      }
      const [source, slot] = value
      if (value.length !== 2 || typeof source !== 'string' || !Number.isSafeInteger(slot) || slot < 0) {
        report('error', `${label} 连线格式错误 / Invalid link`)
        continue
      }
      if (!outgoing.has(source)) {
        report('error', `${label} 断链 / Missing source #${source}`)
        continue
      }
      const outputs = info[graph[source]!.class_type]?.output
      if (Array.isArray(outputs) && slot >= outputs.length) {
        const dynamic = outputs.some(port => typeof port !== 'string' || port === '*' || port.startsWith('COMFY_') || port.includes(','))
        report(dynamic ? 'warning' : 'error', `${label} 找不到输出端口 / Missing output #${source}:${slot}`)
      } else if (Array.isArray(outputs) && coreSockets.has(outputs[slot])) {
        // Only compare known, single-type ports. Wildcards, unions and custom
        // nodes with their own compatibility rules are left to the server.
        const spec = required[key] ?? info[type]?.input?.optional?.[key]
        if (Array.isArray(spec) && coreSockets.has(spec[0]) && spec[0] !== outputs[slot]) {
          report('error', `${label} 端口类型不符 / Incompatible ports: ${outputs[slot]} → ${spec[0]}`)
        }
      }
      outgoing.get(source)!.push(id)
      incoming.set(id, incoming.get(id)! + 1)
    }
  }
  const ready = ids.filter(id => !incoming.get(id))
  for (const id of ready) {
    for (const target of outgoing.get(id)!) {
      const remaining = incoming.get(target)! - 1
      incoming.set(target, remaining)
      if (remaining === 0) ready.push(target)
    }
  }
  if (ready.length !== ids.length) report('error', '工作流存在循环连线 / Workflow contains a cycle')
}

function previewOf(graph: Workflow, parameters: WorkflowParameter[], plan: Record<string, unknown>): Values {
  const entries: [string, string | number | boolean][] = []
  for (const param of parameters) {
    // A media parameter is one reference slot, not the whole serialized list.
    const value = param.upload === 'media'
      ? (Object.hasOwn(plan, param.name) ? plan[param.name] : param.default)
      : graph[param.nodeId]!.inputs[param.inputKey]
    // Unchanged links are not scalar overrides and must not look like empty strings.
    if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') entries.push([param.name, value])
  }
  return Object.fromEntries(entries)
}

/** applyWorkflowParameters draws a uint32 for an omitted random parameter.
 * For nodes with a narrower seed range, pass a single in-range draw instead. */
function constrainedSeeds(plan: Record<string, unknown>, parameters: WorkflowParameter[]): Record<string, unknown> {
  const values = { ...plan }
  for (const param of parameters) {
    if (!param.random || param.type !== 'number' || Object.hasOwn(plan, param.name)) continue
    const low = Math.max(0, Math.ceil(param.min ?? 0))
    const high = Math.min(0xffffffff, Math.floor(param.max ?? 0xffffffff))
    if (low <= high && (low !== 0 || high !== 0xffffffff)) values[param.name] = low + Math.floor(Math.random() * (high - low + 1))
  }
  return values
}

export async function prepareRun(runtime: ComfyUIRuntime, body: Record<string, unknown>): Promise<Preparation> {
  const { id, updatedAt, plans } = body
  if (typeof id !== 'string' || !id.trim() || typeof updatedAt !== 'string' || !updatedAt) {
    return failure('缺少工作流或版本 / Workflow id and updatedAt are required')
  }
  if (!Array.isArray(plans) || plans.length < 1 || plans.length > 16) return failure('每次限 1–16 组 / Expected 1–16 plans')
  try {
    const saved = await runtime.getWorkflow(id)
    if (!saved || saved.updatedAt !== updatedAt) return failure(STALE)
    const invalid = validateWorkflow(saved.workflow)
    if (invalid) return failure(invalid)
    if (Buffer.byteLength(JSON.stringify(saved.workflow)) * plans.length > MAX_GRAPH_BYTES) return failure(TOO_LARGE)
    const graph = flattenDynamicCombos(saved.workflow)
    const { baseUrl, apiKeyEnv } = runtime.getConfig()
    const key = await runtime.getApiKey()
    if (baseUrl !== runtime.getConfig().baseUrl || apiKeyEnv !== runtime.getConfig().apiKeyEnv) return failure(SERVICE_CHANGED)
    const service = serviceId(runtime, key)
    const client = runtime.createClient(key)
    const [rawInfo, slots, sizes] = await Promise.all([client.objectInfo(), runtime.loadSlots(), runtime.listMediaSizes()])
    if (!record(rawInfo) || !Object.keys(rawInfo).length) return failure('节点定义不可用 / ComfyUI object_info unavailable')
    const info = rawInfo as ObjectInfo
    if (serviceId(runtime, key) !== service) return failure(SERVICE_CHANGED)
    const loaded = slots.filter(slot => slot !== null)
    for (const [nodeId, node] of Object.entries(graph)) {
      if (!Object.hasOwn(info, node.class_type) || !record(info[node.class_type])) {
        return failure(`#${nodeId} 缺少节点 / Missing node: ${node.class_type}`)
      }
      if (!record(node.inputs)) return failure(`#${nodeId} 输入格式错误 / Invalid node inputs`)
    }

    const bound = new Map<string, WorkflowParameter>()
    const byName = new Map<string, WorkflowParameter>()
    for (const param of saved.parameters ?? []) {
      const { name, nodeId, inputKey } = param
      const node = graph[nodeId]
      const target = binding(nodeId, inputKey)
      const existing = bound.get(target)
      if (typeof name !== 'string' || !name || !['number', 'string', 'boolean'].includes(param.type)) {
        return failure('参数定义无效 / Invalid parameter definition')
      }
      if (byName.has(name) || (existing && !(existing.upload === 'media' && param.upload === 'media'))) {
        return failure(`参数名称或绑定重复 / Duplicate parameter or binding: ${name}`)
      }
      if (!Object.hasOwn(graph, nodeId) || !node || !Object.hasOwn(node.inputs, inputKey)) {
        return failure(`${name} 绑定已失效 / Missing parameter target #${nodeId}.${inputKey}`)
      }
      if (param.upload === 'media' && !existing && !mediaList(node.inputs[inputKey])) {
        return failure(`${name} 素材列表无效 / Invalid media list`)
      }
      bound.set(target, param)
      // The saved option snapshot may be stale. Validate the final graph against
      // live choices below instead of failing inside apply on yesterday's list.
      const number = numberSpecOf(info, node.class_type, inputKey)
      byName.set(name, {
        ...param, options: undefined, numberKind: number?.kind ?? param.numberKind,
        min: number?.min ?? param.min, max: number?.max ?? param.max,
      })
    }
    const parameters = [...byName.values()]
    const issues: Issue[] = []
    const graphs: Workflow[] = []
    const previews: Values[] = []
    let bytes = 0
    let error: string | undefined
    for (const [offset, plan] of plans.entries()) {
      const index = offset + 1
      const report: Report = (level, message) => {
        // Bound response size even for a badly damaged imported graph. Always
        // preserve the first error when earlier warnings filled the list.
        const issue = { level, message: message.slice(0, 512), index }
        if (issues.length < 100) issues.push(issue)
        else if (level === 'error' && !error) issues[99] = issue
        if (level === 'error') error ??= issue.message
      }
      if (!record(plan)) {
        report('error', '参数组格式错误 / Expected a parameter object')
        continue
      }
      let valid = true
      for (const [name, value] of Object.entries(plan)) {
        const param = byName.get(name)
        if (!param) report('error', `未知参数 / Unknown parameter: ${name}`)
        else if (typeof value !== param.type || (typeof value === 'number' && !Number.isFinite(value))) {
          report('error', `${name} 类型不符 / Expected ${param.type}`)
        } else if (typeof value === 'number' && param.numberKind === 'int' && !Number.isSafeInteger(value)) {
          report('error', `${name} 必须是安全整数 / Expected a safe integer`)
        } else continue
        valid = false
      }
      if (!valid) continue
      const resolved = applyWorkflowParameters(graph, parameters, constrainedSeeds(plan, parameters), info, sizes, loaded)
      bytes += Buffer.byteLength(JSON.stringify(resolved))
      if (bytes > MAX_GRAPH_BYTES) return failure(TOO_LARGE)
      checkGraph(resolved, info, bound, report)
      graphs.push(resolved)
      previews.push(previewOf(resolved, parameters, plan))
    }
    if (error) return { ok: false, issues, previews: [], error }
    return { ok: true, issues, previews, prepared: { id, name: saved.name, updatedAt, service, graphs } }
  } catch (cause) {
    const status = cause instanceof ComfyUIError && cause.status ? ` (HTTP ${cause.status})` : ''
    return failure(`预检失败，请检查工作流和 ComfyUI 连接 / Could not check workflow or ComfyUI connection${status}`)
  }
}

/** Never retry a prompt: a timeout, malformed acknowledgement or proxy failure
 * can occur after the server has already accepted it. */
export async function submitRun(runtime: ComfyUIRuntime, prepared: PreparedRun): Promise<{
  ok: boolean; results: Submission[]; error?: string
}> {
  const results: Submission[] = []
  const { id, name, updatedAt, service, graphs } = prepared
  let error: string | undefined
  for (const [offset, graph] of graphs.entries()) {
    const index = offset + 1
    if (!error) {
      try {
        const current = await runtime.getWorkflow(id)
        if (!current || current.updatedAt !== updatedAt) error = STALE
        else if (serviceId(runtime, await runtime.getApiKey()) !== service) error = SERVICE_CHANGED
      } catch {
        error = '未能复核工作流或服务，未提交 / Cannot recheck workflow or service. Not submitted.'
      }
    }
    if (error) {
      results.push({ index, status: 'skipped', error })
      continue
    }
    try {
      const promptId = await runtime.queue(graph, { workflowId: id, workflowName: name, source: 'studio' })
      if (typeof promptId !== 'string' || !promptId.trim()) throw new Error('Missing prompt_id')
      results.push({ index, status: 'queued', promptId })
    } catch (cause) {
      const code = cause instanceof ComfyUIError ? cause.status : undefined
      const rejected = code !== undefined && code >= 400 && code < 500 && code !== 408 && code !== 499
      const reason = rejected ? `ComfyUI 拒绝提交 / Request rejected (HTTP ${code})`
        : '提交结果未知，请先核对队列与历史，勿重复提交 / Unknown outcome. Check queue and history before retrying.'
      results.push({ index, status: rejected ? 'failed' : 'unknown', error: reason })
      error = `#${index} ${reason} 后续组未提交 / Remaining plans skipped.`
    }
  }
  return error ? { ok: false, results, error } : { ok: true, results }
}
