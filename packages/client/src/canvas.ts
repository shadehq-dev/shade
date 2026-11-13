/**
 * The website editor's canvas (decision 0021), for a frontend in any framework: its edit route renders the draft with
 * `@shadestack/render` in edit mode (every element marked with `data-shade-node`) and starts `connectCanvas` in the
 * browser; its render route takes the draft from the canvas (`readCanvasRequest`) and answers with the same page's
 * HTML. The protocol is `EditorToCanvasMessage` / `CanvasToEditorMessage` (`@shadestack/tree/canvas`).
 *
 * The canvas keeps a copy of the editor's tree: the whole draft once, then each change as tree operations on the
 * revision it has (`applyEditorMessage`, which asks for the tree again when it can't apply them). After each change
 * the frontend's server renders the copy (`render`, one at a time, the newest change winning), and the canvas swaps in
 * the top-level nodes that changed. It draws the hover and selection outlines from the markers, selects on click
 * (inside the canvas links and buttons don't act), shows the colour mode the editor picks, and scrolls to a node on
 * request. Its own styles and the editor's go into constructed style sheets (`document.adoptedStyleSheets`), which a
 * Content-Security-Policy's `style-src` doesn't restrict: the page needs no `'unsafe-inline'` styles. Zod runs without
 * compiled parsers here (`@shadestack/tree/jitless`, imported first), so the tree's schemas never try `new Function`,
 * which a policy without `'unsafe-eval'` refuses.
 */
import '@shadestack/tree/jitless'
import { CANVAS_PROTOCOL_VERSION, CanvasRenderBody, EditorToCanvasMessage, type BridgePayload, type CanvasOperation, type CanvasToEditorMessage } from '@shadestack/tree/canvas'
import { startInteractions, type InteractionsRuntime } from '@shadestack/interactions/runtime'
import { insertNode, migrateTree, moveNode, NodeTree, removeNode, updateNode, type NodePatch, type TreeNode } from '@shadestack/tree'

// ─── the draft: what a message does to the canvas's copy (no DOM) ─────────────────────────────────────────────────

/** The canvas's copy of the editor's draft. `tree` is null when the given tree can't be read (the server says why). */
export interface CanvasDraft {
  /** The tree as given, for the render request. */
  given: unknown
  tree: NodeTree | null
  revision: number
}

/** What a `tree` or `patch` message gives: a new draft to render, or a request for the whole tree. */
export type DraftChange = { kind: 'render', draft: CanvasDraft } | { kind: 'resync', have: number | null }

/** A stored tree, migrated and read with its schema; null when it can't be. */
function readTree(given: unknown): NodeTree | null {
  const migrated = migrateTree(given)
  if (!migrated.ok) return null
  const parsed = NodeTree.safeParse(migrated.tree)
  return parsed.success ? parsed.data : null
}

/** One operation on the tree; throws for one the tree's operations refuse. */
function applyOperation(tree: NodeTree, operation: CanvasOperation): NodeTree {
  const position = (given: { parentId: string | null, list?: string | undefined, index: number }) => ({ parentId: given.parentId, index: given.index, ...(given.list ? { list: given.list as never } : {}) })
  switch (operation.op) {
    case 'insert': return insertNode(tree, operation.node as TreeNode, position(operation.position))
    case 'move': return moveNode(tree, operation.id, position(operation.position))
    case 'remove': return removeNode(tree, operation.id)
    case 'update': return updateNode(tree, operation.id, operation.patch as NodePatch)
  }
}

/**
 * The draft after a `tree` or `patch` message. A patch on another revision than the canvas has, on a tree it couldn't
 * read, or with an operation the tree refuses changes nothing: the canvas asks for the whole tree instead.
 */
export function applyEditorMessage(draft: CanvasDraft | null, message: EditorToCanvasMessage & { type: 'tree' | 'patch' }): DraftChange {
  if (message.type === 'tree') return { kind: 'render', draft: { given: message.tree, tree: readTree(message.tree), revision: message.revision } }
  if (!draft?.tree || draft.revision !== message.base) return { kind: 'resync', have: draft?.revision ?? null }
  try {
    const tree = message.operations.reduce(applyOperation, draft.tree)
    return { kind: 'render', draft: { given: tree, tree, revision: message.revision } }
  } catch {
    return { kind: 'resync', have: draft.revision }
  }
}

// ─── the render route (on the frontend's server) ─────────────────────────────────────────────────────────────────

/** The most a render request may hold. */
const MAX_BODY = 2_000_000

/**
 * The headers of the edit route's page and of its render answers: never cached or indexed, framed only by the admin,
 * and its address (with the preview token) never sent on as a referrer.
 */
