# Phase 02: Content core

Read CLAUDE.md and docs/ first. Scaffolding mode.

## Schema
- `BlockNode` (id, type, variant?, props, children?) as a recursive Zod schema, `BlockTree`
- Value types for fields: `LinkValue` (page or url), `ImageValue` ({ mediaId }), `RichTextValue` (TipTap JSON, loose)
- `FieldDescriptor` union: text, textarea, richtext, link, image, select, toggle, number, repeater (with nested fields)
- `PageStatus`, `PageSeo`, `Page`, `PageVersion`, `CreatePageInput`, `UpdatePageMetaInput`, `SaveDraftInput` (content + baseVersionId for conflict detection), `PublishInput`
- `GlobalKey` (navigation, footer), `NavigationContent`, `FooterContent`, `GlobalSchemas` map
- `ThemeTokens` (colors, fonts, type scale, spacing unit, radius, container width) + `DEFAULT_THEME`
- `SiteSettings` (site name, url, locale, default SEO, deploy webhook URL)

## Database
- pages (slug unique, title, status, seo JSON, publishedVersionId, latestVersionId, publishedAt, timestamps)
- page_versions (immutable: pageId, content JSON, authorId, note, createdAt)
- globals + global_versions (same pattern), theme (single row), settings (single row), deploys (webhook log)

## Blocks package
- `BlockDefinition` type: type, label, icon, category, Zod props, fields, variants, defaultVariant, defaultProps, optional nesting rules
- `defineBlock()` helper (implement — typing only)
- Registry: registerBlock, getBlock, listBlocks (implement — a Map)
- Five starter block definitions, complete with schemas, fields and variants: hero, rich-text, cta, features (repeater), faq (repeater)
- `validateBlockTree(input)` returning `{ ok, tree } | { ok: false, issues[] }` — stub, with JSDoc listing every check: known types, props schema, allowed variant, nesting rules, unique ids
- `walkBlocks()` and `createBlockNode(type)` (implement — small utilities)

## Service stubs
- pages.ts: listPages, getPage (with draft + hasUnpublishedChanges), createPage, updatePageMeta, saveDraft (CONFLICT on stale baseVersionId), publishPage, unpublishPage, deletePage, listPageVersions, getPageVersion, restorePageVersion (copies into a new version), listPublishedSlugs, getPublishedPage
- globals.ts: getGlobal, saveGlobalDraft, publishGlobal, getPublishedGlobal
- site.ts: getTheme, updateTheme, getSettings, updateSettings

## CMS wiring
- Route files for every service above, including `PUT /api/pages/:id/draft` and version restore
- `GET /api/blocks` returning definitions without the Zod schema (serializable)

## Admin UI shells
- Pages list: UTable with columns, filters and bulk actions as TODOs
- Page editor: layout with block outline (left), settings panel (right), toolbar (save draft, publish, preview, history)
- `BlockForm` component: props `definition` and `modelValue`, emits `update:modelValue`. Create one field component per field kind (FieldText, FieldLink, FieldRepeater, ...) as typed shells. This generator is reused by the visual editor later.
- Version history slide-over, globals editor and theme editor shells

## Done when
- Typechecks; `docs/todo/02-content-core.md` lists stubs in order (suggest: blocks validation → saveDraft → publish → UI)
