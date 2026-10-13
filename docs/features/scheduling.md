# Scheduling (calendars and time slots)

Scheduling is a foundation service ([decision 0012](../decisions/0012-foundation-services.md)) for plugins that
book time, such as appointments. It keeps a calendar per plugin: when it is open, how long a slot is, how many
bookings fit in one slot and on which days it is closed. It works out which slots are still free and reserves them
without ever overbooking. It has no screen or website feature of its own: plugins use it, and the appointments
plugin is the only one that does today.

## What users can do

Users never deal with "scheduling" directly; they use it through a plugin's screens. Through the appointments
plugin (see [Plugins](../plugins.md)):

**Editors and admins** (on the plugin's **Opening hours** tab):
- Set opening hours per weekday, Monday first: up to four periods a day (for example 09:00–12:30 and 13:30–17:00).
  A day without periods is closed.
- Set the length of a slot ("Length of an appointment (minutes)"), from 5 to 480 minutes.
- Set how many bookings fit in one slot ("Bookings per slot"), 1 to 100: 1 for one person at a time, more for groups
  or several staff.
- Set the minimum notice ("Book at least … minutes ahead") and the horizon ("Book at most … days ahead").
- Add closed days (holidays) with an optional reason, and remove them again.
- Changing the hours leaves existing bookings in place.

**Visitors** (through the plugin's booking block on the site):
- See the free slots for the coming days and book one. A slot disappears once it is full, too soon or too far ahead.

## Who may do it

The service itself has **no permission checks**. The plugin checks permissions before it calls the service, and
visitors reach it only through the plugin's public routes. For the appointments plugin:

| Action | Permission | Roles |
|---|---|---|
| See the opening hours | `appointments.read` | admin, editor |
| Change the opening hours | `appointments.manage` | admin, editor |
| See free slots, book a slot | none (public route, rate-limited) | visitors |
| Cancel a booking (frees its slot) | `appointments.manage` | admin, editor |

The `ai` role has no appointments permissions. Admins get every registered plugin permission automatically
(`shade/platform/permissions.ts`). Without `appointments.manage` the opening-hours editor is shown read-only.

## In the admin

There is no scheduling screen. The service provides one admin component, **`CalendarEditor`**
(`shade/features/scheduling/admin/components/CalendarEditor.vue`), that a plugin's page shows for its opening hours.
It receives the calendar settings, and emits the whole settings object when saved; the plugin's page sends it to its
own API route.

Today it appears in one place: **Appointments** in the sidebar (`/plugins/appointments/appointments`), tab
**Opening hours**, below the line "Visitors can book the times in these hours. Changing them leaves existing
appointments as they are."

The editor has three parts:
- **Opening hours**: one row per weekday (Monday to Sunday). A closed day shows "Closed" and an **Open** button,
  which adds 09:00–17:00. Each period has two time inputs ("Monday opens", "Monday closes") and a remove button. The
  add button (labelled "Add opening hours on {day}" for screen readers) disappears once a day has four periods, or
  when its last period ends at 23:59; a new period starts where the previous one ends. Above the rows: "Times are
  in the site's time zone, {zone}: change it under Settings."
- Four number fields: **Length of an appointment (minutes)** (step 5), **Bookings per slot**, **Book at least …
  minutes ahead** (step 30, up to 43,200 = 30 days) and **Book at most … days ahead** (up to 365).
- **Closed days**: a date input with **Add closed day**, then a list of dates, each with a "Why (optional)" text and
  a remove button ("Open again on {date}"). The list is kept sorted; the same date cannot be added twice.

**Save opening hours** sends everything at once. Success shows "Opening hours saved"; a refusal shows "Could not
save the opening hours" with the reason ("Ends before it starts", "Periods on one day may not overlap"). The texts are
in English and Dutch (`admin/locales/{en,nl}.json`).

**The time zone** is the site's (decision 2): **Settings → Site → Time zone** (`timeZone`, default
`Europe/Amsterdam`, every IANA zone the server knows). One business, one time zone: all calendars use it, and
analytics and retention count their days in it. A `timeZone` stored in a calendar by an older version is ignored.

## On the website

Nothing directly. The appointments plugin's booking block loads free slots from
`GET /api/visitor/appointments/slots?offset=…&days=…`, which counts days from the business's today (the site's time
zone, not the visitor's clock) and returns the slots, the time zone, the dates it covered and the last bookable
date; the block shows the slots per day in that time zone and the page's language, and hides **Later** once the last
bookable date is shown. Booking goes through `POST /api/visitor/appointments/book`.

## Rules and limits

**Calendar settings** (`CalendarSettings` in `shade/features/scheduling/shared/scheduling.ts`):

| Setting | Meaning | Limits | Default |
|---|---|---|---|
| `slotMinutes` | length of one slot | whole minutes, 5–480 | 30 |
| `capacity` | bookings that fit in one slot | 1–100 | 1 |
| `bufferMinutes` | time kept free before and after every booking ("Free time around each booking (minutes)") | 0–240 | 0 |
| `week` | opening periods per weekday, Monday first | exactly 7 days, max 4 periods per day; times `HH:MM`, `from` before `to`; periods of one day may not overlap | all days closed |
| `closed` | closed dates with a note | max 366 dates; note max 100 characters; dates that have passed are dropped on save | none |
| `noticeMinutes` | minimum time between now and a slot's start | 0–43,200 (30 days) | 120 |
| `daysAhead` | how many days ahead slots can be booked | 1–365 | 60 |

Settings that break these rules are refused with a VALIDATION error. There are no other settings.

**How free slots are computed** (`availableSlots`):
- The query is two local dates (`from`, `to`, in the site's time zone); `to` may not be before `from`. The range is
  cut, not refused, to at most 62 days, and to `daysAhead` days after today (today in the site's time zone; the
  last day counts).
- Each open date is cut into slots of `slotMinutes`, from each period's start; a slot that would run past the
  period's end is left out (09:00–10:45 in 30-minute slots gives 09:00, 09:30 and 10:00).
- Closed dates and weekdays without periods give no slots. Overlapping periods saved by an older version give each
  time once.
- Slots that start sooner than now plus `noticeMinutes` are left out.
- Each remaining slot counts the non-canceled bookings that overlap it in time; if `capacity` minus that count is
  above zero, the slot is returned with `left` (places still free), otherwise it is left out.
- Because bookings are matched by overlap, not by exact start, changing the slot length later still respects
  existing bookings.

**Time zones and clock changes** (`shade/features/scheduling/server/time.ts`): opening hours are local times
("09:00 in Amsterdam"); bookings are stored as exact instants. The conversion uses the platform's `Intl` only, no
date library. On the spring clock change a local time that does not exist (02:30) moves forward by an hour; on the
autumn change a local time that happens twice takes the first. A 09:00 slot stays at 09:00 local on both sides of
a change.

**Reserving** (`reserveSlot`):
- The start must be exactly a slot start of the calendar (on the grid, on an open day, not closed), not within the
  notice and not past the horizon; otherwise it is refused with CONFLICT ("This time cannot be booked"). A start
  that is not a time at all is a VALIDATION error.
- If the slot is full: CONFLICT ("This time is fully booked"). The visitor picks another time.
- The calendar row is locked for the duration of the check and insert, so concurrent requests for the last place
  cannot both succeed.
- The calendar must belong to the plugin reserving (`source`); another plugin gets VALIDATION.
- A booking is confirmed at once, so there are no temporary holds: a time taken while someone else fills in the form
  is refused when they send it ("That time was just booked. Please choose another."), and nothing expires.
- With `bufferMinutes`, a booking also blocks the slots that start or end within its buffer, in the free slots and
  when reserving.
- It runs in `ctx.db`'s transaction when that is one: a plugin reserves the slot and stores its record together,
  so a failure leaves neither.

**Cancelling** (`cancelBooking(ctx, id, source)`): marks the booking `canceled`, which frees its place. Cancelling
twice is fine; an unknown booking, or one of another plugin, is NOT_FOUND. Also in the caller's transaction. Canceled bookings are kept.

**What the service stores, and what plugins keep:** the calendar only holds time: start, end, the plugin's name
(`source`) and the plugin's own id for the record (`reference`). Who booked and why (name, email, note) lives in the
plugin's own tables; the appointments plugin keeps it in `appointments_bookings`, linked through `booking_id`.

**Audit:** changing a calendar's settings records a `scheduling.hours.update` entry on target type `calendar` ("Changed the
opening hours of …"); see [Audit](audit.md). Reserving and cancelling are not audited by the service; the plugin
records its own entries (the appointments plugin: `appointments.book`, `appointments.manage`).

**Across languages:** calendars are not translated. Times are shown in the site's time zone and formatted in the
reader's language by the plugin.

## For developers

- Code: `shade/features/scheduling/`
  - `shared/scheduling.ts`: `CalendarSettings`, `OpeningPeriod`, `Calendar`, `Slot`, `SlotQuery`, `CalendarBooking`.
  - `server/scheduling.ts`: the service. Exported to apps and plugins through `shade/exports/core.ts`.
  - `server/time.ts`: `localParts`, `zonedInstant`, `weekdayOf`, `addDays`, `minutesOf`, `timeOf`. The analytics
    feature reuses `addDays` and `localParts`.
  - `server/scheduling.sql.ts`: the tables. Migration `shade/platform/db/migrations/0014_scheduling.sql`.
  - `admin/components/CalendarEditor.vue`: auto-imported into the admin by `apps/admin/modules/shade-features.ts`;
    texts under `scheduling.*` in `admin/locales`.
- Service functions (all take a `ServiceContext` first):

| Function | Does |
|---|---|
| `ensureCalendar(ctx, source, key, name)` | The plugin's calendar by `source` + `key`; created closed (default settings) the first time. Safe when two calls race. |
| `getCalendar(ctx, id)` | One calendar; NOT_FOUND. |
| `updateCalendar(ctx, id, settings, now?)` | Replaces the settings in a transaction, audited; drops closed days that have passed. VALIDATION, NOT_FOUND. |
| `availableSlots(ctx, calendarId, { from, to }, now?)` | Free slots with `left`. |
| `reserveSlot(ctx, { calendarId, start, source, reference }, now?)` | Takes one place; CONFLICT when not bookable, VALIDATION for another plugin's calendar. |
| `cancelBooking(ctx, bookingId, source)` | Frees a place; NOT_FOUND (also for another plugin's booking). |
| `listCalendarBookings(ctx, calendarId, { from?, includeCanceled? })` | Bookings from an instant (default now), earliest first, at most 500. For plugins that keep no list of their own (the appointments plugin keeps its own). |

`getCalendar` and `listCalendarBookings` are there for plugins; the appointments plugin needs neither.

- Tables:
  - `calendars`: `id`, `source`, `key`, `name`, `settings` (jsonb), `created_at`, `updated_at`; unique on
    (`source`, `key`).
  - `calendar_bookings`: `id`, `calendar_id` (deleted with its calendar), `starts_at`, `ends_at`, `source`,
    `reference`, `status` (`confirmed` or `canceled`), `created_at`; indexed on (`calendar_id`, `starts_at`).
- API routes: none of its own. The appointments plugin (`shade/plugins/appointments/server/routes.ts`) exposes
  `GET /api/visitor/appointments/slots` (public, 120 per 10 minutes per IP), `POST /api/visitor/appointments/book`
  (public, 5 per 10 minutes per IP), and `GET`/`PUT /api/plugins/appointments/opening-hours`.
- Using it from a plugin: call `ensureCalendar` with your plugin name as `source`, check your own permissions, then
  in one transaction call `reserveSlot` (with a context whose `db` is the transaction, and your record's id as
  `reference`) and store your record with the returned booking id. Cancel the same way: update your record and call
  `cancelBooking` in one transaction. The appointments plugin
  (`shade/plugins/appointments/server/service.ts`) is the example. See [Plugins](../plugins.md).
- No hooks or events are emitted.

## Tests

- `shade/features/scheduling/server/scheduling.test.ts` (Postgres integration): a calendar is created once and is
  closed until it gets hours; impossible hours are refused; slots follow the week minus closed days, notice and
  horizon, across the October clock change; places are reserved until a slot is full and freed when canceled; five
  concurrent requests for the last place give exactly one booking; closed, off-grid, too-soon and too-far times are
  refused with CONFLICT; hours follow the site's time zone; overlapping periods are refused, stored overlaps give
  each time once, past closed days are dropped; another plugin's calendar or booking is refused; a reservation in a
  plugin's failed transaction is gone.
- `shade/features/scheduling/server/time.test.ts` (unit): Amsterdam times in summer and winter, both clock changes,
  weekdays and adding days across months.
- `shade/plugins/appointments/server/service.test.ts`: booking takes the time (a second booking of a full slot is
  CONFLICT), cancelling frees it.
- `e2e/tests/plugins-appointments.spec.ts` (Playwright): opens every day in the **Opening hours** editor, sets the
  notice to 0, saves, books through the public route and cancels the booking in the admin; overlapping periods are
  refused. `e2e/tests/theme.spec.ts`: setting the site's time zone.
- `e2e/site-tests/site.spec.ts`: a visitor books a free time with the booking block on the site (calendar seeded in
  `e2e/site-server.ts`).

## Open points

None known.
