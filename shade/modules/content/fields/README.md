# Field types

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Field types](https://docs.shadehq.dev/guide/content/fields) in the docs is made of in the code, and its tests.

## Code

- One folder per kind: `shade/modules/content/fields/<kind>/shared.ts` (descriptor, Zod schema, column plan, model checks, empty
  value, list cell), `server.ts` (row mapping, filter, references), `admin/` (component). Registries:
  `shade/modules/content/fields/shared.ts` (`FIELD_TYPES`, `isTranslatable`, `emptyValue`) and `shade/modules/content/fields/server/index.ts`.
  Interfaces: `shade/modules/content/fields/types.ts`, `shade/modules/content/fields/server-types.ts`; what a field produces (columns, tables,
  schema modes) in `shade/modules/content/fields/plan.ts` (decision 0008 point 5: `ColumnType`, `ColumnPlan`, `IndexPlan`, `TablePlan`
  and `EntrySchemaMode`, which entries plans whole collections from and re-exports for its own callers). A kind's
  checks see other collections only as `{ singleton? }`, all the relation field asks; the relation picker describes
  the little it shows of an entry (title, status) itself. The json field (`shade/modules/content/fields/json`, decision 0008
  point 6a) holds a JSON value that the module registering its `check` decides
  (`modules/content/entries/server/field-checks.ts`): the website module's pages hold their node trees in one, checked by
  `website:tree`. The field is `{ kind: 'json', name, check: '<plugin>:<name>' }`; the check is an entry of the
  manifest's `fieldChecks`, `{ check(value, context, stored), empty(), changes? }`: `empty()` stands in for a missing
  value, and the context holds the module's context, the database, the collection, the entry and its other values as
  written, the field's path, the mode and whether it is a save or a publish. `changes(before, after, { locale })`
  gives `ValueChanges` (at most 200, each added, removed, moved or changed, with what it is, a few of its words, what
  changed in it and a note; every text by the module's admin text key, decision 0003 point 19, or as it is).
  `shade/modules/content/fields/references.ts` finds the links and media inside it (`findEntryLinks`, `findMediaReferences`; media of
  any type: its check decides what each place takes); `findMediaReferences` is exported from `exports/core.ts` and the
  SDK, not re-exported by the media service. `holdsJson` keeps it out of settings and data source parameters; its column
  is a nullable `jsonb`, and `valueType: { name, from }`, made with `jsonValueType<V>(name, from)`, types its value for
  the generated tables and `EntryData`. The blocks field was removed, the tree field
  (`shade/modules/content/fields/tree`, 28 October to 7 November 2026: `validateTree` and the manifest parts `treeComponents`,
  `treeEmbeds`, `treeRoles` and `treeInteractions`) on 7 November 2026 (the website editor's engine moves out of core).
- Field kinds: `shade/modules/content/fields/descriptor.ts` (`FIELD_KINDS`, `FieldDescriptor`; the fields part's front door is `shade/modules/content/fields/index.ts`), `zod.ts`
  (`buildEntrySchema` in `publish`/`draft`/`patch` mode), `plan.ts` (`planCollection`, tables and columns),
  `registry.ts` (`validateCollections`), `translation.ts`; server side `mapping.ts`, `filters.ts`, `refs.ts`,
  `translations.ts`, `collections.ts` in `shade/modules/content/entries/server/`.
- Value schemas: `LinkValue`, `ImageValue`, `RichTextValue` in `shade/modules/content/fields/values.ts` (`ImageValue` itself in `shade/kernel/common.ts`, which the settings use too); `Slug` and
  `Id` in `shade/kernel/common.ts`.
- Admin: `apps/admin/app/components/field/FieldRenderer.vue`,
  `shade/modules/content/entries/admin/components/EntryForm.vue`.
- Adding a kind: a folder, its kind in `FIELD_KINDS`, one line in `fields/shared.ts` and `fields/server/index.ts`.
  Storage details and schema changes: [Collections](https://docs.shadehq.dev/developers/collections); folder layout:
  [Architecture](https://docs.shadehq.dev/developers/architecture).

## Tests

- `shade/test/modules/content/entries/shared/zod.test.ts`: defaults in drafts, required only when publishing, formats in every
  mode, unknown keys, trimming, repeater limits, duplicate relation ids, patch mode, an empty required rich text or
  slug (and the home page's empty slug).
- `shade/test/modules/content/entries/shared/registry.test.ts`: names and clashes, relations, which kinds may be translatable,
  title/slug fields, a json field's check name, `required`, default and `valueType`, `required` on groups and toggles, invalid defaults.
- `shade/test/modules/content/entries/server/generate/plan.test.ts`: the column mapping of every kind, a json field's column and declared type, child and join tables,
  versions tables, identifier lengths.
- `shade/test/modules/content/entries/server/mapping.test.ts`: row ↔ data round trips per kind (numeric as string, timestamps).
- `shade/test/modules/content/entries/server/collections.test.ts` (Postgres): drafts vs publish, a json field stored as its check
  gives it back, unique conflicts, filters, nested repeaters and links, references and alt text, media of the wrong
  kind (fields; a json field takes any), select options.
- `shade/test/modules/content/entries/server/field-checks.test.ts` (Postgres): the json field's checks at every save and
  publish; item templates and the visual editor need one the module checks itself.
- `shade/test/modules/content/entries/shared/infer.test.ts`: entry data typed from the fields, a json field's by its `valueType`.
- `shade/test/modules/content/entries/shared/translation.test.ts`, `shade/test/modules/content/entries/server/translations.test.ts`:
  translatable fields and repeater items per language.
- Playwright: `e2e/tests/entries.spec.ts` (footer entry form), `e2e/tests/media.spec.ts` (a PDF kept as a document).
- `shade/test/modules/content/fields/money/shared.test.ts`: whole cents, euros to cents and back, amounts in the admin language.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Options per kind: text `maxLength`, `placeholder`; textarea `maxLength`, `placeholder`, `rows` (default 3), `lines`
  (one value per line); emails `max` (default 20, at most 100); url `allowRelative`; slug `from` (e.g. `from: 'title'`:
  the admin's `FieldText` follows that field, its sibling in the same group or list item, until the slug is edited by
  hand; once the entry is published, a slug that has a value keeps it, as what others know it by; the forms module's
  field keys) and `allowEmpty` (the pages' slug); number `min`, `max`, `step`, `decimals`; money `min`, `max` (in cents, shown in euros: `formatMoney`, `toCents`, `toEuros`); date `time`; select `options`; richtext
  `features`; link `allow`; image `aspectRatio`; file `accept`; relation `to`, `many`; group `fields`; repeater
  `fields`, `min`, `max`, `itemLabel`, `addLabel`. Common options (`shade/modules/content/fields/base.ts`): `name` (camelCase; column
  name in snake_case), `label`, `help`, `required`, `showIf: { field, equals }` / `showIf: { field, in: [...] }`
  (applied by `fieldShown`), `defaultValue` (an invalid default refused by the content model check), `index` / `unique`
  (single-column kinds only), `translatable` (`translatable: true` refused on kinds marked never). `required` on a
  group or toggle is refused by the content model check.
- Admin components per kind: `FieldText` (text, email, url, slug), `FieldTextarea`, `FieldEmails`, `FieldNumber`,
  `FieldToggle`, `FieldDate`, `FieldSelect`, `FieldRichText`, `FieldImage`, `FieldFile`, `FieldGroup`; every form goes
  through `FieldRenderer` (entry form `EntryForm`, page settings, module settings).
- Value formats: date `YYYY-MM-DD`, or with `time` an ISO date-time with offset (the admin sends UTC); number stored as
  `integer` or `numeric(15, decimals)`, and a value or a `where` filter beyond the column's range is VALIDATION
  (`columnRange`; money's cents too); richtext value `{ type: 'doc', content: [...] }` (TipTap JSON; inner node
  structure not checked); link value `{ kind: 'entry', collection, id, anchor?, newTab }` or `{ kind: 'url', url,
  newTab }`; image/file value `{ mediaId }` plus a `media` map on the site; relation an id or a list of unique ids (at
  most 1000), objects `{ id, collection, data }` with `depth`; repeater items arrays of objects with `id`. Select
  stores `text` with a check constraint listing the values on the main table (versions keep old values readable);
  repeater items keep their row id so translations stay attached when items move. Link `<name>_entry_id` has no foreign
  key (cleanup step 4).
- Filterable kinds: text, textarea (text operators, `contains`), email, url, slug, number, toggle (`eq`, `ne`,
  `exists`), date (date-times without `in`/`nin`), select, single relation (by id), group members by dotted path
  (`seo.title`); rich text not filterable, indexable or unique.
- Rules: unknown keys refused at every level; a partial update (`patch`) leaves missing fields unchanged; references
  missing → VALIDATION with the field path; the database refuses deletes while in use (`restrict`); collections without
  drafts make required fields `not null` in the database. Content model checks at startup (`validateCollections`):
  camelCase names, no clashes between group members and top-level fields, `index`/`unique` only on single-column kinds,
  `translatable: true` only on kinds that can hold text per language, relation targets exist and are not singletons,
  table, column and index names within Postgres's 63-byte limit.
- On the site: fields arrive through `listPublicEntries` / `getPublicEntry` (only `publicApi` collections, published
  versions, `publicApi.fields` when set), each entry with `data`, a `media` map (`mediaId` → public media details) and
  a `links` map (linked entry id → path); relations are ids unless `depth` (0–2), then `{ id, collection, data }` of
  published targets, unpublished targets null or left out. Rich text is rendered through the whitelist in
  shade-frontend's `packages/render/src/richtext.ts`.
