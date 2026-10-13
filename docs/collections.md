# Collections

Collections are the content types of SHADE — pages, navigation and footer are built in; plugins add their own
(products, events, vacancies…). Clients never get code of their own (decision 0017), so every collection is either
built in or part of a plugin. One definition in code drives everything:

| From the definition | Where |
| --- | --- |
| TypeScript types (`EntryData<typeof collection>`) | `shade/features/entries/shared/infer.ts` |
| Validation (Zod, per mode: draft / publish / patch) | `buildEntrySchema` |
| Database tables, versions, child and join tables | generator → `shade/features/entries/server/collections.generated.sql.ts` → migration |
| Permissions `collections.<slug>.<verb>` | registered at API startup, typed via `ActionRegistry` |
| Admin API `/api/collections/:slug` and read API `/api/public/collections/:slug` | `apps/admin` |
| Admin list and edit screens, sidebar group | `shade/features/entries/admin` |
| SDK client `shade.collection('…')` | `shade/sdk` |
| MCP access (opt-in, drafts only) | `shade/features/ai/server/mcp/collection-tools.ts` |

Decision record: [0003 — collections compile to real SQL tables](decisions/0003-collections-as-tables.md).

## Defining a collection

Built-in collections live in `shade/features/entries/shared/builtin/`. A plugin lists its collections in its
manifest (`collections: [...]`, slugs prefixed `<plugin>-`) and declares their actions next to them (see
`shade/plugins/commerce/shared/collections.ts`). A definition looks like this:

```ts
import { defineCollection } from '@shadecms/shade/collections'

export const teamMembers = defineCollection({
  slug: 'team-members',
  labels: { singular: 'Team member', plural: 'Team members' },
  titleField: 'name',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'name' },
    { kind: 'email', name: 'email', label: 'Email', unique: true },
    { kind: 'image', name: 'photo', label: 'Photo' },
    { kind: 'select', name: 'seniority', label: 'Seniority', options: [
      { label: 'Junior', value: 'junior' }, { label: 'Medior', value: 'medior' }, { label: 'Senior', value: 'senior' }
    ] },
    { kind: 'relation', name: 'department', label: 'Department', to: 'departments' },
    { kind: 'relation', name: 'skills', label: 'Skills', to: 'skills', many: true },
    { kind: 'repeater', name: 'links', label: 'Links', fields: [
      { kind: 'text', name: 'label', label: 'Label', required: true },
      { kind: 'url', name: 'url', label: 'URL', required: true }
    ] },
    { kind: 'richtext', name: 'bio', label: 'Bio' }
  ],
  admin: { group: 'Company', icon: 'i-lucide-users', listColumns: ['name', 'seniority', 'status', 'updatedAt'] },
  publicApi: {},
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})
```

Then:

```sh
pnpm db:collections   # regenerate shade/features/entries/server/collections.generated.sql.ts
pnpm db:generate      # drizzle-kit writes the SQL migration — review it in the PR
pnpm db:migrate
```

## What it becomes in the database

```sql
team_members
  id               uuid primary key
  name             text                         -- + index
  slug             text unique
  email            text unique
  photo_id         uuid references media(id) on delete restrict
  seniority        text check (seniority in ('junior', 'medior', 'senior'))
  department_id    uuid references departments(id) on delete restrict
  bio              jsonb                        -- rich text is a document
  status           entry_status not null default 'draft'
  latest_version_id, published_version_id  uuid references team_members_versions(id)
  published_at, created_at, updated_at, created_by, updated_by

team_members_skills                             -- many relation → join table
  parent_id        uuid references team_members(id) on delete cascade
  skills_id        uuid references skills(id) on delete restrict
  position         integer

team_members_links                              -- repeater → child table
  id               uuid primary key
  parent_id        uuid references team_members(id) on delete cascade   -- named team_members_links_parent_fk
  position         integer
  label            text
  url              text

team_members_versions                           -- immutable snapshots, same typed columns
  id, parent_id, version_note, version_author_id, version_created_at,
  name, slug, email, photo_id, seniority, department_id, bio
team_members_versions_skills, team_members_versions_links   -- mirrored child tables
```

### Mapping rules

| Field | Storage |
| --- | --- |
| text, textarea, email, url, slug | `text` (+ `index` / `unique`) |
| number | `integer`, or `numeric` with `decimals` (money: integer cents) |
| toggle | `boolean not null default false` |
| date | `date`, or `timestamptz` with `time: true` |
| select | `text` + check constraint |
| image, file | `<name>_id` → `media` |
| relation | `<name>_id` → target table |
| relation (many) | join table `<table>_<name>` with `position` |
| link | `<name>_kind`, `<name>_page_id` → `pages`, `<name>_url`, `<name>_anchor`, `<name>_new_tab` |
| group | prefixed columns `<group>_<field>` |
| repeater | child table `<table>_<name>` with `parent_id`, `position` (nested repeaters nest tables) |
| richtext | `jsonb` (a document) |
| blocks | `jsonb` (a validated block tree) |

