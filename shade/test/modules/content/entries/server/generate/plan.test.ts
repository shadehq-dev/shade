import { createHash } from 'node:crypto'
import type { FieldDescriptor } from '../../../../../../modules/content/fields/index.ts'
import { defineEntity, validateEntities } from '../../../../../../kernel/entities/index.ts'
import { contentEntity } from '../../../../../../modules/content/entries/shared/define.ts'
import { collectionPlanOf, planEntity } from '../../../../../../modules/content/entries/shared/plan.ts'
import { renderEntityTables } from '../../../../../../modules/content/entries/server/generate/render-entities.ts'
import { describe, expect, it } from 'vitest'
import { defineCollection, type CollectionConfig } from '../../../../../../modules/content/entries/shared/define.ts'
import { planCollection, type ColumnPlan, type TablePlan } from '../../../../../../modules/content/entries/shared/plan.ts'
import { renderDrizzleSchema } from '../../../../../../modules/content/entries/server/generate/render.ts'

const collection = (fields: readonly FieldDescriptor[], extra: Partial<CollectionConfig> = {}) =>
  defineCollection({ slug: 'things', labels: { singular: 'Thing', plural: 'Things' }, fields, ...extra })

const column = (table: TablePlan, name: string): ColumnPlan => {
  const found = table.columns.find(c => c.name === name)
  if (!found) throw new Error(`no column ${name} in ${table.name}: ${table.columns.map(c => c.name).join(', ')}`)
  return found
}
const mainOf = (fields: readonly FieldDescriptor[], extra?: Partial<CollectionConfig>) => planCollection(collection(fields, extra)).main

// Collections shaped like a site's (core has no built-in collections).
const link = [{ kind: 'text', name: 'label', label: 'Label' }, { kind: 'link', name: 'link', label: 'Link' }] as const
const navigationCollection = defineCollection({
  slug: 'navigation',
  labels: { singular: 'Navigation', plural: 'Navigation' },
  singleton: true,
  fields: [{ kind: 'repeater', name: 'items', label: 'Items', fields: [...link, { kind: 'repeater', name: 'children', label: 'Children', fields: link }] }]
})
const footerCollection = defineCollection({
  slug: 'footer',
  labels: { singular: 'Footer', plural: 'Footer' },
  singleton: true,
  fields: [
    { kind: 'repeater', name: 'columns', label: 'Columns', fields: [{ kind: 'text', name: 'title', label: 'Title' }, { kind: 'repeater', name: 'links', label: 'Links', fields: link }] },
    { kind: 'repeater', name: 'social', label: 'Social', fields: [{ kind: 'url', name: 'url', label: 'URL' }] }
  ]
})
const pagesCollection = defineCollection({
  slug: 'pages',
  labels: { singular: 'Page', plural: 'Pages' },
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true },
    { kind: 'slug', name: 'slug', label: 'Slug', unique: true },
    { kind: 'json', name: 'content', label: 'Content', check: 'website:tree' }
  ]
})

