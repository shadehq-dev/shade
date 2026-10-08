import type { EntryFilter, PublicEntry } from '../features/entries/shared/entries'
import type { PublicMedia, PublicPage, PublicPageSummary, PublicSiteData } from '../features/publishing/shared/public'
import type { ApiErrorBody, ErrorCode, Paginated, ValidationIssue } from '../platform/common'

export interface ShadeClientOptions {
  /** CMS base URL, e.g. `https://cms.example.com` (no trailing slash needed). */
  baseUrl: string
  /** API token with the `read` scope. */
  token: string
  /** Custom fetch (tests, retries). Defaults to the global fetch. */
  fetch?: typeof fetch
}

/** Error thrown for every non-2xx response. `code` is set when the CMS returned an `ApiErrorBody`. */
export class ShadeApiError extends Error {
  override readonly name = 'ShadeApiError'

  constructor(
    readonly status: number,
    message: string,
    readonly code?: ErrorCode,
    readonly issues?: ValidationIssue[]
  ) {
    super(message)
  }

  get isNotFound(): boolean {
    return this.status === 404
  }
}

export interface ShadeClient {
  /** Settings, theme, navigation and footer. */
  site(): Promise<PublicSiteData>
  /** Every published page (for getStaticPaths and the sitemap). */
  pages(): Promise<PublicPageSummary[]>
  /** One published page by slug (`""` = home). Throws ShadeApiError 404 when missing. */
  page(slug: string): Promise<PublicPage>
  /** Media items by id (unknown ids are omitted). */
  media(ids: string[]): Promise<PublicMedia[]>
  /** Draft page for a signed preview token. Throws 401 when the token is invalid or expired. */
  preview(token: string): Promise<PublicPage>
  /**
   * Published entries of a collection with `publicApi`. Type the data with the collection definition:
   * `shade.collection<EntryData<typeof teamMembers>>('team-members')`.
   */
  collection<T = Record<string, unknown>>(slug: string): CollectionClient<T>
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
}

export interface CollectionClient<T> {
  list(options?: CollectionListOptions): Promise<Paginated<PublicEntry<T>>>
  /** Every published entry, following pagination (use for getStaticPaths). */
  all(options?: Omit<CollectionListOptions, 'page'>): Promise<PublicEntry<T>[]>
  /** One published entry by id or by the collection's slug field. Throws ShadeApiError 404. */
  get(idOrSlug: string): Promise<PublicEntry<T>>
}

/** Thin typed client for the CMS public read API. */
export function createShadeClient(options: ShadeClientOptions): ShadeClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? globalThis.fetch

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${baseUrl}/api/public${path}`)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)

    const response = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: 'application/json'
      }
    })

    if (!response.ok) {
      const body = await response.json().catch(() => null) as Partial<ApiErrorBody> | null
      const error = body?.error
      throw new ShadeApiError(
        response.status,
        error?.message ?? `${response.status} ${response.statusText} for ${url.pathname}`,
        error?.code,
        error?.issues
      )
    }
    return await response.json() as T
  }

  return {
    site: () => get<PublicSiteData>('/site'),
    pages: () => get<PublicPageSummary[]>('/pages'),
    page: slug => get<PublicPage>('/pages/by-slug', { slug }),
    media: ids => ids.length ? get<PublicMedia[]>('/media', { ids: ids.join(',') }) : Promise.resolve([]),
    preview: token => get<PublicPage>('/preview', { token }),
    collection<T>(slug: string): CollectionClient<T> {
      const base = `/collections/${encodeURIComponent(slug)}`
      const list = (options: CollectionListOptions = {}) => get<Paginated<PublicEntry<T>>>(base, toQuery(options))
      return {
        list,
        async all(options = {}) {
          const perPage = options.perPage ?? 100
          const items: PublicEntry<T>[] = []
          for (let page = 1; ; page++) {
            const result = await list({ ...options, page, perPage })
            items.push(...result.items)
            if (items.length >= result.total || result.items.length === 0) return items
          }
        },
        get: idOrSlug => get<PublicEntry<T>>(`${base}/${encodeURIComponent(idOrSlug)}`)
      }
    }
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
  return query
}
