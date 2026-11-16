---
name: rename
description: Rename something in SHADE (a part, a type, a function, an export, a table, a column, an action, an audit action, a setting key, a manifest part or an SDK name) without losing stored data or leaving the old word behind. Use for any rename, a glossary change, or "call X Y from now on".
---

# Renaming

Read AGENTS.md "Glossary" first: it names what is current and what was renamed.

## 1. Sort the names
- **Code names**: files, folders, types, functions, exports, routes, admin texts. Renamed directly, everywhere.
- **Stored names**: tables, columns, types, enum values, and names kept in rows (actions, audit actions, audit target
  types, settings keys, a package `format`). Data holds them, so they need a migration (step 3), or they keep their old
  name on purpose; AGENTS.md then lists the old name as one that stays.

## 2. No aliases
Nothing is released yet: a rename is a clean break, with no aliases, fallbacks or deprecated copies of the old name
(decision 0020 point 4). Old names live only in the records: decision 0004 point 18 lists every earlier name and the
pull request that changed it; add yours there.

## 3. Stored names: a migration written by hand
Never let `db:generate` guess a rename: it may drop and re-add the column. Follow the `migration` skill: a `--custom`
migration, tested on a database holding rows under the old names.

## 4. Every place that names it
- `grep -rn` the old word in code, tests, admin locales (`en` and `nl`), comments and READMEs; leave only migrations
  and History lines.
- **SDK names** (`shade/plugin-sdk/contract.json`): until 0.1.0 a name is renamed directly in the contract, with a
  release note in `releases` saying old → new and the decision (decision 0009); then `pnpm sdk:changelog`.
  `plugin-sdk/test/sdk.test.ts` checks both.
- **A manifest part**: `CORE_PARTS` or its `manifest.ts`, `kernel/plugins/manifest-parts.ts`,
  `shade/exports/manifest-parts.ts`.
- **AGENTS.md** "Glossary" and "Code names", in the same pull request.
- **The glossary** in shade-docs (`content/1.start/3.glossary.md`) and every docs page using the word: a paired
  shade-docs pull request (AGENTS.md, "Working mode").
- **Plugins and the site** that use the name: check them from the workspace (AGENTS.md, the change "is also checked
  from the SHADE workspace").

## 5. Check
`pnpm lint`, `pnpm typecheck`, `pnpm test:affected`, the migration's test, and `pnpm test:e2e:affected`.
