# 0003 — Collections compile to real SQL tables

**Status: Accepted**

Will change with platform plan step 7 (decision 0059): pages, navigation, footer and posts become the website plugin's collections.

## Context
To cover any client's content (team members, products, events…) without writing a module each time,
content types are defined as collections. A generic "entries" table with a JSON blob per row would be
simple but leaves the data unstructured, hard to query, index and relate.

## Decision
- Collections are defined in code (`defineCollection`, versioned in git, reviewed in PRs).
- A generator turns them into Drizzle tables; drizzle-kit produces SQL migrations reviewed like any change.
- Mapping: scalars → typed columns; select → text + check constraint; media → FK; relation one → FK;
  relation many → join table; repeater → child table; group and link → prefixed columns.
- JSON only where the value is a document: rich text and block layouts (validated before saving).
- Drafts and history: the main table is the working copy; `<collection>_versions` (with the same typed
  columns) holds immutable snapshots; `published_version_id` points at the live one.
- Pages, navigation and footer are built-in collections.

## Consequences
- Data is organised like a dedicated application: real columns, indexes, foreign keys, join tables.
- Schema changes are migrations (renames must be confirmed; destructive changes are visible in review).
- Admin-defined content types (in the UI) can be added later on top, generating the same migrations.
