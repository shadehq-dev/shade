# The architecture test

Where the check that holds core to its kernel, modules, front doors, tables and feature manifests lives, and which
tests cover it. Keep it true in the same pull request as the code it describes. Decision 0003 points 8, 9 and 20 and
decision 0019 points 1 to 3 say why; the kernel, the modules, the front doors and the owners themselves are described
in `shade/ARCHITECTURE.md`.

## Code

- **The map**: `map.ts`: the kernel (`KERNEL`), its runtime library (`RUNTIME_LIBRARY`, a list of the kernel's files,
  not a folder), every part with its folder and what it is for (`PARTS`), the entry points (`ENTRY_POINTS`), the
  always-on modules that need switched ones (`ALWAYS_NEEDS_SWITCHED`, with a reason per pair), and `FRONT_DOORS`,
  `OPEN_PARTS`, `ASSEMBLERS`, `INTENDED_CYCLES`, `SEPARATE_PARTS`, `TABLE_OWNERS`, `KERNEL_NAMES_MODULE_ACTION`,
  `MODULE_CHECKS_OTHERS_ACTION`. Changing it is a change in review, with its reason in the pull request.
- **The modules**: `shade/exports/modules.ts` lists core's modules, `defineModule({ name, parts, always })`
  (`shade/kernel/module.ts`), each with the parts it is made of by folder name. Until modules get folders of their own
  a module may span several parts; each part keeps its `feature.ts`.
- **The import graph**: `graph.ts` reads every import with the TypeScript compiler; type-only imports count for
  direction, not for cycles.
- **The checks**: `check.ts` fails on an import past a front door, a new runtime cycle between files, a part missing
  from the map, an import between the team and the accounts (or a `feature.ts` of one needing the other), and any part
  of core named `pages`, `layout`, `theme`, `redirects` or `deploys` or an import of one. Its boundary check fails on
  the kernel importing anything outside the kernel (a type too), the runtime library loading anything but the runtime
  library (a type-only import of the kernel is allowed), and a module importing an entry point. `tables.ts` finds
  which part declares each table and every import of another part's table outside a `*.sql.ts` file, however it is
  reached (the name is followed through `export … from`, `export *` and import-then-export); a foreign key, the owner
  itself and the gatherer (`shade/exports/tables-all.ts`) are allowed. There is no rule on cycles between modules:
  modules start in one order the kernel sets, never in the order of their needs.
- **The contexts**: `contexts.ts` enforces decision 0010 point 16.2 in core and in `apps/api/src`: outside the kernel, no
  context or object is given an actor from the kernel's actor makers (`systemActor(…)`, `moduleActor(…)`,
  `programActor(…)`, `moduleReader(…)`), nor an `actor` through a context descriptor. It finds an object literal with
  `actor` set to a maker's answer (directly, through a local variable, shorthand included, as a descriptor value, or in
  `Object.assign`), any assignment `x.actor = …` or `x['actor'] = …`, any `actor` key in a descriptor passed to
  `Object.create` or `Object.defineProperties`, `Object.defineProperty(x, 'actor', …)`, and a copy of a context (a spread of
  something named `ctx` or `context`) or an object with `db` given any `actor` but `null`. It follows aliased imports and
  namespace calls. An audit entry (`actor` beside `action` and `summary`) and exactly `{ actor, tokenId }` are data and
  pass, as does a literal with no context in it (a payload naming who asked); tests and `kernel/context.ts` are exempt. Contexts come from the
  kernel (`systemContext`, `rootContext`, `forModule`, `asModule`, `moduleReaderContext`), a request's principal from
  `bindPrincipal` and a member's or a preview link's maker from `actingAs`. There are no exceptions.
- **The scoped database handle**: `scoped.ts` enforces decision 0019 point 8.1 in core and in `apps/api/src`, tests
  exempt. Outside the kernel, the pool is reached (a value import of `postgres`, `drizzle-orm/postgres-js`,
  `kernel/db/client.ts` or `createDb`, or `.$client`) only in the files `RAW_CLIENT_USERS` (`map.ts`) lists, a list that
  only shrinks; no string or template names the scope's settings (`shade.owner`, `shade.tenant`, in any statement and
  however quoted or cased), passes a name not written out to `set_config` or `current_setting`, or says `set role` or
  `reset role`; and `sql.raw` takes a literal only, whether reached as `sql.raw`, `sql['raw']`, through a copy of `sql` or
  taken out of it, and is never handed on as a value. Inside the kernel only `kernel/data/scoped.ts` names the scope's
  settings. Known gaps, left to review: a module loaded by a name built at run time (`import(name)`, `require(name)`),
  a setting's name put together from pieces, and `sql` reached through an object or a function's parameter.
