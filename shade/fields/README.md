# Field types

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Field types](https://docs.shadehq.dev/guide/content/fields) in the docs is made of in the code, and its tests.

## Code

- One folder per kind: `shade/fields/<kind>/shared.ts` (descriptor, Zod schema, column plan, model checks, empty
  value, list cell), `server.ts` (row mapping, filter, references), `admin/` (component). Registries:
  `shade/fields/shared.ts` (`FIELD_TYPES`, `isTranslatable`, `emptyValue`) and `shade/fields/server.ts`.
  Interfaces: `shade/fields/types.ts`, `shade/fields/server-types.ts`; what a field produces (columns, tables,
  schema modes) in `shade/fields/plan.ts` (decision 0005). The tree field (`shade/fields/tree`) stores a node tree
  (decision 0014), checked with `validateTree` when an entry is saved; `asNodeTree`, `isNodeTree` and `emptyNodeTree`
  read a stored value as one, and `shade/fields/references.ts` finds the links and media inside it. The blocks field
  was removed in editor plan C9.
- Field kinds: `shade/fields/descriptor.ts` (`FIELD_KINDS`, `FieldDescriptor`; the fields part's front door is `shade/fields/index.ts`), `zod.ts`
  (`buildEntrySchema` in `publish`/`draft`/`patch` mode), `plan.ts` (`planCollection`, tables and columns),
  `registry.ts` (`validateCollections`), `translation.ts`; server side `mapping.ts`, `filters.ts`, `refs.ts`,
  `translations.ts`, `collections.ts` in `shade/features/entries/server/`.
- Value schemas: `LinkValue`, `ImageValue`, `RichTextValue` in `shade/fields/values.ts` (`ImageValue` itself in `shade/kernel/common.ts`, which the settings use too); `Slug` and
  `Id` in `shade/kernel/common.ts`.
- Admin: `apps/admin/app/components/field/FieldRenderer.vue`,
  `shade/features/entries/admin/components/EntryForm.vue`.
- Adding a kind: a folder, its kind in `FIELD_KINDS`, one line in `fields/shared.ts` and `fields/server.ts`.
  Storage details and schema changes: [Collections](https://docs.shadehq.dev/developers/collections); folder layout:
  [Architecture](https://docs.shadehq.dev/developers/architecture).

## Tests

- `shade/features/entries/shared/zod.test.ts`: defaults in drafts, required only when publishing, formats in every
  mode, unknown keys, trimming, repeater limits, duplicate relation ids, patch mode, an empty required rich text or
  slug (and the home page's empty slug).
- `shade/features/entries/shared/registry.test.ts`: names and clashes, relations, which kinds may be translatable,
  title/slug fields, the visual editor's tree field, `required` on groups and toggles, invalid defaults.
- `shade/features/entries/server/generate/plan.test.ts`: the column mapping of every kind, child and join tables,
  versions tables, identifier lengths.
- `shade/features/entries/server/mapping.test.ts`: row ↔ data round trips per kind (numeric as string, timestamps).
- `shade/features/entries/server/collections.test.ts` (Postgres): drafts vs publish, trees (checked and stored as
  sent), unique
  conflicts, filters, nested repeaters and links, references and alt text, media of the wrong kind (fields and
  trees), select options.
- `shade/features/entries/shared/translation.test.ts`, `shade/features/entries/server/translations.test.ts`:
  translatable fields and repeater items per language.
- Playwright: `e2e/tests/entries.spec.ts` (footer entry form), `e2e/tests/media.spec.ts` (a PDF kept as a document), `e2e/tests/forms.spec.ts` (`showIf` in a repeater item, removing below `min`).
  The kinds have no tests in `shade/fields/` itself.