export function canvasHeaders(adminOrigin: string): Record<string, string> {
  const origin = new URL(adminOrigin).origin
  return { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'content-security-policy': `frame-ancestors ${origin}` }
}

/**
 * Reads the edit route's render request (a Web `Request`, as every framework's server route gets): a POST from the
 * canvas itself (same host), at most 2 MB, with a token and a tree. Gives the body, or the response to answer with:
 * 405, 403, 413 or 400. The token is the preview token, checked by SHADE when the route reads the page with it.
 */
export async function readCanvasRequest(request: Request): Promise<CanvasRenderBody | Response> {
  const plain = (status: number, text: string, headers: Record<string, string> = {}) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers } })
  if (request.method !== 'POST') return plain(405, 'Method not allowed', { allow: 'POST' })
  // Only the canvas calls this, from the same host (the server may sit behind a proxy, so not the request's URL).
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host')) return plain(403, 'Forbidden')
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return plain(413, 'The draft is too large')
  const text = await request.text()
  if (text.length > MAX_BODY) return plain(413, 'The draft is too large')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return plain(400, 'Invalid draft')
  }
  const parsed = CanvasRenderBody.safeParse(json)
  return parsed.success ? parsed.data : plain(400, 'Invalid draft')
}

// ─── the canvas (in the browser) ─────────────────────────────────────────────────────────────────────────────────

/** What a render gives: the page's nodes as HTML, or why it failed. */
export type CanvasRender = { html: string } | { error: 'expired' | 'failed' }

export interface CanvasOptions {
  /** Origin of the SHADE admin (an address of it does: only its origin counts), the only origin allowed to talk to this page. */
  adminOrigin: string
  /**
   * Renders the draft on the frontend's server in edit mode: POST `{ token, tree }` to the render route and give its
   * HTML (`{ error: 'expired' }` for a 401). Called one at a time; the newest draft wins while one runs.
   */
  render: (body: CanvasRenderBody) => Promise<CanvasRender>
  /** The element holding the page's nodes. Default `main`. */
  container?: string
}

export interface Canvas {
  /** Puts the outlines back on their nodes: call after the page's DOM changed. */
  redraw(): void
  /** Stops listening and removes the outlines. */
  stop(): void
}

const OVERLAY_CSS = `
.shade-canvas-overlay{position:absolute;pointer-events:none;z-index:2147483646;border-radius:2px;display:none}
.shade-canvas-overlay--hover{outline:1px dashed #2563eb;outline-offset:-1px}
.shade-canvas-overlay--selected{outline:2px solid #2563eb;outline-offset:-2px}
.shade-canvas-overlay--marked{outline:2px dashed #d97706;outline-offset:-2px}
.shade-canvas-overlay__label{position:absolute;top:0;left:0;transform:translateY(-100%);background:#2563eb;color:#fff;font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:2px 2px 0 0;white-space:nowrap}
`

/** The node a click or hover means: the outermost component instance around the element, else its own node. */
function nodeOf(target: EventTarget | null): string | null {
  const element = target instanceof Element ? target.closest<HTMLElement>('[data-shade-node]') : null
  if (!element) return null
  return element.dataset.shadeInstance?.split('/')[0] ?? element.dataset.shadeNode ?? null
}

