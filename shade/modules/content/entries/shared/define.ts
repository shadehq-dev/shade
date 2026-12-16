import type { FieldDescriptor } from '../../fields/index.ts'
import type { ActionClass } from '../../../../kernel/actions.ts'
import type { GrantableRole } from '../../../../kernel/actor.ts'
import { defineEntity, type EntityDeclaration } from '../../../../kernel/entities/index.ts'

/** What can be done with a collection's entries. Each verb is a permission: `collections.<slug>.<verb>`. */
export const COLLECTION_VERBS = ['read', 'create', 'update', 'publish', 'delete'] as const
export type CollectionVerb = (typeof COLLECTION_VERBS)[number]

/** Permission name for a verb on a collection. Typed through `ActionRegistry` (`kernel/actions.ts`). */
export type CollectionAction<S extends string = string> = `collections.${S}.${CollectionVerb}`

/**
 * The admin's main sidebar's sections, in the order it shows them (decision 0012 point 12): named after the business's
 * work, each shown only while it holds something the team member may open. Collections, modules' sidebar entries and
 * core's own screens say which they are in.
 */
export const NAV_SECTIONS = ['inbox', 'content', 'customers', 'sales', 'bookings', 'website', 'insights'] as const
export type NavSection = (typeof NAV_SECTIONS)[number]

/**
 * A content type, defined in code. The single source of truth for validation, database tables
 * (shade-docs: content/4.developers/2.collections.md), versions, permissions, API routes, admin screens, SDK types and MCP access.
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

  /** Exactly one entry (site-wide content such as a navigation or a footer). No list screen. */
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
   * template (decision 0012): `/<item path>/<slug>`. Needs `slugField` and `publicApi`.
   */
  itemPages?: boolean
  /**
   * Its entries have an address of their own on the site, which a module's address source gives (decision 0012: the
   * website module's pages): links may point at them, and the read API resolves those links to paths.
   */
  linkable?: boolean
  /**
   * Its entries can be another collection's item template (decision 0012): `collection` is the field naming that
   * collection (one with `itemPages`), `path` the field with its items' address. A template's tree binds to the
   * items' fields, and the collection's data source leaves templates out.
   */
  templates?: { collection: F[number]['name'], path: F[number]['name'] }
  admin?: {
    /**
     * The main sidebar's section it is listed in (decision 0012 point 12): its entries are links under the section's name.
     * Without one, it is in Content, under its `group`. Not `inbox`: that is one row, of what waits in the inbox sources.
     */
    section?: NavSection
    /** Sidebar group, e.g. "Content", "Shop". Collections without a group go under "Collections". */
    group?: string
    icon?: string
    /** Columns of the list screen (field names plus `status`, `updatedAt`). */
    listColumns?: readonly string[]
    /** Default sort, e.g. `-updatedAt` or `title`. */
    defaultSort?: string
    /**
     * Which editor: `form`, the entry form (the default). `visual` is kept for the website editor (editor plan C1);
     * until it comes, such a collection is edited in the form too (decision 0012 dropped the old page editor).
     */
    editor?: 'form' | 'visual'
    /** Not listed in the generic collection navigation (built-ins with their own screens). */
    hidden?: boolean
    /**
     * An admin path of a module's own editor for these entries (`:id` stands for the entry's id), where links to an
     * entry lead (AI changes, the dashboard, media usage) instead of the generic form.
     */
    editorRoute?: string
  }

  /** Default grants for non-admin roles (admins can do everything). Missing = editor gets every verb. */
  access?: Partial<Record<GrantableRole, readonly CollectionVerb[]>>

  /**
   * Classes every verb of this collection carries besides its own (decision 0010 point 4; publishing is always
   * `never-ai`, deleting too unless `aiDeletes`): `never-module` for entries holding personal data no module or program
   * may reach.
   */
  classes?: readonly ActionClass[]

  /** Exposed through the read API to the site build: published entries only, optionally only some fields. */
  publicApi?: false | { fields?: readonly F[number]['name'][] }

  /**
   * Lets the `ai` role hold this collection's `delete` (decision 0010 point 4 as amended on 27 November 2026), granted
   * in `access.ai` like any verb: for a module's own tools that delete through the entry service, never core's MCP
   * collection tools: held over the AI member's MCP token, in a context core made for this module (its MCP tool, or
   * its own offered calls, checks and data sources in that request), only. Don't delete an entry in those calls and
   * checks without the tool's checks. To the trash only: restoring and purging stay a person's, as does publishing.
   * Default off.
   */
  aiDeletes?: boolean

  /** MCP exposure for ai team members: reads and/or draft writes. Never publish or delete. Default off. */
  ai?: false | { read: boolean, write: boolean }

  /**
   * Composite indexes beyond per-field `index`/`unique`. `where` makes one partial: only the rows whose fields hold
   * these values (top-level scalar fields), so `{ fields: ['kind'], unique: true, where: { default: true } }` allows
   * one default per kind.
   */
  indexes?: readonly {
    fields: readonly F[number]['name'][]
    unique?: boolean
    where?: { readonly [name in F[number]['name']]?: string | number | boolean }
  }[]
}

/** Identity helper that keeps literal types (slug, field names, select values) for inference. */
export function defineCollection<const S extends string, const F extends readonly FieldDescriptor[]>(
  config: CollectionConfig<S, F>
): CollectionConfig<S, F> {
  return config
}

/**
 * A collection as the content entity it is (RS5a): declared through `defineEntity` with `behaviour: 'content'`.
 * The SDK's `collections` manifest part and `shade-module collections` keep their names and shapes; inside, a
 * module's collections build content entities that carry the module's name, and the table plan and renderer plan
 * and render them exactly as collections always were (the golden test holds the generated files byte-identical).
 */
export function contentEntity(collection: CollectionConfig, module: string): EntityDeclaration {
  return defineEntity({ ...collection, name: collection.slug, module, behaviour: 'content', label: collection.labels })
}
