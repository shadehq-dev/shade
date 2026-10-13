# Field types

A collection (pages, posts, a plugin's products…) is a list of fields, and every field has a kind: text, number,
image, a list of repeating items, and so on. The kind decides what the editor sees in the admin, which values are
accepted, how the value is stored in the database and what the website receives. SHADE has 17 kinds. The same field
descriptions also generate the forms for block settings and plugin settings. For collections in general see
[Collections and entries](collections.md); for text in several languages see [Languages](languages.md).

## What users can do

- **Editors** fill in fields in the entry form of a collection and in the settings panel of a block. Every kind has
  its own input: text boxes, a number input, a switch, date pickers, a rich text editor, a link picker, a media
  picker, a picker for entries of another collection, repeating items and nested blocks.
- **Editors** see the server's validation message next to the field it belongs to, and a hint when a field is not
  translated yet.
- **Editors working in another language** can only change fields that are stored per language; the others are locked
  with the help text "The same in every language. Change it in {language}."
- **Developers** choose the fields of a collection, block or plugin setting in code. There is no screen to add or
  change fields.

## Who may do it

Fields have no permissions of their own: whoever may edit an entry may edit all its fields.

| Action | Permission | Roles |
| --- | --- | --- |
| Fill in fields of an entry | `collections.<slug>.create` / `.update` | admin; editor unless the collection's `access` says otherwise |
| Publish (runs the strict checks below) | `collections.<slug>.publish` | admin; editor unless restricted |
| Fill in fields through AI (MCP) | the collection's `ai` option | ai: drafts only, never publishes |
| Define fields | none: code (`defineCollection`, block definitions, plugins) | developers |

## Field kinds at a glance

"Translatable" is the default (see [Common options](#common-options)): *yes*, *no* (may be switched on), or
*never* (`translatable: true` is refused when the content model is checked). Groups and repeaters are structure:
their members decide.

| Kind | Editor | Main options | Translatable | Stored as | Site receives |
| --- | --- | --- | --- | --- | --- |
| `text` | single-line input | `maxLength`, `placeholder` | yes | `text` | string |
| `textarea` | multi-line input | `maxLength`, `placeholder`, `rows` | yes | `text` | string |
| `email` | email input | – | no | `text` | string or null |
| `url` | URL input | `allowRelative` | no | `text` | string or null |
| `slug` | input with a leading `/` | `from` | yes | `text` | string |
| `number` | number input | `min`, `max`, `step`, `decimals` | never | `integer` or `numeric` | number or null |
| `toggle` | switch | – | never | `boolean not null default false` | true / false |
| `date` | date or date-time input | `time` | never | `date` or `timestamptz` | ISO string or null |
| `select` | dropdown | `options` | never | `text` + check on the values | option value or null |
| `richtext` | rich text editor | `features` | yes | `jsonb` | TipTap JSON or null |
| `link` | link picker (page or URL) | `allow` | no | 5 columns `<name>_kind/_page_id/_url/_anchor/_new_tab` | link object or null |
| `image` | media picker (images) | `aspectRatio` | never | `<name>_id` → `media` | `{ mediaId }` + `media` map |
| `file` | media picker (documents) | `accept` | never | `<name>_id` → `media` | `{ mediaId }` + `media` map |
| `relation` | entry picker | `to`, `many` | never | `<name>_id`, or a join table | id(s), or entries with `depth` |
| `group` | card with nested fields | `fields` | members | members as `<group>_<field>` columns | object |
| `repeater` | list of collapsible items | `fields`, `min`, `max`, `itemLabel`, `addLabel` | members | child table, one row per item | array of objects with `id` |
| `blocks` | block outline with add/reorder | `allowed` | yes | `jsonb not null default '[]'` | block tree |

## Common options

Every field has these (`shade/fields/base.ts`):

- `name` (camelCase; also the column name in snake_case) and `label` (translated in the Dutch admin through
  `apps/admin/i18n/labels/nl.json`, checked by `labels.test.ts`).
- `help`: text under the input.
- `required`: marked with an asterisk; enforced when publishing, not in drafts (see [Rules and limits](#rules-and-limits)).
- `showIf: { field, equals }`: hide the field unless a sibling field (or, in block settings, the block's `variant`)
  has that value. Block settings, entry forms, groups and repeater items all apply it (`fieldShown`,
  `shade/fields/base.ts`). The form builder uses it: *Choices* shows only for a *Choice* field. A hidden field keeps
  its value.
- `defaultValue`: the value a new entry, block or repeater item starts with; also filled in when the value is missing
  on save. The content model check refuses a default that is not a valid value for the field.
- `index` / `unique` (collections only): a database index or unique constraint on the column. Only for single-column
  kinds (text, textarea, email, url, slug, number, toggle, date, select). A unique violation is reported as
  CONFLICT naming the field. A translated unique field (a slug) is unique per language.
- `translatable`: store the value per language. Defaults to the kind's choice (table above).

## Each kind

Shared rules: in a draft every field may be empty (formats are still checked); when publishing, required fields must
be filled in. "Empty" means null, an empty list or, for text kinds, an empty string after trimming.

### text
- **Editor**: single-line input with `placeholder` and `maxLength` (`FieldText`).
- **Validation**: trimmed string, at most `maxLength`; required means at least 1 character.
- **Stored**: `text`. Filterable (text operators, `contains`). May be a collection's title field or the source of its slug.

### textarea
- **Editor**: auto-growing multi-line input, `rows` (default 3), `placeholder`, `maxLength` (`FieldTextarea`).
- **Validation and storage**: as text.
- `lines`: one value per line (a choice list). In another language it is translated line by line, as many lines as
  the default language, in the same order; another number of lines is refused (decision 7).

### email
- **Editor**: input of type email (`FieldText`); clearing it gives null.
- **Validation**: a valid email address, at most 254 characters. **Stored**: `text`, filterable.

### url
- **Editor**: input of type url (`FieldText`); clearing it gives null.
- **Validation**: an `http(s)://` URL; with `allowRelative` also a path starting with `/`.
- **Stored**: `text`, filterable.

### slug
- **Editor**: input with a `/` in front (`FieldText`). With `from: 'title'` the slug follows that field (made URL-safe)
  until the editor changes the slug by hand.
- **Validation**: lowercase letters, digits and dashes, segments separated by `/`, at most 200 characters, no leading
  slash. A required slug must not be empty when publishing, unless the field has `allowEmpty` (the pages' slug: the
  home page has the empty slug).
- **Stored**: `text`, filterable. A collection's `slugField` must be a text or slug field and should be `unique`.

### number
- **Editor**: number input with `min`, `max`, `step` (`FieldNumber`).
- **Validation**: a whole number, or at most `decimals` decimals; within `min`/`max`.
- **Stored**: `integer`, or `numeric(15, decimals)` when `decimals` is set (money: use whole cents). Filterable.

### toggle
- **Editor**: a switch (`FieldToggle`).
- **Validation**: true or false, never null; missing means `defaultValue` or false.
- **Stored**: `boolean not null default false`. Filterable (`eq`, `ne`, `exists`).

### date
- **Editor**: a date input, or with `time` a date-time input in the browser's local time (`FieldDate`).
- **Validation**: `YYYY-MM-DD`, or with `time` an ISO date-time with offset (the admin sends UTC).
- **Stored**: `date` or `timestamptz`. Filterable (date-times without `in`/`nin`).

### select
- **Editor**: a dropdown of the `options` labels, with a clear button when the field is not required
  (`FieldSelect`).
- **Validation**: one of the option values. **Stored**: `text` with a check constraint listing the values on the main
  table (versions keep old values readable). Filterable. Lists show the option's label.

### richtext
- **Editor**: a rich text editor with a toolbar limited to `features`: bold, italic, underline, link, headings (levels
  2, 3 and 4, as the site renders), bullet list, numbered list, quote, code. Default: bold, italic, link and both
  lists (`FieldRichText`).
- **Validation**: a document `{ type: 'doc', content: [...] }`; the node structure inside is not checked. A required
  rich text must hold some text when publishing (a document of empty paragraphs counts as empty).
- **Stored**: `jsonb`. Not filterable, indexable or unique.

### link
- **Editor**: a button that opens a popover with the tabs "Page" and "URL" (only those in `allow`), a page search
  ("Search pages…") with an optional anchor, a URL box, "Open in a new tab", "Apply" and a "Clear link" button.
- **Validation**: a page link `{ kind: 'page', pageId, anchor?, newTab }` or a URL link `{ kind: 'url', url, newTab }`.
  URLs start with `http(s)://`, `/`, `#`, `mailto:` or `tel:`, at most 2000 characters. The page must exist.
- **Stored**: `<name>_kind` (check: page/url), `<name>_page_id` → pages, `<name>_url`, `<name>_anchor`,
  `<name>_new_tab`. Page links keep working when the page's slug changes; a linked page cannot be deleted.

### image
- **Editor**: a thumbnail (framed in `aspectRatio`: a hint of how the block shows it, not a crop; an image is
  cropped in the media library, and the site crops around the focal point), "Choose image" / "Change" opening the
  media library, "Remove
  image", the filename, and the badges "No alt text" or "Image no longer exists" (`FieldImage`).
- **Validation**: `{ mediaId }`; the media item must exist and be an image (*This file is not an image*). Publishing
  also requires the image to have alt text.
- **Stored**: `<name>_id uuid` → `media`. A media item in use cannot be deleted.

### file
- **Editor**: the chosen file's name as a link, "Choose file" / "Change file" opening the media library on documents
  (PDF), or on images when `accept` takes only images, and "Remove the file" when the field is not required
  (`FieldFile`).
- **Validation and storage**: as image, without the alt-text rule; the file's type must be in `accept` when it is
  set (*This type of file is not allowed here*).

### relation
- **Editor**: a searchable picker of entries of the collection `to`, labelled by its title field; drafts are marked
  "(draft)", deleted entries "Missing entry". With `many` several can be chosen and their order is kept.
- **Validation**: an entry id, or with `many` a list of unique ids (at most 1000); every entry must exist. The target
  must be an existing collection that is not a singleton.
- **Stored**: `<name>_id uuid` → the target table, or with `many` a join table `<table>_<name>` (`parent_id`,
  `position`, `<target>_id`). A single relation is filterable by id.

### group
- **Editor**: a card with its `fields` (`FieldGroup`).
- **Validation**: always an object; its members carry their own rules (`required` on the group itself is refused by
  the content model check, as on a toggle).
- **Stored**: no column of its own; members become columns of the same table named `<group>_<field>`, recursively.
  Members are filterable by dotted path (`seo.title`).

### repeater
- **Editor**: collapsible items titled by the `itemLabel` field (else "Item N"), move up/down, remove, and an add
  button (`addLabel`, default "Add item"). Add is disabled at `max` ("Maximum of {max} reached."). Removing works
  below `min` in a draft, with the hint "At least {min} needed before publishing."
  In another language the items are fixed: only their text changes.
- **Validation**: at most `max` items always; at least `min` when publishing; `required` means at least one.
- **Stored**: a child table `<table>_<name>` (`id`, `parent_id`, `position`, item columns); repeaters inside
  repeaters become grandchild tables. Items keep their row id, so translations stay attached when items move.

### blocks
- **Editor**: a compact outline of blocks; each opens its settings form in place. "Add block" opens the block picker
  (limited to `allowed` at the top level); duplicate, move, remove and nest with the same rules as the page editor.
  Pages use the full visual editor instead.
- **Validation**: on every save the tree is checked against the block registry (props, nesting, data blocks) and
  normalised; top-level blocks must be in `allowed`. Required means at least one block when publishing.
- **Stored**: `jsonb not null default '[]'`. In other languages the block text is stored per block id, and the
  text of a block's repeater items per item id (see [Languages](languages.md)).

## In the admin

There is no screen for fields as such. Every form goes through `FieldRenderer`, which picks the kind's component and
shows label, help, required mark and the server's message for that field:

- the entry form of a collection (`EntryForm`) and the page settings;
- block settings in the page editor and in blocks fields (`BlockForm`, which also applies `showIf` and lets a block
  inside a List show an item's field instead of fixed text);
- plugin settings and data block settings.

In collection lists each kind has a short cell text: the option label for selects, "Yes"/"No" for toggles, "Attached"
for media, "Linked" / "{count} linked" for relations, "{count} items" for repeaters, the URL or "Page link" for links,
"…" for rich text, groups and blocks, and "—" for empty values. The admin texts are in Dutch and English.

## On the website

Nothing directly: fields reach the site through the read API (`listPublicEntries`, `getPublicEntry`), only for
collections with `publicApi`, only published versions and only the fields in `publicApi.fields` when set. Each entry
comes with `data` (values as in the table above), a `media` map (`mediaId` → public media details) and a `links`
map (page id → path), so the site can resolve images, files and page links. Relations are ids unless `depth` (0–2)
is asked for; then they become `{ id, collection, data }` of the published targets, and unpublished targets become
null or are left out. In another language translatable text falls back to the default language where missing.

Rich text is rendered through a whitelist (`shade/blocks/astro/parts/RichTextNodes.astro`): paragraphs, headings
(h2–h4), lists, quotes, line breaks, bold, italic, underline, code and links with safe addresses only.

## Rules and limits

- **Drafts vs publish.** Saving a draft accepts incomplete content: required fields may be empty, `min` of repeaters
  is not checked, but formats, `max`, option values and references are. Publishing re-checks the version strictly,
  plus the existence of every referenced media item, entry and page, and alt text on images. Collections without
  drafts check strictly on every save, and required fields are then also `not null` in the database.
- **Unknown keys are refused** at every level: only fields in the definition are stored.
- **Missing values** take `defaultValue`, else null (lists `[]`, toggles false). A partial update (`patch`) leaves
  missing fields unchanged.
- **References**: media, pages and entries referred to must exist (VALIDATION with the field path); the database
  refuses to delete them while in use (`restrict`); old versions never block a delete.
- **Content model checks** at startup (`validateCollections`): camelCase names, no clashes between group members and
  top-level fields, `index`/`unique` only on single-column kinds, `translatable: true` only on kinds that can hold
  text per language, relation targets exist and are not singletons, `allowed` block types exist, and table, column
  and index names fit Postgres's 63-byte limit.
- **Languages**: only translatable fields can differ per language; repeaters and blocks keep one structure across
  languages. See [Languages](languages.md).

## For developers

- One folder per kind: `shade/fields/<kind>/shared.ts` (descriptor, Zod schema, column plan, model checks, empty
  value, list cell), `server.ts` (row mapping, filter, references), `admin/` (component). Registries:
  `shade/fields/shared.ts` (`FIELD_TYPES`, `isTranslatable`, `emptyValue`) and `shade/fields/server.ts`.
  Interfaces: `shade/fields/types.ts`, `shade/fields/server-types.ts`.
- Engine: `shade/features/entries/shared/fields.ts` (`FIELD_KINDS`, `FieldDescriptor`), `zod.ts`
  (`buildEntrySchema` in `publish`/`draft`/`patch` mode), `plan.ts` (`planCollection`, tables and columns),
  `registry.ts` (`validateCollections`), `translation.ts`; server side `mapping.ts`, `filters.ts`, `refs.ts`,
  `translations.ts`, `collections.ts` in `shade/features/entries/server/`.
- Value schemas: `LinkValue`, `ImageValue`, `RichTextValue` in `shade/features/entries/shared/values.ts`; `Slug` and
  `Id` in `shade/platform/common.ts`.
- Admin: `apps/admin/app/components/field/FieldRenderer.vue`, `apps/admin/app/components/block/BlockForm.vue`,
  `shade/features/entries/admin/components/EntryForm.vue`.
- Adding a kind: a folder, its kind in `FIELD_KINDS`, one line in `fields/shared.ts` and `fields/server.ts`.
  Storage details and schema changes: [../collections.md](../collections.md); folder layout:
  [../architecture.md](../architecture.md), decision [0009](../decisions/0009-feature-folders.md).

## Tests

- `shade/features/entries/shared/zod.test.ts`: defaults in drafts, required only when publishing, formats in every
  mode, unknown keys, trimming, repeater limits, duplicate relation ids, patch mode, an empty required rich text or
  slug (and the home page's empty slug).
- `shade/features/entries/shared/registry.test.ts`: names and clashes, relations, which kinds may be translatable,
  title/slug fields, blocks fields, `required` on groups and toggles, invalid defaults.
- `shade/features/entries/server/generate/plan.test.ts`: the column mapping of every kind, child and join tables,
  versions tables, identifier lengths.
- `shade/features/entries/server/mapping.test.ts`: row ↔ data round trips per kind (numeric as string, timestamps).
- `shade/features/entries/server/collections.test.ts` (Postgres): drafts vs publish, block trees, unique
  conflicts, filters, nested repeaters and links, references and alt text, media of the wrong kind (fields and
  blocks), select options.
- `shade/features/entries/shared/translation.test.ts`, `shade/features/entries/server/translations.test.ts`:
  translatable fields, repeater items and block text per language.
- Playwright: `e2e/tests/entries.spec.ts` (footer entry form), `e2e/tests/media.spec.ts` (file field opens the
  library with documents only), `e2e/tests/forms.spec.ts` (`showIf` in a repeater item, removing below `min`).
  The kinds have no tests in `shade/fields/` itself.

## Open points

None known.
