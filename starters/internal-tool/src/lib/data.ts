import { SHADE_API_URL, SHADE_DATA_TOKEN, STOCK_COLLECTION } from 'astro:env/server'

/*
 * SHADE's data API (`/api/v1/data`) with the tool's data token, on the server only. A data token reaches only the
 * collections it was given, and holds no more than the team member who made it may do now: take a right away from
 * them, and the tool loses it at its next request (decision 0050).
 */

/** One stock item as the data API gives it: its fields, and what a save is checked against. */
export interface StockItem {
  id: string
  data: Record<string, unknown>
  meta: { updatedAt: string, latestVersionId: string | null }
}

/** A page of items. */
export interface StockPage {
  items: StockItem[]
  total: number
  page: number
  perPage: number
}

/** What SHADE answered when it refused: its status and its message. */
export class DataError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

const base = () => `${SHADE_API_URL.replace(/\/+$/, '')}/api/v1/data/collections/${encodeURIComponent(STOCK_COLLECTION)}`

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${base()}${path}`, {
    ...init,
    headers: { 'authorization': `Bearer ${SHADE_DATA_TOKEN}`, 'content-type': 'application/json', ...init.headers }
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null
    throw new DataError(response.status, body?.message ?? response.statusText)
  }
  return await response.json() as T
}

/** A page of the stock, as SHADE sorts it, 50 to a page. */
export const listStock = (page: number): Promise<StockPage> => call<StockPage>(`?page=${page}&perPage=50`)

/** One item, as it is now. */
export const getItem = (id: string): Promise<StockItem> => call<StockItem>(`/${encodeURIComponent(id)}`)

/**
 * Saves an item's fields, against the item as the page read it: SHADE answers 409 when someone else saved it since,
 * so a change is never written over another's. A collection without drafts (the stock) is live at once.
 */
export const saveItem = (item: StockItem, data: Record<string, unknown>): Promise<StockItem> => call<StockItem>(`/${encodeURIComponent(item.id)}`, {
  method: 'PUT',
  body: JSON.stringify({ data: { ...item.data, ...data }, baseVersionId: item.meta.latestVersionId, baseUpdatedAt: item.meta.updatedAt })
})
