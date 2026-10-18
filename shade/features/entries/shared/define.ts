import type { FieldDescriptor } from '../../../fields'
import type { GrantableRole } from '../../../platform/actor'

/** What can be done with a collection's entries. Each verb is a permission: `collections.<slug>.<verb>`. */
export const COLLECTION_VERBS = ['read', 'create', 'update', 'publish', 'delete'] as const
export type CollectionVerb = (typeof COLLECTION_VERBS)[number]

/** Permission name for a verb on a collection. Typed through `ActionRegistry` (`platform/actions.ts`). */
export type CollectionAction<S extends string = string> = `collections.${S}.${CollectionVerb}`

/**
 * A content type, defined in code. The single source of truth for validation, database tables
 * (shade-docs: content/3.developers/2.collections.md), versions, permissions, API routes, admin screens, SDK types and MCP access.
 */
export interface CollectionConfig<
  S extends string = string,
  F extends readonly FieldDescriptor[] = readonly FieldDescriptor[]
> {
  /** kebab-case, unique, stable (it names tables and URLs). Table name = snake_case(slug). */
  slug: S
  labels: { singular: string, plural: string }
  description?: string
  fields: F

  /** Exactly one entry (site-wide content such as navigation or footer). No list screen. */
  singleton?: boolean
  /**
   * Drafts, versions and publishing (default true). When false, saves are live immediately and there is no
   * `<slug>_versions` table — use for data that is not published content.
   */
  drafts?: boolean
  /** Field shown as the entry's title in lists, relations and history (default: first text field). */
  titleField?: F[number]['name']
  /** Slug field used for URLs and `get by slug` in the public API. */
  slugField?: F[number]['name']
  /**
   * Every published entry gets its own page on the site, built from the page marked as this collection's item
   * template (decision 0013): `/<item path>/<slug>`. Needs `slugField` and `publicApi`.
   */
  itemPages?: boolean

  admin?: {
    /** Sidebar group, e.g. "Content", "Shop". Collections without a group go under "Collections". */
    group?: string
    icon?: string
    /** Columns of the list screen (field names plus `status`, `updatedAt`). */
    listColumns?: readonly string[]
    /** Default sort, e.g. `-updatedAt` or `title`. */
    defaultSort?: string
    /** `visual` uses the page editor (needs a `blocks` field); default `form`. */
    editor?: 'form' | 'visual'
    /** Not listed in the generic collection navigation (built-ins with their own screens). */
    hidden?: boolean
  }

  /** Default grants for non-admin roles (admins can do everything). Missing = editor gets every verb. */
  access?: Partial<Record<GrantableRole, readonly CollectionVerb[]>>

  /** Exposed through the read API to the site build: published entries only, optionally only some fields. */
  publicApi?: false | { fields?: readonly F[number]['name'][] }

  /** MCP exposure for ai users: reads and/or draft writes. Never publish or delete. Default off. */
  ai?: false | { read: boolean, write: boolean }

  /** Composite indexes beyond per-field `index`/`unique`. */
  indexes?: readonly { fields: readonly F[number]['name'][], unique?: boolean }[]
}

/** Identity helper that keeps literal types (slug, field names, select values) for inference. */
export function defineCollection<const S extends string, const F extends readonly FieldDescriptor[]>(
  config: CollectionConfig<S, F>
): CollectionConfig<S, F> {
  return config
}

/** The instance's content model (the built-in collections and the plugins'). */
export interface ContentConfig<C extends readonly CollectionConfig[] = readonly CollectionConfig[]> {
  collections: C
}

export function defineContentConfig<const C extends readonly CollectionConfig[]>(config: ContentConfig<C>): ContentConfig<C> {
  return config
}
