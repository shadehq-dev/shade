import { consentBannerHtml, CONSENT_ROOT_CLASS, startConsent, type ConsentWords, type PublishedConsentCategory } from '@shadestack/client/consent'
import { defineComponent, h, onMounted, type PropType } from 'vue'

/*
 * The consent banner (decision 0018 point 6) for a Nuxt site: the markup of `@shadestack/client/consent`, the same in
 * every framework (its conformance fixture holds this to it), with its runtime started once mounted. The module
 * registers `<ShadeConsentBanner>` and `<ShadeConsentSettingsLink>` and adds the banner's stylesheet.
 */

/** The banner for these categories in the words given (the site data's `words.consent`); nothing without categories. */
export const ConsentBanner = defineComponent({
  name: 'ShadeConsentBanner',
  props: {
    categories: { type: Array as PropType<PublishedConsentCategory[]>, required: true },
    words: { type: Object as PropType<ConsentWords>, required: true },
    /** The site data's `consentConfiguration` and the account API's address: where a choice needing proof is sent. */
    configuration: { type: String as PropType<string | null>, default: null },
    accountApiUrl: { type: String, default: undefined }
  },
  setup(props) {
    onMounted(() => startConsent())
    return () => {
      const html = consentBannerHtml(props.categories, props.words, { configuration: props.configuration, ...(props.accountApiUrl ? { accountApiUrl: props.accountApiUrl } : {}) })
      return html ? h('div', { class: CONSENT_ROOT_CLASS, innerHTML: html }) : null
    }
  }
})

/** The footer's link that reopens the banner, hidden until the banner's runtime finds a banner on the page. */
export const ConsentSettingsLink = defineComponent({
  name: 'ShadeConsentSettingsLink',
  props: { words: { type: Object as PropType<ConsentWords>, required: true } },
  setup(props) {
    return () => h('button', { 'type': 'button', 'class': 'shade-consent-settings', 'data-shade-consent-settings': '', 'hidden': true }, props.words.settings)
  }
})
