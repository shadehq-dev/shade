/**
 * Editor bridge for the /preview route, loaded only there. Talks to the admin's visual editor
 * through the protocol in @shadecms/schema (`AdminToPreviewMessage` / `PreviewToAdminMessage`).
 * Blocks are found through the `data-block-id` wrappers BlockRenderer adds in preview mode.
 *
 * - Outlines: hover (dashed) and selection (solid, with the block type as a label) are drawn on overlay
 *   elements positioned over the block, so block layouts are never affected.
 * - Clicks on a block select it in the editor (links do not navigate inside the editor); hovering mirrors.
 * - Scroll sync: the block at the top of the viewport is reported (throttled).
 * - `update`: the unsaved content is rendered by `POST /preview/fragment` and swapped into `<main>`, one
 *   request at a time (the latest content wins), keeping the scroll position.
 * - `theme`: the theme editor's tokens as CSS variables.
 * - `css`: the theme editor's unsaved custom CSS, in place of the site's own.
 * - `layout`: the layout editor's unsaved header or footer, rendered by `POST /preview/layout` and swapped in.
 */
import { fontFacesCss, themeToCss } from '@shadecms/shade/blocks'
import {
  AdminToPreviewMessage,
  BRIDGE_PROTOCOL_VERSION,
  type BridgePayload,
  type PreviewToAdminMessage
} from '@shadecms/shade/schema'

export interface PreviewBridgeOptions {
  /** Origin of the CMS (the only origin allowed to talk to this page). */
  cmsOrigin: string
  pageId: string
}

const OVERLAY_CSS = `
.shade-overlay{position:absolute;pointer-events:none;z-index:2147483646;border-radius:2px;display:none}
.shade-overlay--hover{outline:1px dashed var(--color-primary,#2563eb);outline-offset:-1px}
.shade-overlay--selected{outline:2px solid var(--color-primary,#2563eb);outline-offset:-2px}
.shade-overlay__label{position:absolute;top:0;left:0;transform:translateY(-100%);background:var(--color-primary,#2563eb);color:var(--color-primary-contrast,#fff);font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:2px 2px 0 0;white-space:nowrap}
`

let options: PreviewBridgeOptions
let selectedId: string | null = null
let hoveredId: string | null = null
const overlays = { hover: null as HTMLElement | null, selected: null as HTMLElement | null }

/** Starts the bridge. No-op outside an iframe. */
export function initPreviewBridge(bridgeOptions: PreviewBridgeOptions): void {
  if (window.parent === window) return
  options = bridgeOptions
  const style = document.createElement('style')
  style.textContent = OVERLAY_CSS
  document.head.append(style)
  overlays.hover = overlay('shade-overlay--hover')
  overlays.selected = overlay('shade-overlay--selected')

  window.addEventListener('message', handleMessage)
  document.addEventListener('click', onClick, true)
  document.addEventListener('mouseover', onHover)
  document.addEventListener('mouseleave', () => setHover(null, true))
  window.addEventListener('resize', redraw)
  window.addEventListener('scroll', onScroll, { passive: true })
  send({ type: 'ready', pageId: options.pageId })
}

function overlay(className: string): HTMLElement {
  const element = document.createElement('div')
  element.className = `shade-overlay ${className}`
  const label = document.createElement('span')
  label.className = 'shade-overlay__label'
  element.append(label)
  document.body.append(element)
  return element
}

