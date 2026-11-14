'use client'
import { useEffect } from 'react'
import { connectCanvas } from '@shadestack/client/canvas'

/**
 * The visual editor's canvas in the browser: `connectCanvas` does the editor's side (its tree and changes, outlines,
 * selection); the site renders each draft at `/preview/canvas/render`.
 */
export function Canvas({ adminOrigin }: { adminOrigin: string }) {
  useEffect(() => {
    const canvas = connectCanvas({
      adminOrigin,
      async render(body) {
        const response = await fetch('/preview/canvas/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        if (response.status === 401) return { error: 'expired' }
        return response.ok ? { html: await response.text() } : { error: 'failed' }
      }
    })
    return () => canvas.stop()
  }, [adminOrigin])
  return null
}