describe('planCollection — field mapping', () => {
  it('maps text/textarea/email/url/slug to text columns', () => {
    const main = mainOf(['text', 'textarea', 'email', 'url', 'slug'].map(kind => ({ kind, name: `${kind}Field`, label: kind }) as FieldDescriptor))
    for (const kind of ['text', 'textarea', 'email', 'url', 'slug']) {
      expect(column(main, `${kind}_field`).type).toEqual({ kind: 'text' })
    }
  })

  it('maps number to integer, or numeric with decimals', () => {
    const main = mainOf([
      { kind: 'number', name: 'count', label: 'Count' },
      { kind: 'number', name: 'weight', label: 'Weight', decimals: 2 }
    ])
    expect(column(main, 'count').type).toEqual({ kind: 'integer' })
    expect(column(main, 'weight').type).toEqual({ kind: 'numeric', scale: 2 })
  })

  it('maps toggle to boolean not null default false', () => {
    expect(column(mainOf([{ kind: 'toggle', name: 'featured', label: 'Featured' }]), 'featured'))
      .toMatchObject({ type: { kind: 'boolean' }, notNull: true, default: 'false' })
  })

  it('maps date to date, or timestamptz with time', () => {
    const main = mainOf([
      { kind: 'date', name: 'day', label: 'Day' },
      { kind: 'date', name: 'startsAt', label: 'Starts', time: true }
    ])
    expect(column(main, 'day').type).toEqual({ kind: 'date' })
    expect(column(main, 'starts_at').type).toEqual({ kind: 'timestamptz' })
  })

  it('maps select to text with a check constraint listing the option values', () => {
    const plan = planCollection(collection([{ kind: 'select', name: 'size', label: 'Size', options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }] }]))
    expect(column(plan.main, 'size')).toMatchObject({ type: { kind: 'text' }, allowedValues: ['s', 'm'] })
    // History stays readable when options change: no check on versions.
    expect(column(plan.versions!, 'size').allowedValues).toBeUndefined()
  })

  it('maps richtext to jsonb', () => {
    const main = mainOf([{ kind: 'richtext', name: 'body', label: 'Body' }])
    expect(column(main, 'body').type).toEqual({ kind: 'jsonb', tsType: 'RichTextValue' })
  })

  it('maps image/file to <name>_id referencing media (restrict; set null from versions)', () => {
    const plan = planCollection(collection([{ kind: 'image', name: 'cover', label: 'Cover' }, { kind: 'file', name: 'brochure', label: 'PDF' }]))
    expect(column(plan.main, 'cover_id').references).toEqual({ table: 'media', column: 'id', onDelete: 'restrict' })
    expect(column(plan.main, 'brochure_id').references?.table).toBe('media')
    expect(column(plan.versions!, 'cover_id').references?.onDelete).toBe('set null')
  })

  it('maps a single relation to <name>_id referencing the target table', () => {
    expect(column(mainOf([{ kind: 'relation', name: 'author', label: 'Author', to: 'team-members' }]), 'author_id').references)
      .toEqual({ table: 'team_members', column: 'id', onDelete: 'restrict' })
  })

  it('maps a many relation to a join table with parent_id, <target>_id and position', () => {
    const plan = planCollection(collection([{ kind: 'relation', name: 'tags', label: 'Tags', to: 'tags', many: true }]))
    const join = plan.main.children[0]!
    expect(join).toMatchObject({ name: 'things_tags', role: 'join', fieldPath: ['tags'] })
    expect(join.columns.map(c => c.name)).toEqual(['id', 'position', 'parent_id', 'tags_id'])
    expect(column(join, 'parent_id').references).toEqual({ table: 'things', column: 'id', onDelete: 'cascade' })
    expect(plan.versions!.children[0]!.name).toBe('things_versions_tags')
  })

  it('maps link to prefixed kind/collection/entry_id/url/anchor/new_tab columns, without a foreign key (cleanup step 4)', () => {
    const main = mainOf([{ kind: 'link', name: 'cta', label: 'CTA' }])
    expect(main.columns.filter(c => c.fieldPath[0] === 'cta').map(c => c.name))
      .toEqual(['cta_kind', 'cta_collection', 'cta_entry_id', 'cta_url', 'cta_anchor', 'cta_new_tab'])
    expect(column(main, 'cta_kind')).toMatchObject({ linkKind: true, allowedValues: ['entry', 'url'] })
    expect(column(main, 'cta_entry_id').references).toBeUndefined()
  })

  it('flattens groups into prefixed columns, recursively', () => {
    const main = mainOf([{ kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'group', name: 'openGraph', label: 'OG', fields: [{ kind: 'text', name: 'title', label: 'Title' }] }] }])
    expect(column(main, 'seo_open_graph_title').fieldPath).toEqual(['seo', 'openGraph', 'title'])
  })

  it('maps a repeater to a child table with parent_id + position and an index on both', () => {
    const child = mainOf([{ kind: 'repeater', name: 'faqItems', label: 'FAQ', fields: [{ kind: 'text', name: 'question', label: 'Q' }] }]).children[0]!
    expect(child).toMatchObject({ name: 'things_faq_items', role: 'repeater', fieldPath: ['faqItems'] })
    expect(child.columns.map(c => c.name)).toEqual(['id', 'position', 'parent_id', 'question'])
    expect(child.indexes).toEqual([{ name: 'things_faq_items_parent_idx', columns: ['parent_id', 'position'], unique: false }])
  })

  it('nests repeaters inside repeaters as grandchild tables', () => {
    const plan = planCollection(navigationCollection)
    const items = plan.main.children[0]!
    expect(items.children[0]).toMatchObject({ name: 'navigation_items_children', fieldPath: ['items', 'children'] })
    // Only the singleton's main table has an integer id.
    expect(column(items, 'parent_id').type).toEqual({ kind: 'integer' })
    expect(column(items.children[0]!, 'parent_id').type).toEqual({ kind: 'uuid' })
  })
})

