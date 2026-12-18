/** Drafts contain only overrides. In particular, an untouched loader, dimension,
 * linked input or DynamicCombo child must still be resolved by the host. */
import { isScalar, isWire, numericValue, type Graph, type Scalar } from './graph-model.ts'
import type { WorkflowParameter as Param } from './panel.tsx'

export const RUN_LIMIT = 16
export type Values = Record<string, Scalar>
export type Axis = { name: string; text: string }
export interface Experiment {
  values: Values
  random: string[]
  repeat: number
  matrix: boolean
  x: Axis
  y: Axis
  shared: boolean
}
export const seedField = (p: Param) => p.type === 'number' && (p.random === true || /seed/i.test(`${p.name} ${p.inputKey}`))

export function newExperiment(params: Param[], incoming: Values = {}): Experiment {
  const values = Object.fromEntries(params.filter(p => Object.hasOwn(incoming, p.name) &&
    isScalar(incoming[p.name]) && typeof incoming[p.name] === p.type).map(p => [p.name, incoming[p.name]!]))
  return {
    values, random: params.filter(p => p.type === 'number' && p.random && !Object.hasOwn(values, p.name)).map(p => p.name),
    repeat: 1, matrix: false, shared: false,
    x: { name: '', text: '' }, y: { name: '', text: '' },
  }
}

/** The first axis starts at the user's current value, not an old saved
 * default. Turning the matrix off restores ordinary independent runs. */
export function toggleMatrix(params: Param[], draft: Experiment): Experiment {
  let x = draft.x
  if (!draft.matrix && !x.name) {
    const p = params.find(p => p.type === 'number' && !seedField(p)) ?? params.find(seedField)
    if (!p) return draft
    x = { name: p.name, text: String(Object.hasOwn(draft.values, p.name) ? draft.values[p.name] : p.default) }
  }
  return { ...draft, x, matrix: !draft.matrix, shared: !draft.matrix }
}

/** An image is a partial source, not a replacement for the current draft.
 * Preserve raw edits, repeats and axis lists; a conflicting sweep is paused
 * so it cannot silently override the imported number at preview time. */
export function restoreValues(params: Param[], previous: Experiment | undefined, incoming: Values) {
  const fresh = newExperiment(params, incoming)
  const imported = fresh.values
  const skipped = Object.keys(incoming).length - Object.keys(imported).length
  const paused = !!previous?.matrix && [previous.x.name, previous.y.name].some(key => key && Object.hasOwn(imported, key))
  const draft = previous ? {
    ...previous, values: { ...previous.values, ...imported }, random: previous.random.filter(key => !Object.hasOwn(imported, key)),
    matrix: previous.matrix && !paused, shared: previous.shared && !paused,
  } : fresh
  return { draft, imported, skipped, paused }
}

/** The order of prompt parameters follows node IDs, not polarity. Walk back
 * from conditioning wires (also through helper nodes) and avoid guessing if
 * the same text feeds both branches. */
export function promptRoles(params: Param[], graph: Graph | null) {
  const roles = new Map<string, 'positive' | 'negative' | 'prompt'>()
  const positive = new Set<string>(), negative = new Set<string>()
  for (const node of Object.values(graph ?? {})) {
    for (const [key, input] of Object.entries(node.inputs)) {
      if (isWire(input) && (key === 'positive' || key === 'negative')) (key === 'positive' ? positive : negative).add(input[0])
    }
  }
  for (const branch of [positive, negative]) {
    for (const id of branch) {
      for (const input of Object.values(graph?.[id]?.inputs ?? {})) if (isWire(input)) branch.add(input[0])
    }
  }
  for (const p of params) {
    if (p.type !== 'string' || p.upload || p.options?.length) continue
    const hint = `${p.name} ${p.inputKey} ${p.label} ${graph?.[p.nodeId]?._meta?.title ?? ''}`
    if (!/prompt|positive|negative|提示词|正向|反向|负向|负面/i.test(hint) && !/^(text|text_g|text_l)$/i.test(p.inputKey)) continue
    const pos = positive.has(p.nodeId), neg = negative.has(p.nodeId)
    const role = pos !== neg ? (pos ? 'positive' : 'negative')
      : /negative|反向|负向|负面/i.test(hint) ? 'negative' : /positive|正向/i.test(hint) ? 'positive' : 'prompt'
    roles.set(p.name, role)
  }
  return roles
}

function numberOf(p: Param, raw: string) {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return null
  const n = numericValue(raw, p.numberKind === 'int' || (seedField(p) && p.numberKind !== 'float'), p.min, p.max)
  return n !== null && (!p.options?.length || p.options.includes(n)) ? n : null
}

function sampleSeed(p: Param, random: () => number) {
  if (p.options?.length) return numberOf(p, String(p.options[Math.floor(random() * p.options.length)]))
  const low = Math.max(0, Math.ceil(p.min ?? 0))
  const high = Math.min(2 ** 32 - 1, Math.floor(p.max ?? Infinity))
  return high >= low ? low + Math.floor(random() * (high - low + 1)) : null
}

interface PlanList {
  plans: Values[]
  count: number
  problem?: 'limit' | 'axes' | 'number' | 'duplicate' | 'axisValues'
  field?: string
}

