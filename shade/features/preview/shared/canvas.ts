import * as z from 'zod'

/*
 * The canvas protocol (decision 0021): `postMessage` between the website editor in the admin and the frontend's edit
 * route in its iframe, version 2 of the preview bridge (bridge.ts is version 1, which the theme and layout screens
 * keep until C9). The admin owns the tree: it sends the whole draft once (`tree`), then each change as tree operations
 * (`patch`) on the revision the canvas has; the canvas applies them to its copy, has the frontend's server render it
 * in edit mode, and swaps in what changed. Nodes are addressed by id, with the component instances around them when
 * they stand inside one (`instance`, outermost first, as the renderer's `data-shade-instance`).
 *
 * The origin rules are bridge.ts's, on both sides: an explicit `targetOrigin`, never `'*'`; a message is taken only
 * from the expected origin and window (the canvas: `window.parent`; the admin: the iframe's `contentWindow`); every
 * message is parsed with its schema and dropped when it fails; outside an iframe the canvas stays inert; the edit
 * route answers with `frame-ancestors <admin origin>`.
 *
 * The canvas renders nothing it was not given by the admin and its own server, and styles only as the editor's compiled
 * CSS (`styles`), in a constructed style sheet (`document.adoptedStyleSheets`): what a patch holds is checked by the
 * tree's operations as it is applied, and again by the renderer (the stored tree read with its schema) on the server.
 */

export const CANVAS_PROTOCOL_VERSION = 2

/** Distributive helper: a message without the envelope fields, for senders. */
export type BridgePayload<M> = M extends unknown ? Omit<M, 'source' | 'v'> : never

const envelope = {
  source: z.literal('shade'),
  v: z.literal(CANVAS_PROTOCOL_VERSION)
}

/** The names every object has from `Object.prototype` (`constructor`, `__proto__`…), and `prototype`: never a node's id. */
const OBJECT_MEMBERS: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])

/**
 * A node's id, as the tree's own `NodeId` (`@shadestack/tree`) takes it: 1–64 url-safe characters, no object member.
 * Written here so core's protocol needs no tree package; the tree's operations check every id again as they apply it.
 */
const NodeId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).refine(id => !OBJECT_MEMBERS.has(id), 'This name is reserved (constructor, prototype, toString and the like)')

/** The component instances around a node, outermost first (`hero/button`), as the renderer marks them. */
const Instance = z.string().min(1).max(64 * 8 + 7).regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/)

/** A draft's revision: the admin counts its changes, the canvas says which one it rendered. */
const Revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

/** Where a node goes (`Position` of `@shadestack/tree`). */
const Position = z.strictObject({
  parentId: NodeId.nullable(),
  list: z.string().min(1).max(64).optional(),
  index: z.number().int().min(0).max(100_000)
})

/**
 * A tree operation (`@shadestack/tree`'s operations): what the editor did, replayed by the canvas on its copy. Only the
 * ones that give the same tree wherever they are applied: a copy is an `insert` of a node the admin made.
 */
export const CanvasOperation = z.discriminatedUnion('op', [
  /** A node, as `insertNode` takes it (checked there). */
  z.strictObject({ op: z.literal('insert'), node: z.unknown(), position: Position }),
  z.strictObject({ op: z.literal('move'), id: NodeId, position: Position }),
  z.strictObject({ op: z.literal('remove'), id: NodeId }),
  /** Fields of the node, as `updateNode` takes them (checked there). */
  z.strictObject({ op: z.literal('update'), id: NodeId, patch: z.record(z.string(), z.unknown()) })
])
export type CanvasOperation = z.infer<typeof CanvasOperation>

