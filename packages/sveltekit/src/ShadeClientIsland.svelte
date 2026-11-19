<script lang="ts">
  /**
   * A client island (decision 0017): its state in a rune, its view rendered by Svelte, its events caught on its
   * wrapper and run by `@shadestack/render`'s islands' runtime (`@shadestack/render/island`: the runtime alone, never the
   * resolver), its plugin routes called with `callAccountRoute` (decision 0011, a chunk of its own loaded on the first call). SvelteKit keeps a route's components
   * between its pages: new island data (the next page, a refresh) makes a new island, and the effect below moves its
   * subscription and its listener over to it.
   */
  import { connectIsland, createIsland, writableAttributes, type ResolvedClientIsland } from '@shadestack/render/island'
  import ShadeNode from './ShadeNode.svelte'

  let { node }: { node: ResolvedClientIsland } = $props()

  const make = (data: ResolvedClientIsland['island']) => createIsland(data, { callRoute: (plugin, route, options) => import('@shadestack/client/account').then(user => user.callAccountRoute(plugin, route, options)), solveChallenge: challenge => import('@shadestack/client/challenge').then(solver => solver.solveChallenge(challenge)) })
  const island = $derived(make(node.island))
  let version = $state(0)
  const view = $derived.by(() => {
    void version
    return island.view()
  })
  let root: HTMLElement | undefined = $state()
  const keyOf = (child: (typeof view)[number], index: number) => (child.kind === 'element' && child.key !== undefined ? `k:${child.key}` : `i:${index}`)

  $effect(() => {
    if (!root) return
    // A count of changes of whichever island it is, never the island's own version: a new island starts again at 0.
    return connectIsland(island, root, () => {
      version += 1
    })
  })
</script>

<shade-island {...writableAttributes(node.attributes)} bind:this={root}>{#each view as child, index (keyOf(child, index))}<ShadeNode node={child} />{/each}</shade-island>
