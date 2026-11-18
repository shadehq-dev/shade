import type { FieldDescriptor } from './descriptor.ts'

/** A column value's type for filtering (`where`), which decides the allowed operators and value checks. */
export type FilterValueType = 'text' | 'number' | 'boolean' | 'date' | 'datetime' | 'uuid'

/** References found in entry data (see features/entries/server/refs.ts). */
export interface FoundReferences {
  /**
   * `image`: the alt-text rule applies. `accept`: the media types the field takes (an image field `image/*`, a file
   * field its `accept`); checked on save. Absent: any.
   */
  media: { id: string, path: string, image: boolean, accept?: readonly string[] }[]
  /** Relations: entries the data is joined with (populated on read). */
  entries: { collection: string, id: string, path: string }[]
  /** Links to entries with a public address (link fields, links inside trees), resolved to paths on read. */
  links: { collection: string, id: string, path: string }[]
}

/** Pseudo-target of `referrer` for media-library items (anything else is a collection slug). */
export const MEDIA_TARGET = '#media'

/** Row access for one field: `prop()` is its column's Drizzle property, `prop('id')` that of `<name>_id`. */
export interface ColumnAccess {
  prop: (suffix?: string) => string
}

/**
 * The server part of a field type: `fields/<kind>/server.ts`. Everything is optional; the defaults treat the
 * value as one column (`value ?? null` both ways), not filterable, without references.
 */
export interface ServerFieldType<F extends FieldDescriptor = FieldDescriptor> {
  /** Column values (by Drizzle property) for a value. */
  toColumns?: (field: F, value: unknown, access: ColumnAccess) => Record<string, unknown>
  /** The value, read back from a row. */
  fromColumns?: (field: F, row: Record<string, unknown>, access: ColumnAccess) => unknown
  /**
   * The column a `where` on this field compares (`suffix` appended to the column name), or null when not filterable;
   * for a number, the values its column holds (`range`).
   */
  filter?: (field: F) => { suffix?: string, type: FilterValueType, numeric?: boolean, range?: { min: number, max: number, integer: boolean } } | null
  /** Adds the media, entries and pages `value` refers to; `path` is the field's dotted path. */
  references?: (field: F, value: unknown, path: string, found: FoundReferences) => void
  /**
   * Whether this field can refer to `target` (a collection slug or MEDIA_TARGET), and where: the column (`suffix`)
   * holding the id, or a JSON column searched for it (`json`).
   */
  referrer?: (field: F, target: string) => { suffix?: string, json?: boolean } | null
  /**
   * How a CSV cell's text becomes this field's value, for an import (decision 0005 point 15); the field's schema checks
   * what it gives, so text it can't read is given back as it is. An empty cell is no value (null) before this is asked.
   * Absent, or null for this field: it takes no CSV cell, only a JSON value (nested fields, lists, rich text, links).
   */
  fromText?: (field: F) => ((text: string) => unknown) | null
  /**
   * How a value of this field is written in a CSV cell, the other way of `fromText` (an entries CSV goes back in through
   * an import): for exactly the fields `fromText` reads. Not asked for no value (null), which is an empty cell.
   */
  toText?: (field: F) => ((value: unknown) => string) | null
}

/** `fromText` of the fields whose value is the text as written. */
export const textAsWritten = () => (text: string): unknown => text
/** `toText` of the fields whose value is text, or a number or date written as the API gives it. */
export const writtenAsText = () => (value: unknown): string => String(value)