describe('planCollection — system columns and versions', () => {
  it('adds status, latest/published version ids and audit columns to the main table', () => {
    const names = mainOf([{ kind: 'text', name: 'title', label: 'Title' }]).columns.map(c => c.name)
    expect(names).toEqual(['id', 'title', 'status', 'latest_version_id', 'published_version_id', 'published_at', 'created_at', 'updated_at', 'created_by', 'updated_by'])
  })

  it('uses an integer id = 1 primary key for singletons', () => {
    const plan = planCollection(footerCollection)
    expect(plan.singleton).toBe(true)
    expect(column(plan.main, 'id')).toMatchObject({ type: { kind: 'integer' }, default: '1' })
  })

  it('creates <slug>_versions with the same data columns, without unique constraints', () => {
    const plan = planCollection(pagesCollection)
    const data = (table: TablePlan) => table.columns.filter(c => c.fieldPath.length).map(c => c.name)
    expect(data(plan.versions!)).toEqual(data(plan.main))
    expect(column(plan.main, 'slug').unique).toBe(true)
    expect(column(plan.versions!, 'slug').unique).toBeUndefined()
  })

  // RP1 (read and publish speed): published reads look values up in the versions table.
  it('indexes the versions table on every indexed or unique field and config index, never unique', () => {
    const plan = planCollection(collection([
      { kind: 'slug', name: 'slug', label: 'Slug', unique: true },
      { kind: 'text', name: 'category', label: 'Category', index: true },
      { kind: 'toggle', name: 'featured', label: 'Featured' },
      { kind: 'text', name: 'note', label: 'Note' }
    ], { indexes: [{ fields: ['category', 'note'], unique: true, where: { featured: true } }] }))
    expect(plan.versions!.indexes).toEqual([
      { name: 'things_versions_slug_idx', columns: ['slug'], unique: false },
      { name: 'things_versions_category_idx', columns: ['category'], unique: false },
      { name: 'things_versions_category_note_when_featured_idx', columns: ['category', 'note'], unique: false, where: [{ column: 'featured', value: true }] },
      { name: 'things_versions_parent_idx', columns: ['parent_id', 'version_created_at'], unique: false }
    ])
    // Unique stays on the main side only: versions share a slug.
    expect(column(plan.versions!, 'slug').unique).toBeUndefined()
    expect(plan.main.indexes.find(index => index.name === 'things_category_note_when_featured_unique')?.unique).toBe(true)
  })

  it('gives the main table a unique index on published_version_id, over the rows that have one', () => {
    expect(planCollection(pagesCollection).main.indexes).toContainEqual(
      { name: 'pages_published_version_unique', columns: ['published_version_id'], unique: true, whereNotNull: ['published_version_id'] }
    )
    expect(planCollection(collection([{ kind: 'text', name: 'title', label: 'Title' }], { drafts: false })).main.indexes.map(index => index.name))
      .not.toContain('things_published_version_unique')
  })

  it('indexes translated indexed or unique columns per language on the versions locales table', () => {
    const plan = planCollection(collection([
      { kind: 'slug', name: 'slug', label: 'Slug', unique: true, translatable: true },
      { kind: 'text', name: 'tag', label: 'Tag', index: true, translatable: true },
      { kind: 'text', name: 'title', label: 'Title', translatable: true }
    ]))
    expect(plan.main.locales!.indexes.map(index => [index.name, index.unique])).toEqual([
      ['things_locales_parent_locale_unique', true],
      ['things_locales_locale_slug_unique', true]
    ])
    expect(plan.versions!.locales!.indexes).toEqual([
      { name: 'things_versions_locales_parent_locale_unique', columns: ['parent_id', 'locale'], unique: true },
      { name: 'things_versions_locales_locale_slug_idx', columns: ['locale', 'slug'], unique: false },
      { name: 'things_versions_locales_locale_tag_idx', columns: ['locale', 'tag'], unique: false }
    ])
  })

  it('mirrors repeater and join tables under the versions table', () => {
    const plan = planCollection(footerCollection)
    expect(plan.versions!.children.map(c => c.name)).toEqual(['footer_versions_columns', 'footer_versions_social'])
    expect(plan.versions!.children[0]!.children[0]!.name).toBe('footer_versions_columns_links')
  })

  it('omits versions and status when drafts is false', () => {
    const plan = planCollection(collection([{ kind: 'text', name: 'title', label: 'Title', required: true }], { drafts: false }))
    expect(plan.versions).toBeNull()
    expect(plan.main.columns.map(c => c.name)).not.toContain('status')
    // Without drafts the database enforces required fields.
    expect(column(plan.main, 'title').notNull).toBe(true)
  })

  it('keeps required fields nullable when drafts are on (drafts may be incomplete)', () => {
    expect(column(mainOf([{ kind: 'text', name: 'title', label: 'Title', required: true }]), 'title').notNull).toBe(false)
  })

  it('throws for identifiers longer than 63 bytes', () => {
    const long = 'a'.repeat(30)
    expect(() => planCollection(collection([{ kind: 'repeater', name: long, label: 'x', fields: [{ kind: 'repeater', name: long, label: 'y', fields: [] }] }])))
      .toThrow(/longer than 63 bytes/)
  })
})

