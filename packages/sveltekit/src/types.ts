import type { BlockNode, HtmlContext, PublicMedia, PublicPage, PublicSiteData, RenderBlock } from '@shadecms/client'
import type { Component, Snippet } from 'svelte'

/** What a site's own component for a block type receives. `children` renders its child blocks. */
export interface ShadeBlockProps {
  block: RenderBlock
  context: HtmlContext
  children?: Snippet
}

/** A site's own components by block type, replacing SHADE's default rendering for those types. */
export type ShadeComponents = Partial<Record<string, Component<ShadeBlockProps>>>

export interface ShadeBlocksProps {
  page: Pick<PublicPage, 'content' | 'media' | 'links' | 'locale'>
  site: Pick<PublicSiteData, 'links' | 'blockTemplates'>
  /** The blocks to render instead of the page's (the preview's unsaved content). */
  blocks?: BlockNode[]
  /** Media added since the page was read (the preview's). */
  media?: Record<string, PublicMedia>
  /** True on the preview route: blocks are marked for SHADE's visual editor. */
  preview?: boolean
  components?: ShadeComponents
}

export interface ShadePreviewProps extends Omit<ShadeBlocksProps, 'blocks' | 'media' | 'preview'> {
  page: ShadeBlocksProps['page'] & { id: string }
  /** The CMS's origin, the only one allowed to talk to the preview. */
  cmsOrigin: string
}
