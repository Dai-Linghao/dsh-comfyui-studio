/** A single window-local draft survives tab changes and switching between the floating and full editor.
 * Never write prompts, file paths or embedded credentials to browser storage. */
import { useSyncExternalStore } from 'react'
import type { WorkflowDraft } from './panel.tsx'
import { parseGraph } from './graph-model.ts'

export type EditorMode = 'geCanvas' | 'wfParams' | 'geDetails' | 'JSON'
interface History {
  draft: WorkflowDraft | null; initial: WorkflowDraft | null; before: WorkflowDraft[]; after: WorkflowDraft[]; mode: EditorMode
}
const empty: History = { draft: null, initial: null, before: [], after: [], mode: 'geCanvas' }
let current = empty
const subscribers = new Set<() => void>()
function publish(next: History) { current = next; for (const f of subscribers) f() }
function subscribe(f: () => void) { subscribers.add(f); return () => { subscribers.delete(f) } }
const read = () => current
let last = '', time = 0
export function useDraft() {
  const state = useSyncExternalStore(subscribe, read, read)
  return {
    ...state,
    dirty: state.initial !== state.draft,
    open(draft: WorkflowDraft | null) {
      last = ''
      const graph = parseGraph(draft?.workflow)
      publish({ ...empty, draft, initial: draft, mode: graph && Object.keys(graph).length ? 'geCanvas' : 'JSON' })
    },
    switchMode(mode: EditorMode) { last = ''; publish({ ...current, mode }) },
    update(patch: Partial<WorkflowDraft>, key = '') {
      if (!current.draft || current.draft !== state.draft) return
      const now = Date.now()
      const merge = key && key === last && now - time < 550
      const before = merge ? current.before : [...current.before.slice(-39), current.draft]
      last = key; time = now
      publish({ ...current, before, after: [], draft: { ...current.draft, ...patch } })
    },
    undo() {
      last = ''
      const draft = current.before.at(-1)
      if (draft && current.draft) publish({ ...current, draft, before: current.before.slice(0, -1), after: [...current.after, current.draft] })
    },
    redo() {
      last = ''
      const draft = current.after.at(-1)
      if (draft && current.draft) publish({ ...current, draft, before: [...current.before, current.draft], after: current.after.slice(0, -1) })
    },
    saved() { if (current.draft === state.draft) publish(empty) },
  }
}
