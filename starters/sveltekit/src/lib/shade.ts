import { SHADE_API_TOKEN, SHADE_API_URL } from '$app/env/private'
import { createShadeClient, type CollectionClient } from '@shadestack/sveltekit'

/** SHADE's read client (`/api/v1/content`) with the site's read token, on the server only. */
export const shade = () => createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

/** A published entry as the read client gives it. */
export type Entry = Awaited<ReturnType<CollectionClient<Record<string, unknown>>['get']>>

/** An entry's name to show: its `title` or `name` field when it has one, else its id. */
export function entryTitle(entry: Entry): string {
  const { title, name } = entry.data
  return typeof title === 'string' && title ? title : typeof name === 'string' && name ? name : entry.id
}
