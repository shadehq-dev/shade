# Presence: who else has an entry open

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

A feature of its own since 15 November 2026 (it was in entries; decision 0002, batch S1), in the `content` module beside
entries, which it asks whether the member may have the entry open and who saved it last (`entryLastSave`). It has no
tables: who is there lives in the cache (Redis) only. It follows the realtime feature's switch.

Decision 0014 point 11's realtime updates on team members' screens, their first user (KA2): the entry editor shows the
other team members who have the same entry open, and tells it at once when one of them saves.

## Code

- **Service:** `server/presence.ts`: `heartbeatEntry` (kept in the cache, `presence:<slug>:<id>`, for
  `PRESENCE_TTL_MS`, 20 seconds; a member who joins is announced), `leaveEntry`, `entryPresence` (the others, by name)
  and `entrySavedBy` (who saved last). Each checks a team member in person through the admin (`assertInPerson`,
  `via: 'admin'`), then asks entries (`entryLastSave`) for the collection's `read` action and that the entry exists; on
  every call. Its immediate subscriber of `entries.entry.saved` (decision 0014) announces every save, in any language and from any surface, on the entry's
  team topic (`presenceChannel`: `team:entries:<slug>:<id>`, a `ShadeChannel` of the kernel's ports), while the
  realtime feature is on. `shared/presence.ts`: `PRESENCE_HEARTBEAT_MS` (10 seconds) and `PresentMember`.
- **Admin API** (`apps/api/src/http/controllers/presence.ts`, `/api/collections/:slug/:id/presence`, the session
  only, never a token, read without extending it, 404 while the realtime feature is off): `POST` (the heartbeat, 30 a
  minute per account), `DELETE`, and `GET`: the others as JSON, or with `text/event-stream` a stream of `presence`
  (`{ others }`, whenever it changes) and `saved` (`{ by }`, another member's save) events. The stream checks the
  session and the read action again on every message and every 10 seconds and ends when either fails; it ends after
  five minutes, is pinged every 25 seconds and closes with the container, as the visitors' realtime streams do
  (`http/realtime.ts`); one member keeps at most ten open per container.
- **Admin screens:** `admin/composables/useEntryPresence.ts` (the heartbeat while the tab is visible, the stream,
  goodbye on leaving with `keepalive`), `admin/components/EntryPresence.vue` (initials in the header, names on hover)
  and `admin/components/EntrySavedElsewhere.vue` (`ChangedMeanwhileAlert` with the saver's name and **Reload**). They
  plug into entries' editor through `admin/entry-editor.ts` (an `EntryEditorPart`, `apps/admin/app/utils/entry-editor-parts.ts`):
  entries is below presence and never imports it.
  Texts under `presence.*` (`admin/locales`), with the errors `presence.errors.unavailable` and `presence.errors.inPerson`.

## Tests

- `shade/test/modules/content/presence/server/presence.test.ts` (Postgres, the ports in memory): who sees whom, the time to
  live and leaving, what is announced on which topic, nothing while the realtime feature is off, the read action on every
  call, and no tokens, modules or core's own work.
- `apps/api/test/http/controllers/presence.test.ts` (Postgres, the test Redis, two containers): the stream across
  containers with a save, the stream ending with the session, the refusals, the heartbeat's rate limit, the feature
  switch.
- `apps/api/test/sweep/access-table.ts`: the `/presence` routes.
- `e2e/tests/presence.spec.ts`: two members in two browsers see each other, and one sees the other's save and reloads.
