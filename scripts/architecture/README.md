# The architecture test

Where the check that holds core to its layers, front doors, tables and feature manifests lives, and which tests cover
it. Keep it true in the same pull request as the code it describes. Decision 0003 points 8, 9 and 20 say why; the
layers, front doors and owners themselves are described in `shade/ARCHITECTURE.md`.

## Code

- **The map**: `map.ts`: every part, its layer, what it may use and what it is for (`LAYERS`, `PARTS`,
  `FRONT_DOORS`, `OPEN_PARTS`, `ASSEMBLERS`, `INTENDED_CYCLES`, `SEPARATE_PARTS`, `TABLE_OWNERS`). Changing it is a
  change in review, with its reason in the pull request.
- **The import graph**: `graph.ts` reads every import with the TypeScript compiler; type-only imports count for
  direction, not for cycles.
- **The checks**: `check.ts` fails on an import the map doesn't allow, an import past a front door, a new runtime
  cycle, a part missing from the map, an import between the team and the accounts, and any part of core named `pages`,
  `layout`, `theme`, `redirects` or `deploys` or an import of one. `tables.ts` finds which part declares each table
  and every import of another part's table outside a `*.sql.ts` file, however it is reached (the name is followed
  through `export … from`, `export *` and import-then-export); a foreign key, the owner itself and the gatherer
  (`shade/exports/tables-all.ts`) are allowed.
- **The feature manifests**: `features.ts` reads each `feature.ts` with the TypeScript parser (literals only), never
  imports it, and has no baseline: every finding is fixed. It fails on a front door imported of a part not in `needs`,
  or one in `needs` not imported; a table declared and not listed, or listed and not declared; a foreign key to a
  table not in its owner's `referenceable`; a front door exporting a table that is not `referenceable`; a feature
  missing from `shade/exports/features.ts`.
- **The baseline ratchet**: `baseline.json` lists what still breaks the rules; it has been empty since 11 November
  2026 (no layer lines, no imports past a front door, no imports of another part's table, no cycles). A new violation
  fails the test; a fixed one still listed fails too, until `pnpm architecture:baseline` (`baseline.ts`) takes it out.
  That command only removes entries; `--init` rewrites the layer and cycle sections and is for changes to the rules,
  in review. The `door` and `table` sections may never list a line again, not even with `--init` (`NO_DOOR_LINES`,
  `NO_TABLE_LINES` in `check.ts`): the test fails when they do, and the command refuses to run while the code has such
  a finding.
- `haunt.ts`: SHADE's layer map for Haunt, which draws the code by layer and part.
- `apps/*` and `packages/*` are outside the test. With the baseline empty, the layers could become workspace packages.

## Tests

- `test/scripts/architecture/architecture.test.ts`, part of `pnpm test`: the code against the map, the baseline and
  the feature manifests, with canary cases proving each check can fail.
