import type { DataResult } from '../features/data/shared/index.ts'
import type { EntryFilter, PublishedEntry } from '../modules/content/entries/shared/index.ts'
import type { ContentPreview, PublishedMedia, PublishedSiteData } from '../modules/delivery/content-delivery/shared/index.ts'
import type { SearchResult } from '../modules/search/search/shared/index.ts'
import type { ApiErrorBody, ApiErrorCode, Paginated, ValidationIssue } from '../kernel/common.ts'

export interface ShadeClientOptions {
  /** SHADE's base URL, e.g. `https://admin.example.com` (no trailing slash needed). */
  baseUrl: string
  /** API token with the `read` scope. */
  token: string
  /** Custom fetch (tests, retries). Defaults to the global fetch. */
  fetch?: typeof fetch
  /**
   * How long one request may take, answer included, in milliseconds (10 seconds by default): a SHADE that stops
   * answering then fails the read with a `TimeoutError` instead of holding the page's render.
   */
  timeoutMs?: number
  /** Aborts every request still running (an `AbortError`, or the signal's reason), `all()`'s pages too. */
  signal?: AbortSignal
}

/** How long one request may take by default. */
const DEFAULT_TIMEOUT_MS = 10_000

/** Error thrown for every non-2xx response. `code` is set when SHADE returned an `ApiErrorBody`. */
export class ShadeApiError extends Error {
  override readonly name = 'ShadeApiError'
  readonly status: number
  readonly code: ApiErrorCode | undefined
  readonly issues: ValidationIssue[] | undefined
  /** The message's key (decision 0003 point 19), when SHADE sent one: `api.errors.maintenance` in maintenance mode (decision 0004 point 14). */
  readonly key: string | undefined

  constructor(status: number, message: string, code?: ApiErrorCode, issues?: ValidationIssue[], key?: string) {
    super(message)
    this.status = status
    this.code = code
    this.issues = issues
    this.key = key
  }

  /** SHADE is in maintenance mode (decision 0004 point 14): `message` is the admin's, when they gave one. */
  get isMaintenance(): boolean {
    return this.status === 503 && this.key === 'api.errors.maintenance'
  }

  get isNotFound(): boolean {
    return this.status === 404
  }
}

/**
 * `Collections`: the collections a frontend reads, by slug, each with its published data
 * (`{ 'team-members': { name: string, … } }`), as `shade-types` (`@shadestack/client`) writes them from the instance's
 * OpenAPI document; none by default.
 */
export interface ShadeClient<Collections extends object = Record<never, never>> {
  /**
   * Settings, navigation and footer, in a language (the default when `locale` is missing), with what the modules that
   * are on add (the website module's theme: `@shadestack/render`'s `PublishedTheme`).
   */
  site(locale?: string): Promise<PublishedSiteData>
  /** Media items by id (unknown ids are omitted), alt text in a language. */
  media(ids: string[], locale?: string): Promise<PublishedMedia[]>
  /**
   * Items of a data source with its settings, in a language, and how to show their fields (0008). `page`: the address
   * of the page they are shown on (`/en/about`), so a menu can mark its current item.
   */
  data(source: string, parameters?: Record<string, unknown>, locale?: string, page?: string): Promise<DataResult>
  /**
   * Published entries of a collection with `publicApi`. A client given the types `shade-types` writes knows each
   * collection's data by its slug (`shade.collection('team-members')`); otherwise type it with the collection
   * definition (`shade.collection<EntryData<typeof teamMembers>>('team-members')`) or leave it a record.
   */
  collection<Slug extends keyof Collections & string>(slug: Slug): CollectionClient<Collections[Slug]>
  collection<T = Record<string, unknown>>(slug: string): CollectionClient<T>
  /**
   * Full-text search over the published entries of the collections with a public API (decision 0008 point 12): word endings,
   * ranking and highlights as plain text with ranges (never HTML). `collections`: slugs to search (all by default);
   * `cursor`: the `next` of the page before.
   */
  search(query: string, options?: SearchOptions): Promise<SearchResult>
  /**
   * What a core preview link shows (C14): the `token` of the link a team member opened (`<preview route>?token=…`),
   * read with the site's read token. An entry's version, a draft too, or a version set's (a release's) entries, in the published shapes.
   * Throws ShadeApiError 401 for a link that expired or was revoked, 404 when what it shows is gone.
   */
  contentPreview(token: string): Promise<ContentPreview>
  /**
   * A module's read model at `path` under `/api/v1/content` (`/<module>/…`, decision 0012), as the module gives it:
   * core knows no module's shapes, so the caller names the answer's type (`@shadestack/client/render`'s site client
   * reads the website module's pages this way). Throws ShadeApiError for an error answer.
   */
  read<T>(path: `/${string}`, query?: Record<string, string>): Promise<T>
}

