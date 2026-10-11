# Appointments (plugin)

Appointments lets visitors book a free time on the website, for example a haircut or an intake meeting. The
business sets its opening hours in the admin, sees the booked appointments there and can cancel them. Visitors get a
confirmation email, and the business can get a notification for every new booking. It is a switchable plugin
([Plugins](plugins.md)) and the first one built on the [scheduling](scheduling.md) service, which works out the free
times and prevents double bookings ([decision 0012](../decisions/0012-foundation-services.md)).

## What users can do

**Admins**
- Switch the plugin on and off on the Plugins page. It can only be switched on once [email](email.md) is set up.
- Set **Send new appointments to**: email addresses that get a notification for each new booking. Empty means only
  the visitor gets an email.

**Admins and editors**
- See upcoming appointments, grouped per day: time, name, email (a `mailto:` link), phone and note.
- Cancel an appointment. The visitor gets an email, and the time becomes free again.
- Set the opening hours: periods per weekday, slot length, bookings per slot, notice, horizon and closed days
  (see [Scheduling](scheduling.md) for the rules).
- Place the **Appointment booking** block on a page and set its texts.

**Visitors**
- See the free times for the coming 1, 2 or 4 weeks, page to later and earlier weeks, pick a time and book it with
  name and email (phone and note optional).
- Get a confirmation email in the language they booked in (Dutch or English).
- Visitors cannot cancel or change a booking themselves; the confirmation email tells them to reply to it.

## Who may do it

| Action | Permission | Roles |
|---|---|---|
| See appointments and the opening hours | `appointments.read` | admin, editor |
| Cancel an appointment, change the opening hours | `appointments.manage` | admin, editor |
| Switch the plugin on/off, edit its settings (recipients) | `plugins.manage` | admin |
| See free times, book | none (public routes, rate-limited) | visitors |

- The grants come from the manifest (`permissions.grants.editor` in `shade/plugins/appointments/plugin.ts`); admins
  get every registered plugin permission automatically. The `ai` role has none: it cannot read appointments (which
  hold personal data) and the plugin registers no AI/MCP tools.
- While the plugin is off, its permissions are refused for everyone.
- Without `appointments.manage`, the **Cancel** buttons are hidden and the opening-hours editor is read-only.

## In the admin

**Plugins page** ([Plugins](plugins.md)): the plugin is listed as **Appointments**, "Visitors book a free time on
your site; you keep the opening hours and see the bookings here." Its one setting is **Send new appointments to**
(help: "Email addresses, separated by commas. Empty: only the visitor gets an email."), a text area of at most 1000
characters. The setting is optional, so the only setup needed is email.

**Appointments** in the sidebar (calendar-check icon, `/plugins/appointments/appointments`), shown with
`appointments.read`. Two tabs:

- **Upcoming**: the confirmed appointments, earliest first, grouped under a day heading ("Monday 19 October").
  Days and times are shown in the calendar's time zone and the admin's language. Each row has the time range, name,
  email, phone and note, and a **Cancel** button. Cancel opens a confirmation: "Cancel the appointment of {name}?",
  "{when}. They get an email that it is canceled, and the time is free again.", button **Cancel appointment**.
  Success shows "Appointment canceled"; a failure "Could not cancel the appointment" with the server's message.
  With nothing booked: "No upcoming appointments." Canceled appointments are not shown.
