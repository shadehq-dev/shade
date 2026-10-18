<script lang="ts">
  /**
   * A client island (decision 0063): its state in a rune, its view rendered by Svelte, its events caught on its
   * wrapper and run by `@shadecms/render`'s islands' runtime, its plugin routes called with `callVisitorRoute`
   * (decision 0053).
   */
  import { callVisitorRoute } from '@shadecms/client'
  import { createIsland, listenIsland, type ResolvedClientIsland } from '@shadecms/render'
  import { onMount } from 'svelte'
  import ShadeNode from './ShadeNode.svelte'

  let { node }: { node: ResolvedClientIsland } = $props()

  const make = (data: ResolvedClientIsland['island']) => createIsland(data, { callRoute: (plugin, route, options) => callVisitorRoute(plugin, route, options) })
  const island = $derived(make(node.island))
  let version = $state(0)
  const view = $derived.by(() => {
    void version
    return island.view()
  })
  let root: HTMLElement | undefined = $state()
  const keyOf = (child: (typeof view)[number], index: number) => (child.kind === 'element' && child.key !== undefined ? `k:${child.key}` : `i:${index}`)

  onMount(() => {
    const current = island
    const unsubscribe = current.subscribe(() => {
      version = current.version()
    })
    const stop = root ? listenIsland(root, current) : () => {}
    if (root) void current.start(root)
    return () => {
      unsubscribe()
      stop()
    }
  })
</script>

<shade-island {...node.attributes} bind:this={root}>{#each view as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</shade-island>
