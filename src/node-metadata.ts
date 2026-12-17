/** Project only widget constraints and port types needed by the API graph editor. */
import { inputOptions, numberSpecOf } from './params.js'

export interface WidgetMeta {
  type: string
  options?: (string | number)[]
  number?: { kind: 'int' | 'float'; min?: number; max?: number; step?: number }
}
export interface NodeMeta { inputs: Record<string, WidgetMeta>; outputs: string[] }

export function nodeMetadata(info: Record<string, unknown>, names: string[]): Record<string, NodeMeta> {
  const result: Record<string, NodeMeta> = Object.create(null)
  for (const name of new Set(names)) {
    if (!Object.hasOwn(info, name)) continue
    const def = info[name] as { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> }; output?: unknown }
    if (!def?.input) continue
    const inputs: Record<string, WidgetMeta> = Object.create(null)
    for (const [key, spec] of Object.entries({ ...def.input.required, ...def.input.optional })) {
      if (!Array.isArray(spec)) continue
      const type = typeof spec[0] === 'string' ? spec[0] : 'COMBO'
      const options = inputOptions(info, name, key)
      // Very long loader lists are left editable as text, not silently truncated.
      inputs[key] = { type, number: numberSpecOf(info, name, key), options: options && options.length <= 4000 ? options : undefined }
    }
    result[name] = { inputs, outputs: Array.isArray(def.output) ? def.output.map(v => typeof v === 'string' ? v : '') : [] }
  }
  return result
}
