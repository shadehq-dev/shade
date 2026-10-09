import * as z from 'zod'
import { Id } from '../../../platform/common'
import type { FieldDescriptor } from '../../entries/shared/fields'
import { PublicMedia } from '../../publishing/shared/public'

/*
 * Data sources (decision 0013): named providers of published items that data blocks (the List block, plugin
 * blocks) show. Core registers one per public collection (`collection:<slug>`); plugins add theirs
 * (`<plugin>.<name>`). Editors change a source's parameters, never its query.
 */

/** `collection:team-members`, `commerce.products`. */
export const DataSourceName = z.string().max(100).regex(/^(collection:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)$/)

/** What the editor knows about a source: its settings form and the fields an item has (for bindings). */
export interface DataSourceInfo {
  name: string
  label: string
  description?: string
  /** Settings editors may change (sort, limit, filters), edited with the standard field components. */
  parameters: FieldDescriptor[]
  /** The fields of one item, for "what to show" and bindings (`{ "bind": "title" }`). */
  item: FieldDescriptor[]
}

/** At most this many items per source request (decision 0013). */
export const MAX_ITEMS = 100

/** One item of a source, resolved like the public API: media inlined, page links as paths. */
export const DataItem = z.object({
  id: z.string(),
  data: z.record(z.string(), z.unknown()),
  media: z.record(Id, PublicMedia).default({}),
  links: z.record(Id, z.string()).default({})
})
export type DataItem = z.infer<typeof DataItem>
