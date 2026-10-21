<script lang="ts">
  /**
   * A page's blocks (decision 0017): SHADE's content blocks as HTML (style them with `@shadestack/client/blocks.css`),
   * the layout blocks as elements, blocks built from existing blocks as their template, and a site's own `components`
   * for any type it renders itself. Blocks that need data SHADE's Astro site resolves itself (forms, data blocks,
   * personal blocks, search) render nothing unless the site gives a component for them.
   */
  import { htmlContext, prepareBlocks, type HtmlContext } from '@shadestack/client'
  import ShadeBlock from './ShadeBlock.svelte'
  import type { ShadeBlocksProps } from './types'

  let { page, site, blocks, media, preview = false, data, alternates, icon, components }: ShadeBlocksProps = $props()

  const context: HtmlContext = $derived(htmlContext({ page: { ...page, content: blocks ?? page.content }, site, media, data, alternates, icon }))
  const prepared = $derived(prepareBlocks(blocks ?? page.content, { templates: site.blockTemplates, preview, data }))
</script>

{#each prepared as block (block.id)}
  <ShadeBlock {block} {context} {components} />
{/each}