- **The module's own handle**: `handles.ts` lists every function a module's front door exports (through any re-export)
  whose first parameter is a `Database`, `Tx` or `DbOrTx`; the test wants none. It also lists each such function the
  kernel or an entry point imports straight from a module file past its front door (`exports/core.ts`,
  `module-sdk/testing.ts`), which must be exactly `DEEP_HANDLE_IMPORTS` (`map.ts`); `node
  scripts/architecture/handles.ts` prints both. `module-data.ts` reads module code (neither the kernel nor an entry
  point, tests left out): it fails on an import of another part's `server/data.ts`, on `moduleData(` anywhere but the
  part's own `server/data.ts` with its module's name written out, on a value imported from `kernel/data/module-data.ts`
  anywhere but there (types may be), on an import of `scopedDb` (a literal dynamic `import()` too), on any value of the
  part's `server/data.ts` sent on (a re-export, `export *`, an exported name or namespace bound to it, an exported object
  holding one, an exported function returning one, a handle or `own(callback)` of a callback not written there, also
  through a local name bound to one first), on a front door that re-exports `db`, and on `installedModuleDb` or `moduleCallback`
  imported outside `PLUGIN_SCOPERS` (`map.ts`), or `kernel/context.ts` loaded there with a literal dynamic `import()`.
  A `.db` handed straight to `installedModuleDb(…)` imported from `kernel/context.ts` is rescoped, not read (a function of the
  file's own by that name is not, in any file), and a module's declared tables (`plugin.db?.tables`) are no handle. No
  module file reads `.db` (or `['db']`) otherwise. `DEEP_HANDLE_IMPORTS` only shrinks: the test pins its length, so a new entry fails and a removed one
  lowers the pin with it.
- **The feature manifests and the modules**: `features.ts` reads each `feature.ts` and `shade/exports/modules.ts` with
  the TypeScript parser (literals only), never imports them, and has no baseline: every finding is fixed. It fails on a
  front door imported of a part not in `needs`, or one in `needs` not imported (so a module enters another only
  through the front doors its parts' `needs` name); a table declared and not listed, or listed and not declared; a
  foreign key to a table not in its owner's `referenceable`; a front door exporting a table that is not
  `referenceable`; a feature missing from `shade/exports/features.ts`. On the modules, it fails on a part in no module
  or in two, a module listing the kernel, an entry point or no part, and an always-on module needing a switched one
  (a part's `needs` naming a part of it) where `ALWAYS_NEEDS_SWITCHED` doesn't list the pair. That list only shrinks:
  a pair the code no longer has fails until it is taken out, and the test caps its length. Row-level security's
  declarations (decision 0019 point 8.2): `policies` and `unguarded` name only the part's own tables, and a table left
  `unguarded` must be in `UNGUARDED_TABLES` (`map.ts`), a list that only shrinks: one no part leaves unguarded fails
  until it is taken out.
- **The modules' permissions**: `permissions.ts` reads each module's `shared/permissions.ts`
  (`defineModulePermissions`) and the kernel's `KERNEL_ACTIONS` with the TypeScript parser, never imports them, and has
  no baseline. It fails on a declaration whose module is not the module of its part, a module declaring twice, an
  action or step outside the module's own namespaces, a namespace with two declarers (the kernel counts as one), and a
  file of the kernel writing a module's action or step as a string unless `KERNEL_NAMES_MODULE_ACTION` (`map.ts`) names
  the file with its reason. It also fails on a module's code checking by name (a literal in `can`, `assertCan` or
  `decide`) an action of a module its part's `feature.ts` does not need, unless the action is a shared gate (`shared`
  in its declaration) or `MODULE_CHECKS_OTHERS_ACTION` (`map.ts`) lists the pair with its reason. Both lists only
  shrink: an entry the code no longer needs fails until it is taken out, and the test pins their entries. Only string
  literals passed to `can`, `assertCan` and `decide` are checked: an action passed through a variable, a nav's
  `requires:` or `definePageMeta({ can })` is not, and the service's own `assertCan` is what enforces access.
- **The baseline ratchet**: `baseline.json` lists what still breaks the rules; it has been empty since 11 November
  2026 (no imports past a front door, no imports of another part's table, no cycles). A new violation fails the test;
  a fixed one still listed fails too, until `pnpm architecture:baseline` (`baseline.ts`) takes it out. That command
  only removes entries; `--init` rewrites the cycle section and is for changes to the rules, in review. The `door` and
  `table` sections may never list a line again, not even with `--init` (`NO_DOOR_LINES`, `NO_TABLE_LINES` in
  `check.ts`): the test fails when they do, and the command refuses to run while the code has such a finding.
- `haunt.ts`: SHADE's module map for Haunt, which draws the code in bands: the entry points, each module, the kernel.
- `apps/*` and `packages/*` are outside the test.

## Tests

- `test/scripts/architecture/architecture.test.ts`, part of `pnpm test`: the code against the map, the modules, the
  baseline and the feature manifests, with canary cases proving each check can fail.
- `test/scripts/architecture/haunt.test.ts`: Haunt's map draws the same modules and judges imports as the test does.
