---
name: rename
description: Rename something in SHADE (a part, a type, a function, an export, a table, a column, an action, an audit action, a setting key, a manifest part or an SDK name) in place, leaving no old word behind (until 0.1.0 stored names too, with no alias). Use for any rename, a glossary change, or "call X Y from now on".
---

# Renaming

Read AGENTS.md "Glossary" first: it names what is current and what was renamed.

## 1. Sort the names
- **Code names**: files, folders, types, functions, exports, routes, admin texts. Renamed directly, everywhere.
- **Stored names**: tables, columns, types, enum values, and names kept in rows (actions, audit actions, audit target
  types, settings keys, queue names, a package `format`). Until 0.1.0 they are renamed in place too, in the schema
  and the code (step 3); none keeps its old name because of data (decision 0004 point 6).

## 2. No aliases
Nothing is released yet: a rename is a clean break, with no aliases, fallbacks or deprecated copies of the old name
(decision 0001 point 27). Old names live only in the records: decision 0003 point 18 lists every earlier name and the
pull request that changed it; add yours there.

## 3. Stored names: a generated migration
Until 0.1.0 there is no data to keep: rename in the `*.sql.ts` and the code, and let `db:generate` write the migration
(the `migration` skill). No `UPDATE` of old rows and no test on data. From 0.1.0 on, the `migration` skill's full
rules apply.

## 4. Every place that names it
- `grep -rn` the old word in code, tests, admin locales (`en` and `nl`), comments and READMEs; leave only migrations
  and History lines.
- **SDK names** (`shade/module-sdk/contract.json`): until 0.1.0 a name is renamed directly in the contract, with a
  release note in `releases` saying old → new and the decision (decision 0012); then `pnpm sdk:changelog`.
  `module-sdk/test/sdk.test.ts` checks both.
- **A manifest part**: `CORE_PARTS` or its `manifest.ts`, `kernel/modules/manifest-parts.ts`,
  `shade/exports/manifest-parts.ts`.
- **AGENTS.md** "Glossary" and "Code names", in the same pull request.
- **The glossary** in shade-docs (`content/1.start/3.glossary.md`) and every docs page using the word: a paired
  shade-docs pull request (AGENTS.md, "Working mode").
- **Modules and the site** that use the name: check them from the workspace (AGENTS.md, the change "is also checked
  from the SHADE workspace").

## 5. Check
`pnpm lint`, `pnpm typecheck`, `pnpm test:affected` and `pnpm test:e2e:affected`.
