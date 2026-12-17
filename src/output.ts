/**
 * Filesystem-authoritative output library. The JSON index only enriches real
 * files; it never supplies membership. One relative path is one selectable and
 * deletable file, even when a generation produced several outputs.
 *
 * No dependency or shell is involved. Links/junctions are deliberately skipped
 * (including in-root links), and every read/delete revalidates every component.
 */
import { createHash } from 'node:crypto'
import { lstat, readdir, realpath, unlink } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { mediaProxyUrl } from './comfyui.js'
import type { AssetMediaRef, AssetRecord } from './store.js'

export class OutputError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function mediaKind(path: string): 'image' | 'video' | 'audio' | undefined {
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i.test(path)) return 'image'
  if (/\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(path)) return 'video'
  if (/\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(path)) return 'audio'
  return undefined
}

/** Reject Windows drive/UNC/device/ADS paths on every OS, and never decode a
 * second time: a literal percent sign is a perfectly valid filename. */
export function outputRelativePath(value: string, allowEmpty = false): string {
  const path = value.replace(/\\/g, '/')
  if (allowEmpty && path === '') return ''
  const parts = path.split('/')
  if (path === '' || isAbsolute(path) || parts.some((part) =>
    part === '' || part === '.' || part === '..' || /[\x00-\x1f:<>"|?*]/.test(part)
    || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
    throw new OutputError('无效的 output 相对路径 / Invalid output-relative path')
  }
  return parts.join('/')
}

function contained(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === 'ENOENT' }

export async function outputRoot(configured: string): Promise<string> {
  if (configured === '' || !isAbsolute(configured)) throw new OutputError('请配置绝对路径 outputDir / Configure an absolute outputDir', 409)
  const root = resolve(configured)
  const stat = await lstat(root)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new OutputError('outputDir 必须是实际目录，不能是符号链接或 Junction / outputDir must be a real directory', 403)
  const canonical = await realpath(root)
  // Some Windows confinement shims report lstat(junction) as a directory.
  // Compare the final component against its canonical parent as well; do not
  // accept a junction as the configured root even in those environments.
  const expected = join(await realpath(dirname(root)), basename(root))
  if (relative(expected, canonical) !== '') throw new OutputError('outputDir 不能是符号链接或 Junction / outputDir must not be a link or junction', 403)
  return canonical
}

/** Check ALL ancestors with lstat before realpath: never intentionally follow a
 * junction, even one resolving back inside output. Missing leaves are allowed
 * only for idempotent deletion, never a reason to skip root validation. */
export async function safeOutputPath(root: string, path: string, directory = false): Promise<{ target: string; stat: Stats }> {
  const rel = outputRelativePath(path)
  const target = resolve(root, ...rel.split('/'))
  if (!contained(root, target)) throw new OutputError('禁止访问 output 以外路径 / Path escapes output', 403)
  let cursor = root
  const rootStat = await lstat(root)
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || await realpath(root) !== root) throw new OutputError('output 根目录已改变 / output root changed', 409)
  let stat = rootStat
  const parts = rel.split('/')
  for (let i = 0; i < parts.length; i += 1) {
    cursor = join(cursor, parts[i]!)
    stat = await lstat(cursor)
    if (stat.isSymbolicLink()) throw new OutputError('不允许符号链接或 Junction / Links and junctions are not allowed', 403)
    // Check each ancestor before touching its child. In particular, a missing
    // leaf behind a junction must be forbidden, not mistaken for a safe ENOENT
    // that authorizes metadata cleanup (Windows lstat shims may dereference).
    const physicalComponent = await realpath(cursor)
    if (!contained(root, physicalComponent) || relative(cursor, physicalComponent) !== '') throw new OutputError('不允许符号链接或 Junction / Links and junctions are not allowed', 403)
    if (i < parts.length - 1 && !stat.isDirectory()) throw new OutputError('路径不是目录 / Not a directory', 400)
  }
  const physical = await realpath(target)
  if (!contained(root, physical) || relative(target, physical) !== '') throw new OutputError('路径已改变或超出 output / Path changed or escapes output', 403)
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new OutputError('只能操作实际媒体文件，不能操作文件夹 / Only regular media files are allowed', 400)
  if (!directory && mediaKind(rel) === undefined) throw new OutputError('不支持的媒体文件 / Unsupported media file', 400)
  return { target, stat }
}

export function outputVersion(root: string, path: string, stat: Stats): string {
  return createHash('sha256').update(JSON.stringify([root, path, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.birthtimeMs])).digest('hex')
}

/** File reference identity is always the full relative path, not basename. */
export function mediaRelativePath(ref: Pick<AssetMediaRef, 'filename' | 'subfolder' | 'type'>): string | undefined {
  if (ref.type !== '' && ref.type !== 'output') return undefined
  try { return outputRelativePath(ref.subfolder === '' ? ref.filename : `${ref.subfolder}/${ref.filename}`) } catch { return undefined }
}

export interface OutputAsset extends AssetRecord {
  id: string
  relativePath: string
  filename: string
  folder: string
  size: number
  mtimeMs: number
  version: string
}
export interface OutputQuery { folder?: string; page?: number; pageSize?: number }
export interface OutputPage {
  assets: OutputAsset[]; folders: string[]; page: number; pageSize: number
  total: number; totalPages: number; outputDir: string
}

/** Iterative traversal has no artificial nesting limit and no recursion stack
 * limit. Refresh is READ ONLY; transient disappeared entries are skipped while
 * permission/I/O errors are surfaced rather than reported as a complete scan. */
async function scanOutputSnapshot(configured: string, metadata: AssetRecord[], folderValue = ''): Promise<{ assets: OutputAsset[]; folders: string[]; outputDir: string }> {
  const root = await outputRoot(configured)
  const folder = outputRelativePath(folderValue, true)
  const byPath = new Map<string, { asset: AssetRecord; media: AssetMediaRef }>()
  for (const asset of metadata) {
    if (asset === null || typeof asset !== 'object' || !Array.isArray(asset.media)) continue
    for (const media of asset.media) {
      if (media === null || typeof media !== 'object' || typeof media.filename !== 'string' || typeof media.subfolder !== 'string') continue
      const path = mediaRelativePath(media)
      if (path !== undefined && !byPath.has(path)) byPath.set(path, { asset, media })
    }
  }
  const assets: OutputAsset[] = []
  const folders: string[] = []
  const pending = ['']
  while (pending.length > 0) {
    const dir = pending.pop()!
    try {
      const absolute = dir === '' ? root : (await safeOutputPath(root, dir, true)).target
      for (const entry of await readdir(absolute, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`
        // Native Windows cannot create these aliases; reject them on other OSes too.
        try { outputRelativePath(path) } catch { continue }
        try {
          if (entry.isDirectory()) {
            await safeOutputPath(root, path, true)
            folders.push(path)
            pending.push(path)
          } else if (entry.isFile() && mediaKind(path) !== undefined) {
            const { stat } = await safeOutputPath(root, path)
            if (folder !== '' && !path.startsWith(`${folder}/`)) continue
            const found = byPath.get(path)
            const ref: AssetMediaRef = {
              filename: entry.name, subfolder: dir, type: 'output',
              node: found?.media.node ?? '', index: found?.media.index ?? 0,
              kind: mediaKind(path)!, url: '',
            }
            ref.url = `${mediaProxyUrl(ref)}&v=${encodeURIComponent(outputVersion(root, path, stat))}`
            assets.push({
              id: path, relativePath: path, filename: entry.name, folder: dir,
              size: stat.size, mtimeMs: stat.mtimeMs, version: outputVersion(root, path, stat),
              promptId: found?.asset.promptId ?? '', ts: stat.mtime.toISOString(),
              workflowName: found?.asset.workflowName ?? null,
              source: found?.asset.source ?? 'filesystem', media: [ref],
            })
          }
        } catch (error) {
          if (!missing(error) && !(error instanceof OutputError && error.status === 403)) throw error
        }
      }
    } catch (error) {
      if (!missing(error) || dir === '') throw error
    }
  }
  assets.sort((a, b) => b.mtimeMs - a.mtimeMs || a.relativePath.localeCompare(b.relativePath))
  return { assets, folders: folders.sort((a, b) => a.localeCompare(b)), outputDir: configured }
}

/** Page only the thumbnails, not filesystem membership or select-all. */
export async function scanOutput(configured: string, metadata: AssetRecord[], query: OutputQuery = {}): Promise<OutputPage> {
  const snapshot = await scanOutputSnapshot(configured, metadata, query.folder ?? '')
  const pageSize = Math.max(1, Math.min(60, Math.trunc(query.pageSize ?? 60) || 60))
  const total = snapshot.assets.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(totalPages, Math.max(1, Math.trunc(query.page ?? 1) || 1))
  return { ...snapshot, assets: snapshot.assets.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages }
}

export const MAX_BATCH_DELETE = 200
export interface OutputSelectionItem { relativePath: string; filename: string; version: string }
export interface OutputSelection { items: OutputSelectionItem[]; total: number; outputDir: string; limit: number }

/** Explicit select-all is one read-only snapshot of ALL matching images, not
 * just the visible page. No mutation and no silently truncated selection. */
export async function listOutputSelection(configured: string, folder = ''): Promise<OutputSelection> {
  const snapshot = await scanOutputSnapshot(configured, [], folder)
  const items = snapshot.assets.filter((asset) => mediaKind(asset.relativePath) === 'image')
    .map(({ relativePath, filename, version }) => ({ relativePath, filename, version }))
  return { items, total: items.length, outputDir: configured, limit: MAX_BATCH_DELETE }
}

/** Only the selected file is ever unlinked. A stale confirmation must not
 * delete a newly replaced file. Metadata cleanup runs AFTER verified deletion;
 * if unlink fails, it is never called. No recursive removal or shell; the
 * batch coordinator below invokes this exact guard once per selected file.
 * Permanent removal is explicitly disclosed in the UI confirmation. */
export async function deleteOutputMedia(configured: string, path: string, version: string, cleanMetadata: (path: string) => Promise<void>): Promise<'deleted' | 'missing'> {
  const root = await outputRoot(configured)
  const rel = outputRelativePath(path)
  if (mediaKind(rel) === undefined) throw new OutputError('只能删除媒体文件 / Only media files may be deleted')
  let file: { target: string; stat: Stats }
  try { file = await safeOutputPath(root, rel) } catch (error) {
    if (!missing(error)) throw error
    await cleanMetadata(rel)
    return 'missing'
  }
  if (version === '' || outputVersion(root, rel, file.stat) !== version) throw new OutputError('文件已改变，请刷新后重新确认 / File changed; refresh and confirm again', 409)
  // Recheck immediately before the destructive operation, including ancestors.
  file = await safeOutputPath(root, rel)
  if (outputVersion(root, rel, file.stat) !== version) throw new OutputError('文件已改变，请刷新 / File changed; refresh', 409)
  try { await unlink(file.target) } catch (error) {
    if (!missing(error)) throw error
  }
  try {
    await safeOutputPath(root, rel)
    throw new OutputError('文件仍存在（可能已被替换），未报告成功 / File still exists; deletion not reported as successful', 409)
  } catch (error) { if (!missing(error)) throw error }
  await cleanMetadata(rel)
  return 'deleted'
}

export interface BatchDeleteItem { relativePath: string; version: string }
export interface BatchDeleteResult {
  relativePath: string
  filename: string
  status: 'deleted' | 'missing' | 'failed'
  error?: string
}
export interface BatchDeleteReport {
  requested: number; deleted: number; missing: number; failed: number
  results: BatchDeleteResult[]
}

/** Validate the WHOLE request shape, duplicate confirmations and limit before
 * touching anything. Unsafe paths/extensions are per-item failures later, so
 * one bad file cannot hide successful outcomes for other selected files. */
function batchDeleteItems(value: unknown): BatchDeleteItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 10_000) {
    throw new OutputError('必须提供非空文件列表 / A non-empty file list is required')
  }
  const unique = new Map<string, BatchDeleteItem>()
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)
      || typeof item.relativePath !== 'string' || item.relativePath === '' || item.relativePath.length > 32_767
      || typeof item.version !== 'string' || item.version === '' || item.version.length > 128) {
      throw new OutputError('每项必须包含 relativePath 和 version / Each item requires relativePath and version')
    }
    const path = item.relativePath.replace(/\\/g, '/')
    const key = process.platform === 'win32' ? path.toLowerCase() : path
    const previous = unique.get(key)
    if (previous !== undefined && previous.version !== item.version) {
      throw new OutputError('同一路径包含不同确认版本，请刷新 / Conflicting versions for the same path; refresh', 409)
    }
    if (previous === undefined) unique.set(key, { relativePath: path, version: item.version })
  }
  if (unique.size > MAX_BATCH_DELETE) {
    throw new OutputError(`一次最多删除 ${MAX_BATCH_DELETE} 个不同文件 / At most ${MAX_BATCH_DELETE} unique files per batch`, 413)
  }
  return [...unique.values()]
}

/** Dedicated batch API coordinator, never prompt/workflow based. Bound the
 * work and process sequentially, revalidating every actual file through the
 * single-file deletion routine. No batch-wide index removal, no auto retries.
 * Only images are eligible here; existing single-file video/audio is unchanged.
 * The caller MUST rescan after this returns, including partial failures. */
export async function deleteOutputBatch(configured: string, value: unknown, cleanMetadata: (path: string) => Promise<void>): Promise<BatchDeleteReport> {
  const items = batchDeleteItems(value)
  const report: BatchDeleteReport = { requested: items.length, deleted: 0, missing: 0, failed: 0, results: [] }
  for (const item of items) {
    const filename = item.relativePath.split('/').pop() ?? item.relativePath
    try {
      const path = outputRelativePath(item.relativePath)
      if (mediaKind(path) !== 'image') throw new OutputError('批量删除只允许图片文件 / Batch deletion is limited to image files')
      const status = await deleteOutputMedia(configured, path, item.version, cleanMetadata)
      report[status] += 1
      report.results.push({ relativePath: item.relativePath, filename, status })
    } catch (error) {
      report.failed += 1
      report.results.push({ relativePath: item.relativePath, filename, status: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
  }
  return report
}
