# Trash

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Trash](https://docs.shadehq.dev/guide/content/trash) in the docs is made of in the code (decision 0008 point 14). A
feature of its own since 15 November 2026 (it was in entries; decision 0002, batch S1), in the `content` module, using
entries and media. It has no tables and no mark of its own: each owner keeps its mark and its own trashing, restoring
and deleting forever (entries: `entry_trash`, `modules/content/entries/server/trash.ts`; media: its row,
`modules/media/media/server/trash.ts`). This part lists both on one screen and empties them, each item through its owner's
service.

## Code

- **Service:** `server/trash.ts`: `listTrash` (entries and media together, newest first, `type`, only what the actor
  may delete, with `purgeAt` and `limited` for entries outside the actor's entry limit; signed in) from entries'
  `trashedEntries` and `limitedTrashedEntries` and media's `trashedMedia`, and `emptyTrash` (deletes forever up to 500
  of what the actor may delete through `purgeEntry` and `purgeMedia`, again while a pass deletes something; what is
  still used stays, counted as kept).
- **Retention:** the kind `trash` (`TRASH_RETENTION`; 30 days, at least 1; its texts `retention.kinds.trash*` are
  retention's), registered in `trash.ts`: entries' `purgeExpiredEntries` first, so media used only by an entry that goes
  in the same run goes too, then media's `purgeExpiredMedia`.
- **Shared:** `shared/trash.ts`: `TrashType`, `TrashQuery`, `TrashItem`, `EmptyTrashResult`.
- **Admin API** (`apps/api/src/http/controllers/trash.ts`, under `/api/trash`): `GET` (`type`, `page`, `perPage`) and
  `DELETE` (empty); the restore and delete-forever routes beside them call entries' and media's services.
- **Admin screens:** `admin/pages/trash.vue` (in the sidebar's pinned foot, `admin/nav.ts`), texts under `trash.*`
  (`admin/locales`).

## Tests

- `shade/test/modules/content/trash/server/trash.test.ts` (Postgres): media used by a trashed entry and the list newest first
  by type; who may delete, restore and delete forever, and what they see; emptying an entry and what only it used;
  retention's period, which admins set under Retention, keeping what is still used.
- `shade/test/modules/content/entries/server/entry-limits.test.ts`: entries outside a member's limit marked and kept on emptying.
- `apps/api/test/sweep/access-table.ts`: the `/api/trash` routes.
- `e2e/tests/trash.spec.ts`: Restore, Delete forever and Empty trash.
