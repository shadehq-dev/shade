import type { DataResult } from '../features/data/shared'
import type { EntryFilter, PublishedEntry } from '../features/entries/shared'
import type { PublishedLayout, PublishedMedia, PublishedPage, PublishedPageSummary, PublishedSiteData } from '../features/publishing/shared'
import type { ApiErrorBody, ErrorCode, Paginated, ValidationIssue } from '../kernel/common'

export interface ShadeClientOptions {
  /** SHADE's base URL, e.g. `https://admin.example.com` (no trailing slash needed). */
  baseUrl: string
  /** API token with the `read` scope. */
  token: string
  /** Custom fetch (tests, retries). Defaults to the global fetch. */
  fetch?: typeof fetch
  /**
   * The plugin whose read models give the pages, redirects, layout, preview and canvas (`/api/v1/content/<plugin>/…`,
   * decision 0013): the official website plugin unless the site's pages come from another.
   */
  pagesPlugin?: string
}

/** Error thrown for every non-2xx response. `code` is set when SHADE returned an `ApiErrorBody`. */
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
  /** Settings, theme, navigation and footer, in a language (the default when `locale` is missing). */
  site(locale?: string): Promise<PublishedSiteData>
  /** Every published page in every visible language (for getStaticPaths and the sitemap): the website plugin's `/pages`. */
  pages(): Promise<PublishedPageSummary[]>
  /** Every redirect of the site (the build makes a redirect page for each). */
  redirects(): Promise<{ from: string, to: string, status: 301 | 302 }[]>
  /** One published page by its slug in a language (`""` = home). Throws ShadeApiError 404 when missing. */
  page(slug: string, locale?: string): Promise<PublishedPage>
  /** The default header and footer in a language, for the frontend's own pages (an account page, the not-found page). */
  layout(locale?: string): Promise<PublishedLayout>
  /** Media items by id (unknown ids are omitted), alt text in a language. */
  media(ids: string[], locale?: string): Promise<PublishedMedia[]>
  /** Draft page for a signed preview token. Throws 401 when the token is invalid or expired. */
  preview(token: string): Promise<PublishedPage>
  /**
   * The same draft with its stored node tree, for the website editor's canvas (decision 0021): the site's edit route
   * renders `tree` with `@shadestack/render`. Throws 401 when the token is invalid or expired.
   */
  canvas(token: string): Promise<PublishedPage & { tree: unknown }>
  /**
   * Items of a data source with its settings, in a language, and how to show their fields (0005). `page`: the address
   * of the page they are shown on (`/en/about`), so a menu can mark its current item.
   */
  data(source: string, parameters?: Record<string, unknown>, locale?: string, page?: string): Promise<DataResult>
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

/** The plugin whose read models give a site its pages when the client is not told another (`pagesPlugin`). */
const DEFAULT_PAGES_PLUGIN = 'website'

/** Thin typed client for SHADE's content API (`/api/v1/content`). */
export function createShadeClient(options: ShadeClientOptions): ShadeClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? globalThis.fetch
  // Core's server knows no plugin's paths; this client is a site's, and asks the plugin that gives its pages.
  const SITE_READS = `/${encodeURIComponent(options.pagesPlugin ?? DEFAULT_PAGES_PLUGIN)}`

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${baseUrl}/api/v1/content${path}`)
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
    site: locale => get<PublishedSiteData>('/site', locale ? { locale } : {}),
    pages: () => get<PublishedPageSummary[]>(`${SITE_READS}/pages`),
    redirects: () => get<{ from: string, to: string, status: 301 | 302 }[]>(`${SITE_READS}/redirects`),
    page: (slug, locale) => get<PublishedPage>(`${SITE_READS}/pages/by-slug`, { slug, ...(locale ? { locale } : {}) }),
    layout: locale => get<PublishedLayout>(`${SITE_READS}/layout`, locale ? { locale } : {}),
    media: (ids, locale) => ids.length ? get<PublishedMedia[]>('/media', { ids: ids.join(','), ...(locale ? { locale } : {}) }) : Promise.resolve([]),
    preview: token => get<PublishedPage>(`${SITE_READS}/preview`, { token }),
    canvas: token => get<PublishedPage & { tree: unknown }>(`${SITE_READS}/canvas`, { token }),
    data: (source, parameters = {}, locale, page) => get<DataResult>(`/data/${encodeURIComponent(source)}`, { parameters: JSON.stringify(parameters), ...(locale ? { locale } : {}), ...(page ? { page } : {}) }),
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
  if (options.locale) query.locale = options.locale
  return query
}
