<script lang="ts">
  /**
   * The footer's link that reopens the consent banner (decision 0018 point 6), hidden until the banner's runtime finds a
   * banner on the page. While a page has it, the floating *Privacy settings* button stays hidden.
   */
  import type { ConsentWords } from '@shadestack/client/consent'

  /** The site data's `words.consent`, in the page's language. */
  let { words }: { words: ConsentWords } = $props()
</script>

<button type="button" class="shade-consent-settings" data-shade-consent-settings hidden>{words.settings}</button>
