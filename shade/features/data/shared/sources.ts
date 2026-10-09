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
  /** A collection whose items get their own page from an item template (decision 0013). */
  itemPages?: boolean
}

/**
 * One field of an item as the site needs it to show it (the Cards block, "what to show"): its kind, label and,
 * for select fields, the option labels. The editor gets the full descriptors (`DataSourceInfo.item`).
 */
export interface ItemField {
  name: string
  kind: string
  label: string
  options?: { label: string, value: string }[]
  /** Date fields: with a time of day. */
  time?: boolean
}

/** Field kinds a block can show by themselves ("what to show"); relations, repeaters and links need a template. */
export const SHOWABLE_KINDS: ReadonlySet<string> = new Set(['text', 'textarea', 'slug', 'email', 'url', 'number', 'select', 'toggle', 'date', 'image', 'richtext'])

/** The item shape of a source, slimmed down for the site. */
export function itemFieldsOf(fields: readonly FieldDescriptor[]): ItemField[] {
  return fields.map(field => ({
    name: field.name,
    kind: field.kind,
    label: field.label ?? field.name,
    ...(field.kind === 'select' ? { options: field.options.map(option => ({ label: option.label, value: option.value })) } : {}),
    ...(field.kind === 'date' && field.time ? { time: true } : {})
  }))
}

/** What the site gets for a data block: the items and how to show their fields. */
export interface DataResult {
  items: DataItem[]
  fields: ItemField[]
}

/** At most this many items per source request (decision 0013). */
export const MAX_ITEMS = 100

/** One item of a source, resolved like the public API: media inlined, page links as paths. */
export const DataItem = z.object({
  id: z.string(),
  data: z.record(z.string(), z.unknown()),
  media: z.record(Id, PublicMedia).default({}),
  links: z.record(Id, z.string()).default({}),
  /** The item's own page (decision 0013), when its collection has a published item template. */
  path: z.string().optional()
})
export type DataItem = z.infer<typeof DataItem>
