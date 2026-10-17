/**
 * The few words the site's frame says itself, not the editors: accessible names in the header and the skip link.
 * Dutch for Dutch pages, English otherwise (decision 0019), following the page's own language.
 */
const WORDS = {
  nl: { skipToContent: 'Naar de inhoud', menu: 'Menu', mainNavigation: 'Hoofdmenu', language: 'Taal', newTab: '(opent in een nieuw tabblad)' },
  en: { skipToContent: 'Skip to content', menu: 'Menu', mainNavigation: 'Main', language: 'Language', newTab: '(opens in a new tab)' }
} as const

export type SiteWords = (typeof WORDS)[keyof typeof WORDS]

export function siteWords(locale: string): SiteWords {
  return locale.toLowerCase().startsWith('nl') ? WORDS.nl : WORDS.en
}
