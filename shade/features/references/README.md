# References

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

"Who uses this?" (decision 0003). A part low on the map sometimes has to know what refers to its data, while the parts
holding those references sit above it. They answer here instead: each registers its answer when it loads, and the asking
part reads them all without importing the answering one. This part owns no tables. Named `references` since 15 November
2026 (it was `usage`, decision 0002 batch S3), so it no longer shares its word with the limits' Usage card.

## Code

- `server/references.ts`, on the kernel's `createRegistry` (`kernel/registry.ts`); registering a name again replaces its
  answer (a module evaluated again in development).
- **Media users**: `registerMediaUsers` and `findMediaUsers` (every answer, in registration order; `MediaUser`: an entry
  in its working copy, its published version or both, marked `trashed` when it is in the trash, or the site's settings). Answered by the entries
  (`features/entries/server/refs.ts`, every collection, plugins' own included) and the site settings' default social
  image (`features/settings/server/settings.ts`); asked by the media library before it shows, trashes or deletes an item
  (`features/media/server/rows.ts`). Plugins register nothing for their collections; one that keeps media ids elsewhere
  (the website plugin's web fonts) answers through the `mediaUsers` manifest part (`features/media/server/manifest.ts`).
- **Content checks**: `registerContentCheck` and `hasContent` (whether any check finds stored content). Answered by the
  entries (`features/entries/server/model.ts`); asked by the site settings before the default language changes.
- `referenceSources`: the names of the registered answers, so a test can check that SHADE's own are there once it has
  loaded.

## Tests

- `shade/test/features/references/server/references.test.ts`: every answer gathered, a name registered again replacing its answer,
  content found when any check finds it, and the entries' answers present once SHADE has loaded.
- Through their accounts: `shade/test/features/media/server/media.test.ts` and
  `shade/test/features/settings/server/settings.languages.test.ts`.
