/**
 * The visual editor's canvas in the browser, loaded only by `/preview/canvas`: `connectCanvas` does the editor's side
 * (its tree and changes, outlines, selection); the site renders each draft at `/preview/canvas/render`.
 */
import { connectCanvas } from '@shadestack/client/canvas'

export function startCanvas(adminOrigin: string): void {
  connectCanvas({
    adminOrigin,
    async render(body) {
      const response = await fetch('/preview/canvas/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (response.status === 401) return { error: 'expired' }
      return response.ok ? { html: await response.text() } : { error: 'failed' }
    }
  })
}
