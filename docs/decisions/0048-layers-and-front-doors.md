# 0048 — Layers, front doors and the architecture test

**Status: Accepted, amended by [0056](0056-where-plugins-appear-in-the-admin.md)** (October 2026). Follows the architecture review of October 2026
(`docs/architecture-review-2026-10.md`); the rules hold for core (`shade/`) and every part added to it.

**Amended by** [0056](0056-where-plugins-appear-in-the-admin.md) (point 4: the plugin-slot model also covers the admin's parts).

## Context
The review measured core's imports: 871 of 1423 cross from one part to another, 393 of them into another part's
internal files; `platform`, meant to be the base, imports 22 features; one runtime import cycle runs through 14
files in 12 parts. Rules in the docs alone did not stop this: every feature was added in good faith, and each
shortcut looked small. The structure needs to be checked like behaviour is: by a test that fails.

## Decision
1. **Layers.** Core's parts sit in six layers, lowest first: platform, foundation, content, publishing, capabilities
   (named services until the layer plan of October 2026: the foundation part `services` shares the name), entry points. A part may use any part in a lower layer and the parts of its own layer it lists; platform uses
   nothing. `scripts/architecture/map.ts` is the map: every part, its layer, what it may use and what it is for.
2. **Front doors.** A part is entered through `index.ts`, `shared/index.ts` or `server/index.ts` in its folder;
   its other files are internal. Platform's modules are all front doors (the kernel's API); the entry points
   (`exports`, `plugin-sdk`) may reach anywhere, since assembling the packages is their job.
3. **No runtime cycles**, apart from those the map lists as intended (the block renderer rendering nested blocks).
   Type-only imports count for direction, not for cycles.
4. **Inverting a dependency** is done one of three ways, the same everywhere: a registry in a lower layer that the
   higher part registers into; an event the lower part sends and the higher part listens to; or a port on the
   service context (as `deploy`, `storage` and `mail`). Types the kernel must name are declared by the part that
   owns them, by module augmentation of a kernel interface: the hooks a part fires (`HookPayloads`) and its part of
   the plugin manifest (`ShadePlugin`, with a slot that checks and registers it, `platform/plugins/slots.ts`).
5. **The architecture test** (`scripts/architecture/architecture.test.ts`, part of `pnpm test`) reads every import
   with the TypeScript compiler and fails on an import the map doesn't allow, on an import past a front door, on a
   new runtime cycle and on a part missing from the map. Canary cases prove each check can fail.
6. **The baseline ratchet.** What breaks the rules today is listed in `scripts/architecture/baseline.json` (October
   2026: 166 layer, 394 front door, 3 cycles). A new violation fails the test; a fixed one that is still listed
   fails too, until `pnpm architecture:baseline` takes it out. That command only removes entries; `--init` rewrites
   the baseline and is for changes to the rules themselves, in review.
7. **Changing the map** (a new part, a new allowed use) is a change in review like any other, with its reason in
   the pull request.

## Consequences
- Cleanup steps show their progress as lines leaving the baseline; the review's order of work follows it.
- New code has to fit the map from the start; a shortcut needs a change to the map that someone approves.
- Once the baseline is empty, the layers can become workspace packages, so `package.json` enforces them too.
- Apps (`apps/*`) and packages (`packages/*`) are outside the test for now; they follow when core is clean.
- October 2026, after the layer plan (`docs/layer-plan-2026-10-17.md`): the baseline has no layer lines and no cycles
  left, only imports past a front door. The map gained identity (in platform), consent and references (foundation),
  paths and preview (content) and rendering (publishing), and the services layer is named capabilities.

## Revisit when
- The rules outgrow the test (then dependency-cruiser or a similar tool, whose baselines work the same way).
