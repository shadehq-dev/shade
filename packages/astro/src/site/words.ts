/**
 * The few words the site's frame says itself, not the editors: the skip link.
 * Dutch for Dutch pages, English otherwise (decision 0018), following the page's own language.
 */
const WORDS = {
  nl: { skipToContent: 'Naar de inhoud' },
  en: { skipToContent: 'Skip to content' }
} as const

export type SiteWords = (typeof WORDS)[keyof typeof WORDS]

export function siteWords(locale: string): SiteWords {
  return locale.toLowerCase().startsWith('nl') ? WORDS.nl : WORDS.en
}