// The golden test (the generated schema matches the whole content model, modules' collections included) lives in
// apps/api/src/console/collections.test.ts: core never imports modules (decision 0003).
describe('planCollection: a json field', () => {
  it('is one nullable jsonb column, typed with its valueType, imported from its module', () => {
    const cards = collection([
      { kind: 'json', name: 'card', label: 'Card', check: 'cards:card', valueType: { name: 'Card', from: '../shared/card' } },
      { kind: 'json', name: 'loose', label: 'Loose', check: 'cards:card' }
    ])
    const main = planCollection(cards).main
    expect(column(main, 'card')).toMatchObject({ type: { kind: 'jsonb', tsType: 'Card', from: '../shared/card' }, notNull: false })
    expect(column(main, 'loose').type).toEqual({ kind: 'jsonb', tsType: 'unknown' })
    const file = renderDrizzleSchema([planCollection(cards)], { for: 'plugin' })
    expect(file).toContain(`import type { Card } from '../shared/card'`)
    expect(file).toContain(`card: jsonb('card').$type<Card>()`)
    expect(file).toContain(`loose: jsonb('loose'),`)
  })
})

describe('renderDrizzleSchema', () => {
  const builtins = () => renderDrizzleSchema([pagesCollection, navigationCollection, footerCollection].map(planCollection))

  it('is deterministic (same input, byte-identical output)', () => {
    expect(builtins()).toBe(builtins())
  })

  // A text value with a quote, a backtick, a placeholder and a backslash: none of them may break out of the SQL or the file.
  const TRICKY = 'it\'s `' + '${x}` \\'

  it('writes a partial index for an index with where: one default per kind', () => {
    const parts = collection([
      { kind: 'select', name: 'kind', label: 'Kind', options: [{ label: 'Header', value: 'header' }, { label: 'Footer', value: 'footer' }] },
      { kind: 'toggle', name: 'default', label: 'Default' },
      { kind: 'text', name: 'note', label: 'Note' }
    ], { indexes: [{ fields: ['kind'], unique: true, where: { default: true } }, { fields: ['note'], where: { kind: TRICKY } }] })
    expect(planCollection(parts).main.indexes.slice(0, 2)).toEqual([
      { name: 'things_kind_when_default_unique', columns: ['kind'], unique: true, where: [{ column: 'default', value: true }] },
      { name: 'things_note_when_kind_idx', columns: ['note'], unique: false, where: [{ column: 'kind', value: TRICKY }] }
    ])
    const file = renderDrizzleSchema([planCollection(parts)], { for: 'plugin' })
    expect(file).toContain(`import { sql } from 'drizzle-orm'`)
    expect(file).toContain('uniqueIndex(\'things_kind_when_default_unique\').on(t.kind).where(sql`' + '${t.default} = true`)')
    // Text is quoted for SQL, then escaped for the template literal it is written into.
    expect(file).toContain('index(\'things_note_when_kind_idx\').on(t.note).where(sql`' + '${t.kind} = ' + '\'it\'\'s \\`\\${x}\\` \\\\\'' + '`)')
  })

  it('writes the published version index over the rows that have one', () => {
    const file = renderDrizzleSchema([planCollection(collection([{ kind: 'text', name: 'title', label: 'Title' }]))], { for: 'plugin' })
    expect(file).toContain('uniqueIndex(\'things_published_version_unique\').on(t.publishedVersionId).where(sql`' + '${t.publishedVersionId} is not null`)')
  })
})

