<script lang="ts">
  /** A page's head data (`headData` of `@shadecms/render`, decision 0063) in `<svelte:head>`: title, meta and links. */
  import type { HeadData } from '@shadecms/render'

  let { head }: { head: HeadData } = $props()
</script>

<svelte:head>
  <title>{head.title}</title>
  {#each head.meta as meta, index (index)}<meta name={meta.name} property={meta.property} content={meta.content} />{/each}
  {#each head.links as link, index (index)}<link rel={link.rel} href={link.href} hreflang={link.hreflang} />{/each}
</svelte:head>
