# References

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

"Who uses this?" (decision 0003; decision 0008 point 9 as amended by RS5f). The mechanism is the kernel's since RS5f:
the "who uses this" registries and the references index (the `references` table) live in `shade/kernel/references/`,
and the screens that ask stay where they were — in `content` (entries answer for every collection, modules' own
included, and read the index; the site settings' default social image) and `media` (the library's usage of an item).
This part owns no tables and no code of its own: it names the place in the map.

## Code

- `kernel/references/references.ts`, on the kernel's `createRegistry` (`kernel/registry.ts`); registering a name again
  replaces its answer (a module evaluated again in development):
  - **Media users**: `registerMediaUsers` and `findMediaUsers` (every answer, in registration order; `MediaUser`: an entry
    in its working copy, its published version or both, marked `trashed` when it is in the trash, or the site's settings).
    Answered by the entries (`modules/content/entries/server/refs.ts`, every collection, modules' own included — from the
    references index) and the site settings' default social image (`modules/settings/settings/server/settings.ts`); asked by the
    media library before it shows, trashes or deletes an item (`modules/media/media/server/rows.ts`). Modules register nothing
    for their collections; one that keeps media ids elsewhere (the website module's web fonts) answers through the
    `mediaUsers` manifest part (`modules/media/media/server/manifest.ts`).
  - **Content checks**: `registerContentCheck` and `hasContent` (whether any check finds stored content). Answered by
    the entries (`modules/content/entries/server/model.ts`); asked by the site settings before the default language changes.
  - `referenceSources`: the names of the registered answers, so a test can check that SHADE's own are there once it has loaded.
- The references index (`kernel/references/references.sql.ts`, written by `writeReferences` in the write's own transaction,
  read by `referrersOf`): one row per reference a stored value holds — (from entity, from id, field path, to entity, to
  id) — filled once by the `core:references-index` data migration (`modules/content/entries/server/refs.ts`), which is also the
  proof that the index matches a full scan.

## Tests

- `shade/test/modules/content/references/server/references.test.ts`: every answer gathered, a name registered again replacing its
  answer, content found when any check finds it, and the entries' answers present once SHADE has loaded.
- `shade/test/modules/content/references/server/references-index.test.ts`: the index matches a full scan after every kind of write
  (save, publish, unpublish, trash, restore, purge, a plugin's json field), and the index answers "who uses this".
- Through their accounts: `shade/test/modules/media/media/server/media.test.ts` and
  `shade/test/modules/settings/settings/server/settings.languages.test.ts`.
