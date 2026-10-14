/**
 * Editor bridge for the /preview route, loaded only there. The framework-free part (outlines, selection, hover, scroll
 * sync, the theme editor's tokens and custom CSS) is `connectPreview` from `@shadecms/client/preview` (decision 0042);
 * what is Astro's own stays here:
 * - `update`: the unsaved content is rendered by `POST /preview/fragment` and swapped into `<main>`, keeping the
 *   scroll position;
 * - `layout`: the layout editor's unsaved header or footer, rendered by `POST /preview/layout` and swapped in.
 */
import { connectPreview } from '@shadecms/client/preview'

export interface PreviewBridgeOptions {
  /** Origin of the CMS (the only origin allowed to talk to this page). */
  cmsOrigin: string
  pageId: string
}

/** Starts the bridge. No-op outside an iframe. */
export function initPreviewBridge(options: PreviewBridgeOptions): void {
  connectPreview({
    ...options,
    async onUpdate(content, media, token) {
      const response = await fetch('/preview/fragment', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, content, media })
      })
      if (!response.ok) return
      const main = document.querySelector('main')
      if (!main) return
      const scroll = window.scrollY
      main.innerHTML = await response.text()
      window.scrollTo({ top: scroll, behavior: 'instant' })
    },
    async onLayout(layout, token) {
      const response = await fetch('/preview/layout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, ...layout })
      })
      if (!response.ok) return
      const template = document.createElement('template')
      template.innerHTML = await response.text()
      const header = template.content.querySelector('[data-layout-header] > *')
      const footer = template.content.querySelector('[data-layout-footer] > *')
      if (layout.navigation && header) document.querySelector('header.site-header')?.replaceWith(header)
      if (layout.footer && footer) document.querySelector('footer.site-footer')?.replaceWith(footer)
    }
  })
}
