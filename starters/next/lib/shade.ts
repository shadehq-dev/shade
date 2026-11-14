import { createShadeClient, type CollectionClient } from '@shadestack/next'

/** SHADE's read client (`/api/v1/content`) with the site's read token, on the server only. */
export function shade() {
  const { SHADE_API_URL, SHADE_API_TOKEN } = process.env
  if (!SHADE_API_URL || !SHADE_API_TOKEN) throw new Error('Set SHADE_API_URL and SHADE_API_TOKEN (an API token with read scope)')
  return createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })
}

/** A published entry as the read client gives it. */
export type Entry = Awaited<ReturnType<CollectionClient<Record<string, unknown>>['get']>>

/** An entry's name to show: its `title` or `name` field when it has one, else its id. */
export function entryTitle(entry: Entry): string {
  const { title, name } = entry.data
  return typeof title === 'string' && title ? title : typeof name === 'string' && name ? name : entry.id
}
