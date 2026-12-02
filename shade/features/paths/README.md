# Paths

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Where entries live on the site, and what moved. The website plugin gives most addresses (pages by their slug, items
through their collection's template); core only keeps the registry, the memory of where each address was and the hook
that tells plugins when one moved ([0012](../../../docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md): redirects
and the address sources are the website plugin's; [0003](../../../docs/decisions/0003-the-code-and-the-api.md): a part
registers, the part that asks reads through its front door).

## Code

- Addresses: `server/addresses.ts`.
  - `registerAddressSource` (`AddressSource`: `name`, `covers(collection)`, `list(ctx, languages)`, optional
    `paths(...)` and `moved(ctx, languages, entry)`) and `registerItemPaths`. `moved` gives the addresses a publish of
    `entry` may have moved (an item's own; null when only a full read can say, such as a template's publish), and
    `movedAddresses` gathers them as `publicAddresses` does. A plugin gives them in its manifest's `paths: { addresses, itemPaths }`
    (`server/manifest.ts`: names start with the plugin's, a source needs `covers` and `list`); they count only while
    the plugin is on, and the earlier source wins an address two of them claim.
  - `publicAddresses(ctx, languages)`: every address of every source in every public language, sorted by path. The
    default language lives at `/<slug>`, every visible other language at `/<code>/<slug>` (`pathOf`, `languagesOf`).
  - `entryPaths`: the paths of linked entries in one language, by id (a source's own `paths`, else its `list`);
    entries without an address are left out. `itemPathsOf`: where a collection's items live, for data sources.
    `addressTitles`: titles of entries with an address (forms' "sent from"). `hasAddresses(collection)`: whether
    publishing an entry of it can move an address.
- Links: `server/links.ts` hands `hasAddresses` and `entryPaths` to the entries part (`setEntryLinks`), so entries
  link to what has an address without reading this part.
- Moves: `server/moves.ts` and the table `server/paths.sql.ts` (`public_paths`: `<id>:<locale>` to the path last
  public).
  - `followPublicPaths(ctx, published?)` compares the addresses now with the stored ones, stores only those that changed and emits
    `paths.addresses.moved` in the same transaction (`MOVES_PER_EVENT` 100 moves an event; decision 0014), which a
    plugin hears in `on` (its full view `{ moves, live }`, `live` read when it is delivered). One at a time under the
    advisory lock `paths.moves`, reading the addresses inside it, so two publishes finishing together tell each move once.
    With `published` (the subscriber passes the entry it heard) only `movedAddresses` and their rows in `public_paths`
    are read; every address is, when a source returns null or another entry's row holds one of those paths in that
    language (read and publish speed RP3; `shade/test/features/paths/server/moves.test.ts`, "following only what a
    publish moved").
    A follow of every address (no `published`) first reads them without the lock and returns at once when each is stored
    where it is now; any difference goes on to the locked read, which decides, so a publish's follow doesn't wait behind
    a full read that finds nothing to do ("a follow of every address" in the same test file).
  - It runs as a durable subscriber (`paths.moves`, decision 0014) of `entries.entry.published` for a collection with
    addresses, on the worker. `entries.entry.deleted` removes the entry's rows, under the same lock. Entries
    that went offline keep their last path, so republishing under a new slug is a move. Once the moves are written
    it asks for the publish's rebuild (when the collection has `publicApi`), so a build never comes before them.
  - The entries' events' external view gets the entry's `path` (`extendExternalView`): its address now, else the last
    stored one, else null.
  - `isSitePath(db, path)`: whether a path is one of the site's addresses (true for every path until the first publish
    fills the list; analytics asks it on every hit, so `path` has an index). `hasPublicAddress(db, id)`: whether the entry was public at its last publish
    (forms ask it of the page a submission came from; anything but a UUID has none).
- Shared: `shared/paths.ts` (`PublishedPageSummary`, `RedirectPath`, `RedirectTarget`; the redirects themselves are the
  website plugin's).

## Tests

- `shade/test/features/paths/server/addresses.test.ts`: paths per language; every source gathered, the earlier winning
  a claimed address, sorted by path; `entryPaths` through a source's own `paths` and through its `list`; `addressTitles`.
- `shade/test/features/paths/server/moves.test.ts`: the manifest slot (names, repeats, unknown keys); a move told to the
  plugins and remembered; only changed addresses rewritten; two publishes at once tell each move once; a plugin's sources count only while it is on;
  `isSitePath` and `hasPublicAddress`; the `entry.deleted` clean-up.
- The redirects that follow the moves are tested in the website plugin (`redirects.test.ts`).
