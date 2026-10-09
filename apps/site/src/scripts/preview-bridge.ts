/**
 * Editor bridge for the /preview route, loaded only there. Talks to the admin's visual editor
 * through the protocol in @shadecms/schema (`AdminToPreviewMessage` / `PreviewToAdminMessage`).
 * Blocks are found through the `data-block-id` wrappers BlockRenderer adds in preview mode.
 */
import {
  AdminToPreviewMessage,
  BRIDGE_PROTOCOL_VERSION,
  type BridgePayload,
  type PreviewToAdminMessage
} from '@shadecms/shade/schema'
import { themeToCss } from '@shadecms/shade/blocks'

export interface PreviewBridgeOptions {
  /** Origin of the CMS (the only origin allowed to talk to this page). */
  cmsOrigin: string
  pageId: string
}

/**
 * Starts the bridge. No-op outside an iframe.
 * TODO(05-visual-editor):
 * - Inject a small stylesheet for outlines: hover (dashed), selected (solid, --color-primary), with a label
 *   showing the block type (`data-block-type`). Use outline/box-shadow on an absolutely positioned
 *   overlay element so block layouts are never affected.
 * - `click` (capture phase) on a `[data-block-id]`: preventDefault (links must not navigate),
 *   stopPropagation, send `select` with the innermost block id.
 * - `mouseover`/`mouseleave`: send `hover`.
 * - IntersectionObserver on top-level blocks → `scroll-sync` (throttled).
 * - Send `ready` once listening.
 */
export function initPreviewBridge(options: PreviewBridgeOptions): void {
  if (window.parent === window) return
  window.addEventListener('message', event => handleMessage(event, options))
  send({ type: 'ready', pageId: options.pageId }, options)
}

/** Validates origin, source and shape, then dispatches. */
function handleMessage(event: MessageEvent, options: PreviewBridgeOptions): void {
  if (event.origin !== options.cmsOrigin || event.source !== window.parent) return
  const parsed = AdminToPreviewMessage.safeParse(event.data)
  if (!parsed.success) return
  const message = parsed.data

  switch (message.type) {
    case 'select':
      // TODO(05-visual-editor): move the selection overlay to the block (or hide it).
      break
    case 'hover':
      // TODO(05-visual-editor): move the hover overlay.
      break
    case 'update':
      // TODO(05-visual-editor): POST { token, content, media } to a server-rendered fragment endpoint
      // (e.g. /preview/fragment, prerender = false, same token check as /preview) and swap `<main>`'s HTML;
      // debounce to one request in flight; keep scroll position.
      break
    case 'scroll-to':
      // TODO(05-visual-editor): scrollIntoView({ block: 'center', behavior: message.behavior }).
      break
    case 'theme':
      applyTheme(themeToCss(message.theme))
      break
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
}

function send(message: BridgePayload<PreviewToAdminMessage>, options: PreviewBridgeOptions): void {
  window.parent.postMessage({ ...message, source: 'shade', v: BRIDGE_PROTOCOL_VERSION }, options.cmsOrigin)
}
