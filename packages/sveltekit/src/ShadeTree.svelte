<script lang="ts">
  /**
   * A page of the new website editor (decision 0017): the resolved tree of `resolvePage` (`@shadestack/render`), its
   * client islands hydrated by Svelte, server islands rendered inline with the visitor the page passed to
   * `resolvePage` (in a `load` function, on the server: there `shadeNoStore(result, setHeaders)` keeps a page that is
   * the visitor's own out of shared caches, and one it never saw is told once on the server), or on a prerendered page as placeholders filled in the browser from the
   * site's island route (`deferServerIslands`, `serverIslandRoute`) under the app's base path (`resolve('/')`). Link `@shadestack/render/render.css` once. Code components (decision
   * 0021): pass the frontend's components by name as `code`. A page's interactions (`interactions`, as the content API
   * gives them) run in the browser.
   */
  import { hasPageInteractions } from '@shadestack/interactions/present'
  import type { RenderResult } from '@shadestack/render'
  import { resolve } from '$app/paths'
  import { deferredIslands, reportRenderIssues, type ResolvedNode } from '@shadestack/render/island'
  import { onMount, setContext } from 'svelte'
  import { tellUnkept } from './no-store'
  import ShadeNode from './ShadeNode.svelte'
  import { CODE_CONTEXT, type CodeComponents } from './types'

  let { result, code, interactions }: { result: Pick<RenderResult, 'nodes'> & Partial<Pick<RenderResult, 'personal' | 'issues'>>, code?: CodeComponents, interactions?: unknown } = $props()


  // What the render left out and why, for whoever runs the site (on the server, once per issue).
  // svelte-ignore state_referenced_locally
  reportRenderIssues(result)
  // A page that is the visitor's own, sent without `shadeNoStore`: told once, on the server.
  // svelte-ignore state_referenced_locally
  tellUnkept(result)

  // Set once: the code components a page renders with don't change while it shows.
  // svelte-ignore state_referenced_locally
  setContext(CODE_CONTEXT, code)

  const keyOf = (node: ResolvedNode, index: number) => (node.kind === 'client-island' ? `c:${node.key}` : `i:${index}`)

  onMount(() => {
    void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
  })

  // A static page's deferred server islands (decision 0017): filled from the site's island route (`<base>/shade-island`)
  // once the page is shown, and again for the next page's when SvelteKit keeps the component.
  $effect(() => {
    if (!deferredIslands(result.nodes).length) return
    // The app's base path from `resolve` (SvelteKit 2.26 and later; 3 has no `base`), without its trailing slash.
    void import('@shadestack/render/server-islands').then(loader => loader.loadServerIslands({ base: resolve('/').replace(/\/$/, '') }))
  })

  // A page's interactions (decision 0015): the runtime loaded once mounted, given them as data, stopped when they go.
  // An effect, not `onMount`: SvelteKit keeps the page's component when the visitor goes to another page of the same
  // route, so the next page's interactions start again here.
  $effect(() => {
    const given = interactions
    if (!hasPageInteractions(given)) return
    let stop = () => {}
    let gone = false
    void import('@shadestack/interactions/runtime').then((runtime) => {
      if (!gone) stop = runtime.bootPageInteractions({ interactions: given })
    })
    return () => {
      gone = true
      stop()
    }
  })
</script>

{#each result.nodes as node, index (keyOf(node, index))}<ShadeNode {node} />{/each}
