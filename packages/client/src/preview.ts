/**
 * The preview bridge to SHADE's visual editor, for a site in any framework (decision 0017). The site's preview route
 * renders the draft with every block in an element with `data-block-id` (a renderer does this with `preview: true`),
 * and starts the bridge in the browser. The protocol is `AdminToPreviewMessage` / `PreviewToAdminMessage`.
 *
 * The bridge draws hover and selection outlines over the blocks, selects a block on click, mirrors hovering, reports
 * the block at the top while scrolling, scrolls to a block on request, and applies the theme editor's unsaved theme and
 * custom CSS. What depends on the framework is passed in:
 * - `onUpdate(content, media, token)`: the editor's unsaved blocks; render them (on the server or in the browser) and
 *   call `redraw()` after the DOM changed.
 * - `onLayout(layout, token)`: the layout editor's unsaved header or footer (optional).
 */
import { fontFacesCss, themeToCss } from '@shadestack/core/blocks'
import {
  AdminToPreviewMessage,
  BRIDGE_PROTOCOL_VERSION,
  type BlockNode,
  type BridgePayload,
  type PreviewToAdminMessage,
  type PublishedMedia
} from '@shadestack/core/schema'

export interface PreviewBridgeOptions {
  /** Origin of the SHADE admin: the only origin allowed to talk to this page. */
  adminOrigin: string
  pageId: string
  /** The editor's unsaved blocks, to render. Called one at a time; the newest content wins while one runs. */
  onUpdate?: (content: BlockNode[], media: Record<string, PublishedMedia>, token: string | null) => Promise<void> | void
  /** The layout editor's unsaved header or footer. */
  onLayout?: (layout: { navigation?: unknown, footer?: unknown }, token: string | null) => Promise<void> | void
  /** Where the page's blocks are: scroll sync looks at its direct children. Default `main`. */
  container?: string
}

export interface PreviewBridge {
  /** Puts the outlines back on their blocks: call after the page's DOM changed. */
  redraw(): void
  /** The current preview token: from the page's address, renewed by the editor before it expires. */
  token(): string | null
  /** Stops listening and removes the outlines. */
  stop(): void
}

const OVERLAY_CSS = `
.shade-overlay{position:absolute;pointer-events:none;z-index:2147483646;border-radius:2px;display:none}
.shade-overlay--hover{outline:1px dashed var(--color-primary,#2563eb);outline-offset:-1px}
.shade-overlay--selected{outline:2px solid var(--color-primary,#2563eb);outline-offset:-2px}
.shade-overlay__label{position:absolute;top:0;left:0;transform:translateY(-100%);background:var(--color-primary,#2563eb);color:var(--color-primary-contrast,#fff);font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:2px 2px 0 0;white-space:nowrap}
`

