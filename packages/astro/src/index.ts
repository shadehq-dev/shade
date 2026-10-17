import { mainHeadingBlock, type RenderContext } from '@shadecms/shade/blocks'
import type { DataResult, PublicForm, PublicPage, PublicSiteData } from '@shadecms/shade/schema'

/**
 * `@shadecms/astro`: SHADE for an Astro site (decision 0042).
 * - `@shadecms/astro/integration`: `shade()` for `astro.config` (environment, media, search, Content-Security-Policy).
 * - `@shadecms/astro/components`: `BlockRenderer` and SHADE's block components.
 * - Here: everything of `@shadecms/client`, and `renderContext` for `BlockRenderer`.
 */
export * from '@shadecms/client'

export interface RenderContextOptions {
  /** True on the preview route: blocks are marked for the visual editor. */
  preview?: boolean
  /** Items of the page's data blocks, by block id. */
  data?: Record<string, DataResult>
  /** Forms of the page's Form blocks, by form id. */
  forms?: Record<string, PublicForm>
}

/** What `BlockRenderer` needs besides the blocks: the page's media and links, its language, the site's templates. */
export function renderContext(page: PublicPage, site: PublicSiteData, options: RenderContextOptions = {}): RenderContext {
  return {
    forms: options.forms ?? {},
    media: page.media,
    links: { ...site.links, ...page.links },
    preview: options.preview ?? false,
    data: options.data ?? {},
    pageId: page.id,
    locale: page.locale,
    alternates: page.alternates,
    visitorAccounts: site.visitorAccounts,
    blockTemplates: site.blockTemplates,
    accountPath: page.locale === site.settings.languages.default ? '/account' : `/${page.locale}/account`,
    // One h1 per page: its first Hero's (none: the page gives one of its own).
    headingBlockId: mainHeadingBlock(page.content ?? []) ?? ''
  }
}
