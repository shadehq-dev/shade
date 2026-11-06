<script lang="ts">
  // The conformance suite's code component `badge` (decision 0021) in Svelte.
  import type { ResolvedCode } from '@shadestack/render/island'
  import ShadeNode from '../../../src/ShadeNode.svelte'

  let { node }: { node: ResolvedCode } = $props()
</script>

<div class="badge" data-tone={String(node.props.tone ?? '')}><strong>{String(node.props.label ?? '')}</strong>{#each node.slots.children ?? [] as child, index (index)}<ShadeNode node={child} />{/each}</div>
