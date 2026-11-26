# Holds

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's holds (decision 0002 point 21.5, batch E1b): N of a plugin's resource until an expiry, or a time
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
    A time range counts the most held at any one moment of it, widened by `bufferMinutes` on both sides (`peakHeld`
    over the overlapping holds, read in one query): with a capacity of 2, holds for 09:00–09:30 and 09:30–10:00 leave
    room for one for 09:00–10:30. Ends touching don't overlap. One lock and count for every capacity: no exclusion
    constraint (Dimitri, 18 November 2026);
  - what counts: `confirmed` holds, and `held` ones before their expiry. `taken` (a confirmed hold whose plugin took
    what it held out of its own count, such as stock sold) is kept as proof and counts no more;
  - `confirmHold(ctx, id, { taken? })`: a held hold before its expiry, or with `taken` a confirmed one; null when it
    can't (expired, ended, unknown, another plugin's). `releaseHold`, `releaseGroup`: running holds end as
    `released`. An ended or taken hold keeps nobody's key (`holders` emptied);
  - `heldCount(ctx, resource, { during?, bufferMinutes?, at? })`, `heldCounts` for many resources and `heldRanges`
    (the held ranges over a span, for a page of free times, counted per time with `peakHeld(ranges, during,
    bufferMinutes?)` as `hold` counts); `groupHolds(ctx, group)`;
  - live counts: every change tells `holdsTopic(resource)` (`holds:<resource>`, or a hash for a name a realtime topic
    can't hold) on the plugin's realtime channel once it commits (`announce` after `afterCommit`), so pages listening
    to a plugin route with that topic ask again;
  - `sweepHolds` (`server/sweep.ts`, apart so holds and waitlists don't import each other), core's schedule
    `holds.sweep` every minute: held holds past their expiry become `expired` (they
    stopped counting at their expiry already), their pages are told, and released or expired holds ended a week ago
    are deleted, at most 500 of each per run;
  - room coming free (a release, or the sweep's expiry) emits `holds.hold.freed` (owner, resource, quantity, range),
    heard only by the plugin whose hold it was (`heardOnlyBy` in the events' catalog);
  - a removed plugin's holds and claims are backed up and forgotten (`registerPluginOwnedData`, key `holds`).
- Waitlists (batch E1, Dimitri): `server/waitlists.ts`, table `hold_claims` (`owner`, `resource`, `quantity`, the
  range, `holder`, `group`, `status` of type `hold_claim_status`: `waiting`, `offered`, `accepted`, `withdrawn`,
  `lapsed`, and `offer_hold_id`):
  - `claim(ctx, { resource, quantity?, during?, holder, group? })`: in line, with its place; a holder's running claim
    on the same resource and range is given back;
  - `offerNext(ctx, resource, { capacity, during?, bufferMinutes?, offerMinutes })`: under the resource's lock, the
    first claims that fit, strictly in order, each get a hold that expires after `offerMinutes`, held by the claimant
    in the claim's group; the first that doesn't fit stops it;
  - `acceptOffer(ctx, id)`: the offer's hold confirmed; `withdrawClaim(ctx, id)`: out of line, its offer released;
    `groupClaims(ctx, group)`;
  - the sweep lapses offers whose hold is no longer held (their room was told free by the hold) and waiting claims
    whose range has started, and deletes ended claims a week after; an ended claim keeps nobody's key.
- `extendGroup(ctx, group, expiresAt)` (M4d): moves the expiry of a group's holds that still run (an order approved
  after it waited gets its payment window); one past its expiry stays expired. Tested in `holds.test.ts`.
- SDK (`shade/plugin-sdk/server.ts`, experimental): `hold`, `confirmHold`, `releaseHold`, `releaseGroup`, `extendGroup`,
  `groupHolds`, `heldCount`, `heldCounts`, `heldRanges`, `peakHeld`, `holdsTopic`, `claim`, `offerNext`, `acceptOffer`,
  `withdrawClaim`, `groupClaims` and their types.
- First accounts: commerce's stock reservations (`sku:<SKU>`, the order's group) and its cap on unpaid orders (resource
  `orders`, held by the contact and the IP's visitor key, a quota of three); appointments' booked times (resource
  `calendar`, a confirmed hold per appointment) and the waitlist of a full time.

## Tests

- `shade/test/business/holds/server/holds.test.ts` (Postgres): up to the capacity and no more, with what is left;
  eight callers at once for three places get three; a held hold stops counting at its expiry and can't be confirmed
  after; confirmed counts on, taken counts no more; release one and a group; time ranges with buffers and a capacity
  of one and two, counted by the most held at one moment (holds that follow each other leave room for a longer one,
  three at one moment refused, touching ends, a buffer reaching back, callers racing for one place); a quota per holder, each apart, freed by a release; each plugin its own; a rollback; plain errors for
  programming mistakes; the sweep and the week's keeping; the realtime topic.
- `shade/test/business/holds/server/waitlists.test.ts` (Postgres): a line in order, one claim per holder; freed room
  offered to the first, accepted offers counting; a first claim that doesn't fit stops the offers; a lapsed offer
  freeing its room for the next; withdrawing; `holds.hold.freed` heard by its plugin only; each plugin its own.
- `shade/test/contract/plugin-owned-data.test.ts`: holds are backed up and forgotten on uninstall.
- The appointments plugin's `test/server/service.test.ts`: a visitor waits for a full time, is offered it and books it.
- Commerce's `test/server/service.test.ts`: its checkout, payments and expiry on holds.