const blockElement = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`) : null)

/** The visible box of a block: its wrapper is `display: contents`, so measure its children. */
function boxOf(wrapper: HTMLElement): DOMRect | null {
  const rects = [...wrapper.children].map(child => child.getBoundingClientRect()).filter(rect => rect.width || rect.height)
  if (!rects.length) return null
  const left = Math.min(...rects.map(rect => rect.left))
  const top = Math.min(...rects.map(rect => rect.top))
  return new DOMRect(left, top, Math.max(...rects.map(rect => rect.right)) - left, Math.max(...rects.map(rect => rect.bottom)) - top)
}

function place(element: HTMLElement | null, id: string | null, withLabel: boolean) {
  if (!element) return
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

function redraw() {
  place(overlays.selected, selectedId, true)
  place(overlays.hover, hoveredId !== selectedId ? hoveredId : null, false)
}

function onClick(event: MouseEvent) {
  const wrapper = (event.target as Element | null)?.closest<HTMLElement>('[data-block-id]')
  if (!wrapper) return
  // Inside the editor a click selects; links and buttons do not act.
  event.preventDefault()
  event.stopPropagation()
  selectedId = wrapper.dataset.blockId!
  redraw()
  send({ type: 'select', id: selectedId })
}

function onHover(event: MouseEvent) {
  const wrapper = (event.target as Element | null)?.closest<HTMLElement>('[data-block-id]')
  setHover(wrapper?.dataset.blockId ?? null, true)
}

function setHover(id: string | null, notify: boolean) {
  if (id === hoveredId) return
  hoveredId = id
  redraw()
  if (notify) send({ type: 'hover', id })
}

let scrollTimer: ReturnType<typeof setTimeout> | undefined
let lastTop: string | null = null
function onScroll() {
  redraw()
  if (scrollTimer) return
  scrollTimer = setTimeout(() => {
    scrollTimer = undefined
    const top = [...document.querySelectorAll<HTMLElement>('main > [data-block-id]')].find((wrapper) => {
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

/** Validates origin, source and shape, then dispatches. */
function handleMessage(event: MessageEvent): void {
  if (event.origin !== options.cmsOrigin || event.source !== window.parent) return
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
      void render(message.content, message.media)
      break
    case 'scroll-to':
      blockElement(message.id)?.firstElementChild?.scrollIntoView({ block: 'center', behavior: message.behavior === 'instant' ? 'instant' : 'smooth' })
      break
    case 'theme':
      // Web fonts added since the page loaded come with the message, with their files' addresses.
      applyTheme(fontFacesCss(message.fontFaces ?? []) + themeToCss(message.theme))
      break
    case 'css':
      applyClientCss(message.css)
      break
    case 'token':
      token = message.token
      break
    case 'layout':
      void renderLayout({ navigation: message.navigation, footer: message.footer })
      break
  }
}

// ─── live fragments ──────────────────────────────────────────────────────────────────────────────

let inFlight = false
let queued: { content: unknown, media: unknown } | null = null
/** The preview token: from the page's URL, then renewed by the editor (`token` message) before it expires. */
let token = new URL(location.href).searchParams.get('token')

/** Renders unsaved content on the server and swaps it in; the newest content wins, one request at a time. */
async function render(content: unknown, media: unknown): Promise<void> {
  queued = { content, media }
  if (inFlight) return
  inFlight = true
  try {
    while (queued) {
      const next = queued
      queued = null
      const response = await fetch('/preview/fragment', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, ...next })
      })
      if (!response.ok) continue
      const html = await response.text()
      const main = document.querySelector('main')
      if (!main) continue
      const scroll = window.scrollY
      main.innerHTML = html
      window.scrollTo({ top: scroll, behavior: 'instant' })
      redraw()
    }
  } finally {
    inFlight = false
  }
}

let layoutInFlight = false
let layoutQueued: { navigation?: unknown, footer?: unknown } | null = null

/**
 * The layout editor's unsaved header or footer (decision 0008): rendered on the server and swapped in for the page's
 * own header and footer; the newest wins, one request at a time.
 */
async function renderLayout(layout: { navigation?: unknown, footer?: unknown }): Promise<void> {
  layoutQueued = layout
  if (layoutInFlight) return
  layoutInFlight = true
  try {
    while (layoutQueued) {
      const next = layoutQueued
      layoutQueued = null
      const response = await fetch('/preview/layout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, ...next })
      })
      if (!response.ok) continue
      const template = document.createElement('template')
      template.innerHTML = await response.text()
      const header = template.content.querySelector('[data-layout-header] > *')
      const footer = template.content.querySelector('[data-layout-footer] > *')
      if (next.navigation && header) document.querySelector('header.site-header')?.replaceWith(header)
      if (next.footer && footer) document.querySelector('footer.site-footer')?.replaceWith(footer)
      redraw()
    }
  } finally {
    layoutInFlight = false
  }
}

/** The theme editor's tokens, as one rule after the page's own theme rule (later rules win). */
function applyTheme(css: string): void {
  let style = document.getElementById('shade-theme-preview')
  if (!style) {
    style = document.createElement('style')
    style.id = 'shade-theme-preview'
    document.head.append(style)
  }
  style.textContent = css
  redraw()
}

/**
 * The Theme screen's unsaved custom CSS, in place of the site's own (`style[data-client-css]`, last in the body, so it
 * wins over the theme and the blocks as on the built site).
 */
function applyClientCss(css: string): void {
  let style = document.querySelector<HTMLStyleElement>('style[data-client-css]')
  if (!style) {
    style = document.createElement('style')
    style.dataset.clientCss = ''
    document.body.append(style)
  }
  style.textContent = css
  redraw()
}

function send(message: BridgePayload<PreviewToAdminMessage>): void {
  window.parent.postMessage({ ...message, source: 'shade', v: BRIDGE_PROTOCOL_VERSION }, options.cmsOrigin)
}
