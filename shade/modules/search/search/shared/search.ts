import * as z from 'zod'

/** The longest search text the API takes (decision 0008 point 12.5). */
export const SEARCH_MAX_LENGTH = 200
/** The most hits a page holds, and the most a search reaches in all. */
export const SEARCH_MAX_PER_PAGE = 50
export const SEARCH_MAX_REACH = 500

/** `GET /api/v1/content/search?q=&lang=&collections=&limit=&cursor=` */
export const SearchQuery = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH),
  /** One of the site's languages; the default language when missing. */
  lang: z.string().max(10).optional(),
  /** Collection slugs, comma separated; every collection with a public API when missing. */
  collections: z.string().max(500).transform(value => value.split(',').map(slug => slug.trim()).filter(Boolean)).pipe(z.array(z.string().max(100)).max(50)).optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_MAX_PER_PAGE).default(20),
  /** The `next` of the page before. */
  cursor: z.string().max(40).optional()
})
export type SearchQuery = z.input<typeof SearchQuery>

/** `GET /api/search/entries?q=`: the admin's search palette, over the entries as they are being edited. */
export const EntrySearchQuery = z.object({ q: z.string().trim().min(2).max(SEARCH_MAX_LENGTH) })
export type EntrySearchQuery = z.input<typeof EntrySearchQuery>
/** The most entries the palette shows. */
export const ENTRY_SEARCH_LIMIT = 5
/** What the palette's entries search answers: the shape of every source of the admin's search. */
export interface EntrySearchResult {
  items: { id: string, title: string, detail: string, to: string }[]
}

/** What the service takes: the query as the route parsed it (`collections` a list). */
export const SearchInput = SearchQuery.extend({ collections: z.array(z.string().max(100)).max(50).optional() })
export type SearchInput = z.input<typeof SearchInput>

/** Where the text around a match is, as plain text: `[start, end)` in UTF-16 code units. Never HTML: the frontend marks it itself. */
export interface SearchHighlight {
  /** The field's name, or its path (`seo.description`) for a field in a group or a repeater. */
  field: string
  text: string
  ranges: [number, number][]
}

export interface SearchHit {
  collection: string
  id: string
  /** The collection's slug field's value, when its field is public. */
  slug: string | null
  title: string
  highlights: SearchHighlight[]
}

export interface SearchResult {
  items: SearchHit[]
  /** Pass it as `cursor` for the next page; null on the last. */
  next: string | null
}

/** How a build of the search index from Settings is going (decision 0008 point 12.4). */
export interface SearchRebuildStatus {
  /** Whether any collection's build is still queued or running. */
  rebuilding: boolean
  /** Entries indexed since the oldest build under way began; 0 when none is. */
  indexed: number
}