describe('renderDrizzleSchema without collections', () => {
  it('imports nothing and keeps the lookup, as core\'s file is while it has no built-in collection', () => {
    const file = renderDrizzleSchema([])
    expect(file).not.toContain('import ')
    expect(file).toContain('export const collectionTables = {')
  })
})

// RS5a: the entity declaration and its table plan. A collection is a content entity; a record entity plans one
// table plus child tables for repeaters.
describe('planEntity — record entities', () => {
  const record = (fields: readonly FieldDescriptor[], extra: Record<string, unknown> = {}) =>
    defineEntity({ name: 'contacts', module: 'contacts', label: { singular: 'Contact', plural: 'Contacts' }, behaviour: 'record', fields, ...extra })

  it('plans one table: id, the field columns, created/updated and who made it, and no versions', () => {
    const plan = planEntity(record([{ kind: 'text', name: 'name', label: 'Name', required: true, personal: 'name' }]))
    expect(plan.behaviour).toBe('record')
    expect(plan.versions).toBeNull()
    expect(plan.main.name).toBe('contacts')
    expect(plan.main.columns.map(c => c.name)).toEqual(['id', 'name', 'created_at', 'updated_at', 'created_by', 'updated_by'])
    // No drafts: a required field is not-null in the database.
    expect(column(plan.main, 'name').notNull).toBe(true)
    expect(column(plan.main, 'created_by').references).toEqual({ table: 'team_members', column: 'id', onDelete: 'set null' })
  })

  it('plans a child table for a repeater, with parent_id, position and their index', () => {
    const plan = planEntity(record([
      { kind: 'text', name: 'name', label: 'Name' },
      { kind: 'repeater', name: 'addresses', label: 'Addresses', fields: [{ kind: 'text', name: 'street', label: 'Street', personal: 'address' }] }
    ]))
    const child = plan.main.children[0]!
    expect(child.name).toBe('contacts_addresses')
    expect(child.role).toBe('repeater')
    expect(column(child, 'parent_id').references).toEqual({ table: 'contacts', column: 'id', onDelete: 'cascade' })
    expect(child.indexes).toEqual([{ name: 'contacts_addresses_parent_idx', columns: ['parent_id', 'position'], unique: false }])
    expect(column(child, 'street').type).toEqual({ kind: 'text' })
  })

  it('plans a unique index, from a unique field and from the declaration', () => {
    const plan = planEntity(record(
      [{ kind: 'email', name: 'email', label: 'Email', unique: true }, { kind: 'text', name: 'kind', label: 'Kind' }],
      { indexes: [{ fields: ['kind'], unique: true }] }
    ))
    expect(column(plan.main, 'email').unique).toBe(true)
    expect(plan.main.indexes).toContainEqual({ name: 'contacts_kind_unique', columns: ['kind'], unique: true })
  })

  it('plans a refersTo foreign key to the referred entity’s table', () => {
    const invoice = defineEntity({
      name: 'invoices',
      module: 'billing',
      label: { singular: 'Invoice', plural: 'Invoices' },
      behaviour: 'record',
      fields: [{ kind: 'text', name: 'holder', label: 'Holder', refersTo: 'contacts' }]
    })
    const plan = planEntity(invoice)
    expect(column(plan.main, 'holder_id').references).toEqual({ table: 'contacts', column: 'id', onDelete: 'restrict' })
    // A declaration names only its own module's tables: contacts is an entity of module billing, or a kernel/core table
    // (contacts itself is a core table since RS5i, so the negative case names one that is neither).
    validateEntities([invoice, defineEntity({ name: 'contacts', module: 'billing', label: { singular: 'Contact', plural: 'Contacts' }, behaviour: 'record', fields: [] })])
    const stray = defineEntity({ ...invoice, fields: [{ kind: 'text', name: 'holder', label: 'Holder', refersTo: 'not-an-entity' }] })
    expect(() => validateEntities([stray])).toThrow(/refersTo "not-an-entity" is not an entity of module "billing"/)
  })

  it('plans a content entity exactly like planCollection (the golden files hold)', () => {
    const plan = planEntity(contentEntity(pagesCollection, 'website'))
    expect(collectionPlanOf(plan)).toEqual(planCollection(pagesCollection))
  })
})

