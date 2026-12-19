import type { MaybeRefOrGetter } from 'vue'
import type { EntityQuery } from '../utils/entity-views.ts'
import { entityQueryOf } from '../utils/entity-views.ts'
import type { RecordPage, RecordRow } from '@shadestack/core/schema'

/*
 * One page of a record entity's generated list (RS5e): the list endpoint pages by keyset (`limit` rows after the
 * `after` cursor the previous page's answer gave as `next`), so the screen keeps the cursors of the pages it has seen
 * and moves forward and back over them. A change of the query goes back to the first page, as useApiList does for the
 * page-numbered lists.
 */
export interface EntityListOptions {
  /** The list's state as the route's query (`search`, `where`, `sort`); a change goes back to the first page. */
  query?: () => EntityQuery
  /** Items per page (default 20, the route's own default). */
  perPage?: number
}

export function useEntityList(path: MaybeRefOrGetter<string>, options: EntityListOptions = {}) {
  const perPage = options.perPage ?? 20
  const page = ref(1)
  /** `cursors[n - 2]` is the `after` of page `n` (page 1 needs none). */
  const cursors = ref<string[]>([])
  const after = computed(() => (page.value > 1 ? cursors.value[page.value - 2] : undefined))
  const query = computed(() => entityQueryOf({ ...options.query?.() ?? {}, after: after.value, limit: perPage }))
  const { data, error, status, refresh } = useFetch<RecordPage>(path, {
    query,
    default: () => ({ items: [] })
  })
  const items = computed<RecordRow[]>(() => data.value?.items ?? [])
  const next = computed(() => data.value?.next)
  // The page just loaded's cursor, kept for going forward again after coming back.
  watch([next, page], ([cursor, current]) => {
    if (cursor) cursors.value[current - 1] = cursor
  })
  // A change of the filters (not of the page) goes back to the first page.
  watch(() => JSON.stringify(options.query?.() ?? {}), () => {
    page.value = 1
    cursors.value = []
  })
  const nextPage = () => {
    if (next.value) page.value += 1
  }
  const prevPage = () => {
    if (page.value > 1) page.value -= 1
  }
  return { items, page, next, error, status, refresh, nextPage, prevPage, hasNext: computed(() => !!next.value), hasPrev: computed(() => page.value > 1) }
}
