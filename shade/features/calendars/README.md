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
| `updateCalendar(ctx, id, settings, now?)` | Replaces the settings in a transaction, audited; drops closed days that have passed. VALIDATION, NOT_FOUND. |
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

## Tests

- `shade/features/calendars/server/calendars.test.ts` (Postgres integration): a calendar is created once and is
  closed until it gets hours; impossible hours are refused; slots follow the week minus closed days, notice and
  horizon, across the October clock change; places are reserved until a slot is full and freed when canceled; five
  concurrent requests for the last place give exactly one booking; closed, off-grid, too-soon and too-far times are
  refused with CONFLICT; hours follow the site's time zone; overlapping periods are refused, stored overlaps give
  each time once, past closed days are dropped; another plugin's calendar or booking is refused; a reservation in a
  plugin's failed transaction is gone.
- `shade/kernel/time.test.ts` (unit): Amsterdam times in summer and winter, both clock changes,
  weekdays and adding days across months.
- `plugins/appointments/server/service.test.ts`: booking takes the time (a second booking of a full slot is
  CONFLICT), cancelling frees it.
- `plugins/appointments/e2e/appointments.spec.ts` (Playwright): opens every day in the **Opening hours** editor, sets the
  notice to 0, saves, books through the public route and cancels the booking in the admin; overlapping periods are
  refused. `e2e/tests/settings.spec.ts`: setting the site's time zone.
- `site/e2e/site.spec.ts`: a visitor books a free time with the booking block on the site (calendar seeded in
  `e2e/site-server.ts`).
