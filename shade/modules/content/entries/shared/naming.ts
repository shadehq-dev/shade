/** Naming rules shared by the generator, the query builder and the docs. */

/** `team-members` → `team_members`, `seoTitle` → `seo_title`. */
export function snakeCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

/** Main table of a collection. */
export const tableName = (slug: string) => snakeCase(slug)

/** Snapshot table of a collection with drafts. */
export const versionsTableName = (slug: string) => `${snakeCase(slug)}_versions`

/** Child table of a repeater or join table of a many relation: `<parent>_<field>`. */
export const childTableName = (parentTable: string, field: string) => `${parentTable}_${snakeCase(field)}`

/** Column of a (possibly nested) field: group/link members are prefixed, `seo.title` → `seo_title`. */
export const columnName = (...path: string[]) => path.map(snakeCase).join('_')

/**
 * Property name of a column (or table variable) in the generated Drizzle schema:
 * `seo_image_id` → `seoImageId`, `navigation_items_children` → `navigationItemsChildren`.
 */
export const propertyName = (snake: string) => snake.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())

/** Postgres identifiers are limited to 63 bytes; the generator must refuse longer names. */
export const MAX_IDENTIFIER_LENGTH = 63

/**
 * Names a collection or field may not use: system columns on every table and SQL keywords that would
 * need quoting everywhere.
 */
export const RESERVED_NAMES = new Set([
  'id', 'parent_id', 'position', 'status', 'created_at', 'updated_at', 'created_by', 'updated_by',
  'published_at', 'published_version_id', 'latest_version_id', 'version_note', 'version_author_id',
  'version_created_at', 'order', 'user', 'group', 'select', 'table', 'where', 'from'
])
