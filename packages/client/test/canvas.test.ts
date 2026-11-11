import { describe, expect, it } from 'vitest'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, EditorToCanvasMessage } from '@shadestack/tree/canvas'
import { NodeId, SCHEMA_VERSION, type TreeNode } from '@shadestack/tree'
import { applyEditorMessage, canvasHeaders, readCanvasRequest, type CanvasDraft } from '../src/canvas.ts'

const envelope = { source: 'shade', v: CANVAS_PROTOCOL_VERSION } as const
const heading = (id: string, words: string): TreeNode => ({ id, type: 'element', tag: 'h2', children: [{ id: `${id}-t`, type: 'text', value: { kind: 'literal', value: { en: words } } }] } as TreeNode)
const tree = { version: SCHEMA_VERSION, nodes: [heading('a', 'Sky'), heading('b', 'Bikes')] }
const loaded = (): CanvasDraft => {
  const change = applyEditorMessage(null, { ...envelope, type: 'tree', tree, revision: 3 })
  if (change.kind !== 'render') throw new Error('not rendered')
  return change.draft
}

describe('the canvas\'s draft (decision 0021)', () => {
  it('takes the whole tree, and applies patches on the revision it has', () => {
    const draft = loaded()
    expect(draft).toMatchObject({ revision: 3, given: tree })
    const change = applyEditorMessage(draft, {
      ...envelope,
      type: 'patch',
      base: 3,
      revision: 5,
      operations: [
        { op: 'move', id: 'b', position: { parentId: null, index: 0 } },
        { op: 'update', id: 'a', patch: { tag: 'h3' } },
        { op: 'insert', node: heading('c', 'Sails'), position: { parentId: null, index: 9 } },
        { op: 'remove', id: 'b' }
      ]
    })
    expect(change.kind).toBe('render')
    if (change.kind !== 'render') return
    expect(change.draft.revision).toBe(5)
    expect(change.draft.tree!.nodes.map(node => [node.id, (node as { tag: string }).tag])).toEqual([['a', 'h3'], ['c', 'h2']])
    // The original draft is left as it was.
    expect(draft.tree!.nodes.map(node => node.id)).toEqual(['a', 'b'])
  })

  it('asks for the whole tree for a patch on another revision, before any tree, or one the tree\'s operations refuse', () => {
    const patch = (base: number, operations: Extract<EditorToCanvasMessage, { type: 'patch' }>['operations'] = [{ op: 'remove', id: 'a' }]) => ({ ...envelope, type: 'patch' as const, base, revision: base + 1, operations })
    expect(applyEditorMessage(loaded(), patch(2))).toEqual({ kind: 'resync', have: 3 })
    expect(applyEditorMessage(null, patch(0))).toEqual({ kind: 'resync', have: null })
    expect(applyEditorMessage(loaded(), patch(3, [{ op: 'remove', id: 'nowhere' }]))).toEqual({ kind: 'resync', have: 3 })
    expect(applyEditorMessage(loaded(), patch(3, [{ op: 'insert', node: heading('a', 'Twice'), position: { parentId: null, index: 0 } }]))).toEqual({ kind: 'resync', have: 3 })
    expect(applyEditorMessage(loaded(), patch(3, [{ op: 'insert', node: { id: 'x', type: 'script' }, position: { parentId: null, index: 0 } }]))).toEqual({ kind: 'resync', have: 3 })
  })

  it('still renders a tree it can\'t read, so the server says why, but patches none onto it', () => {
    const change = applyEditorMessage(null, { ...envelope, type: 'tree', tree: { version: 99, nodes: 'nope' }, revision: 1 })
    expect(change).toMatchObject({ kind: 'render', draft: { tree: null, revision: 1 } })
    if (change.kind !== 'render') return
    expect(applyEditorMessage(change.draft, { ...envelope, type: 'patch', base: 1, revision: 2, operations: [{ op: 'remove', id: 'a' }] })).toEqual({ kind: 'resync', have: 1 })
  })
})

