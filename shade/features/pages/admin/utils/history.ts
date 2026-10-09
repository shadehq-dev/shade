import type { BlockTree } from '../../../../blocks/types'

/*
 * Undo/redo for the page editor, as pure functions over a small state object (useEditor applies them to its
 * reactive state). Trees are immutable (tree operations never mutate), so history keeps references, not copies.
 */

export const HISTORY_LIMIT = 100
/** Edits of the same block's props within this window become one undo step (typing in a field). */
export const COALESCE_MS = 1000

export interface History {
  tree: BlockTree
  /** Previous trees, most recent last. */
  undo: BlockTree[]
  redo: BlockTree[]
  /** The last commit's coalescing key and time (`props:<blockId>`), so typing makes one undo step. */
  last: { key: string, at: number } | null
}

export const emptyHistory = (tree: BlockTree = []): History => ({ tree, undo: [], redo: [], last: null })

/**
 * Records `next` as the new tree. The same `key` within COALESCE_MS replaces the current step instead of adding
 * one. A commit that changes nothing (same reference) is ignored.
 */
export function commit(history: History, next: BlockTree, key: string | null = null, now = Date.now()): History {
  if (next === history.tree) return history
  const coalesce = key !== null && history.last?.key === key && now - history.last.at < COALESCE_MS && history.undo.length > 0
  const undo = coalesce ? history.undo : [...history.undo, history.tree].slice(-HISTORY_LIMIT)
  return { tree: next, undo, redo: [], last: key === null ? null : { key, at: now } }
}

export function undo(history: History): History {
  const previous = history.undo.at(-1)
  if (previous === undefined) return history
  return { tree: previous, undo: history.undo.slice(0, -1), redo: [...history.redo, history.tree], last: null }
}

export function redo(history: History): History {
  const next = history.redo.at(-1)
  if (next === undefined) return history
  return { tree: next, undo: [...history.undo, history.tree], redo: history.redo.slice(0, -1), last: null }
}
