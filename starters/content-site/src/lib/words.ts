/** The words the site's own pages say, Dutch for Dutch pages and English otherwise. Add the site's other languages. */
const WORDS = {
  nl: {
    articles: 'Artikelen',
    nothingYet: 'Nog niets gepubliceerd.',
    newer: 'Nieuwer',
    older: 'Ouder',
    readMore: 'Lees verder',
    allArticles: 'Alle artikelen',
    search: 'Zoeken',
    searchLabel: 'Zoek in de artikelen',
    noResults: 'Niets gevonden voor deze zoekterm.',
    moreResults: 'Meer resultaten',
    languages: 'Talen',
    preview: 'Voorbeeld',
    previewOfDraft: 'Voorbeeld van een concept: nog niet gepubliceerd.',
    previewOfRelease: 'Voorbeeld van de release {name}: nog niet gepubliceerd.',
    allInRelease: 'Alles in deze release'
  },
  en: {
    articles: 'Articles',
    nothingYet: 'Nothing published yet.',
    newer: 'Newer',
    older: 'Older',
    readMore: 'Read more',
    allArticles: 'All articles',
    search: 'Search',
    searchLabel: 'Search the articles',
    noResults: 'Nothing found for this search.',
    moreResults: 'More results',
    languages: 'Languages',
    preview: 'Preview',
    previewOfDraft: 'Preview of a draft: not published yet.',
    previewOfRelease: 'Preview of the release {name}: not published yet.',
    allInRelease: 'Everything in this release'
  }
} as const

export type Words = (typeof WORDS)[keyof typeof WORDS]

export const wordsIn = (locale: string): Words => (locale.toLowerCase().startsWith('nl') ? WORDS.nl : WORDS.en)
