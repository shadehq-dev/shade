import type { BlockNode, DataResult, HtmlContext, PublishedMedia, PublishedPage, PublishedSiteData, RenderBlock } from '@shadestack/client'
import type { ResolvedCode } from '@shadestack/render/island'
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
  page: Pick<PublishedPage, 'content' | 'media' | 'links' | 'locale'>
  site: Pick<PublishedSiteData, 'links' | 'blockTemplates'>
  /** The blocks to render instead of the page's (the preview's unsaved content). */
  blocks?: BlockNode[]
  /** Media added since the page was read (the preview's). */
  media?: Record<string, PublishedMedia>
  /** True on the preview route: blocks are marked for SHADE's visual editor. */
  preview?: boolean
  /** The items of the page's data blocks (List, Cards) by block id, as the site resolved them. */
  data?: Record<string, DataResult>
  /** The page's path in each visible language, for the Language switcher. */
  alternates?: Record<string, string>
  /** Lucide icons for the Features block: `iconsFrom(icons)` with `icons` from `@iconify-json/lucide`. */
  icon?: (name: string) => string | null
  components?: ShadeComponents
}

export interface ShadePreviewProps extends Omit<ShadeBlocksProps, 'blocks' | 'media' | 'preview'> {
  page: ShadeBlocksProps['page'] & { id: string }
  /**
   * The layout editor's unsaved header or footer (`navigation`, `footer`): the site renders its own header and footer,
   * so it shows them. Without it, layout edits show after saving.
   */
  onLayout?: (layout: { navigation?: unknown, footer?: unknown }, token: string | null) => Promise<void> | void
  /** The SHADE admin's origin, the only one allowed to talk to the preview. */
  adminOrigin: string
}

/**
 * The frontend's code components (decision 0021), by name: the same names the page gives `resolvePage` as
 * `codeComponents`. Each is the frontend's own Svelte component, given `node` (its properties and its slots' content,
 * which it renders with `ShadeNode`).
 */
export type CodeComponents = Readonly<Record<string, Component<{ node: ResolvedCode }>>>

/** The context key `ShadeTree` gives its code components under, for every `ShadeNode` below it. */
export const CODE_CONTEXT = Symbol('shade:code')
