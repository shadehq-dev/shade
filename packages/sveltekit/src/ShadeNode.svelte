<script lang="ts">
  /**
   * One resolved node of `@shadestack/render` (decision 0063) and its children, as Svelte elements. Recursive. Text is
   * written as text, which Svelte escapes; attributes as the core checked them, never an `on…` one; never `{@html}`.
   * An element whose tag can't be written, or an attribute whose name can't, is left out (`isWritableTag`,
   * `writableAttributes`), as in every renderer.
   */
  import { isWritableTag, writableAttributes, type ResolvedNode } from '@shadestack/render/island'
  import ShadeClientIsland from './ShadeClientIsland.svelte'
  import ShadeNode from './ShadeNode.svelte'

  let { node }: { node: ResolvedNode } = $props()

  const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr'])
  const attributes = $derived(node.kind === 'text' || node.kind === 'client-island' ? {} : writableAttributes(node.attributes))
  /** Children by their loop key, and an island by its own: another island in the same place is a new component. */
  const keyOf = (child: ResolvedNode, index: number) => (child.kind === 'element' && child.key !== undefined ? `k:${child.key}` : child.kind === 'client-island' ? `c:${child.key}` : `i:${index}`)
</script>

{#if node.kind === 'text'}{node.text}{:else if node.kind === 'element'}{#if !isWritableTag(node.tag)}{:else if VOID.has(node.tag)}<svelte:element this={node.tag} {...attributes} />{:else}<svelte:element this={node.tag} {...attributes}>{#each node.children as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</svelte:element>{/if}{:else if node.kind === 'server-island'}<shade-island {...attributes}>{#each node.children ?? [] as child, index (index)}<ShadeNode node={child} />{/each}</shade-island>{:else}<ShadeClientIsland {node} />{/if}