/** Starts the bridge. Does nothing (and returns a bridge that does nothing) outside the editor's iframe. */
export function connectPreview(options: PreviewBridgeOptions): PreviewBridge {
  if (typeof window === 'undefined' || window.parent === window) return { redraw: () => {}, token: () => null, stop: () => {} }
  const container = options.container ?? 'main'
  let selectedId: string | null = null
  let hoveredId: string | null = null
  let token = new URL(location.href).searchParams.get('token')

  const style = document.createElement('style')
  style.textContent = OVERLAY_CSS
  document.head.append(style)
  const overlay = (className: string): HTMLElement => {
    const element = document.createElement('div')
    element.className = `shade-overlay ${className}`
    const label = document.createElement('span')
    label.className = 'shade-overlay__label'
    element.append(label)
    document.body.append(element)
    return element
  }
  const overlays = { hover: overlay('shade-overlay--hover'), selected: overlay('shade-overlay--selected') }

  const send = (message: BridgePayload<PreviewToAdminMessage>): void => {
    window.parent.postMessage({ ...message, source: 'shade', v: BRIDGE_PROTOCOL_VERSION }, options.adminOrigin)
  }
  const blockElement = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`) : null)

  /** The visible box of a block: its wrapper may be `display: contents`, so measure its children. */
  const boxOf = (wrapper: HTMLElement): DOMRect | null => {
    const parts = wrapper.children.length ? [...wrapper.children] : [wrapper]
    const rects = parts.map(child => child.getBoundingClientRect()).filter(rect => rect.width || rect.height)
    if (!rects.length) return null
    const left = Math.min(...rects.map(rect => rect.left))
    const top = Math.min(...rects.map(rect => rect.top))
    return new DOMRect(left, top, Math.max(...rects.map(rect => rect.right)) - left, Math.max(...rects.map(rect => rect.bottom)) - top)
  }

  const place = (element: HTMLElement, id: string | null, withLabel: boolean) => {
    const wrapper = blockElement(id)
    const box = wrapper ? boxOf(wrapper) : null
    if (!wrapper || !box) {
      element.style.display = 'none'
      return
    }
    Object.assign(element.style, {
      display: 'block',
      left: `${box.left + window.scrollX}px`,
      top: `${box.top + window.scrollY}px`,
      width: `${box.width}px`,
      height: `${box.height}px`
    })
    const label = element.firstElementChild as HTMLElement
    label.textContent = withLabel ? wrapper.dataset.blockType ?? '' : ''
    label.style.display = withLabel ? 'block' : 'none'
  }

  const redraw = () => {
    place(overlays.selected, selectedId, true)
    place(overlays.hover, hoveredId !== selectedId ? hoveredId : null, false)
  }

  const setHover = (id: string | null, notify: boolean) => {
    if (id === hoveredId) return
    hoveredId = id
    redraw()
    if (notify) send({ type: 'hover', id })
  }

  const onClick = (event: MouseEvent) => {
    const wrapper = (event.target as Element | null)?.closest<HTMLElement>('[data-block-id]')
    if (!wrapper) return
    // Inside the editor a click selects; links and buttons do not act.
    event.preventDefault()
    event.stopPropagation()
    selectedId = wrapper.dataset.blockId!
    redraw()
    send({ type: 'select', id: selectedId })
  }
  const onHover = (event: MouseEvent) => setHover((event.target as Element | null)?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId ?? null, true)
  const onLeave = () => setHover(null, true)

  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  let lastTop: string | null = null
  const onScroll = () => {
    redraw()
    if (scrollTimer) return
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined
      const top = [...document.querySelectorAll<HTMLElement>(`${container} > [data-block-id]`)].find((wrapper) => {
        const box = boxOf(wrapper)
        return box && box.bottom > 80
      })
      const id = top?.dataset.blockId ?? null
      if (id !== lastTop) {
        lastTop = id
        send({ type: 'scroll-sync', id })
      }
    }, 150)
  }

  /** Runs `task` one at a time; while one runs only the newest waiting input is kept. */
  const latestOnly = <T>(task: (input: T) => Promise<void> | void) => {
    let running = false
    let waiting: { input: T } | null = null
    return async (input: T) => {
      waiting = { input }
      if (running) return
      running = true
      try {
        while (waiting) {
          const next: { input: T } = waiting
          waiting = null
          await task(next.input)
          redraw()
        }
      } finally {
        running = false
      }
    }
  }
  const update = latestOnly<{ content: BlockNode[], media: Record<string, PublishedMedia> }>(next => options.onUpdate?.(next.content, next.media, token))
  const layout = latestOnly<{ navigation?: unknown, footer?: unknown }>(next => options.onLayout?.(next, token))

  const styleTag = (find: () => HTMLStyleElement | null, create: () => HTMLStyleElement, css: string) => {
    const element = find() ?? create()
    element.textContent = css
    redraw()
  }

  const onMessage = (event: MessageEvent): void => {
    if (event.origin !== options.adminOrigin || event.source !== window.parent) return
    const parsed = AdminToPreviewMessage.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    switch (message.type) {
      case 'select':
        selectedId = message.id
        redraw()
        break
      case 'hover':
        setHover(message.id, false)
        break
      case 'update':
        void update({ content: message.content, media: message.media })
        break
      case 'scroll-to': {
        const wrapper = blockElement(message.id)
        ;(wrapper?.firstElementChild ?? wrapper)?.scrollIntoView({ block: 'center', behavior: message.behavior === 'instant' ? 'instant' : 'smooth' })
        break
      }
      case 'theme':
        // The theme editor's tokens, as one rule after the page's own theme rule (later rules win).
        styleTag(() => document.getElementById('shade-theme-preview') as HTMLStyleElement | null, () => {
          const element = document.createElement('style')
          element.id = 'shade-theme-preview'
          document.head.append(element)
          return element
        }, fontFacesCss(message.fontFaces ?? []) + themeToCss(message.theme))
        break
      case 'css':
        // The unsaved custom CSS in place of the site's own (`style[data-client-css]`, last in the body).
        styleTag(() => document.querySelector<HTMLStyleElement>('style[data-client-css]'), () => {
          const element = document.createElement('style')
          element.dataset.clientCss = ''
          document.body.append(element)
          return element
        }, message.css)
        break
      case 'token':
        token = message.token
        break
      case 'layout':
        void layout({ navigation: message.navigation, footer: message.footer })
        break
    }
  }

  window.addEventListener('message', onMessage)
  document.addEventListener('click', onClick, true)
  document.addEventListener('mouseover', onHover)
  document.addEventListener('mouseleave', onLeave)
  window.addEventListener('resize', redraw)
  window.addEventListener('scroll', onScroll, { passive: true })
  send({ type: 'ready', pageId: options.pageId })

  return {
    redraw,
    token: () => token,
    stop() {
      window.removeEventListener('message', onMessage)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('mouseover', onHover)
      document.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('resize', redraw)
      window.removeEventListener('scroll', onScroll)
      overlays.hover.remove()
      overlays.selected.remove()
      style.remove()
    }
  }
}
