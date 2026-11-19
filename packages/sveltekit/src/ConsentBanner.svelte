<script lang="ts">
  /**
   * The consent banner (decision 0018 point 6) for a SvelteKit site: the markup of `@shadestack/client/consent`, the
   * same in every framework (its conformance fixture holds this to it), with its runtime started once mounted. Nothing
   * renders without categories. Import `@shadestack/client/consent.css` once.
   */
  import { consentBannerHtml, CONSENT_ROOT_CLASS, startConsent, type ConsentWords, type PublishedConsentCategory } from '@shadestack/client/consent'
  import { onMount } from 'svelte'

  let { categories, words, configuration = null, accountApiUrl = undefined }: { categories: PublishedConsentCategory[], words: ConsentWords, configuration?: string | null, accountApiUrl?: string | undefined } = $props()

  const html = $derived(consentBannerHtml(categories, words, { configuration, ...(accountApiUrl ? { accountApiUrl } : {}) }))

  onMount(() => startConsent())
</script>

{#if html}
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the banner's markup, every text escaped by consentBannerHtml -->
  <div class={CONSENT_ROOT_CLASS}>{@html html}</div>
{/if}
