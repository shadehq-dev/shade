<script lang="ts">
  /**
   * A page's blocks (decision 0042): SHADE's content blocks as HTML (style them with `@shadecms/client/blocks.css`),
   * the layout blocks as elements, blocks built from existing blocks as their template, and a site's own `components`
   * for any type it renders itself. Blocks that need data SHADE's Astro site resolves itself (forms, data blocks,
   * personal blocks, search) render nothing unless the site gives a component for them.
   */
  import { prepareBlocks, type HtmlContext } from '@shadecms/client'
  import ShadeBlock from './ShadeBlock.svelte'
  import type { ShadeBlocksProps } from './types'

  let { page, site, blocks, media, preview = false, components }: ShadeBlocksProps = $props()

  const context: HtmlContext = $derived({ media: { ...page.media, ...media }, links: { ...site.links, ...page.links }, locale: page.locale })
  const prepared = $derived(prepareBlocks(blocks ?? page.content, { templates: site.blockTemplates, preview }))
</script>

{#each prepared as block (block.id)}
  <ShadeBlock {block} {context} {components} />
{/each}
