import { readFileSync } from 'node:fs'
import type { FieldDescriptor } from '../../shared/fields'
import { describe, expect, it } from 'vitest'
import { footerCollection, formsCollection, navigationCollection, pagesCollection, postsCollection } from '../../shared/builtin'
import { defineCollection, type CollectionConfig } from '../../shared/define'
import { planCollection, type ColumnPlan, type TablePlan } from '../../shared/plan'
import { renderDrizzleSchema } from './render'

const collection = (fields: readonly FieldDescriptor[], extra: Partial<CollectionConfig> = {}) =>
  defineCollection({ slug: 'things', labels: { singular: 'Thing', plural: 'Things' }, fields, ...extra })

const column = (table: TablePlan, name: string): ColumnPlan => {
  const found = table.columns.find(c => c.name === name)
  if (!found) throw new Error(`no column ${name} in ${table.name}: ${table.columns.map(c => c.name).join(', ')}`)
  return found
}
const mainOf = (fields: readonly FieldDescriptor[], extra?: Partial<CollectionConfig>) => planCollection(collection(fields, extra)).main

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

  it('maps richtext and blocks to jsonb', () => {
    const main = mainOf([
      { kind: 'richtext', name: 'body', label: 'Body' },
      { kind: 'blocks', name: 'content', label: 'Content' }
    ])
    expect(column(main, 'body').type).toEqual({ kind: 'jsonb', tsType: 'RichTextValue' })
    expect(column(main, 'content')).toMatchObject({ type: { kind: 'jsonb', tsType: 'BlockTree' }, notNull: true })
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

  it('maps link to prefixed kind/page_id/url/anchor/new_tab columns', () => {
    const main = mainOf([{ kind: 'link', name: 'cta', label: 'CTA' }])
    expect(main.columns.filter(c => c.fieldPath[0] === 'cta').map(c => c.name))
      .toEqual(['cta_kind', 'cta_page_id', 'cta_url', 'cta_anchor', 'cta_new_tab'])
    expect(column(main, 'cta_kind')).toMatchObject({ linkKind: true, allowedValues: ['page', 'url'] })
    expect(column(main, 'cta_page_id').references?.table).toBe('pages')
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

describe('renderDrizzleSchema', () => {
  const builtins = () => renderDrizzleSchema([pagesCollection, navigationCollection, footerCollection, postsCollection, formsCollection].map(planCollection))

  it('reproduces shade/features/entries/server/collections.generated.sql.ts for the built-in collections (golden test)', () => {
    const golden = readFileSync(new URL('../collections.generated.sql.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    expect(builtins()).toBe(golden)
  })

  it('is deterministic (same input, byte-identical output)', () => {
    expect(builtins()).toBe(builtins())
  })
})
