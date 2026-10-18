<script lang="ts">
  /**
   * One resolved node of `@shadecms/render` (decision 0063) and its children, as Svelte elements. Recursive. Text is
   * written as text, which Svelte escapes; attributes as the core checked them, never an `on…` one; never `{@html}`.
   */
  import type { ResolvedNode } from '@shadecms/render'
  import ShadeClientIsland from './ShadeClientIsland.svelte'
  import ShadeNode from './ShadeNode.svelte'

  let { node }: { node: ResolvedNode } = $props()

  const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr'])
  const attributes = $derived(node.kind === 'text' || node.kind === 'client-island' ? {} : Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !/^on/i.test(name))))
  const keyOf = (child: ResolvedNode, index: number) => (child.kind === 'element' && child.key !== undefined ? `k:${child.key}` : `i:${index}`)
</script>

{#if node.kind === 'text'}{node.text}{:else if node.kind === 'element'}{#if VOID.has(node.tag)}<svelte:element this={node.tag} {...attributes} />{:else}<svelte:element this={node.tag} {...attributes}>{#each node.children as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</svelte:element>{/if}{:else if node.kind === 'server-island'}<shade-island {...attributes}>{#each node.children ?? [] as child, index (index)}<ShadeNode node={child} />{/each}</shade-island>{:else}<ShadeClientIsland {node} />{/if}