/** The draft view never rolls dice. Only an explicit preview click supplies
 * `random`; ordinary per-run randomized parameters stay omitted for the host.
 * Matrix order: X across each Y row, consecutive repeats within each cell. */
export function buildPlans(params: Param[], draft: Experiment, random?: () => number): PlanList {
  const fail = (problem: PlanList['problem'], field?: string, count = 0) => ({ plans: [], problem, field, count })
  const { x, y, repeat } = draft
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > RUN_LIMIT) return fail('limit')
  if (new Set(params.map(p => p.name)).size !== params.length) return fail('duplicate')
  const axes = new Map<string, number[]>()
  if (draft.matrix) {
    if (!x.name || x.name === y.name) return fail('axes')
    for (const axis of y.name ? [x, y] : [x]) {
      const p = params.find(p => p.name === axis.name && p.type === 'number')
      if (!p) return fail('axes')
      const tokens = axis.text.trim().split(/\s*[,，、;；]\s*|\s+/, RUN_LIMIT + 1)
      if (tokens.length > RUN_LIMIT) return fail('limit', p.name)
      const values: number[] = []
      for (const token of tokens) {
        const value = numberOf(p, token)
        if (value === null || values.includes(value)) return fail('axisValues', p.name)
        values.push(value)
      }
      axes.set(p.name, values)
    }
  }
  const count = repeat * (axes.get(x.name)?.length ?? 1) * (axes.get(y.name)?.length ?? 1)
  if (count > RUN_LIMIT) return fail('limit', undefined, count)
  const base = new Map<string, Scalar>()
  const reroll: Param[] = []
  for (const p of params) {
    if (axes.has(p.name)) continue
    if (seedField(p) && draft.random.includes(p.name)) {
      if (random && count > 1 && draft.shared) {
        const value = sampleSeed(p, random)
        if (value === null) return fail('number', p.name, count)
        base.set(p.name, value)
      } else if (!p.random) reroll.push(p)
      continue
    }
    // Locking a seed that defaults to random requires an explicit value, even
    // if its numeric field has not been touched. All other defaults stay out.
    const explicit = Object.hasOwn(draft.values, p.name)
    if (!explicit && !(p.type === 'number' && p.random)) continue
    const raw = explicit ? draft.values[p.name]! : p.default
    const value = p.type === 'number' ? numberOf(p, String(raw)) : raw
    if (value === null || typeof value !== p.type) return fail('number', p.name, count)
    base.set(p.name, value)
  }
  const plans: Values[] = []
  for (const row of axes.get(y.name) ?? [undefined]) {
    if (row !== undefined) base.set(y.name, row)
    for (const col of axes.get(x.name) ?? [undefined]) {
      if (col !== undefined) base.set(x.name, col)
      for (let i = 0; i < repeat; i++) {
        if (random) for (const p of reroll) {
          const value = sampleSeed(p, random)
          if (value === null) return fail('number', p.name, count)
          base.set(p.name, value)
        }
        plans.push(Object.fromEntries(base))
      }
    }
  }
  return { plans, count }
}

type Issue = { level: 'error' | 'warning'; message: string; index?: number }
export interface Preview { issues: Issue[]; previews: Values[]; ticket?: string; error?: string }
export interface Result { index: number; status: 'queued' | 'failed' | 'unknown' | 'skipped'; promptId?: string; error?: string }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Fail closed: never expose a confirmation button for a partial preview,
 * a contradictory success flag, or a response from an incompatible host. */
export function readPreview(data: unknown, count: number): Preview | null {
  if (!record(data)) return null
  const error = typeof data.error === 'string' ? data.error : undefined
  const issues = Array.isArray(data.issues) ? data.issues : []
  if (!issues.every(i => record(i) && (i.level === 'error' || i.level === 'warning') && typeof i.message === 'string' &&
    (i.index === undefined || (typeof i.index === 'number' && Number.isInteger(i.index) && i.index >= 1 && i.index <= count)))) return null
  if (data.ok !== true || error || issues.some(i => i.level === 'error')) {
    return error || issues.length ? { issues, previews: [], error } : null
  }
  if (!Array.isArray(data.issues) || !Array.isArray(data.previews) || data.previews.length !== count || !count ||
    !data.previews.every(item => record(item) && Object.values(item).every(isScalar)) ||
    typeof data.ticket !== 'string' || !data.ticket.trim()) return null
  return { issues, previews: data.previews, ticket: data.ticket }
}

/** Never infer that a dropped reply means failure. An ambiguous row might
 * already be in ComfyUI's queue; the user must check before retrying. */
export function readResults(data: unknown, count: number) {
  const rows: unknown[] = record(data) && Array.isArray(data.results) ? data.results : []
  let incomplete = false
  const results = Array.from({ length: count }, (_, i): Result => {
    const index = i + 1
    const candidates = rows.filter(row => record(row) && row.index === index)
    const row = candidates[0]
    if (candidates.length !== 1 || !record(row) || (row.status !== 'queued' && row.status !== 'failed' &&
      row.status !== 'skipped' && row.status !== 'unknown')) {
      incomplete = true
      return { index, status: 'unknown' }
    }
    return { index, status: row.status, promptId: typeof row.promptId === 'string' ? row.promptId : undefined,
      error: typeof row.error === 'string' ? row.error : undefined }
  })
  return { results, incomplete, error: record(data) && typeof data.error === 'string' ? data.error : undefined }
}
