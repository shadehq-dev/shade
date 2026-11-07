declare module '*.svelte' {
  import type { Component } from 'svelte'

  const component: Component<Record<string, unknown>>
  export default component
}

/** SvelteKit's own module, there in a SvelteKit app's build: what `ShadeTree` reads of it, typed so the package checks on its own. */
declare module '$app/paths' {
  /** The app's base path (`kit.paths.base`): empty, or a path starting with `/` and not ending with one. */
  export const base: '' | `/${string}`
}