export interface SearchOptions {
  /** One of the site's visible languages; the default language when missing. */
  locale?: string
  collections?: string[]
  limit?: number
  cursor?: string
}

export interface CollectionListOptions {
  where?: EntryFilter
  /** Field path, `-` prefix for descending. */
  sort?: string
  search?: string
  page?: number
  perPage?: number
  /** Populate relations (0–2 levels). */
  depth?: number
  /** One of the site's visible languages; the default language when missing. */
  locale?: string
}

export interface CollectionClient<T> {
  list(options?: CollectionListOptions): Promise<Paginated<PublishedEntry<T>>>
  /** Every published entry, following pagination (use for getStaticPaths). */
  all(options?: Omit<CollectionListOptions, 'page'>): Promise<PublishedEntry<T>[]>
  /** One published entry by id or by the collection's slug field, in a language. Throws ShadeApiError 404. */
  get(idOrSlug: string, locale?: string): Promise<PublishedEntry<T>>
}

/**
 * Thin typed client for SHADE's content API (`/api/v1/content`). `Collections`: the types `shade-types` wrote for the
 * instance's collections, so `collection(slug)` knows each one's data.
 */
/** The most media ids the content API takes in one request. */
const MEDIA_IDS_PER_REQUEST = 100

export function createShadeClient<Collections extends object = Record<never, never>>(options: ShadeClientOptions): ShadeClient<Collections> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? globalThis.fetch

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${baseUrl}/api/v1/content${path}`)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)

    const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const response = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: 'application/json'
      },
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    })

    if (!response.ok) {
      const body = await response.json().catch(() => null) as Partial<ApiErrorBody> | null
      const error = body?.error
      throw new ShadeApiError(
        response.status,
        error?.message ?? `${response.status} ${response.statusText} for ${url.pathname}`,
        error?.code,
        error?.issues,
        error?.key
      )
    }
    return await response.json() as T
  }

  return {
    site: locale => get<PublishedSiteData>('/site', locale ? { locale } : {}),
    // The API takes at most 100 ids a request: more go in turns, and the answers join in the order asked.
    media: async (ids, locale) => {
      const found: PublishedMedia[] = []
      for (let at = 0; at < ids.length; at += MEDIA_IDS_PER_REQUEST) {
        found.push(...await get<PublishedMedia[]>('/media', { ids: ids.slice(at, at + MEDIA_IDS_PER_REQUEST).join(','), ...(locale ? { locale } : {}) }))
      }
      return found
    },
    data: (source, parameters = {}, locale, page) => get<DataResult>(`/data/${encodeURIComponent(source)}`, { parameters: JSON.stringify(parameters), ...(locale ? { locale } : {}), ...(page ? { page } : {}) }),
    contentPreview: token => get<ContentPreview>('/preview', { token }),
    search: (query, options = {}) => get<SearchResult>('/search', {
      q: query,
      ...(options.locale ? { lang: options.locale } : {}),
      ...(options.collections?.length ? { collections: options.collections.join(',') } : {}),
      ...(options.limit ? { limit: String(options.limit) } : {}),
      ...(options.cursor ? { cursor: options.cursor } : {})
    }),
    collection<T>(slug: string): CollectionClient<T> {
      const base = `/collections/${encodeURIComponent(slug)}`
      const list = (options: CollectionListOptions = {}) => get<Paginated<PublishedEntry<T>>>(base, toQuery(options))
      return {
        list,
        async all(options = {}) {
          const perPage = options.perPage ?? 100
          const items: PublishedEntry<T>[] = []
          for (let page = 1; ; page++) {
            const result = await list({ ...options, page, perPage })
            items.push(...result.items)
            if (items.length >= result.total || result.items.length === 0) return items
          }
        },
        get: (idOrSlug, locale) => get<PublishedEntry<T>>(`${base}/${encodeURIComponent(idOrSlug)}`, locale ? { locale } : {})
      }
    },
    read: <T>(path: string, query?: Record<string, string>) => get<T>(path, query)
  }
}

function toQuery(options: CollectionListOptions): Record<string, string> {
  const query: Record<string, string> = {}
  if (options.where) query.where = JSON.stringify(options.where)
  if (options.sort) query.sort = options.sort
  if (options.search) query.search = options.search
  if (options.page) query.page = String(options.page)
  if (options.perPage) query.perPage = String(options.perPage)
  if (options.depth) query.depth = String(options.depth)
  if (options.locale) query.locale = options.locale
  return query
}
