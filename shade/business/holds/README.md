# Holds

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's holds (decision 0055 point 7.5, batch E1b): N of a plugin's resource until an expiry, or a time
range of it, so the last place is never held twice. What the plugin SDK's `hold`, `confirmHold`, `releaseHold`,
`releaseGroup`, `groupHolds`, `heldCount` and `holdsTopic` in the docs' [background and
services](https://docs.shadehq.dev/developers/plugins/background-and-services) page are made of. No screen.

## Code

- Table: `server/holds.sql.ts`, `holds`: the owner (the plugin's name), the plugin's `resource` name, `quantity`,
  `starts_at` and `ends_at` for a time range (both null for a count) with `during`, the same range as a generated
  `tstzrange` behind a GiST index, `holders` (the plugin's keys, for a quota), `group`, `status` (type `hold_status`:
  `held`, `confirmed`, `taken`, `released`, `expired`), `expires_at` (only while held), `confirmed_at`, `ended_at`.
- Service: `server/holds.ts`, each function only for the context SHADE made for a plugin (`pluginOfContext`), on that
  plugin's holds alone:
  - `hold(ctx, input)`: in `ctx`'s transaction when on one (`inTransaction`, a savepoint inside another). Takes a
    transaction-long advisory lock per holder, then per resource, in that order, so callers never deadlock; then
    counts. With `quota`, CONFLICT `holds.errors.quota` when a holder already has that many running holds of the
    resource; with `capacity`, CONFLICT `holds.errors.full` (param `available`) when fewer than `quantity` are free.
    A time range counts the holds overlapping it, widened by `bufferMinutes` on both sides; ends touching don't
    overlap. One lock and count for every capacity: no exclusion constraint (Dimitri, 18 November 2026);
  - what counts: `confirmed` holds, and `held` ones before their expiry. `taken` (a confirmed hold whose plugin took
    what it held out of its own count, such as stock sold) is kept as proof and counts no more;
  - `confirmHold(ctx, id, { taken? })`: a held hold before its expiry, or with `taken` a confirmed one; null when it
    can't (expired, ended, unknown, another plugin's). `releaseHold`, `releaseGroup`: running holds end as
    `released`. An ended or taken hold keeps nobody's key (`holders` emptied);
  - `heldCount(ctx, resource, { during?, bufferMinutes?, at? })`; `groupHolds(ctx, group)`;
  - live counts: every change tells `holdsTopic(resource)` (`holds:<resource>`, or a hash for a name a realtime topic
    can't hold) on the plugin's realtime channel once it commits (`announce` after `afterCommit`), so pages listening
    to a plugin route with that topic ask again;
  - `sweepHolds`, core's schedule `holds.sweep` every minute: held holds past their expiry become `expired` (they
    stopped counting at their expiry already), their pages are told, and released or expired holds ended a week ago
    are deleted, at most 500 of each per run;
  - a removed plugin's holds are backed up and forgotten (`registerPluginOwnedData`, key `holds`).
- SDK (`shade/plugin-sdk/server.ts`, experimental): `hold`, `confirmHold`, `releaseHold`, `releaseGroup`,
  `groupHolds`, `heldCount`, `holdsTopic`, `Hold`, `HoldInput`, `HoldStatus`, `CountOptions`, `TimeRange`.
- First user: commerce's stock reservations (`sku:<SKU>`, the order's group) and its cap on unpaid orders (resource
  `orders`, held by the contact and the IP's visitor key, a quota of three).

## Tests

- `shade/test/business/holds/server/holds.test.ts` (Postgres): up to the capacity and no more, with what is left;
  eight callers at once for three places get three; a held hold stops counting at its expiry and can't be confirmed
  after; confirmed counts on, taken counts no more; release one and a group; time ranges with buffers and a capacity
  of one and two; a quota per holder, each apart, freed by a release; each plugin its own; a rollback; plain errors for
  programming mistakes; the sweep and the week's keeping; the realtime topic.
- `shade/test/contract/plugin-owned-data.test.ts`: holds are backed up and forgotten on uninstall.
- Commerce's `test/server/service.test.ts`: its checkout, payments and expiry on holds.