- **Opening hours**: the line "Visitors can book the times in these hours. Changing them leaves existing
  appointments as they are." and the scheduling service's `CalendarEditor` (described in
  [Scheduling](scheduling.md#in-the-admin)). **Save opening hours** shows "Opening hours saved" or "Could not save
  the opening hours".

There is no count badge on the sidebar entry and no dashboard widget. The screen texts are in English and Dutch
(`admin/locales/{en,nl}.json`).

**Switching off** goes through the guided turn-off of the Plugins page ([Plugins](plugins.md)). The plugin's guard:
- a confirmed appointment starting in the next 24 hours **blocks** the switch-off: "{n} appointment(s) in the next
  24 hours. Cancel them or wait until they have passed.";
- confirmed appointments later in the coming year give a **warning**: "{n} upcoming appointment(s) are kept, but
  visitors can no longer book."
- Because the plugin holds data once anything was booked, the admin must type `appointments` to confirm.

## On the website

**Appointment booking** block (`appointments.booking`, category form). Editor fields:

| Field | Rules | Default |
|---|---|---|
| Headline | max 120 | "Book an appointment" |
| Intro | max 400 | empty |
| Days shown | 1 week, 2 weeks or 4 weeks | 2 weeks |
| Button label | required, max 40 | "Book" |
| Message after booking | required, max 300 | "Thank you! Your appointment is booked; a confirmation is on its way by email." |
| Consent checkbox label | max 300; empty = no checkbox | empty |

Variants: **Stacked** (default) and **Card** (the form in a bordered surface). Styled with theme CSS variables only
([Theme](theme.md)).

How it works for a visitor (`shade/plugins/appointments/site/Booking.astro`):
1. The page is static; the free times load in the browser from `GET /api/visitor/appointments/slots?from=…&to=…`
   (the API address comes from the page's `shade-visitor-api` meta tag), so they are always current without a
   rebuild. While loading: "Loading free times…".
2. The times appear as radio buttons grouped per day (no calendar widget, so it works with keyboard and screen
   reader), in the calendar's time zone and the page's language. **Earlier** / **Later** page by the number of days
   shown; **Earlier** is hidden on the first page. With no free times: "There are no free times coming up."
3. The form asks **Name** and **Email** (required), **Phone (optional)** and **Note (optional)**, plus the consent
   checkbox when a label is set (required in the browser).
4. Submitting without a time shows "Choose a time first." The booking is posted as JSON to
   `POST /api/visitor/appointments/book`, with the page's language, a hidden honeypot field and the time the form
   was open.
5. Results, shown in a live status region: success shows the block's **Message after booking**, clears the form and
   reloads the times; 409 "That time was just booked. Please choose another." (and reloads the times); 429 "You
   just booked a few times. Please try again in a few minutes."; other errors "The booking did not go through.
   Check the fields and try again."; network failure "The booking did not go through. Please try again later."

The block's own words exist in Dutch and English; other page languages get English
([decision 0019](../decisions/0019-dutch-and-european-market.md)). The editor-entered texts (headline, button, message)
are whatever the page holds in that language ([Languages](languages.md)).

While the plugin is off, the block is hidden on the site and both visitor routes answer 404. Switching the plugin on
or off requests a site rebuild.

## Rules and limits

**Booking input** (`BookInput` in `shared/schema.ts`): `start` an ISO date-time with offset; name 1–120 characters;
a valid email up to 254; phone up to 40; note up to 1000; locale up to 10. Invalid input is a VALIDATION error.

**Spam measures** (see [Protection](protection.md)):
- Honeypot: a filled-in `website` field, or a form submitted less than 3 seconds after the page loaded, gets a
  normal success answer but nothing is stored and no email goes out.
- Rate limits per IP: slots 120 per 10 minutes, booking 5 per 10 minutes.
- Only a real free slot can be taken: the scheduling service refuses off-grid, closed, too-soon, too-far and full
  times with CONFLICT ([Scheduling](scheduling.md#rules-and-limits)).

**Booking flow** (`book` in `server/service.ts`): reserve the slot in the calendar, then store the appointment and
an audit entry `appointments.book` ("Received an appointment booking", no visitor details) in one transaction. If
storing fails, the slot is cancelled again. A booking is confirmed at once; there is no approval step or hold.

**The calendar**: the plugin has one calendar (`ensureCalendar(ctx, 'appointments', 'default', 'Appointments')`),
created closed the first time it is needed. Until opening hours are saved, visitors see no free times. Changing the
hours leaves existing appointments in place.

**Emails** (plain text, through the [email](email.md) service, kind `appointments`):

| When | To | Language | Reply-to |
|---|---|---|---|
| Booked | the visitor: "Your appointment at {site}" with the date and time | the language they booked in, else the site's default; Dutch for `nl*`, English otherwise | the first recipient, if any |
| Booked | the recipients: "New appointment: {name}, {when}" with email, phone and note | English | the visitor |
| Canceled by the business | the visitor: "Your appointment at {site} is canceled" | as above | the first recipient, if any |

Date and time are written in the calendar's time zone ("maandag 19 oktober 2026, 09:00–09:30" /
"Monday, 19 October 2026, 09:00–09:30"). Line breaks are removed from values that end up in headers. An email
failure is logged and never shown to the visitor; the booking stands. The business gets no email when it cancels.

**Recipients**: split on commas, semicolons and whitespace; invalid addresses are silently skipped.

**Cancelling** (`cancelAppointment`): sets the status to `canceled` with `canceled_at`, audits `appointments.manage`
("Canceled the appointment of {name}"), frees the calendar slot, then emails the visitor. Cancelling an already
canceled appointment returns it unchanged without an email. An unknown id is NOT_FOUND. Past appointments can be
cancelled too (through the API).

**The list** (`listAppointments`): appointments starting from 24 hours before now, earliest first, at most 500;
confirmed only, unless `?all=true` (canceled too; the admin screen does not use it).

**Personal data**: `appointments_bookings` holds name, email, phone, note, the booking language and a keyed hash
(HMAC-SHA256 via the vault) of the visitor's IP, never the IP itself; without a vault the hash is empty. Rows are
never deleted automatically: past and canceled appointments stay until the plugin is uninstalled (which backs the
rows up first, see [Plugins](plugins.md)). The consent checkbox is checked in the browser only; its value is not
sent or stored.

## For developers

- Code: `shade/plugins/appointments/`
  - `plugin.ts`: manifest (`services: ['email']`, setting `recipients`, table, routes, admin page and sidebar,
    permissions, block, guards). Scheduling is a core service and is not declared in `services` (that list only
    knows `email` and `payments`).
  - `shared/schema.ts`: `APPOINTMENTS_ACTIONS`, `Appointment`, `BookInput`, `SlotsQuery`, `ListAppointmentsQuery`.
  - `shared/block.ts`: `bookingBlock`. `site/Booking.astro` and `site/index.ts`: the site component.
  - `server/service.ts`: `listSlots`, `book`, `listAppointments`, `cancelAppointment`, `getOpeningHours`,
    `updateOpeningHours`, `upcomingCount`, `calendarOf`, `recipientsOf`.
  - `server/notify.ts`: `notifyBooked`, `notifyCanceled`, `whenText`.
  - `server/appointments.sql.ts`, `migrations/0000_colossal_unus.sql`: the table.
  - `admin/AppointmentsPage.vue`, `admin/locales/{en,nl}.json`.
- API routes (`server/routes.ts`; admin routes use the session or a token, plugin off = 404):

| Method and path | Auth | Service |
|---|---|---|
| `GET /api/visitor/appointments/slots?from&to` | public, 120 / 10 min / IP | `listSlots` → `{ timeZone, slots }` |
| `POST /api/visitor/appointments/book` | public, 5 / 10 min / IP | `book` → `{ ok: true }` |
| `GET /api/plugins/appointments/appointments?all` | `appointments.read` | `listAppointments` |
| `POST /api/plugins/appointments/appointments/:id/cancel` | `appointments.manage` | `cancelAppointment` |
| `GET /api/plugins/appointments/opening-hours` | `appointments.read` | `getOpeningHours` |
| `PUT /api/plugins/appointments/opening-hours` | `appointments.manage` | `updateOpeningHours` (validated by `updateCalendar`) |

- Table `appointments_bookings`: `id`, `booking_id` (the `calendar_bookings` row holding the time), `starts_at`,
  `ends_at`, `name`, `email`, `phone`, `note`, `locale`, `status` (`confirmed`/`canceled`), `ip_hash`,
  `created_at`, `canceled_at`; index on `starts_at`. The time itself lives in the scheduling tables
  (`calendars`, `calendar_bookings`).
- Audit actions: `appointments.book`, `appointments.manage`; opening-hour changes are audited by scheduling
  (`settings.update`, target `calendar`). See [Audit](audit.md).
- No hooks or events are emitted.

## Tests

- `shade/plugins/appointments/plugin.test.ts` (unit): the manifest passes the loader checks.
- `shade/plugins/appointments/server/service.test.ts`: `whenText` in Dutch and English (unit); Postgres integration:
  a booking is stored with a hashed IP, emails the visitor (Dutch subject, reply-to the business) and the business
  (reply-to the visitor) and takes the time, a second booking of it is CONFLICT; honeypot and too-fast bookings
  store and send nothing; editors list and cancel (the visitor gets the English cancellation, the time is free
  again), `ai` is FORBIDDEN; editors read the opening hours, `ai` cannot change them; switching off with an
  appointment in the next 24 hours is CONFLICT (only when such a slot exists at test time).
- `e2e/tests/plugins-appointments.spec.ts` (Playwright): switches the plugin on, opens every day in **Opening hours**
  and saves, books through the public route, then cancels the booking on **Upcoming**.
- `e2e/site-tests/site.spec.ts` ("a visitor books an appointment at a free time"): on the seeded `/afspraak` page
  (`e2e/site-server.ts`), picks the first free time, fills in name and email, books, sees the success message and
  the time disappear, and finds the appointment through the admin API.
- `e2e/tests/zz-a11y.spec.ts` includes `/plugins/appointments/appointments` in the accessibility check.

## Open points

- **No retention or erasure**: appointments (name, email, phone, note, IP hash) are kept forever, also once past or
  canceled; there is no clean-up job and no way to delete one appointment. The cancel audit summary keeps the
  visitor's name. Worth a GDPR decision (see also [Audit](audit.md)).
- **Visitors cannot cancel or reschedule** themselves; they reply to the email and the business cancels.
- **Consent is not recorded**: the consent checkbox is enforced in the browser only and not sent to the server.
- **Uninstall leaves the calendar**: uninstalling empties `appointments_bookings` but not `calendar_bookings`, whose
  rows stay `confirmed`. If the plugin is installed again, those times stay taken with no appointment to cancel.
- **No sidebar badge** for upcoming or new appointments (the plugin system supports one); `upcomingCount` is only
  used by the turn-off guard.
- **Canceled appointments are invisible in the admin**; the API's `?all=true` is not used by the screen.
- **"Upcoming" includes the last 24 hours**: the list starts 24 hours before now (the code comment says "from today
  on"), so appointments that already happened today or yesterday evening still show.
- **Recipients help text** says "separated by commas", but semicolons, spaces and line breaks also work; invalid
  addresses are dropped without a message.
- **Business emails are English only**, whatever the site's language (same as the other plugins, see
  [Email](email.md)).
- **Paging uses the visitor's local dates**, not the calendar's time zone, for the `from`/`to` range; **Later**
  stays visible past the booking horizon (showing "There are no free times coming up.").
- **Not atomic across tables**: slot and record are written in separate steps (see
  [Scheduling](scheduling.md#open-points)).
- The time zone of the calendar cannot be changed in the editor (`Europe/Amsterdam`, see
  [Scheduling](scheduling.md#open-points)).
