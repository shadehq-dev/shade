'use client'

import { connectPreview } from '@shadecms/client/preview'
import { createElement, useEffect, useState, type ReactNode } from 'react'
import type { BlockNode, PublicMedia } from '@shadecms/client'
import { ShadeBlocks, type ShadeBlocksProps } from './blocks'

export interface ShadePreviewProps extends Omit<ShadeBlocksProps, 'blocks' | 'media' | 'preview'> {
  page: ShadeBlocksProps['page'] & { id: string }
  /** The CMS's origin, the only one allowed to talk to the preview. */
  cmsOrigin: string
}

/**
 * The draft page in SHADE's visual editor (decision 0042): renders `ShadeBlocks` with the editor's marks and connects
 * the preview bridge, so the editor's unsaved changes show at once. Use it on the site's preview route, with the page
 * read by `client.preview(token)` (the token is in the route's `?token=`).
 */
export function ShadePreview({ page, site, components, cmsOrigin }: ShadePreviewProps): ReactNode {
  const [content, setContent] = useState<BlockNode[]>(page.content)
  const [media, setMedia] = useState<Record<string, PublicMedia>>({})
  useEffect(() => {
    const bridge = connectPreview({
      cmsOrigin,
      pageId: page.id,
      async onUpdate(next, added) {
        setContent(next)
        setMedia(known => ({ ...known, ...added }))
        // Let React render before the bridge redraws its outlines.
        await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)))
      }
    })
    return () => bridge.stop()
  }, [cmsOrigin, page.id])
  return createElement(ShadeBlocks, { page, site, blocks: content, media, preview: true, ...(components ? { components } : {}) })
}
