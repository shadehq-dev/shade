<script lang="ts">
  /**
   * The consent banner (decision 0018 point 6) for a SvelteKit site: the markup of `@shadestack/client/consent`, the
   * same in every framework (its conformance fixture holds this to it), with its runtime started once mounted. Nothing
   * renders without categories. Import `@shadestack/client/consent.css` once.
   */
  import { consentBannerHtml, CONSENT_ROOT_CLASS, startConsent, type PublishedConsentCategory } from '@shadestack/client/consent'
  import { onMount } from 'svelte'

  let { categories, locale }: { categories: PublishedConsentCategory[], locale: string } = $props()

  const html = $derived(consentBannerHtml(categories, locale))

  onMount(() => startConsent())
</script>

{#if html}
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the banner's markup, every text escaped by consentBannerHtml -->
  <div class={CONSENT_ROOT_CLASS}>{@html html}</div>
{/if}
