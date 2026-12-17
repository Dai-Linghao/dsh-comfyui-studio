/** Lossless API graph edits. Layout is derived, never mixed into the submitted prompt. */
import type { WorkflowParameter } from './panel.tsx'
export interface NodeMeta {
  inputs: Record<string, { type: string; options?: (string | number)[]; number?: { kind: 'int' | 'float'; min?: number; max?: number; step?: number } }>
  outputs: string[]
}

export type Scalar = string | number | boolean
export type GraphNode = { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } }
export type Graph = Record<string, GraphNode>
export type Point = { x: number; y: number }
export type Link = [string, number]
export const WIDTH = 204
export const HEIGHT = 104
export function numericValue(raw: string, integer: boolean, min?: number, max?: number) {
  const v = Number(raw)
  return raw.trim() && Number.isFinite(v) && (!integer || Number.isSafeInteger(v)) &&
    (min === undefined || v >= min) && (max === undefined || v <= max) ? v : null
}
export const isScalar = (v: unknown): v is Scalar => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
export const isWire = (v: unknown): v is Link => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1]) && v[1] >= 0
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function parseGraph(value: unknown): Graph | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!record(value) || !Object.entries(value).every(([id, node]) => id && record(node) && typeof node.class_type === 'string' && node.class_type.trim() && record(node.inputs))) return null
  return value as Graph
}

export function layoutGraph(graph: Graph) {
  const ids = Object.keys(graph)
  const edges: { from: string; to: string; key: string; slot: number }[] = []
  const children = new Map(ids.map(id => [id, [] as string[]]))
  const incoming = new Map(ids.map(id => [id, 0]))
  const levels = new Map(ids.map(id => [id, 0]))
  const missing: string[] = []
  for (const [to, node] of Object.entries(graph)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (!isWire(value)) continue
      const [from, slot] = value
      if (!children.has(from)) { missing.push(`#${to}.${key} → #${from}`); continue }
      edges.push({ from, to, key, slot })
      children.get(from)!.push(to)
      incoming.set(to, incoming.get(to)! + 1)
    }
  }
  const queue = ids.filter(id => !incoming.get(id))
  for (const id of queue) {
    for (const child of children.get(id)!) {
      levels.set(child, Math.max(levels.get(child)!, levels.get(id)! + 1))
      incoming.set(child, incoming.get(child)! - 1)
      if (!incoming.get(child)) queue.push(child)
    }
  }
  const cols: string[][] = []
  for (const id of ids) (cols[levels.get(id)!] ??= []).push(id)
  const positions = new Map<string, Point>()
  const maxRows = cols.reduce((n, col) => Math.max(n, col.length), 1)
  cols.forEach((col, i) => col.forEach((id, j) => positions.set(id, {
    x: i * (WIDTH + 66), y: (j + (maxRows - col.length) / 2) * (HEIGHT + 32),
  })))
  const inputs = new Map<string, string[]>(), outputs = new Map<string, number[]>()
  for (const { from, to, slot, key } of edges) {
    if (!inputs.has(to)) inputs.set(to, [])
    if (!outputs.has(from)) outputs.set(from, [])
    inputs.get(to)!.push(key)
    if (!outputs.get(from)!.includes(slot)) outputs.get(from)!.push(slot)
  }
  for (const pins of outputs.values()) pins.sort((a, b) => a - b)
  return { edges, positions, children, inputs, outputs, missing, cyclic: queue.length !== ids.length }
}

/** Only existing, strongly typed sockets can be rerouted. Exclude all downstream nodes. */
export function sourcesFor(graph: Graph, schema: Record<string, NodeMeta>, target: string, key: string, children: Map<string, string[]>): Link[] {
  const node = graph[target]
  if (!node || !isWire(node.inputs[key])) return []
  const type = schema[node.class_type]?.inputs?.[key]?.type
  if (!type || !/^[A-Z][A-Z_0-9]*$/.test(type) || type === 'COMBO') return []
  const blocked = new Set([target])
  for (const id of blocked) for (const child of children.get(id) ?? []) blocked.add(child)
  const choices: Link[] = []
  for (const [id, src] of Object.entries(graph)) {
    if (blocked.has(id)) continue
    schema[src.class_type]?.outputs?.forEach((output, index) => { if (output === type) choices.push([id, index]) })
  }
  return choices
}

export function boundParams(params: WorkflowParameter[], id: string, key: string) {
  return params.filter(p => p.nodeId === id && p.inputKey === key)
}

export function editInput(graph: Graph, params: WorkflowParameter[], id: string, key: string, value: Scalar | Link, options?: (string | number)[]) {
  const node = graph[id]
  if (!node || !Object.hasOwn(node.inputs, key)) throw new Error('Unknown input')
  const prev = node.inputs[key]
  const bound = boundParams(params, id, key)
  if (isWire(value) ? (!isWire(prev) || bound.length || !Object.hasOwn(graph, value[0]))
    : (!isScalar(prev) || typeof prev !== typeof value || !isScalar(value) || bound.some(p => p.upload === 'media' || p.type !== typeof value))) throw new Error('Unsupported input change')
  const workflow = { ...graph, [id]: { ...node, inputs: { ...node.inputs, [key]: value } } }
  const parameters = params.map(p => {
    if (!bound.includes(p) || !isScalar(value)) return p
    return { ...p, default: value, ...(p.random ? { random: false } : {}), ...(options?.length ? { options } : {}) }
  })
  return { workflow, parameters }
}
