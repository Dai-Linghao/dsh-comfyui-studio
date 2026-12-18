/** UI-only projection of ComfyUI PNG metadata. Never return the graph, widget
 * lists, arbitrary node properties, file references or the source JSON. */
import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { crc32, inflateSync } from 'node:zlib'
import { OutputError, outputRelativePath, outputRoot, outputVersion, safeOutputPath } from './output.js'

type Scalar = string | number | boolean
export interface PngInfo {
  fields: Record<string, Scalar>
  inputs: { nodeId: string; classType: string; key: string; value: Scalar }[]
  workflowId?: string
  workflowName?: string
}
const empty = (): PngInfo => ({ fields: {}, inputs: [] })
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const maxFile = 128 * 1024 * 1024
const maxText = 512 * 1024
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// Only generation settings, not every scalar in a custom/API node. In
// particular, loaders' media filenames and save-node prefixes stay private.
const numeric = new Set([
  'seed', 'noise_seed', 'steps', 'start_at_step', 'end_at_step', 'cfg', 'cfg_scale', 'guidance', 'guidance_scale',
  'denoise', 'width', 'height', 'batch_size', 'strength', 'strength_model', 'strength_clip', 'scale_by',
  'duration', 'length', 'frames', 'fps', 'frame_rate', 'shift', 'megapixels',
])
const choices = new Set([
  'sampler_name', 'sampler', 'scheduler', 'ckpt_name', 'model_name', 'unet_name', 'vae_name', 'clip_name', 'lora_name',
  'upscale_method', 'aspect_ratio', 'aspect_ratio.size', 'resolution', 'add_noise', 'return_with_leftover_noise',
])
const flags = new Set(['enabled', 'add_noise', 'return_with_leftover_noise', 'tiled', 'tile', 'normalize'])
const prompts = new Set(['text', 'text_g', 'text_l', 'prompt', 'positive', 'negative', 'positive_prompt', 'negative_prompt'])
const privateName = /api[_ -]?key|token|password|passwd|secret|credential|authorization|cookie|private[_ -]?key|__proto__|constructor|prototype/i
const privateText = /[\/\\\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:api[_ -]?key|password|passwd|secret|token|authorization|cookie)["']?\s*[:=]|\bbearer\s+|\b(?:sk-|hf_|ghp_|github_pat_|AKIA)[\w-]{6,}|-----BEGIN [A-Z ]{0,64}KEY-----|\b[A-Za-z\d_-]{100,}/i
function safeText(v: unknown, limit: number): v is string {
  return typeof v === 'string' && v.length <= limit && !privateText.test(v)
}
function identifier(v: unknown): v is string {
  return safeText(v, 96) && /^[\w:-]+$/.test(v) && !privateName.test(v)
}

function extractPrompt(graph: Record<string, unknown>, info: PngInfo): void {
  const nodes = Object.entries(graph)
  if (nodes.length > 512) return
  // Label direct conditioning links, never guess negative by node order.
  const negative = new Set<string>()
  const textSources = new Set<string>()
  for (const [, node] of nodes) {
    if (!record(node) || !record(node.inputs)) continue
    for (const key of prompts) {
      const link = node.inputs[key]
      if (Array.isArray(link) && typeof link[0] === 'string') {
        textSources.add(link[0])
        if (key.startsWith('negative')) negative.add(link[0])
      }
    }
  }
  let remaining = 32_768
  for (const [nodeId, node] of nodes) {
    if (!identifier(nodeId) || !record(node) || !record(node.inputs)) continue
    const classType = node.class_type
    if (!safeText(classType, 128) || !classType.trim() || privateName.test(classType)) continue
    for (const [key, value] of Object.entries(node.inputs)) {
      let field = key
      if (typeof value === 'number') {
        if (!numeric.has(key) || !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) continue
      } else if (typeof value === 'boolean') {
        if (!flags.has(key)) continue
      } else {
        const prompt = prompts.has(key) || (key === 'value' && /^PrimitiveString/.test(classType) && textSources.has(nodeId))
        if (!prompt && !choices.has(key)) continue
        if (!safeText(value, prompt ? 8192 : 256) || value.length > remaining) continue
        remaining -= value.length
        if (prompt && key !== 'text_l' && key !== 'text_g') field = key.startsWith('negative') || negative.has(nodeId) ? 'negative_prompt' : 'prompt'
      }
      if (Object.hasOwn(info.fields, field)) field += ` #${nodeId}.${key}`
      info.fields[field] = value
      info.inputs.push({ nodeId, classType, key, value })
      if (info.inputs.length >= 128) return
    }
  }
}

/** Bound nesting and object/array fan-out *before* allocating a JSON tree.
 * The JSON parser, not this budget check, validates syntax. */
function boundedJson(text: string): Record<string, unknown> | undefined {
  let quoted = false, depth = 0, budget = 32_768
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '\\') { i++; continue }
    if (c === '"') { quoted = !quoted; continue }
    if (quoted) continue
    if (c === '{' || c === '[') { if (++depth > 48) return; budget-- }
    else if (c === '}' || c === ']') depth--
    else if (c === ',') budget--
    if (budget < 0) return
  }
  const value: unknown = JSON.parse(text)
  return record(value) ? value : undefined
}