/** Starts the canvas. Does nothing (and returns a canvas that does nothing) outside the editor's iframe. */
export function connectCanvas(options: CanvasOptions): Canvas {
  if (typeof window === 'undefined' || window.parent === window) return { redraw: () => {}, stop: () => {} }
  const container = options.container ?? 'main'
  // An address with a path or a trailing slash, as canvasHeaders takes it: a message's origin is only ever the origin.
  const adminOrigin = new URL(options.adminOrigin).origin
  let token = new URL(location.href).searchParams.get('token')
  let draft: CanvasDraft | null = null
  let selected: { id: string, instance?: string | undefined, label?: string | undefined } | null = null
  let hovered: { id: string, instance?: string | undefined } | null = null
  /** Set by `stop`: a render still on its way, a message or a frame waiting then does nothing, so no overlay is left behind. */
  let stopped = false
  /** What the pointer is on: the selection shows its name only while the pointer is on it (or inside it). */
  let pointer: Node | null = null
  /** The interactions the editor last sent to preview (`play`), until it sends others or none. */
  let playing: InteractionsRuntime | null = null

  const adopt = (sheet: CSSStyleSheet) => {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  }
  const outlines = new CSSStyleSheet()
  outlines.replaceSync(OVERLAY_CSS)
  adopt(outlines)
  /** The editor's styles (`styles`), once it sent some: they replace the page's `<style data-shade-styles>`. */
  let styles: CSSStyleSheet | null = null
  const overlay = (className: string): HTMLElement => {
    const element = document.createElement('div')
    element.className = `shade-canvas-overlay ${className}`
    element.setAttribute('aria-hidden', 'true')
    const label = document.createElement('span')
    label.className = 'shade-canvas-overlay__label'
    element.append(label)
    document.body.append(element)
    return element
  }
  const overlays = { hover: overlay('shade-canvas-overlay--hover'), selected: overlay('shade-canvas-overlay--selected') }

  const send = (message: BridgePayload<CanvasToEditorMessage>): void => {
    if (stopped) return
    window.parent.postMessage({ ...message, source: 'shade', v: CANVAS_PROTOCOL_VERSION }, adminOrigin)
  }

  /** A node's element: on the page (no instance) or inside the instances named. */
  const elementOf = (target: { id: string, instance?: string | undefined } | null): HTMLElement | null => {
    if (!target) return null
    for (const element of document.querySelectorAll<HTMLElement>(`[data-shade-node="${CSS.escape(target.id)}"]`)) {
      if ((element.dataset.shadeInstance ?? undefined) === target.instance) return element
    }
    return null
  }

  /** The visible box of an element; a wrapper that takes no box (`display: contents`) is measured by its children. */
  const boxOf = (element: HTMLElement): DOMRect | null => {
    const own = element.getBoundingClientRect()
    if (own.width || own.height) return own
    const rects = [...element.children].map(child => child.getBoundingClientRect()).filter(rect => rect.width || rect.height)
    if (!rects.length) return null
    const left = Math.min(...rects.map(rect => rect.left))
    const top = Math.min(...rects.map(rect => rect.top))
    return new DOMRect(left, top, Math.max(...rects.map(rect => rect.right)) - left, Math.max(...rects.map(rect => rect.bottom)) - top)
  }

  const place = (element: HTMLElement, target: { id: string, instance?: string | undefined } | null, label: string | undefined) => {
    const node = elementOf(target)
    const box = node ? boxOf(node) : null
    if (!box) {
      element.style.display = 'none'
      return
    }
    Object.assign(element.style, { display: 'block', left: `${box.left + window.scrollX}px`, top: `${box.top + window.scrollY}px`, width: `${box.width}px`, height: `${box.height}px` })
    const text = element.firstElementChild as HTMLElement
    text.textContent = label ?? ''
    text.style.display = label ? 'block' : 'none'
  }

  /** The nodes the editor marked (`marks`), each with an overlay of its own. */
  let marked: string[] = []
  const markOverlays: HTMLElement[] = []
  const placeMarks = () => {
    while (markOverlays.length < marked.length) markOverlays.push(overlay('shade-canvas-overlay--marked'))
    markOverlays.forEach((element, index) => place(element, index < marked.length ? { id: marked[index]! } : null, undefined))
  }

  const redraw = () => {
    if (stopped) return
    placeMarks()
    const sameAsSelected = hovered && selected && hovered.id === selected.id && hovered.instance === selected.instance
    // The selection's name only while the pointer is on it: anywhere it sits it covers what is next to it, and the
    // editor's panel title and path name the selection anyway.
    const onSelected = !!pointer && !!elementOf(selected)?.contains(pointer)
    place(overlays.selected, selected, onSelected ? selected?.label : undefined)
    place(overlays.hover, sameAsSelected ? null : hovered, undefined)
  }

  /** Swaps in the top-level nodes that changed, so the rest of the page (and where it is scrolled to) stays. */
  const swap = (html: string) => {
    const root = document.querySelector(container)
    if (!root) return
    const next = document.createElement('template')
    next.innerHTML = html
    const before = [...root.childNodes]
    const after = [...next.content.childNodes]
    if (before.length !== after.length) {
      root.replaceChildren(...after)
      return
    }
    after.forEach((node, index) => {
      if (!before[index]!.isEqualNode(node)) before[index]!.replaceWith(node)
    })
  }

  // One render at a time; while one runs only the newest draft waits.
  let running = false
  let waiting: CanvasDraft | null = null
  const renderDraft = async (next: CanvasDraft) => {
    waiting = next
    if (running) return
    running = true
    try {
      while (waiting && !stopped) {
        const current: CanvasDraft = waiting
        waiting = null
        if (!token) {
          send({ type: 'error', reason: 'expired' })
          continue
        }
        const result = await options.render({ token, tree: current.given }).catch((): CanvasRender => ({ error: 'failed' }))
        if (stopped) return
        if ('error' in result) {
          send({ type: 'error', reason: result.error })
          continue
        }
        // New elements: a preview playing on the old ones stops.
        playing?.stop()
        playing = null
        swap(result.html)
        redraw()
        send({ type: 'rendered', revision: current.revision })
      }
    } finally {
      running = false
    }
  }

  const onMessage = (event: MessageEvent): void => {
    if (stopped) return
    if (event.origin !== adminOrigin || event.source !== window.parent) return
    const parsed = EditorToCanvasMessage.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    switch (message.type) {
      case 'tree':
      case 'patch': {
        const change = applyEditorMessage(draft, message)
        if (change.kind === 'resync') {
          send({ type: 'resync', have: change.have })
          break
        }
        draft = change.draft
        void renderDraft(change.draft)
        break
      }
      case 'select':
        selected = message.id ? { id: message.id, instance: message.instance, label: message.label } : null
        redraw()
        break
      case 'hover':
        hovered = message.id ? { id: message.id, instance: message.instance } : null
        redraw()
        break
      case 'scroll-to': {
        const element = elementOf({ id: message.id, instance: message.instance })
        ;(element && !(element.getBoundingClientRect().width || element.getBoundingClientRect().height) ? element.firstElementChild : element)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        break
      }
      case 'mode':
        if (message.mode) document.documentElement.dataset.shadeMode = message.mode
        else delete document.documentElement.dataset.shadeMode
        redraw()
        break
      case 'token':
        token = message.token
        break
      case 'marks':
        marked = message.ids
        redraw()
        break
      case 'play':
        // A preview from the editor's Motion tab (C7): what played before stops, the elements as their styles say.
        playing?.stop()
        playing = message.interactions === null ? null : startInteractions(message.interactions)
        break
      case 'styles':
        // The page's compiled styles, replaced by the editor's (unsaved ones too). An adopted sheet comes after the
        // page's own, so after the saved theme: the unsaved tokens win. The page's copy goes once this one holds them.
        if (!styles) {
          styles = new CSSStyleSheet()
          adopt(styles)
        }
        styles.replaceSync(message.css)
        document.querySelector('style[data-shade-styles]')?.remove()
        requestAnimationFrame(redraw)
        break
    }
  }

  const onClick = (event: MouseEvent) => {
    // Inside the canvas nothing navigates or submits: a click selects.
    event.preventDefault()
    event.stopPropagation()
    const id = nodeOf(event.target)
    if (id) send({ type: 'select', id })
  }
  const onSubmit = (event: Event) => event.preventDefault()
  // A right-click on a node asks the editor for its element menu there; Shift keeps the browser's own menu, and an empty
  // spot keeps it too. The menu key and Shift+F10 fire this as well, at no pointer: then the element's corner.
  const onContextMenu = (event: MouseEvent) => {
    if (event.shiftKey) return
    const id = nodeOf(event.target)
    if (!id) return
    event.preventDefault()
    event.stopPropagation()
    const element = event.target instanceof Element ? event.target.closest('[data-shade-node]') : null
    const box = element?.getBoundingClientRect()
    const fromKeyboard = event.clientX === 0 && event.clientY === 0 && box
    const x = fromKeyboard ? box.left : event.clientX
    const y = fromKeyboard ? box.bottom : event.clientY
    send({ type: 'contextmenu', id, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) })
  }
  let lastHover: string | null = null
  const onHover = (event: MouseEvent) => {
    const id = nodeOf(event.target)
    // Within one node the pointer stays inside the same nodes, so the selection's name needs no redraw either.
    pointer = event.target instanceof Node ? event.target : null
    if (id === lastHover) return
    lastHover = id
    hovered = id ? { id } : null
    redraw()
    send({ type: 'hover', id })
  }
  const onLeave = () => {
    lastHover = null
    pointer = null
    hovered = null
    redraw()
    send({ type: 'hover', id: null })
  }

  window.addEventListener('message', onMessage)
  document.addEventListener('click', onClick, true)
  document.addEventListener('submit', onSubmit, true)
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('mouseover', onHover)
  document.documentElement.addEventListener('mouseleave', onLeave)
  window.addEventListener('resize', redraw)
  window.addEventListener('scroll', redraw, { passive: true })
  send({ type: 'ready' })

  return {
    redraw,
    stop() {
      stopped = true
      waiting = null
      playing?.stop()
      window.removeEventListener('message', onMessage)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('submit', onSubmit, true)
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('mouseover', onHover)
      document.documentElement.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('resize', redraw)
      window.removeEventListener('scroll', redraw)
      overlays.hover.remove()
      overlays.selected.remove()
      for (const element of markOverlays) element.remove()
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== outlines)
    }
  }
}
