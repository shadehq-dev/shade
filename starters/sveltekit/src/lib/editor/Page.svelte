<script lang="ts">
  /** A page made in SHADE: its header, the page, its footer and their interactions (`pageData`). */
  import { ShadeTree, type RenderResult } from '@shadestack/sveltekit'

  interface Props {
    page: {
      seo: { title: string, description?: string | null | undefined, noindex?: boolean | undefined }
      hiddenTitle: string | null
      result: RenderResult
      header: RenderResult | null
      footer: RenderResult | null
      interactions: unknown
    }
  }

  let { page }: Props = $props()
</script>

<svelte:head>
  <title>{page.seo.title}</title>
  {#if page.seo.description}<meta name="description" content={page.seo.description} />{/if}
  {#if page.seo.noindex}<meta name="robots" content="noindex, nofollow" />{/if}
</svelte:head>

{#if page.header}<ShadeTree result={page.header} />{/if}
<main id="content">
  {#if page.hiddenTitle}<h1 class="shade-visually-hidden">{page.hiddenTitle}</h1>{/if}
  <ShadeTree result={page.result} interactions={page.interactions} />
</main>
{#if page.footer}<ShadeTree result={page.footer} />{/if}
