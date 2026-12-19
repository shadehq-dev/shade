import type { MaybeRefOrGetter } from 'vue'
import type { Paginated } from '@shadestack/core/schema'

export interface ApiListOptions {
  /** The list's filters, as the route's query (empty ones left out); a change goes back to the first page. */
  query?: () => Record<string, unknown>
  /** Items per page (default 20). */
  perPage?: number
}

/**
 * One page of a list from the API (review API 1): `list` is `{ items, total, page, perPage }`, empty until it loads, on
 * the page in `page`, back on the first page whenever a filter changes. `error`, `refresh` and `status` are `useFetch`'s.
 * It is not awaited: the screen shows the empty list until the page arrives.
 */
export function useApiList<T>(url: MaybeRefOrGetter<string>, options: ApiListOptions = {}) {
  const perPage = options.perPage ?? 20
  const page = ref(1)
  const filters = computed(() => Object.fromEntries(Object.entries(options.query?.() ?? {}).filter(([, value]) => value !== undefined && value !== '')))
  watch(() => JSON.stringify(filters.value), () => {
    page.value = 1
  })
  const { data: list, error, refresh, status } = useFetch<Paginated<T>>(url, {
    query: computed(() => ({ ...filters.value, page: page.value, perPage })),
    default: () => ({ items: [], total: 0, page: 1, perPage })
  })
  return { list, page, error, refresh, status }
}