function decode(type: string, body: Buffer, start: number): Record<string, unknown> | undefined {
  let compressed = false
  if (type === 'zTXt') {
    if (body[start++] !== 0) return
    compressed = true
  } else if (type === 'iTXt') {
    const flag = body[start++]
    if ((flag !== 0 && flag !== 1) || body[start++] !== 0) return
    compressed = flag === 1
    for (let i = 0; i < 2; i++) { // language tag, translated keyword
      const end = body.indexOf(0, start)
      if (end < 0) return
      start = end + 1
    }
  }
  const data = body.subarray(start)
  const bytes = compressed ? inflateSync(data, { maxOutputLength: maxText }) : data
  // PNG tEXt/zTXt is Latin-1; some writers also put UTF-8 JSON there.
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {
    if (type === 'iTXt') return
    text = bytes.toString('latin1')
  }
  return boundedJson(text)
}

async function metadata(file: FileHandle, size: number): Promise<PngInfo> {
  const info = empty()
  let remaining = 1024 * 1024
  async function read(offset: number, length: number) {
    if (length > remaining || offset + length > size) return
    remaining -= length
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset)
    return bytesRead === length ? buffer : undefined
  }
  if (!(await read(0, 8))?.equals(signature)) return info
  const seen = new Set<string>()
  let offset = 8
  for (let i = 0; i < 1024 && offset + 12 <= size && seen.size < 2; i++) {
    const header = await read(offset, 8)
    if (!header) break
    const length = header.readUInt32BE(0)
    const type = header.toString('latin1', 4)
    const start = offset + 8
    offset += length + 12
    if (offset > size || type === 'IEND') break
    // IDAT and unrelated chunks are skipped by file offset, never buffered.
    if (length < 7 || length > maxText || (type !== 'tEXt' && type !== 'zTXt' && type !== 'iTXt')) continue
    // Probe only the keyword before reading a possibly large private comment.
    const prefix = await read(start, Math.min(length, 9))
    if (!prefix) continue
    const end = prefix.indexOf(0)
    if (end !== 6 && end !== 8) continue
    const key = prefix.toString('latin1', 0, end)
    if ((key !== 'prompt' && key !== 'workflow') || seen.has(key)) continue
    const rest = await read(start + prefix.length, length - prefix.length + 4)
    if (!rest) continue
    const body = Buffer.concat([prefix, rest.subarray(0, -4)])
    if (crc32(body, crc32(header.subarray(4))) !== rest.readUInt32BE(rest.length - 4)) continue
    seen.add(key) // at most two bounded inflates/parses, including failed ones
    let value: Record<string, unknown> | undefined
    try { value = decode(type, body, end + 1) } catch { continue }
    if (!value) continue
    if (key === 'prompt') extractPrompt(value, info)
    else {
      if (identifier(value.id)) info.workflowId = value.id
      if (safeText(value.name, 160) && value.name.trim()) info.workflowName = value.name
    }
  }
  return info
}

export async function readPngInfo(outputDir: string, relativePath: string, version: string): Promise<PngInfo> {
  if (typeof relativePath !== 'string' || relativePath.length > 32_767 || typeof version !== 'string') {
    throw new OutputError('请提供相对路径和版本 / Provide a relative path and version')
  }
  const rel = outputRelativePath(relativePath)
  try {
    const root = await outputRoot(outputDir)
    const { target, stat } = await safeOutputPath(root, rel)
    const check = (s: typeof stat) => {
      if (!s.isFile() || outputVersion(root, rel, s) !== version) throw new OutputError('文件已改变，请刷新 / File changed; refresh', 409)
    }
    check(stat)
    if (!/\.png$/i.test(rel) || stat.size > maxFile) return empty()
    const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      check(await file.stat())
      const info = await metadata(file, stat.size)
      check(await file.stat())
      check((await safeOutputPath(root, rel)).stat)
      return info
    } finally { await file.close() }
  } catch (error) {
    if (error instanceof OutputError) throw error
    // Filesystem errors may contain an absolute host path.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new OutputError('文件已移除，请刷新 / File missing; refresh', 404)
    throw new OutputError('无法读取图片信息 / Could not read image information', 500)
  }
}
