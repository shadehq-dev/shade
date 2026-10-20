<script lang="ts">
  /** One block and its children (decision 0042): see ShadeBlocks. Recursive. */
  import { blockHtml, layoutElement, type HtmlContext, type RenderBlock } from '@shadestack/client'
  import type { ShadeComponents } from './types'
  import ShadeBlock from './ShadeBlock.svelte'

  let { block, context, components }: { block: RenderBlock, context: HtmlContext, components?: ShadeComponents } = $props()

  const Own = $derived(components?.[block.type])
  const layout = $derived(Own || block.type === '#template' ? null : layoutElement(block, context))
  const html = $derived(Own || block.type === '#template' || layout ? null : blockHtml(block, context))
</script>

{#snippet children()}
  {#each block.children as child (child.id)}
    <ShadeBlock block={child} {context} {components} />
  {/each}
{/snippet}

{#snippet content()}
  {#if Own}
    <Own {block} {context}>{@render children()}</Own>
  {:else if block.type === '#template'}
    {@render children()}
  {:else if layout}
    <!-- A section's image goes first, its children in its inner element (the markup of SHADE's Astro components). -->
    {#if layout.html !== undefined}
      <svelte:element this={layout.tag} {...layout.attrs}>{@html layout.html}</svelte:element>
    {:else}
    <svelte:element this={layout.tag} {...layout.attrs}>
      {#if layout.background}<div class="shade-section__background">{@html layout.background}</div>{/if}
      {#if layout.inner}
        <svelte:element this={layout.inner.tag} {...layout.inner.attrs}>{@render children()}</svelte:element>
      {:else}
        {@render children()}
      {/if}
    </svelte:element>
    {/if}
  {:else if html !== null}
    <div class="shade-block">{@html html}</div>
  {/if}
{/snippet}

{#if block.selectId && (Own || block.type === '#template' || layout || html !== null)}
  <div data-block-id={block.selectId} data-block-type={block.type} style="display:contents">{@render content()}</div>
{:else}
  {@render content()}
{/if}
