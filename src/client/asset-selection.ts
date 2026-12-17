/** Pure per-path selection operations. A selected version is a user decision,
 * never silently rebound to a newly scanned file at the same relative path. */
export interface SelectedAssetRef { relativePath: string; filename: string; version: string }
export type AssetSelection = Map<string, SelectedAssetRef>
export const ASSET_BATCH_LIMIT = 200

export function toggleAssetSelection(current: AssetSelection, item: SelectedAssetRef): AssetSelection {
  const next = new Map(current)
  if (next.has(item.relativePath)) next.delete(item.relativePath)
  else next.set(item.relativePath, { relativePath: item.relativePath, filename: item.filename, version: item.version })
  return next
}

/** Full-filter selection is not truncated to the deletion limit; existing
 * confirmations keep their old versions until explicitly deselected/reselected. */
export function mergeAssetSelection(current: AssetSelection, items: SelectedAssetRef[]): AssetSelection {
  const next = new Map(current)
  for (const item of items) {
    if (!next.has(item.relativePath)) next.set(item.relativePath, { ...item })
  }
  return next
}

export interface BatchAssetResult {
  relativePath: string
  filename: string
  status: 'deleted' | 'missing' | 'failed'
  error?: string
}

/** Keep ONLY failed refs from the confirmed snapshot, not fresh scan versions.
 * Missing/unknown result rows are retained as failures by the UI validator. */
export function failedAssetSelection(items: SelectedAssetRef[], results: BatchAssetResult[]): AssetSelection {
  const failed = new Set(results.filter((item) => item.status === 'failed').map((item) => item.relativePath))
  return new Map(items.filter((item) => failed.has(item.relativePath)).map((item) => [item.relativePath, item]))
}