/** Admin → canvas. */
export const EditorToCanvasMessage = z.discriminatedUnion('type', [
  /** The whole draft tree, as stored (checked by the renderer), at `revision`: after `ready` and on `resync`. */
  z.strictObject({ ...envelope, type: z.literal('tree'), tree: z.unknown(), revision: Revision }),
  /** Changes since `base`, which make `revision`. A canvas on another revision asks for the tree (`resync`). */
  z.strictObject({ ...envelope, type: z.literal('patch'), base: Revision, revision: Revision, operations: z.array(CanvasOperation).min(1).max(200) }),
  /** The selected node (`null` clears), with a label for its outline (its tag or component). */
  z.strictObject({ ...envelope, type: z.literal('select'), id: NodeId.nullable(), instance: Instance.optional(), label: z.string().max(80).optional() }),
  /** The node hovered in the editor's panels. */
  z.strictObject({ ...envelope, type: z.literal('hover'), id: NodeId.nullable(), instance: Instance.optional() }),
  z.strictObject({ ...envelope, type: z.literal('scroll-to'), id: NodeId, instance: Instance.optional() }),
  /** The colour mode to show (`data-shade-mode` on the page, decision 0015), or `null` for the visitor's own. */
  z.strictObject({ ...envelope, type: z.literal('mode'), mode: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).nullable() }),
  /** A renewed preview token, for the next renders. */
  z.strictObject({ ...envelope, type: z.literal('token'), token: z.string().min(1).max(2000) }),
  /**
   * The site's styles as the editor has them, unsaved changes included (editor plan C3): the CSS `compileStyles`
   * wrote, output check passed, in the admin. The canvas puts it in a constructed style sheet it adopts, in place of
   * the page's `<style data-shade-styles>` (the CSS the last publish compiled). Never holds `<`.
   */
  z.strictObject({ ...envelope, type: z.literal('styles'), css: z.string().max(2_000_000).refine(css => !css.includes('<')) }),
  /**
   * Plays interactions on the canvas (editor plan C7): a page's interactions JSON as `pageInteractions` writes it
   * (`@shadestack/interactions`, checked again by its runtime), its nodes found by their `data-shade-interaction` keys,
   * which edit mode writes on every element. They play as their triggers say: the editor sends the one it previews
   * as starting on load. `null` stops what plays; so does the next render.
   */
  z.strictObject({ ...envelope, type: z.literal('play'), interactions: z.unknown() }),
  /**
   * Nodes to outline besides the selection (editor plan C8: what a version changed), on the page (no instance);
   * an empty list clears them.
   */
  z.strictObject({ ...envelope, type: z.literal('marks'), ids: z.array(NodeId).max(200) })
])
export type EditorToCanvasMessage = z.infer<typeof EditorToCanvasMessage>

/** Canvas → admin. */
export const CanvasToEditorMessage = z.discriminatedUnion('type', [
  /** The canvas is listening: the admin sends the tree, the selection and the mode. */
  z.strictObject({ ...envelope, type: z.literal('ready') }),
  /** A node was clicked: the outermost component instance around it, else the node itself. */
  z.strictObject({ ...envelope, type: z.literal('select'), id: NodeId }),
  z.strictObject({ ...envelope, type: z.literal('hover'), id: NodeId.nullable() }),
  /** The canvas shows `revision`. */
  z.strictObject({ ...envelope, type: z.literal('rendered'), revision: Revision }),
  /** The canvas can't apply a patch (another revision, or an operation it refused): send the tree. */
  z.strictObject({ ...envelope, type: z.literal('resync'), have: Revision.nullable() }),
  /** Rendering failed: the preview link expired, or the frontend's server answered with an error. */
  z.strictObject({ ...envelope, type: z.literal('error'), reason: z.enum(['expired', 'failed']) })
])
export type CanvasToEditorMessage = z.infer<typeof CanvasToEditorMessage>

/** The body of the edit route's render request: the token and the draft tree, checked by the renderer. */
export const CanvasRenderBody = z.strictObject({
  token: z.string().min(1).max(2000),
  tree: z.unknown()
})
export type CanvasRenderBody = z.infer<typeof CanvasRenderBody>
