# Calendars and time slots

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Calendars and time slots](https://docs.shadehq.dev/guide/services/scheduling) in the docs is made of in the code, and its tests.

## Code

- Code: `shade/features/calendars/`
  - `shared/calendars.ts`: `CalendarSettings`, `OpeningPeriod`, `Calendar`, `TimeSlot`, `TimeSlotQuery`, `CalendarBooking`.
  - `server/calendars.ts`: the service. Exported to apps and plugins through `shade/exports/core.ts`.
  - `shade/kernel/time.ts`: `localParts`, `zonedInstant`, `weekdayOf`, `addDays`, `minutesOf`, `timeOf`. The analytics plugin
    reuses `addDays` and `localParts` (through the plugin SDK).
  - `server/calendars.sql.ts`: the tables.
  - `admin/components/CalendarEditor.vue`: auto-imported into the admin by `apps/admin/modules/shade-features.ts`;
    texts under `calendars.*` in `admin/locales`.
- Service functions (all take the context SHADE gave a plugin's code first, refuse any other, and need the plugin's
  `calendars` capability; another plugin's calendars and bookings are NOT_FOUND):

| Function | Does |
|---|---|
| `ensureCalendar(ctx, key, name)` | The plugin's calendar by its `key`; created closed (default settings) the first time. Safe when two calls race. |
| `updateCalendar(ctx, id, settings, now?)` | Replaces the settings in a transaction, audited, the row locked; drops closed days that have passed. With `baseUpdatedAt` in the settings (the calendar's `updatedAt` as the plugin's screen read it), CONFLICT `common.errors.changedMeanwhile` for a calendar saved since. VALIDATION, NOT_FOUND. |
| `availableSlots(ctx, calendarId, { from, to }, now?)` | Free slots with `left`. |
| `reserveSlot(ctx, { calendarId, start, reference }, now?)` | Takes one place; CONFLICT when not bookable. |
| `cancelBooking(ctx, bookingId)` | Frees a place; NOT_FOUND (also for another plugin's booking). |

- Tables:
  - `calendars`: `id`, `source`, `key`, `name`, `settings` (jsonb), `created_at`, `updated_at`; unique on
    (`source`, `key`).
  - `calendar_bookings`: `id`, `calendar_id` (deleted with its calendar), `starts_at`, `ends_at`, `source`,
    `reference`, `status` (`confirmed` or `canceled`), `created_at`; indexed on (`calendar_id`, `starts_at`).
- API routes: none of its own. The appointments plugin (`plugins/appointments/server/routes.ts`) exposes
  `GET /api/v1/user/appointments/slots` (public, 120 per 10 minutes per IP), `POST /api/v1/user/appointments/book`
  (public, 5 per 10 minutes per IP), and `GET`/`PUT /api/plugins/appointments/opening-hours`.
- Using it from a plugin: declare `capabilities: { calendars: {} }`, call `ensureCalendar`, check your own permissions, then
  in one transaction call `reserveSlot` (with a context whose `db` is the transaction, and your record's id as
  `reference`) and store your record with the returned booking id. Cancel the same way: update your record and call
  `cancelBooking` in one transaction. The appointments plugin
  (`plugins/appointments/server/service.ts`) is the example. See [Plugins](https://docs.shadehq.dev/developers/plugins).
- No hooks or events are emitted.

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: No routes of its own; a plugin's call into it (`requireCapability(ctx, 'calendars')`, `CapabilityDefinition.feature`) is refused with NOT_FOUND. Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`.

## Tests

- `shade/test/features/calendars/server/calendars.test.ts` (Postgres integration): a calendar is created once and is
  closed until it gets hours; impossible hours are refused; slots follow the week minus closed days, notice and
  horizon, across the October clock change; places are reserved until a slot is full and freed when canceled; five
  concurrent requests for the last place give exactly one booking; closed, off-grid, too-soon and too-far times are
  refused with CONFLICT; hours follow the site's time zone; overlapping periods are refused, stored overlaps give
  each time once, past closed days are dropped; another plugin's calendar or booking is refused; a reservation in a
  plugin's failed transaction is gone.
- `shade/test/kernel/time.test.ts` (unit): Amsterdam times in summer and winter, both clock changes,
  weekdays and adding days across months.
- `shade-plugin-appointments` `test/server/service.test.ts`: booking takes the time (a second booking of a full slot is
  CONFLICT), cancelling frees it.
- `plugins/appointments/e2e/appointments.spec.ts` (Playwright): opens every day in the **Opening hours** editor, sets the
  notice to 0, saves, books through the public route and cancels the booking in the admin; overlapping periods are
  refused. `e2e/tests/settings.spec.ts`: setting the site's time zone.
- `site/e2e/site.spec.ts`: a visitor books a free time with the booking block on the site (calendar seeded in
  `e2e/site-server.ts`).

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- `CalendarEditor` (`admin/components/CalendarEditor.vue`) receives the calendar settings and emits the whole settings
  object when saved; the plugin's page sends it to its own API route. Today it is on the appointments plugin's page
  `/plugins/appointments/appointments`, tab Opening hours. Admins get every registered plugin permission automatically
  (`shade/kernel/permissions.ts`).
- The time zone is the site setting `timeZone` (default `Europe/Amsterdam`, every IANA zone the server knows); a
  `timeZone` stored in a calendar by an older version is ignored. Time conversion (`shade/kernel/time.ts`) uses the
  platform's `Intl` only, no date library.
- The appointments booking form loads free slots from `GET /api/v1/user/appointments/slots?offset=…&days=…`, which
  counts days from the business's today and returns the slots, the time zone, the dates it covered and the last
  bookable date; booking goes through `POST /api/v1/user/appointments/book`.
- `CalendarSettings` (`shade/features/calendars/shared/calendars.ts`): `slotMinutes` 5-480 (default 30), `capacity`
  1-100 (1), `bufferMinutes` 0-240 (0), `week` exactly 7 days with max 4 periods each, times `HH:MM`, `from` before
  `to`, no overlap (all closed), `closed` max 366 dates with a note of max 100 (past dates dropped on save),
  `noticeMinutes` 0-43,200 (120), `daysAhead` 1-365 (60); invalid settings are VALIDATION.
- `availableSlots` takes two local dates (`from`, `to`, in the site's time zone); `to` may not be before `from`; the
  range is cut, not refused, to at most 62 days and to `daysAhead` days after today; each slot is returned with `left`
  (`capacity` minus the overlapping non-canceled bookings).
- `reserveSlot`: a start not on the calendar's grid, on a closed day, within the notice or past the horizon is CONFLICT
  ("This time cannot be booked"); a start that is not a time is VALIDATION; a full slot is CONFLICT ("This time is
  fully booked"); the calendar row is locked during the check and insert; another plugin's calendar is NOT_FOUND; it
  runs in `ctx.db`'s transaction when that is one. `cancelBooking(ctx, id)` marks the booking `canceled`; an unknown
  booking or another plugin's is NOT_FOUND; also in the caller's transaction. The appointments plugin keeps who booked
  in `appointments_bookings`, linked through `booking_id`; the audit entry `calendars.hours.update` is on target type
  `calendar`.