describe('the canvas protocol (decision 0021)', () => {
  it('takes only messages of its own version and shape, from either side', () => {
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'select', id: 'a', instance: 'hero/button', label: 'h2' }).success).toBe(true)
    expect(EditorToCanvasMessage.safeParse({ source: 'shade', v: 1, type: 'select', id: 'a' }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'select', id: 'a"]' }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'mode', mode: 'dark;}*{x' }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'styles', css: '.card{color:#fff}' }).success).toBe(true)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'styles', css: '</style><script>x()</script>' }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'patch', base: 0, revision: 1, operations: [{ op: 'duplicate', id: 'a' }] }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'tree', tree, revision: 0, extra: true }).success).toBe(false)
    // Outlines of what a version changed (C8): node ids only, at most 200.
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'marks', ids: ['a', 'b'] }).success).toBe(true)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'marks', ids: ['a"]'] }).success).toBe(false)
    expect(EditorToCanvasMessage.safeParse({ ...envelope, type: 'marks', ids: Array.from({ length: 201 }, (_, index) => `n${index}`) }).success).toBe(false)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'rendered', revision: 4 }).success).toBe(true)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'error', reason: 'something else' }).success).toBe(false)
    // A right-click on a node: its id and the point in the canvas's viewport, nothing else.
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'contextmenu', id: 'a', x: 120, y: 48.5 }).success).toBe(true)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'contextmenu', id: 'a', x: -1, y: 0 }).success).toBe(false)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'contextmenu', id: 'a', x: Number.NaN, y: 0 }).success).toBe(false)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'contextmenu', id: 'a"]', x: 1, y: 1 }).success).toBe(false)
    expect(CanvasToEditorMessage.safeParse({ ...envelope, type: 'contextmenu', id: 'a', x: 1, y: 1, html: '<b>' }).success).toBe(false)
  })

  it('takes the node ids the tree takes, written without the tree package', () => {
    for (const id of ['a', 'hero_1-x', 'x'.repeat(64), '', 'x'.repeat(65), 'a b', 'constructor', '__proto__', 'prototype', 'toString']) {
      const protocol = CanvasToEditorMessage.safeParse({ ...envelope, type: 'select', id }).success
      expect(protocol, id).toBe(NodeId.safeParse(id).success)
    }
  })
})

describe('the edit route\'s render request (decision 0021)', () => {
  const request = (body: string, headers: Record<string, string> = {}, method = 'POST') =>
    new Request('https://site.example/preview/canvas/render', { method, headers: { host: 'site.example', ...headers }, ...(method === 'POST' ? { body } : {}) })

  it('reads a token and a tree posted from the same host', async () => {
    expect(await readCanvasRequest(request(JSON.stringify({ token: 't', tree }), { origin: 'https://site.example' }))).toEqual({ token: 't', tree })
    expect(await readCanvasRequest(request(JSON.stringify({ token: 't', tree })))).toEqual({ token: 't', tree })
  })

  it('refuses another method, another origin, a body too large and one that isn\'t a draft', async () => {
    const status = async (given: Request) => {
      const result = await readCanvasRequest(given)
      return result instanceof Response ? result.status : 200
    }
    expect(await status(request('', {}, 'GET'))).toBe(405)
    expect(await status(request(JSON.stringify({ token: 't', tree }), { origin: 'https://evil.example' }))).toBe(403)
    expect(await status(request(JSON.stringify({ token: 't', tree: 'x'.repeat(2_000_001) })))).toBe(413)
    expect(await status(request('{nope'))).toBe(400)
    expect(await status(request(JSON.stringify({ tree })))).toBe(400)
    expect(await status(request(JSON.stringify({ token: 't', tree, more: 1 })))).toBe(400)
  })

  it('is never cached or indexed, and only the admin may frame the edit route', () => {
    expect(canvasHeaders('https://admin.example/some/path')).toEqual({
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      'content-security-policy': 'frame-ancestors https://admin.example'
    })
  })
})
