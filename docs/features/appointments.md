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
- See the appointments from today on, grouped per day: time, name, email (a `mailto:` link), phone and note; with
  *Show canceled appointments* the canceled ones too, marked *Canceled*.
- See at a glance how many appointments there are today and tomorrow: the count on the sidebar's **Appointments**
  entry (decision 1).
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

- **Upcoming**: the confirmed appointments from the start of today (in the site's time zone), earliest first, grouped
  under a day heading ("Monday 19 October"). A switch **Show canceled appointments** adds the canceled ones, with a
  *Canceled* badge and no cancel button. Days and times are shown in the site's time zone and the admin's language. Each row has the time range, name,
  email, phone and note, and a **Cancel** button. Cancel opens a confirmation: "Cancel the appointment of {name}?",
  "{when}. They get an email that it is canceled, and the time is free again.", button **Cancel appointment**.
  Success shows "Appointment canceled"; a failure "Could not cancel the appointment" with the server's message.
  With nothing booked: "No appointments from today on."
- **Opening hours**: the line "Visitors can book the times in these hours. Changing them leaves existing
  appointments as they are." and the scheduling service's `CalendarEditor` (described in
  [Scheduling](scheduling.md#in-the-admin)). **Save opening hours** shows "Opening hours saved" or "Could not save
  the opening hours".

The sidebar entry shows a count: the confirmed appointments today and tomorrow, still to come
(`GET /api/plugins/appointments/appointments/soon-count`, decision 1). There is no dashboard widget. The screen texts are in English and Dutch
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
1. The page is static; the free times load in the browser from `GET /api/visitor/appointments/slots?offset=…&days=…`
   (days counted from the business's today, in the site's time zone, not the visitor's clock)
   (the API address comes from the page's `shade-visitor-api` meta tag), so they are always current without a
   rebuild. While loading: "Loading free times…".
2. The times appear as radio buttons grouped per day (no calendar widget, so it works with keyboard and screen
   reader), in the site's time zone and the page's language. **Earlier** / **Later** page by the number of days
   shown; **Earlier** is hidden on the first page, **Later** once the last bookable day (`daysAhead`) is shown. With no free times: "There are no free times coming up."
3. The form asks **Name** and **Email** (required), **Phone (optional)** and **Note (optional)**, plus the consent
   checkbox when a label is set (required in the browser). With the plugin's **Require consent** setting on, the
   checkbox always shows (the block's text, or "I agree to my details being used for this appointment." / "Ik ga
   akkoord met het gebruik van mijn gegevens voor deze afspraak.") and the server refuses a booking without it
   (VALIDATION on `consent`), like a form's consent setting (decision 9) and the shop's terms (decision 11).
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
| Booked | the recipients: "New appointment: {name}, {when}" with email, phone and note | each recipient's own admin language (a user with that address), else the site's default | the visitor |
| Canceled (by the business or the visitor) | the visitor: "Your appointment at {site} is canceled" | as above | the first recipient, if any |
| Canceled by the visitor | the recipients: "{name} canceled their appointment of {when}. The time is free again." | each recipient's own admin language | the visitor |

Date and time are written in the site's time zone ("maandag 19 oktober 2026, 09:00–09:30" /
"Monday, 19 October 2026, 09:00–09:30"). Line breaks are removed from values that end up in headers. An email
failure is logged and never shown to the visitor; the booking stands. The business gets no email when it cancels.

**Recipients**: split on commas, semicolons, spaces and new lines (the help text says so); invalid addresses are
skipped.

**Cancelling by the visitor** (`cancelOwnAppointment`): the confirmation email holds a link, "Can't make it? Cancel
your appointment here:" (`<visitor URL>/api/visitor/appointments/cancel?id=…&token=…`). Its token is a keyed hash of
the appointment id (the vault's key, so nothing extra is stored), compared in constant time. The link opens a plain
page in the language they booked in that shows the appointment and a **Cancel appointment** button; posting it
cancels the appointment and frees the time in one transaction (audited as `appointments.cancel-own`, "A visitor
canceled their appointment", without the name), emails the visitor and the business, and says so. A wrong link
answers 404 ("This link does not work…"); a canceled or started appointment says it can't be canceled. Rate-limited
(30 views, 10 cancels per 10 minutes per IP).

**Rescheduling** is cancelling (with the link, or by the business) and booking another time.

**Cancelling** (`cancelAppointment`): sets the status to `canceled` with `canceled_at`, audits `appointments.manage`
("Canceled an appointment", without the visitor's name) and frees the calendar slot in one transaction, then emails
the visitor. Cancelling an already
canceled appointment returns it unchanged without an email. An unknown id is NOT_FOUND. Past appointments can be
cancelled too (through the API).

**The list** (`listAppointments`): appointments starting from the start of today (in the site's time zone), earliest
first, at most 500; confirmed only, unless `?all=true` (canceled too: the screen's *Show canceled appointments*).

**Booking** stores the slot and the appointment in one transaction: a failure leaves neither.

**Personal data**: `appointments_bookings` holds name, email, phone, note, the booking language and a keyed hash
(HMAC-SHA256 via the vault) of the visitor's IP, never the IP itself; without a vault the hash is empty. Rows are
deleted automatically a year after the appointment ended (admins can change it; see
[Data retention](retention.md)), canceled ones included. The consent checkbox's text is sent when
ticked and kept with the appointment with the time, shown under it in the admin.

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
  appointment in the next 24 hours is CONFLICT (only when such a slot exists at test time); the badge counts today
  and tomorrow, the list starts at the start of today in the site's time zone, and paging counts from the
  business's today; with *Require consent* on, a booking without consent is refused.
- `e2e/tests/plugins-appointments.spec.ts` (Playwright): switches the plugin on, opens every day in **Opening hours**
  and saves (with the site's time zone shown), books through the public route, cancels the booking on **Upcoming**
  and finds it again with *Show canceled appointments*; the sidebar count; overlapping periods refused.
- `e2e/site-tests/site.spec.ts` ("a visitor books an appointment at a free time"): on the seeded `/afspraak` page
  (`e2e/site-server.ts`), picks the first free time, fills in name and email, books, sees the success message and
  the time disappear, and finds the appointment through the admin API.
- `e2e/tests/zz-a11y.spec.ts` includes `/plugins/appointments/appointments` in the accessibility check.

## Open points

None known.
