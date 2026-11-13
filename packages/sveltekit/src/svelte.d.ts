declare module '*.svelte' {
  import type { Component } from 'svelte'

  const component: Component<Record<string, unknown>>
  export default component
}

/** SvelteKit's own module, there in a SvelteKit app's build: what `ShadeTree` reads of it, typed so the package checks on its own. */
declare module '$app/paths' {
  /** A path of the app under its base path (`kit.paths.base`): `resolve('/')` is the base path and a `/`. */
  export function resolve(pathname: `/${string}`): string
}