JSON is used only for documents (rich text) and page layouts (blocks), both validated before they are saved.
Everything you filter, sort, relate or report on is a real column.

### Drafts and history

- The main table is the **working copy**; every save also writes an immutable snapshot to `<slug>_versions`.
- `published_version_id` points at the live snapshot; the read API only ever reads published snapshots.
- `drafts: false` turns this off (saves are live, no versions table) — for data that is not published content.

### Integrity

- References from main and child tables use `on delete restrict`: you cannot delete media, a page or an entry
  that is still used. The services report a readable CONFLICT first; the database is the backstop.
- References from versions tables use `on delete set null`: history never blocks a delete.
- Singletons have `id integer primary key default 1 check (id = 1)`.

## Changing a collection

| Change | Migration |
| --- | --- |
| Add a field | `add column` (nullable) — safe |
| Rename a field | drizzle-kit asks "rename or drop+create?" — answer rename to keep data |
| Remove a field | `drop column` — visible in review; data is gone |
| Change a field's kind | usually drop + add; write a manual data migration if values must be kept |
| Add `unique` | fails if existing rows have duplicates — clean them first |

## Built-in collections

| Collection | Tables | Edited in |
| --- | --- | --- |
| `pages` | `pages`, `pages_versions` | the visual editor (`/pages`) |
| `navigation` (singleton) | `navigation`, `navigation_items`, `navigation_items_children` (+ versions) | the entry editor with a live layout preview (ADR 0008) |
| `footer` (singleton) | `footer`, `footer_columns`, `footer_columns_links`, `footer_social` (+ versions) | the entry editor with a live layout preview (ADR 0008) |
| `forms` | `forms`, `forms_fields` (+ locales and versions) | the collection screens; the Form block shows one on a page |
| `posts` | `posts`, `posts_versions` (+ locales) | the collection screens; each post gets a page from its item template (ADR 0021) |

A collection with `itemPages: true` (and a slug field and `publicApi`) gets a page per published item, built from
the page marked as its template in the page settings: `/<item path>/<slug>` (ADR 0021).

The pages service is a typed facade over the generic collection service, so the page editor, MCP tools and
public API keep their dedicated shapes. Navigation and footer are edited as plain entries; `getPublishedLayout`
(`services/layout.ts`) reads them in their public shape.

## Using entries on the site

```ts
import type { EntryData } from '@shadecms/shade/collections'
import type { teamMembers } from '@shadecms/config/collections'

const members = await shade.collection<EntryData<typeof teamMembers>>('team-members').all({
  where: { seniority: { eq: 'senior' } },
  sort: 'name'
})
```

## Field types

Each field kind is one folder, `shade/fields/<kind>/` (decision 0009):

| File | What it holds |
| --- | --- |
| `shared.ts` | The descriptor type (`TextField`), its Zod schema, its columns (`plan`), model checks, flags (`scalar`, `title`, `slugSource`), structure (`nested`, `joins`), the empty value and the list cell. Browser-safe. |
| `server.ts` | Row mapping (`toColumns`, `fromColumns`), the filterable column, references and referrers. |
| `admin/` | The editor component (`FieldText.vue`), named by `component` in `shared.ts`. |

The engine (`features/entries`) looks a field's type up (`fieldType(field)`, `serverFieldType(field)`) instead of
switching over kinds; it only knows the three structures a type can have: its own columns, nested fields in the
same table (group) or a child table (repeater), and a join table (many relation). Adding a field type: a folder
with those parts, its kind in `FIELD_KINDS`, and one line in `fields/shared.ts` and `fields/server.ts`.

## Languages

Every entry exists in all of the site's languages (decision 0015). The default language is stored in the entry's
own columns; each table with translatable fields has a `<table>_locales` table for the other languages, generated
with the rest (`pnpm db:collections`).

- A field is translatable when its type says so (text, textarea, rich text, slugs, block text) or it sets
  `translatable: true`; `translatable: false` keeps it shared.
- `GET /api/collections/<slug>/<id>?locale=en` returns the entry in English; `meta.missing` lists the text that is
  not translated and shows the default language.
- `PUT …` with `locale: 'en'` saves the English text: `data` holds translatable fields only, repeater items with
  their `id`, blocks as `{ [blockId]: { prop: value } }`. Structure is edited in the default language.
- Repeater items carry an `id` in entry data. Send it back when saving: the item is updated in place and keeps its
  translations; items without an `id` are new.
- A translated unique field (a slug) is unique per language.

