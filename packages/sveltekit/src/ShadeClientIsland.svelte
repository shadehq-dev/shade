<script lang="ts">
  /**
   * A client island (decision 0063): its state in a rune, its view rendered by Svelte, its events caught on its
   * wrapper and run by `@shadestack/render`'s islands' runtime (`@shadestack/render/island`: the runtime alone, never the
   * resolver), its plugin routes called with `callVisitorRoute` (decision 0053). SvelteKit keeps a route's components
   * between its pages: new island data (the next page, a refresh) makes a new island, and the effect below moves its
   * subscription and its listener over to it.
   */
  import { callVisitorRoute } from '@shadestack/client/visitor'
  import { createIsland, listenIsland, writableAttributes, type ResolvedClientIsland } from '@shadestack/render/island'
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

  $effect(() => {
    const current = island
    const element = root
    // A count of changes of whichever island it is, never the island's own version: a new island starts again at 0.
    const unsubscribe = current.subscribe(() => {
      version += 1
    })
    const stop = element ? listenIsland(element, current) : () => {}
    if (element) void current.start(element)
    return () => {
      unsubscribe()
      stop()
    }
  })
</script>

<shade-island {...writableAttributes(node.attributes)} bind:this={root}>{#each view as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</shade-island>