describe('renderEntityTables', () => {
  const contacts = defineEntity({
    name: 'contacts',
    module: 'contacts',
    label: { singular: 'Contact', plural: 'Contacts' },
    behaviour: 'record',
    fields: [
      { kind: 'text', name: 'name', label: 'Name', personal: 'name' },
      { kind: 'repeater', name: 'addresses', label: 'Addresses', fields: [{ kind: 'text', name: 'street', label: 'Street', personal: 'address' }] }
    ]
  })

  it('writes the GENERATED header with a sha256 of the body, and the tables and lookup', () => {
    const file = renderEntityTables([planEntity(contacts)], { module: 'contacts', command: 'shade-module entities', for: 'plugin' })
    const [header, ...rest] = file.split('\n')
    expect(header).toBe('/*')
    expect(file).toContain('GENERATED by `shade-module entities`')
    const hash = /hash: sha256:([0-9a-f]{64})/.exec(file)![1]
    const body = file.slice(file.indexOf(' */') + 4)
    expect(createHash('sha256').update(body).digest('hex')).toBe(hash)
    expect(rest.join('\n')).toContain(body.trim())
    expect(file).toContain('export const contacts = pgTable(\'contacts\'')
    expect(file).toContain('export const contactsAddresses = pgTable(\'contacts_addresses\'')
    expect(file).toContain('export const entityTables = {')
    // Deterministic: the same plan renders byte-identical.
    expect(renderEntityTables([planEntity(contacts)], { module: 'contacts', command: 'shade-module entities', for: 'plugin' })).toBe(file)
  })

  it('refuses a reference to a table that is neither the module’s own nor a core table', () => {
    const foreign = defineEntity({
      name: 'invoices',
      module: 'billing',
      label: { singular: 'Invoice', plural: 'Invoices' },
      behaviour: 'record',
      fields: [{ kind: 'text', name: 'holder', label: 'Holder', refersTo: 'contacts' }]
    })
    expect(() => renderEntityTables([planEntity(foreign)], { module: 'billing', command: 'shade-module entities', for: 'plugin' }))
      .toThrow(/references "contacts", which is neither a table of module "billing" nor a core table/)
  })
})
