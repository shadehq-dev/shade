<script lang="ts">
  /**
   * A page of the new website editor (decision 0063): the resolved tree of `resolvePage` (`@shadecms/render`), its
   * client islands hydrated by Svelte, server islands rendered inline with the visitor the page passed to
   * `resolvePage` (in a `load` function, on the server). Link `@shadecms/render/render.css` once.
   */
  import type { RenderResult } from '@shadecms/render'
  import { onMount } from 'svelte'
  import ShadeNode from './ShadeNode.svelte'

  let { result }: { result: Pick<RenderResult, 'nodes'> } = $props()

  onMount(() => {
    void import('@shadecms/render/dom').then(dom => dom.defineWidgets())
  })
</script>

{#each result.nodes as node, index (index)}<ShadeNode {node} />{/each}
