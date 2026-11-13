<script lang="ts">
  /**
   * One resolved node of `@shadestack/render` (decision 0017) and its children, as Svelte elements. Recursive. Text is
   * written as text, which Svelte escapes; attributes as the core checked them, never an `on…` one; `{@html}` only for
   * an icon's SVG that passes `isIconSvg` (the icon set's own). An element whose tag can't be written, an attribute
   * whose name can't, or an icon that isn't the set's, is left out (`isWritableTag`, `writableAttributes`,
   * `isIconSvg`), as in every renderer. A code component (decision 0021) is the frontend's own component of
   * that name, from the context `ShadeTree` set; one it lacks renders nothing. In edit mode it stands in its
   * `shade-code` wrapper with its markers.
   */
  import { isIconSvg, isVoidTag, isWritableTag, writableAttributes, type ResolvedNode } from '@shadestack/render/island'
  import ShadeClientIsland from './ShadeClientIsland.svelte'
  import { getContext } from 'svelte'
  import ShadeNode from './ShadeNode.svelte'
  import { CODE_CONTEXT, type CodeComponents } from './types'

  let { node }: { node: ResolvedNode } = $props()

  const code = getContext<CodeComponents | undefined>(CODE_CONTEXT)
  const Code = $derived(node.kind === 'code' && code && Object.hasOwn(code, node.name) ? code[node.name] : undefined)

  const attributes = $derived(node.kind === 'text' || node.kind === 'client-island' ? {} : writableAttributes(node.attributes))
  /** Children by their loop key, and an island by its own: another island in the same place is a new component. */
  const keyOf = (child: ResolvedNode, index: number) => (child.kind === 'element' && child.key !== undefined ? `k:${child.key}` : child.kind === 'client-island' ? `c:${child.key}` : `i:${index}`)
</script>

{#if node.kind === 'text'}{node.text}{:else if node.kind === 'element'}{#if !isWritableTag(node.tag)}{:else if isVoidTag(node.tag)}<svelte:element this={node.tag} {...attributes} />{:else}<svelte:element this={node.tag} {...attributes}>{#each node.children as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</svelte:element>{/if}{:else if node.kind === 'server-island'}<shade-island {...attributes}>{#each node.children ?? [] as child, index (index)}<ShadeNode node={child} />{/each}</shade-island>{:else if node.kind === 'icon'}{#if isIconSvg(node.svg)}<shade-icon {...attributes}>{@html node.svg}</shade-icon>{/if}{:else if node.kind === 'code'}{#if Object.keys(node.attributes).length}<shade-code {...attributes}>{#if Code}<Code {node} />{/if}</shade-code>{:else if Code}<Code {node} />{/if}{:else}<ShadeClientIsland {node} />{/if}
