import { describe, expect, it } from 'vitest'
import type { BlockTree } from '../../../../blocks/types'
import { commit, COALESCE_MS, emptyHistory, HISTORY_LIMIT, redo, undo } from './history'

const tree = (label: string): BlockTree => [{ id: label, type: 'spacer', variant: 'space', props: { size: 'md' } }]

describe('editor history', () => {
  it('undoes and redoes, and a new change clears redo', () => {
    const a = tree('a')
    const b = tree('b')
    const c = tree('c')
    let history = commit(commit(emptyHistory(a), b), c)
    history = undo(history)
    expect(history.tree).toBe(b)
    history = undo(history)
    expect(history.tree).toBe(a)
    expect(undo(history)).toBe(history)
    history = redo(history)
    expect(history.tree).toBe(b)
    history = commit(history, tree('d'))
    expect(history.redo).toEqual([])
    expect(redo(history)).toBe(history)
  })

  it('makes one step of quick edits to the same block', () => {
    const start = tree('start')
    let history = commit(emptyHistory(start), tree('h'), 'props:x', 0)
    history = commit(history, tree('he'), 'props:x', 300)
    history = commit(history, tree('hel'), 'props:x', 600)
    expect(history.undo).toEqual([start])
    // Another block, or a pause, starts a new step.
    history = commit(history, tree('other'), 'props:y', 700)
    history = commit(history, tree('later'), 'props:y', 700 + COALESCE_MS + 1)
    expect(history.undo).toHaveLength(3)
  })

  it('ignores commits that change nothing, and keeps at most HISTORY_LIMIT steps', () => {
    const start = tree('start')
    expect(commit(emptyHistory(start), start)).toEqual(emptyHistory(start))
    let history = emptyHistory(start)
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) history = commit(history, tree(String(i)))
    expect(history.undo).toHaveLength(HISTORY_LIMIT)
  })
})
