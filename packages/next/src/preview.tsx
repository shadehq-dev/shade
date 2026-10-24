'use client'

import { connectPreview } from '@shadestack/client/preview'
import { createElement, useEffect, useState, type ReactNode } from 'react'
import type { BlockNode, PublishedMedia } from '@shadestack/client'
import { ShadeBlocks, type ShadeBlocksProps } from './blocks'

export interface ShadePreviewProps extends Omit<ShadeBlocksProps, 'blocks' | 'media' | 'preview'> {
  page: ShadeBlocksProps['page'] & { id: string }
  /** The SHADE admin's origin, the only one allowed to talk to the preview. */
  adminOrigin: string
  /**
   * The layout editor's unsaved header or footer (`navigation`, `footer`): the site renders its own header and footer,
   * so it shows them. Without it, layout edits show after saving.
   */
  onLayout?: (layout: { navigation?: unknown, footer?: unknown }, token: string | null) => Promise<void> | void
}

/**
 * The draft page in SHADE's visual editor (decision 0017): renders `ShadeBlocks` with the editor's marks and connects
 * the preview bridge, so the editor's unsaved changes show at once. Use it on the site's preview route, with the page
 * read by `client.preview(token)` (the token is in the route's `?token=`).
 */
export function ShadePreview({ page, site, components, adminOrigin, onLayout, ...blocksProps }: ShadePreviewProps): ReactNode {
  const [content, setContent] = useState<BlockNode[]>(page.content)
  const [media, setMedia] = useState<Record<string, PublishedMedia>>({})
  // Another page (or the same one read again): start from what it has, not the previous page's edits.
  useEffect(() => {
    setContent(page.content)
    setMedia({})
  }, [page])
  useEffect(() => {
    const bridge = connectPreview({
      adminOrigin,
      pageId: page.id,
      async onUpdate(next, added) {
        setContent(next)
        setMedia(known => ({ ...known, ...added }))
        // Let React render before the bridge redraws its outlines.
        await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)))
      },
      ...(onLayout ? { onLayout } : {})
    })
    return () => bridge.stop()
  }, [adminOrigin, page.id, onLayout])
  return createElement(ShadeBlocks, { ...blocksProps, page, site, blocks: content, media, preview: true, ...(components ? { components } : {}) })
}
