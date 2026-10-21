<script lang="ts">
  /**
   * A page's head data (`headData` of `@shadestack/render`, decision 0017) in `<svelte:head>`: title, meta, links and
   * structured data. Each structured data object is `scriptJson`'s output (no `<`, `>` or `&` in it, so nothing can
   * end its script), the one text written as it is: Svelte would escape a script's text and break the JSON. One that
   * isn't (`isScriptJson`) is left out.
   */
  import type { HeadData } from '@shadestack/render'
  import { isScriptJson } from '@shadestack/render/island'

  let { head }: { head: HeadData } = $props()

  const jsonLd = $derived((head.jsonLd ?? []).filter(isScriptJson).map(json => `<script type="application/ld+json">${json}<\/script>`))
</script>

<svelte:head>
  <title>{head.title}</title>
  {#each head.meta as meta, index (index)}<meta name={meta.name} property={meta.property} content={meta.content} />{/each}
  {#each head.links as link, index (index)}<link rel={link.rel} href={link.href} hreflang={link.hreflang} />{/each}
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {#each jsonLd as script, index (index)}{@html script}{/each}
</svelte:head>
