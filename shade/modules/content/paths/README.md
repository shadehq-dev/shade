# Paths

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Where entries live on the site, and what moved. The website module gives most addresses (pages by their slug, items
through their collection's template); core only keeps the registry, the memory of where each address was and the hook
that tells modules when one moved ([0012](../../../../docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md): redirects
and the address sources are the website module's; [0003](../../../../docs/decisions/0003-the-code-and-the-api.md): a part
registers, the part that asks reads through its front door).

## Code

- Addresses: `server/addresses.ts`.
  - `registerAddressSource` (`AddressSource`: `name`, `covers(collection)`, `list(ctx, languages)`, optional
    `paths(...)` and `moved(ctx, languages, entry)`) and `registerItemPaths`. `moved` gives the addresses a publish of
    `entry` may have moved (an item's own; null when only a full read can say, such as a template's publish), and
    `movedAddresses` gathers them as `sourceAddresses` does. A module gives them in its manifest's `paths: { addresses, itemPaths }`
    (`server/manifest.ts`: names start with the module's, a source needs `covers` and `list`); they count only while
    the module is on, and the earlier source wins an address two of them claim.
  - `publicAddresses(ctx, languages)`: every public address in every public language, sorted by path, read from the
    address index in one query (the live rows of `public_paths`); a source whose module is off and a language no longer
    public are left out at once. `sourceAddresses` asks every source instead: only the follow calls it. The default
    language lives at `/<slug>`, every visible other language at `/<code>/<slug>` (`pathOf`, `languagesOf`).
  - `entryPaths`: the paths of linked entries in one language, by id (a source's own `paths`, else its `list`);
    entries without an address are left out. `itemPathsOf`: where a collection's items live, for data sources.
    `addressTitles`: titles of entries with an address (forms' "sent from"). `hasAddresses(collection)`: whether
    publishing an entry of it can move an address.
- Links: `server/links.ts` hands `hasAddresses` and `entryPaths` to the entries part (`setEntryLinks`), so entries
  link to what has an address without reading this part.
- Moves and the address index: `server/moves.ts` and the table `server/paths.sql.ts` (`public_paths`: `<id>:<locale>`
  to the path last public, with the address's summary as its source gave it, `collection`, `slug`, `title`, `noindex`
  and the two dates as ISO text, and `live`, whether it is public now).
  - `followPublicPaths(ctx, published?)` compares the addresses now with the stored ones (the whole summary, so a title
    changed on the same path is stored too; only a changed path is a move), stores only those that changed, takes the
    stored addresses the read no longer gives offline (`live` false, the path kept: any after a full read, the entry's own
    after a partial one) and emits
    `paths.addresses.moved` in the same transaction (`MOVES_PER_EVENT` 100 moves an event; decision 0014), which a
    module hears in `on` (its full view `{ moves, live }`, `live` read when it is delivered). One at a time under the
    advisory lock `paths.moves`, reading the addresses inside it, so two publishes finishing together tell each move once.
    With `published` (the subscriber passes the entry it heard) only `movedAddresses` and their rows in `public_paths`
    are read; every address is, when a source returns null or another entry's row holds one of those paths in that
    language (read and publish speed RP3; `shade/test/modules/content/paths/server/moves.test.ts`, "following only what a
    publish moved").
    A follow of every address (no `published`) first reads them without the lock and returns at once when each is stored
    where it is now; any difference goes on to the locked read, which decides, so a publish's follow doesn't wait behind
    a full read that finds nothing to do ("a follow of every address" in the same test file).
  - It runs as a durable subscriber (`paths.moves`, decision 0014) of `entries.entry.published` and
    `entries.entry.unpublished` for a collection with addresses, and of `entries.entry.saved` for one without drafts
    (live at once), on the worker. `entries.entry.deleted` removes the entry's rows, under the same lock. A save of a
    collection without drafts follows that entry's addresses, about 17 ms each, so a bulk import of 10,000 such entries
    adds a few minutes of follows on the worker after it. Entries that went offline keep their last path (their
    summary is cleared), so republishing under a new slug is a move.
  - `followEveryAddress` follows every address and asks for a rebuild when that found a move (no publish asked for one):
    once when the worker starts (`apps/api/src/bootstrap/worker.ts`), on the core schedule `paths.follow`, and after
    `packages.module.switched` (the module manager's durable subscriber `packages.addresses`, which reads the module
    switch first). The rebuild trigger's own follow before a burst calls `followPublicPaths` and asks for nothing. Once the moves are written
    it asks for the publish's rebuild (when the collection has `publicApi`), so a build never comes before them.
  - Freshness: the index is what the last follow saw. A publish, unpublish, save without drafts or delete of an entry
    with an address is in it once the worker has delivered that event (normally within seconds of the commit), and so
    is a module switched on or off. A worker follows every address when it starts. Before
    every rebuild builds, the rebuild trigger follows every address (`content-delivery/server/rebuild-trigger.ts`), so a
    build reads an index that says what the sources say after the changes the burst asked for (a language made public,
    a module switched, a template unpublished). Anything else (a deploy that changes a collection, a path a publish
    freed for another entry, a lost delivery) is caught by the core schedule `paths.follow` every 15 minutes
    (`FOLLOW_EVERY_MS`), a full follow that costs one read of the sources when nothing changed. So no difference
    outlives a quarter of an hour, and a switched-off module's addresses and a hidden language leave the list at once.
  - The entries' events' external view gets the entry's `path` (`extendExternalView`): its address now, else the last
    stored one, else null.
  - `isSitePath(db, path)`: whether a path is one of the site's addresses (true for every path until the first publish
    fills the list; analytics asks it on every hit, so `path` has an index). `hasPublicAddress(db, id)`: whether the entry was public at its last publish
    (forms ask it of the page a submission came from; anything but a UUID has none).
- Shared: `shared/paths.ts` (`PublishedPageSummary`, `RedirectPath`, `RedirectTarget`; the redirects themselves are the
  website module's).

## Tests

- `shade/test/modules/content/paths/server/addresses.test.ts`: paths per language; every source gathered, the earlier winning
  a claimed address, sorted by path; `entryPaths` through a source's own `paths` and through its `list`; `addressTitles`
  from the index's live rows.
- `shade/test/modules/content/paths/server/moves.test.ts`: the manifest slot (names, repeats, unknown keys); a move told to the
  modules and remembered; only changed addresses rewritten; two publishes at once tell each move once; a module's sources count only while it is on;
  `isSitePath` and `hasPublicAddress`; the `entry.deleted` clean-up; the address index ("the address index": a title
  changed on the same path, an unpublish, noindex and the dates, languages, two modules' sources and a module switched
  off, a save without drafts, and the lag until the next full follow).
- `shade/test/modules/packages/packages/server/turn-off.test.ts`, "the module switch and the address list": a switch is
  followed in full, the switch read first, and a move asks for a rebuild.
- `shade/test/modules/delivery/content-delivery/server/rebuild-trigger.test.ts`, "the rebuild trigger and the address index":
  every address is followed before a burst builds.
- The redirects that follow the moves are tested in the website module (`redirects.test.ts`).
