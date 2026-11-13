# 0010 — Capabilities SHADE gives plugins

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the old records 0006, old 0012 (its
decision, update and the implementation notes of the services that stay in core), old 0020 (email), old 0025 (one form
feature), the service parts of old 0026, old 0034, old 0047 and old 0055 (point 7 and payment handlers), and adds the
services Dimitri chose on 20 October 2026.

*Amended* in place on 21 October 2026, settled with Dimitri: point 13 (the bridge's `kv.*`), point 16 (where the
scheduler, the process supervisor and the queue consumer live, and their names), point 17 (cron through `croner`),
point 19 (the queue consumer), point 23 (health measured by SHADE), with their rejected alternatives, threat rows and
consequences.

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2, 3 and 4 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 21 October 2026: the consequence on the manifest's `services` key, which went with the capabilities pull
request.

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): point 14's
schedules run on the worker container role through the kernel's `Scheduler` (point 16), one run per due time across
workers on a Redis lease, with no fallback to the admin container role; cron (point 17) is still to be built.

*Amended* on 22 October 2026 (the cron schedules pull request, plugin platform design §7.1 item 7): point 17's cron
schedules are built, with `croner` 10.0.1 in `shade/package.json`; point 14 names them; the threat model's row on the
nights the clocks change names its tests, and a row on misread expressions joins it; the consequence on `croner` says
it is a dependency now, and one on frequent schedules the night the clocks go back joins it.

*Amended* on 22 October 2026 (the kv pull request, plugin platform design §7.1 item 8): point 18's kv is built for
both kinds of plugin, and point 13 says untrusted plugins' kv is the same service; the threat model's row on reaching
another plugin's kv covers both kinds and names its tests, and rows on kv's quotas and on a user's keys join it.

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the paths and the cited test titles follow the code's new names.

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`), the payment webhook and the forms intake among them. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 23 October 2026 (the http cache headers and SVG policy pull request, plugin platform design §7.1 item 9): point 22 is built, for trusted and untrusted plugins alike, with what it sets on every plugin answer (the SVG policy, `nosniff`, the plugin's own cache headers dropped) and an untrusted plugin's SVG answers; two rows of the *Threat model*.

*Amended* on 23 October 2026 (the supervisor and process capability pull request, plugin platform design §7.1 item 10): point 16's processes are built: the manifest part `processes` (`{ name, run(ctx, signal) }`,
its parameters in the `process` capability), the kernel's `ProcessSupervisor` with its numbers, worker threads with a
heap limit and a heartbeat, a lease per singleton process, the status in `plugin_process_status` with an admin's
Restart, and crashes in the error log. The *Threat model*'s rows on processes name their tests, and rows on a process
acting with more than its plugin's grants and an untrusted plugin running one join them; a consequence on the memory a
process thread needs joins the *Consequences*, with Dimitri's decision of the same day: `memoryMb` is at least 64 and
64 by default.

*Amended* on 23 October 2026 (the `pluginFetch` pull request, plugin platform design §7.1 item 12): trusted plugins
call out through `pluginFetch` ([0008](0008-one-capabilities-declaration.md) point 3), under the same rules as the
sandbox's egress, which gained the address check and SHADE-followed redirects; the threat model's row on an untrusted
plugin reaching hosts it was not given names the egress's tests, and a row on a trusted plugin's calls joins it.

*Amended* on 23 October 2026 (the plugin health pull request, plugin platform design §7.1 item 14): point 23 is built.
SHADE measures each plugin from its processes on the current workers, how its schedules' last runs ended (the
scheduler keeps the last run of each in Redis for eight days) and the errors SHADE recorded for it in this hour and the
hour before (10 or more is unhealthy; what browsers report is left out). Dead letters and failed outgoing webhooks join
with the queue and outgoing webhooks. The manifest part `health` is the plugin's own check, called every 5 minutes on
the worker as the plugin's own actor with a 10-second limit; an untrusted plugin says `health: true` in its sandbox
package and answers `GET /__shade/health`. A plugin unhealthy for 10 minutes raises the `plugin-health` alert of
[0019](0019-errors-alerts-and-security-testing.md), once per stretch; the plugin's own note is never quoted in it. The
threat model's row on a plugin failing while it says it is healthy names its tests.

*Amended* on 31 October 2026 (the queue pull request, plugin platform design §7.1 item 15; Dimitri chose its first
users and how it shows, 31 October 2026): point 19's queue is built for core's own work, with form deliveries (point 10)
as its first user. A part defines a queue (`defineQueue` in `features/queue`); a job is written in the transaction of
the change that asks for it (`queue_outbox`), the worker's relay sends it to the queue (Redis) under its outbox id when
the commit announces it on the `queue` channel and every 5 seconds, and again after an hour when Redis lost it; the
kernel's `QueueConsumer` runs it with retries (`backoffMs × 2^(attempt − 1)`), and a job done leaves the outbox. A job
that runs out of tries shows where it belongs, not in a dead-letter list of its own: a form delivery as failed on the
Form submissions screen, where Send again stays, and counted on its plugin's health card. A form delivery has five
tries, about 1, 2, 4 and 8 minutes apart; only the last failure goes to the error log. Plugins get queues of their own
(`enqueue`, a `queues` part, the `queue` capability) with the first plugin that needs one. Two threat-model rows.

*Amended* on 31 October 2026 (the outgoing webhooks pull request, plugin platform design §7.1 item 15; Dimitri chose
how they are signed, where they are set up and the shop's events, 31 October 2026): point 20 is built, with the shop's
order events as its first user. Each message is signed with the Standard Webhooks spec (`webhook-id`,
`webhook-timestamp`, `webhook-signature`: HMAC-SHA256 with a secret per address, `whsec_…`, sealed with the vault and
shown once). Admins set up where events go on one Webhooks screen (`plugins.manage`: an address, its events from every
plugin that is on, and its delivery log with Send again); a plugin's `webhooks` capability lists the events it sends
(no hosts: the addresses are the admins'), and `sendWebhookEvent` sends one in the transaction of the change it is
about, as a job of core's queue (point 19). Six tries, about 1, 2, 4, 8 and 16 minutes apart, through `postWebhook`
(https, public addresses only, no redirects); the delivery log keeps 30 days by default (retention
`webhook-deliveries`), found and erased with a person it names; a plugin's failed events count on its health card.
The shop sends `order.created`, `order.paid`, `order.cancelled` (also a payment that failed or expired) and
`order.refunded`, optional. Two threat-model rows name their tests.

*Amended* on 31 October 2026 (the live updates pull request, plugin platform design §7.1 item 15; Dimitri chose what an
update carries, what a page does when its connection drops and who gets them first, 31 October 2026): point 24 is
built, with the shop's Order status page as its first user. A public or user `GET` route that says what it answers
names its answer's topic (`live: request => 'order:<id>'`); a page that keeps the answer (a client island's repeating
call with `repeat.live`) asks the route's own address for `text/event-stream`, and the API runs the route as for any
call (its rate limit, auth and handler) before it opens the stream, so only whoever may read the answer listens. The
plugin calls `sendLiveUpdate(ctx, topic)` after its change committed; an update says only "ask again" (a `changed`
event), never what changed, so the route's own check decides what the page sees. Updates go between containers on the
messages port (`live:<plugin>:<topic>`, decision 0003). The browser reconnects by itself, and the page still asks every
30 seconds (`every`) in case it missed one; a stream ends after five minutes, is pinged every 25 seconds, and one
address keeps at most ten open per container. Visitors only for now (the site's islands); team members follow with
their own first user. The `live` capability is the routes with `live` (it no longer takes `streams`). Two threat-model
rows name their tests.

*Amended* on 31 October 2026 (the private files pull request, plugin platform design §7.1 item 15; Dimitri chose where
they are kept, how invoices are numbered and sent, credit invoices, and no PDF library, 31 October 2026): point 21 is
built, with the shop's invoices as its first user, and points 11 and 21 change where private files live: in Postgres
(`plugin_files`), not on the media drivers. The media drivers serve what they hold (the local `/uploads` folder serves
PDFs, and an S3 bucket behind media is publicly readable), so a private file there would be one guessed address away
from anyone; in Postgres it is never served, is saved in the transaction of the change it belongs to (an invoice
exactly when its order is paid), is in every backup, and needs no setting of its own. A file is at most 25 MB, and a
plugin's files together at most its `files` capability's `maxBytes` (now at most 10 GB), checked under a lock per
plugin; they are purged by the declared retention kind (by when they were written), found through the plugin's own
personal data part (a source named `files`), and backed up and deleted when the plugin is uninstalled. Large files
(video) would need the drivers back, with a private bucket, when a plugin needs them. Email takes attachments (at most
5 and 10 MB together, kept as base64 while a message waits to be tried again). The shop numbers its invoices in their
own unbroken series per year, given when an order is paid, attaches the PDF to the customer's email, makes a credit
invoice naming it for each refund, and lets the team download both from the order; the PDFs are made by a small writer
of the shop's own (standard Helvetica, no dependency). Two threat-model rows name their tests.

*Amended* on 31 October 2026 (the notify pull request, plugin platform design §7.1 item 15; Dimitri chose when a
reminder goes, that it can't be turned off apart from the booking, and what it says, 31 October 2026): point 25 is
built, with the appointments plugin's booking reminders as its first user. `notify(ctx, message, { key, at })` tells a
person something now, or keeps it in Postgres (`notifications`) under the plugin's own key to send at `at`; the same key
again moves it, `cancelNotification` calls it off, and the worker sends what is due every minute (`NOTIFY_SCHEDULE`), each
claimed first so two workers never send one twice, and only while the plugin is on with the capability (otherwise
`skipped`). Email is the only channel, through the email service; the `notify` capability covers it, so a plugin needs
no `email` capability for it. Planned messages are found and erased with the person they are for, purged after 30 days
once sent, called off or skipped (retention `notifications`), and deleted with the plugin. The appointments plugin plans
a reminder with each booking (in its transaction), its *Reminder (hours before)* setting deciding when (24 by default,
0 for none; none for an appointment sooner than that), with when, where and the cancel link, and calls it off with a
cancellation. Two threat-model rows name their tests.

*Amended* on 3 November 2026 (the refinement review): points 6 and 8. A plugin starts, reads, cancels and refunds only
its own payments, and keeps only its own calendars and bookings: the services take the plugin from the context SHADE
gave its code (another plugin's payment, calendar or booking is not found), instead of a `source` argument. Calendars
need the new `calendars` capability ([0008](0008-one-capabilities-declaration.md)), trusted plugins only.
Point 7 likewise: a plugin's email is labelled with the plugin from its context; it names no `source` of its own.

*Amended* on 4 November 2026 (the refinement review, plugins 11): point 5 says which capabilities untrusted plugins
may have per capability, and points 19 to 25 did not say it. As built: `queue`, `webhooks`, `files`, `live` and
`notify` are for trusted plugins only (their definitions' `allowedFor`); cache headers (point 22) are part of a
route's `http` line and hold for both; health (point 23) is no capability and covers both. Since
[0028](0028-more-capabilities-for-untrusted-plugins.md) (accepted and built 4 November 2026), `live` and `notify` are
for both: an untrusted plugin's public GET routes may be live and it sends updates through the bridge (`live.send`),
and it notifies the instance's admins only (`notify.admins`, `notify.cancel`).

*Amended* on 4 November 2026 by [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 (later work on one queue): point 19's jobs get a
time (`runAt`, waiting in Postgres until due) and a key (one waiting job per key), are kept finished for 7 days, and
trusted plugins get their own (`jobs`, `enqueueJob`, the `queue` capability); email's retries and point 25's planned
notifications are jobs, without pollers of their own.

*Amended* on 4 November 2026 by [0025](0025-events-between-plugins.md) (events between plugins): point 20's events
reach the trusted plugins that listen too (manifest part `on`, capability `events`), each through a job of the queue.

*Amended* on 5 November 2026 (the package updates): `croner` is pinned to 11.0.0 (point 17, the threat model), was
10.0.1. Croner 11 runs a time a clock change skips at the first valid time and runs an expression with more than one
hour or minute on both occurrences of a repeated time; SHADE's `nextRun` still runs every expression once on the
night the clocks go back and at the jump on the night they go forward, and its tests are unchanged.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 3; Dimitri, 7 November 2026: a core
port for trusted plugins to run an exported function in a worker thread with a budget, reusing the process threads'
machinery): point 26 is new, thread tasks. They replace core's own accessibility check in a worker thread
(`ThreadChecks`, `checkAccessibilityOnServer`), which the website plugin now runs as a thread task of its own
([0013](0013-website-editing-is-an-official-plugin.md), [0016](0016-accessibility-blocks-only-wcag-failures.md)). A
rejected alternative, four threat-model rows and a consequence join.

## Context
Plugins cover many kinds of client systems, and several need the same building blocks: a shop, bookings, event tickets
and donations all take payments; forms, orders and bookings all send email. Built per plugin, each would be solved
again, differently, and each copy would be a new place for a security mistake. So core offers them (old 0012 called
them services), and a plugin calls one small interface.

What changed with this rewrite:
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): each service is
  a **capability** with a **provider** in foundation (was "foundation service"); **capability settings** (was
  `service_settings`, now `provider_settings`, was `capability_settings`) and the **provider registry** (was the services registry,
  `features/services`, then the capability registry, now `features/providers`); the manifest's `services` key goes away; `schedule` and the manifest part `schedules` (was `jobs`; "job" now
  means only a queued job); `process` and `processes` (was "supervised service"); `kv` (was key-value storage), `live`
  (was live updates), `notify` (was notifications); **calendars** (was `scheduling`; `TimeSlot` was `Slot`); **user
  accounts** (was visitor accounts); **forms intake** (core) and the forms plugin (the builder); `SHADE_API_URL` (was
  `PUBLIC_URL`); team members (was editors). Where code still uses an old name it is renamed by the naming pull requests
  ([0004](0004-the-code-and-the-api.md) point 18).
- **Forms** (Dimitri, 21 October 2026): core keeps only the forms intake; the visual form builder moves to a forms
  plugin (points 9 and 10).
- Some of old 0012's services left core. Redirects belong to the website plugin
  ([0013](0013-website-editing-is-an-official-plugin.md)); analytics is the official plugin `analytics`
  ([0018](0018-privacy-and-the-european-market.md)); site search is Pagefind in a frontend's build
  ([0017](0017-frontends-and-the-rendering-core.md)). User accounts are in
  [0011](0011-visitors-routes-and-groups.md), consent in [0018](0018-privacy-and-the-european-market.md).
- SMTP is the default email driver (Dimitri, 20 October 2026); Brevo stays a second driver.
- Dimitri chose a set of capabilities that do not exist yet (direction 7): processes, cron schedules, kv for every
  plugin, a job queue with a dead-letter list, outgoing signed webhooks, cache headers, health per plugin, live updates,
  private file storage and notifications beyond email. This record says which are built and which are to be built.
- Redis is on every instance ([0002](0002-an-instance-anywhere-docker-runs.md),
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); several new providers use it for work in flight,
  never for records. Redis is reached through the kernel's ports; the providers are in foundation.
- The worker container role ([0002](0002-an-instance-anywhere-docker-runs.md)) is where background work runs. Schedules
  run there since 22 October 2026, with no fallback to the admin container role: nothing is live, and the deployment
  template always has a worker.

## Decision
### How every capability is made
1. **Capabilities are core, not plugins.** Each has a **provider** in foundation (`shade/features/<name>/`) with one
   small documented interface that plugins call, and swappable drivers behind it, like the storage drivers. Where it
   needs Redis it goes through the kernel's ports (leases, queue, messages, counters, cache); the Redis client is only
   in `apps/api` ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). Changing an interface means
   updating its users in the same change.
2. **Dormant until used.** A capability does nothing until a plugin that needs it is on, or the client uses it directly.
   Its settings screen is always there for admins. A plugin can only be switched on once the capabilities it needs are
   set up, and a capability cannot be switched off while a plugin that is on needs it (the **provider registry**,
   `features/providers`, was the capability registry).
3. **Built with its first user**, not ahead of time. The error log is the exception: core needs it itself
   ([0019](0019-errors-alerts-and-security-testing.md)).
4. **Capability settings in one place**, replacing "foundation services": settings are kept in one shared table
   (`provider_settings`); secrets (an SMTP password, an API key) are sealed with the vault. In tests and development,
   `ServiceContext` replaces a driver (`mail`, `payments`).
5. **A plugin declares each capability it uses**, with its parameters, in its `capabilities` declaration
   ([0008](0008-one-capabilities-declaration.md)), and the consent shows them. Needing email, payments or user accounts
   is a capability (`email`, `payments`, `users`); the manifest's `services` key goes away. Which capabilities untrusted
   plugins may have is said per capability below.

### Built
6. **Payments through a hosted checkout** (capability `payments`, `features/payments`). Card data never touches the
   instance, which keeps it out of PCI DSS scope beyond the simplest questionnaire; the provider is the one outside
   service a shop cannot avoid, and it is the client's own account.
   - Mollie first, behind `PaymentProvider`, over `fetch` (no SDK). The API key is sealed; test or live comes from the
     key.
   - `createCheckout(ctx, { source, reference, amountCents, description, redirectUrl, locale, idempotencyKey })` returns
     the hosted checkout's URL. The same idempotency key returns the same payment, also for two requests at the same
     moment.
   - The webhook (`POST /api/v1/user/payments/webhook`) only names a payment; SHADE fetches it again from the
     provider before anything changes. A paid amount or currency that differs counts as failed. The address given to the
     provider is built from `SHADE_API_URL` (`<SHADE_API_URL>/api/v1/user/payments/webhook`, the service context's
     `apiUrl`).
   - A checkout validates the cart and the stock, reserves the stock in a transaction, creates the payment and redirects
     to the provider (old 0006); how a shop does that is the commerce plugin's (see *Consequences*).
   - Tests point `MOLLIE_API_URL` (`apps/api/src/config.ts`, Mollie's own API by default) at a local fake Mollie, so a
     whole purchase is tested end to end.
   - A plugin's `payments.onStatus` runs for every status it has not handled yet (`handled_status`), as the plugin
     itself (`asPlugin`, [0008](0008-one-capabilities-declaration.md)), also for statuses that came in while it
     was off. Throwing answers 500, so the provider retries.
   - `refundPayment` refunds at most what is left, records refunds made at the same moment, and never refunds twice.
   - A Payments screen with the key and the payments taken (`settings.update`). The key stays while a plugin that takes
     payments is on.
   - Trusted plugins only.
7. **Email** (capability `email`, `features/email`).
   - `sendEmail(ctx, { to, subject, text, replyTo })`: plain text only. A plugin's email is labelled with the plugin
     from its context; core's own mail names its label (`{ source: 'forms' }`). It throws CONFLICT when email is not set
     up. A delivery failure waits in the log and is tried again, then given up; the test email fails at once.
   - **SMTP is the default driver** (nodemailer, always encrypted: TLS, or STARTTLS required), so a client uses any
     provider they already have (an EU host, Microsoft 365, Scaleway TEM). **Brevo** (EU, France) over `fetch` is a
     second driver. Another mail API is another driver, written when a client needs it.
   - `email_log` records every attempt without its body (it may be personal); an email with a sign-in or reset link is
     never kept, not even to try again. Its retention is in [0018](0018-privacy-and-the-european-market.md).
   - *Amended by [0043](0043-email-bounces-and-complaints.md) (11 November 2026):* `sendEmail` resolves to `{ sent, suppressed }`;
     an address blocked after a hard bounce, a complaint or an admin's block is skipped unless the mail has a link; an SMTP
     5xx is a hard bounce, not retried; Brevo's webhook, confirmed with Brevo's API, and an hourly check block bounced and
     complaining addresses.
   - An Email screen with a test email, in the admin's language, for admins (`settings.update`).
   - Email cannot be switched off while user accounts or a plugin need it.
   - Untrusted plugins: `email` reaches only the instance's admins, never other addresses
     ([0007](0007-trusted-and-untrusted-plugins.md)).
8. **Calendars and availability** (`features/calendars`, was `features/scheduling`; renamed on 24 October 2026, with
   the audit action `calendars.hours.update`, was `scheduling.hours.update`, migration 0021).
   - Calendars belong to a plugin (`ensureCalendar(ctx, key, name)`, with the `calendars` capability), created closed until they get hours:
     opening periods per weekday (no overlaps), slot length, places per slot, a buffer around each booking, closed days,
     minimum notice and how far ahead.
   - One time zone per site (the site setting `timeZone`, Europe/Amsterdam by default), used by every calendar: one
     instance is one business. A time zone stored in a calendar is ignored. Times are handled with `Intl` alone, no date
     library; clock changes are tested.
   - `availableSlots` gives the free time slots (`TimeSlot`, was `Slot`) between two local dates; `reserveSlot` locks
     the calendar row, so the last place is never taken twice; `cancelBooking` frees a place. A plugin reaches only its
     own calendars and bookings, in its transaction.
   - The calendar holds time only (`calendar_bookings`); who booked and why stays in the plugin. `CalendarEditor` is a
     component plugin pages show for opening hours.
   - Trusted plugins only.
9. **Forms: core keeps the intake, a forms plugin the builder** (`features/forms`; the contact form plugin was merged
   into it, old 0025; Dimitri, 21 October 2026).
   - **Core keeps only the forms intake**: receiving safely (rate limits, the honeypot, consent), storing submissions
     with privacy and retention, and delivering them to plugins (point 10), through the queue once it is built (today
     in the background, with the delivery rows).
   - **A forms plugin** (official, to be built) owns the visual form builder: steps, the order and layout of fields,
     fields side by side. It stores form definitions as data. Forms are rendered from that data by the shared rendering
     packages ([0017](0017-frontends-and-the-rendering-core.md)), so any frontend (the website plugin, a Next.js site …)
     draws them the same way. The website plugin only places a form on a page
     ([0013](0013-website-editing-is-an-official-plugin.md)).
   - Today the builder is still core's: forms are a built-in collection (`forms`): a name, fields (label, type,
     required, choices, help), a button, a message after sending, the consent it asks for, and where submissions are
     emailed (left out of the content API). It moves to the forms plugin; the rules below about receiving, storing and
     delivering submissions stay core's.
   - Visitors post to `POST /api/v1/user/forms/:id/submit`, rate-limited per IP. Only published forms and only their
     fields are accepted, each checked against its type; fields are keyed by position (`f0`, `f1`), because repeater
     rows get new ids with every version and the site and the service both read the published version. A honeypot and a
     fill-time check drop bots quietly. Only a keyed hash of the IP is kept.
   - A contact form is a form with name, email and message fields, placed with the Form block (old 0025). The Form block
     picks a form; the site resolves the forms a page uses at build, like data blocks (`RenderContext.forms`,
     `shade/features/rendering/shared/render.ts`). Placing a form on a page is the website plugin's.
   - Submissions keep labels with values (`form_submissions`), so they read right after a form changes, and the page
     they came from when it is a published page. They are emailed to the form's addresses in each recipient's language
     (reply-to: the first email field).
   - An inbox: new submissions marked and counted in the sidebar, read and unread, reply by email; read per form, CSV
     export (UTF-8 with BOM, values that would be spreadsheet formulas defused), delete on request. Reading submissions
     needs `collections.forms.read`, deleting them `collections.forms.delete` (the submissions' actions; they keep these
     names until the builder moves).
   - How forms render on a page is the node tree's ([0014](0014-pages-are-a-typed-node-tree.md)).
10. **Form submissions for plugins** (capability `forms`, was `formSubmissions`). A plugin with
    `forms: { onSubmission(ctx, submission) }` (the forms feature part of the manifest) can receive submissions; the
    consent words it "Can receive the submissions of forms you connect to it".
    - An admin connects specific forms to such a plugin on the Form submissions screen (`connectFormPlugin`,
      `disconnectFormPlugin`, audited as `forms.connect` and `forms.disconnect`; table `form_plugin_connections`). That
      is the consent per form. It needs `plugins.manage`, not `collections.forms.update`: connecting sends visitors'
      personal data to a plugin, which is for whoever decides which plugins run. Team members without it see which
      plugins receive a form, with no controls to change it.
    - Each connected plugin's delivery is a job of the queue (point 19, `forms.deliver`), written with the submission
      in its transaction; after the commit and the visitor's answer, the worker runs each plugin's handler as the
      plugin's own actor, with `PluginFormSubmission` (the form's id and name, each field's id, label and value, the
      page, the consent and when). A try has 10 seconds (`SUBMISSION_HANDLER_TIMEOUT_MS`); past it, it fails.
    - Each delivery is a row of `form_submission_deliveries`: `queued` (waiting for its first or next try), `sending`,
      then `delivered`, or `failed` once its five tries ran out (about 1, 2, 4 and 8 minutes apart; Dimitri,
      31 October 2026); a `sending` row a minute past the timeout was cut off, and the queue gives it again. A failing
      handler never loses the submission: the last try's error goes to the error log (source `hook`, scope
      `forms.onSubmission`), the plugin's health card counts it, and an admin can send it again (`resendFormSubmission`,
      audited as `forms.resend`). Only a failed delivery can be sent again, claimed with a conditional update (`failed`
      → `sending`), so two resends deliver it once, and a job given twice delivers once. A timed-out handler may still have finished, so a plugin treats a
      submission it already has (by its id) as done.
    - A plugin that is off receives nothing (its delivery fails) and can be sent the submission again once it is on.
      `resendFormSubmission` answers NOT_FOUND for a submission never sent to the plugin (one from before it was
      connected: connecting is no consent for those) and CONFLICT for one it received or that is being sent. A handler
      past its time is logged as "The plugin did not answer within 10 seconds".
    - Uninstalling a plugin forgets its connections and its failed deliveries, in the uninstall's transaction
      (`forgetFormPlugin`); the uninstall's audit entry counts them (`formConnections`, `failedDeliveries`). Reinstalled
      and switched on again, the plugin receives nothing until an admin connects it again. What a plugin keeps of a
      submission is personal data it must register.
    - The consent words are in English and Dutch, like every capability's.
    - Plugins never get the submissions' actions, `collections.forms.*` ([0008](0008-one-capabilities-declaration.md)).
      Untrusted plugins may not receive submissions.
11. **Media storage drivers.** Local volume or S3 behind `FilesDriver` (the `files` port, was `StorageDriver`)
    ([0005](0005-collections-fields-languages-and-media.md)). Private file storage per plugin (`files`, point 21) does
    not use them: what they hold is served (amended 31 October 2026).
12. **Retention and privacy as capabilities core keeps.** A plugin registers its kinds of personal data
    (`registerRetention`, the manifest's `retention`, keys prefixed with its name) and its personal data sources; core
    purges and exports them ([0018](0018-privacy-and-the-european-market.md)).
13. **`kv` for untrusted plugins.** Each untrusted plugin has its own kv store (`kv.get/set/delete/list/increment`,
    through the `shade` module's `kv`), in Postgres. The sandbox bridge's `storage.*` became `kv.*` in naming pull
    request 4 ([0004](0004-the-code-and-the-api.md) point 18). Since the kv pull request (22 October 2026) the bridge
    answers it with point 18's service, as the plugin itself, so untrusted plugins have the same quotas and rules as
    trusted ones, and their keys moved from `uploaded_plugin_data` into `plugin_kv` in one migration.
14. **Schedules** (capability `schedule`, manifest part `schedules`, was `jobs`). A plugin's `schedules` run on an interval
    (`{ name, intervalMs, run(ctx, signal) }`), due at the multiples of the interval, or by a cron expression
    (`{ name, cron, timeZone?, run }`, point 17), a due time skipped while the
    previous run goes on, as the plugin's own actor, each run one transaction. They run on the worker container role
    (and `all`) through the kernel's `Scheduler` (point 16): with several workers one takes each due time, and the run
    holds a Redis lease; a lost lease aborts `signal` and rolls the run back. Schedules of plugins that are off skip
    their due times; errors go to the error log and never crash the process. Trusted plugins only; untrusted plugins'
    schedules are decided in [0023](0023-schedules-for-untrusted-plugins.md), to be built with their first user. "Job"
    now means only a queued job (point 19).
15. **Cross-origin public routes** (capability `http`). A public route may say `crossOrigin: true`
    (`Cross-Origin-Resource-Policy: cross-origin`), so a script such as analytics' can be loaded from other sites.

### Decided direction, to be built
None of the following exists in code yet. Each comes with its first user, as point 3 says, and each is a capability with
parameters in [0008](0008-one-capabilities-declaration.md).

16. **Processes** (built, 23 October 2026; capability `process`, manifest part `processes`, was "supervised services";
    trusted plugins only): long-running work a plugin declares (a connection to a device, a queue consumer). They run on
    the worker container role, each in a worker thread (`node:worker_threads`), restarted with backoff, with a memory
    limit, a maximum number of restarts and a graceful stop. Processes never run outside the worker. A singleton process
    runs once per instance through a Redis lease. Each process's status is kept in a Postgres table and shown in the
    admin.
    - A process is `{ name, run(ctx, signal) }` in the manifest's `processes`, with its parameters under its name in
      the `process` capability: `mode` (`singleton` or `per-instance`), `memoryMb` (64–256, default 64; the minimum
      decided by Dimitri on 23 October 2026, see *Consequences*),
      `stopTimeoutMs` (1000–30000, default 10000), `maxRestarts` (1–50, default 10). The worker runs what the signed
      (or loaded) declaration says. An untrusted plugin can have no `processes`, and its `process` capability is
      refused when required and skipped when optional.
    - The supervisor's numbers: backoff from 1 s doubling to 5 min, plus 0–20 % jitter; `failed` after `maxRestarts`,
      until an admin's Restart, a switch on or an update; restarts back to 0 after 10 minutes of running; a heartbeat
      every 5 s, and a thread that misses three is terminated as a crash; a stop posts `stop` (the signal aborts),
      waits `stopTimeoutMs`, then terminates; a process whose `memoryMb` exceeds what is left of
      `SHADE_PROCESSES_MEMORY_MB` (192 by default) is `failed` with that reason; a singleton's lease
      `process:<plugin>:<process>` lives 30 s and is renewed every 10 s, a lost renewal stops it at once, and a worker
      in standby tries again every 10 s (its lease token is the process's `ctx.leaseToken`).
    - Each thread loads the process's plugin and the plugins it requires, as the worker did, and runs the process as
      the plugin's own actor with its own database pool (2 connections) and no environment. The hooks a process fires
      reach the plugins in its thread; the untrusted plugins' sandbox stays in the worker's main thread.
    - What runs follows the `plugins` message: a plugin switched on starts its processes, one switched off or whose
      optional capability is switched off stops them, and an admin's Restart (asked for in Postgres, `plugins.manage`,
      audited `plugins.process-restart`) restarts the process on every worker that has it. An update takes effect
      with the restart it needs. Each change is written to `plugin_process_status` (per plugin, process and worker,
      the last error scrubbed), each crash to the error log (`plugin:<name>`, scope `process:<process>`), and rows of
      workers gone for a day are deleted.
    - Three parts of the kernel run background work, beside the plugin loader, since core's own schedules use them
      too: `Scheduler` in `kernel/schedules/scheduler.ts`, `ProcessSupervisor` in `kernel/processes/supervisor.ts` and
      `QueueConsumer` in `kernel/queue/consumer.ts`. They use the ports only.
    - "Worker" stays out of their names, so they are not confused with the worker container role or worker threads.
    - **Long-lived connections** (built, 11 November 2026, [0030](0030-long-lived-connections-for-plugin-processes.md)): a
      trusted plugin's process may hold WebSockets and https streams through `ctx.connections`, under the `connections`
      capability and the address rules of `pluginFetch`; the connection manager reconnects with the process's backoff,
      and each connection's state shows beside its process.
17. **Cron or interval schedules** (built, 22 October 2026): a schedule may give a cron expression instead of an
    interval. The single-runner lock moved to a Redis lease, and schedules to the worker container role, with no
    fallback to the admin container role: the deployment template always has a worker, `all` runs everything for
    development, and with no worker heartbeat the admin shows a clear error
    ([0002](0002-an-instance-anywhere-docker-runs.md)).
    - A cron expression has five fields (minute, hour, day of month, month, day of week) with `*`, lists, ranges, steps
      and the names `jan`–`dec` and `sun`–`sat`. Seconds, `@daily` aliases and the `L`, `W`, `#` and `?` of other
      dialects are refused when the plugin loads (`parseCron`, `shade/kernel/schedules/cron.ts`).
    - It runs in the schedule's `timeZone` (an IANA name), or in the site's time zone (the site setting) when it names
      none. A change of the site's time zone reaches the worker through the `site` message
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) and applies from the next due time on.
    - On the nights the clocks change, a time that occurs twice runs once (the first time), and a time that doesn't
      exist runs at the first minute after the jump; several such times in one jump are one run.
    - Cron expressions are read by the `croner` library, pinned to exactly 11.0.0. It has the MIT licence, no
      dependencies of its own, and works out time zones through Node's `Intl`.
    - `croner` only works out the next run time (`nextRun`). SHADE's own `Scheduler`, with its leases, decides who runs:
      a cron schedule's due times get the same once-marks, lease, skip while running and abort as an interval's.
    - `croner` was added to `shade/package.json` with the cron schedules pull request, not before.
    - A schedule's capability line names its expression and time zone, so changing either asks again
      ([0008](0008-one-capabilities-declaration.md)).
18. **`kv` with atomic counters for every plugin**, trusted plugins too: a plugin's keys stored in Postgres (as the
    sandbox's are: durable, in backups, found and erased by privacy), with atomic increments, exported and erased with
    the plugin's data. Redis only speeds up its counters and expiring keys, and holds nothing kv can't rebuild from
    Postgres. Built on 22 October 2026 (`features/kv`):
    - A trusted plugin calls `pluginKv(ctx)` (`get`, `set` with an optional `ttlMs`, `delete`, `list` by prefix with a
      cursor, `increment`, `forUser(id)`); an untrusted one `shade.kv`, answered by the same service. The plugin is
      the one core made the context for (`pluginOfContext`), never `ctx.plugin`.
    - Every call checks the `kv` capability first, through the kernel's `requireCapability`, which also gives the
      quotas the admin agreed to: `maxKeys` (default 10 000, at most 100 000; a user's keys count too) and
      `maxValueBytes` (default 256 KB, at most 1 MB). A new key is added under a lock per plugin, in the write's
      transaction, so concurrent writes never pass the quota.
    - `increment` is one atomic statement on the row.
    - `forUser(id)` keeps keys for one user account: found and exported with the person, erased on their request and
      when the account is deleted ([0018](0018-privacy-and-the-european-market.md)). Untrusted plugins keep nothing
      about a person in kv.
    - Expired keys, and keys older than the plugin's declared retention kind, are deleted by the core schedule
      `kv.purge` on the worker container role, every 15 minutes.
    - Uninstalling a trusted plugin backs its keys up with its data, then deletes them; removing an untrusted one
      deletes them (its export saves them first).
    - Redis holds nothing of kv yet.
19. **A job queue with retries** (`queue`; built for core's own work, 31 October 2026): work in flight in Redis,
    written with its change through an outbox in Postgres (`queue_outbox`), so no job is lost with Redis. The kernel's
    `QueueConsumer` runs the jobs on the worker container role (point 16), retried with backoff. A job past its retries
    shows where it belongs (Dimitri, 31 October 2026: no list of its own): a form delivery (point 10, the first user) as
    failed on the Form submissions screen, sent again from there, and counted on its plugin's health card (point 23).
    A job may wait until a time, in Postgres, and carry a key: one waiting job per key, replaced by the next (decision
    [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8). Email's retries and planned notifications (point 25) are jobs. Trusted
    plugins declare their own kinds of job (manifest part `jobs`, parameters in the `queue` capability) and ask for one
    with `enqueueJob`; each runs as the plugin, and one that gave up is in the error log and on its health card.
20. **Outgoing signed webhooks** (`webhooks`, outgoing only; built 31 October 2026): a plugin sends events to other
    systems, to the addresses an admin sets up on the Webhooks screen; each request is signed with the Standard
    Webhooks spec (a secret per address) so the receiver can check it came from this instance, retried on the queue
    (point 19), and logged in a delivery log in Postgres. Only public addresses, as the website plugin's build hook
    already allows. The same events reach the trusted plugins that listen (decision
    [0025](0025-events-between-plugins.md): the manifest part `on`, the `events` capability), each through a job of the
    queue, after the sender's change commits, as the listener.
21. **Private file storage per plugin** (`files`; built 31 October 2026, the shop's invoices first) in Postgres: files
    only the plugin reads, never served by SHADE, at most 25 MB each, found through the plugin's personal data part,
    purged by its retention kind, backed up and deleted with the plugin.
22. **Cache headers on routes**: a plugin's public route declares how long its answer may be cached; core sets the
    headers, and never for user or session routes (always `no-store`). Built on 23 October 2026, for trusted and
    untrusted plugins alike:
    - A public `GET` route declares `cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, whole seconds up to a day
      (`PluginRoute.cache`, and a sandbox package's route). The loader and the sandbox package's schema refuse it on any
      other route; it is part of the route's `http` line ([0008](0008-one-capabilities-declaration.md)).
    - SHADE sets `Cache-Control` on every plugin route's answer once it is final (`apps/api/src/http/plugin-answers.ts`,
      from the app's security middleware): `public, max-age=…, stale-while-revalidate=…` only on a 200 answer to a
      `GET` of such a route that sets no cookie; `no-store` on everything else: user, session and token routes, errors
      and refusals, other statuses, answers that set a cookie. There is no `private` cache: an answer that knows who
      asked is never kept.
    - The plugin's own `Cache-Control`, `Expires`, `Pragma`, `Surrogate-Control`, `X-Accel-Expires` and CDN cache
      headers are dropped, and its `Content-Security-Policy` and `X-Content-Type-Options` replaced: an SVG answer
      (`image/svg+xml`) gets `default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; sandbox`, so a plugin's SVG never runs script on SHADE's origin, even opened on its
      own; every other answer the API's own policy, which loads and runs nothing; all with `nosniff`
      ([0019](0019-errors-alerts-and-security-testing.md)).
    - An untrusted plugin may answer `image/svg+xml` beside JSON and plain text (never HTML); the sandbox's own limits
      are unchanged.
23. **Health per plugin with alerts**, measured by SHADE, not reported by the plugin:
    - Core builds each plugin's health from what it observes: its processes' status and restarts, its schedules' last
      results, the jobs in its dead-letter list, error rates on its routes and errors in the sandbox, and its failed
      outgoing webhooks. This holds for trusted and untrusted plugins alike.
    - A plugin may add a `health` check function, for what only it knows, such as an expired key at a provider. The
      worker container role calls it every 5 minutes, with a 10-second limit. No answer in time counts as unhealthy,
      and so does a check that throws.
    - The Plugins page shows both, and admins are alerted through the alert rules of
      [0019](0019-errors-alerts-and-security-testing.md).
    - Health is not a capability ([0008](0008-one-capabilities-declaration.md)): watching a plugin gives it nothing.
24. **Live updates** (`live`; built 31 October 2026, visitors first): server-sent events that tell the pages keeping a
    route's answer that it changed, so they ask again, fanned out between containers through Redis, each stream checked
    like the route it belongs to (the route runs before the stream opens). Team members' screens follow when one needs
    them. Two-way connections (WebSockets, for trusted plugins) are [0031](0031-two-way-connections-with-visitors.md),
    built 11 November 2026 beside these, under the same capability.
25. **Notifications** (`notify`; built 31 October 2026, booking reminders first): one `notify` interface, at once or at
    a set time, with channels as drivers; email (the email service's SMTP or Brevo) is the only one, others (chat,
    SMS, push) are drivers written when a client needs them.
26. **Thread tasks** (built 7 November 2026, the website's accessibility check first; manifest part `threadTasks`):
    work a trusted plugin runs in a worker thread with a time and a memory budget, so a slow or runaway run never
    holds up the API's event loop.
    - **What a plugin declares**: `threadTasks: { <name>: (input) => result }`, each a function of plain data that
      returns (or resolves to) plain data, under a short name. Not a capability: it gives the plugin nothing it
      couldn't do in the API's process already (a trusted plugin runs there), and it asks the admin nothing.
    - **How it runs one**: `runThreadTask(ctx, name, input, { timeoutMs, memoryMb })` (`kernel/plugins/thread-tasks.ts`)
      runs the calling plugin's own task, the plugin found from the context core made for it (`pluginOfContext`,
      never `ctx.plugin`). `timeoutMs` is 1 to 60 000, `memoryMb` 64 to 512 (256 by default; the thread loads
      SHADE's code with the plugin's entry, about 30 MB, as a process's does). It gives `{ status: 'done', result }`,
      `{ status: 'timeout', timeoutMs }` or `{ status: 'failed', error }` and never throws for the task; it throws for
      a call that can't be right (a context no plugin's, a task the manifest lacks, a budget out of range).
    - **Where**: the context's `threadTasks` port (`ThreadTasks`, `kernel/ports.ts`), which the API makes in every
      container role (`apps/api/src/threads/task-threads.ts`): one `node:worker_threads` Worker per run from its
      entry (`task-thread.mjs`), at most two at once per API process, the others waiting their turn within their own
      budget. The thread is the process threads' machinery (point 16) without their context: it registers the plugin
      module hooks, imports the plugin's entry from the trusted plugins the API loaded at start (`pluginEntries`),
      runs the task, posts what it returned and is terminated. Without the port (scripts, tests, a process's own
      thread) the task runs in the calling thread, its input and result still structured clones, so it behaves the
      same; no budget stops it there.
    - **What the thread can reach**: whatever Node code can, as the plugin's code in the API's process can: it is the
      plugin's own trusted code. It gets no database pool, no service context, no Redis and an empty environment, so
      SHADE's secrets (`APP_SECRET`, `DATABASE_URL`) are not handed to it, and it can't act as anyone through
      SHADE's services; what it needs comes in its input.

## Rejected alternatives
- **Capabilities as plugins** (old 0012's "services as plugins"), or **a plugin depending on another plugin for
  payments**: one payment integration should serve every plugin that charges money, and a plugin must be able to count
  on it.
- **A `services` list in the manifest beside the capabilities** (how foundation services were named): two lists for one
  question, "what does this plugin need". Needing email or payments is a capability.
- **The form builder in core**: the intake is what every client needs safe; how a form looks and is laid out belongs to
  a plugin, rendered the same by every frontend from its data.
- **Each plugin its own Mollie client and webhook**: commerce had one; it was removed for the payments capability.
- **A payment SDK**: Mollie over `fetch` is enough and adds no dependency.
- **Card data on the server**: it would pull the instance into PCI DSS scope.
- **Rich HTML email**: plain text only; no templates to sanitise.
- **A date library** for scheduling: `Intl` handles the time zones.
- **`cron-parser`** for cron expressions: it pulls in luxon, a date library.
- **A cron parser of SHADE's own**: it would get the nights the clocks change for summer time wrong, running a schedule
  twice or not at all.
- **Health only as each plugin reports it**: a plugin that hangs or crashes reports nothing, and one that fails could
  still report itself healthy. Measured health covers untrusted plugins too.
- **Health as a capability**: it gives the plugin nothing, so there is nothing to agree to.
- **A time zone per calendar**: one instance is one business; nothing could set it anyway.
- **Two form features** (a contact form plugin beside the form builder): they did almost the same thing.
- **Team members other than admins connecting forms to plugins**: connecting sends personal data, which is an admin's
  decision; relaxing it later means a new forms action admins can put in a custom role, still outside plugins' grants.
- **Redis as the store of dead letters or delivery logs**: they must survive and be exported
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
- **Processes for untrusted plugins**: long-running code needs the trust of the process.
- **Thread tasks as named module files** (`new URL('./task.ts', import.meta.url)`): a server package is one bundled
  `plugin.mjs` (`shade-plugin build`), so no other file is there to start; the manifest's functions are, in the
  entry the API already loads. **A fixed check per use in core** (the accessibility check's `ThreadChecks`) kept the
  website editor's checker inside core.
- **Running schedules or processes on the admin container role when no worker runs**: nothing is live, so no fallback
  is needed; the template always has a worker, and the admin says clearly when none answers.
- **Building capabilities ahead of their first user**.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A job lost between a change and the queue (Redis down, a worker gone) | The job is written in the change's transaction (`queue_outbox`); the relay sends it again after an hour when it is not done; a claimed job not acked comes back after a minute | `queue.test.ts`: "writes a job only when its change commits", "sends each job to the queue once while it is in flight, again after an hour, and forgets it once done"; `consumer.test.ts`: "runs each job once, acks it and says it is done" |
| A plugin given a form submission twice, or a failing one hammered | A delivery is claimed with a conditional update before each try, so a job given twice delivers once; retries wait 1, 2, 4 and 8 minutes, then stop | `deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try"; `consumer.test.ts`: "tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error" |
| A forged webhook marking an order paid | The webhook only names a payment; SHADE fetches it from the provider | `providers/mollie.test.ts`: "reads the payment id from a webhook, and nothing else"; `payments.test.ts`: "follows the provider on webhooks and tells the plugin each change once, as the plugin itself" |
| A payment of a lower amount counting as paid | A differing amount or currency counts as failed | `payments.test.ts`: "counts a payment of the wrong amount as failed" |
| A double charge on a retried checkout | One payment per idempotency key, also at the same moment | `payments.test.ts`: "starts a checkout once per idempotency key, with the webhook address", "gives two checkouts with the same key at the same moment one payment"; `providers/mollie.test.ts`: "creates a payment with an idempotency key and returns its checkout" |
| Refunding more than was paid, or twice | At most what is left; concurrent refunds recorded | `payments.test.ts`: "refunds at most what was paid", "records refunds made at the same moment, and refuses what is no longer left", "keeps a refund Mollie made even when recording it failed, and never refunds it twice" |
| A payment handler running as nobody, or as the admin who switched the plugin on | `asPlugin` | `payments.test.ts`: "passes on a status that came in while the plugin was off as the plugin itself, not as the admin who switched it on" |
| A lost status when a plugin's handler fails | It runs again on the next webhook | `payments.test.ts`: "retries a failed plugin handler on the next webhook" |
| Payments or email switched off under a plugin that needs them | The provider registry refuses | `payments.test.ts`: "keeps the key while a plugin that takes payments is on …"; `email.test.ts`: "refuses to switch email off while user accounts or a plugin need it …"; `registry.test.ts`: "says what still needs a provider: …" |
| A sign-in or reset link kept in the email log | Such emails are never kept | `email.test.ts`: "never keeps an email with a sign-in or reset link, not even to try again" |
| An email lost while the provider is down | Kept and tried again, then given up | `email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" |
| The last slot taken twice | `reserveSlot` locks the calendar row | `calendars.test.ts`: "never overbooks the last place, however many ask at once" |
| A plugin reaching another plugin's calendar | Calendars are per plugin | `calendars.test.ts`: "keeps a plugin to its own calendar and bookings, and writes in its transaction" |
| Bots or forged fields in a form | Published forms only, each field checked; honeypot and fill time | `forms.test.ts`: "refuses missing and wrong values, and unpublished forms; drops bots quietly" |
| A CSV export running formulas in a spreadsheet | Formula-like values defused | `forms.test.ts`: "lists, exports and deletes submissions for editors only" |
| A plugin reading submissions it was never given | Only connected forms; connecting is an admin's, never a plugin's | `deliveries.test.ts`: "sends a plugin nothing of a form that is not connected to it", "connects only a plugin that can receive submissions, only by an admin, never a plugin itself" |
| A team member who isn't an admin sending submissions to a plugin | `plugins.manage` for connecting and resending | `deliveries.test.ts`: "leaves connecting, disconnecting and sending again to admins, not to editors who may change forms"; e2e `forms.spec.ts`: "shows an editor which plugins receive a form, …" |
| A plugin losing a submission, or receiving one twice | Stored first; a failed delivery resent once, claimed by a conditional update | `deliveries.test.ts`: "keeps the submission when the handler fails, …", "sends again only what failed: …", "delivers once when two people send a failed submission again at the same time", "delivers once when two resends of a failed submission race, …" |
| A slow plugin holding up the visitor's answer | Delivery in the background, 10 seconds per handler | `deliveries.test.ts`: "answers the visitor before any plugin, and records a handler that never answers as failed after its timeout" |
| A reinstalled plugin still receiving old forms | Uninstall forgets connections and failed deliveries | `deliveries.test.ts`: "forgets a plugin's connections when it is uninstalled: …" |
| A submission handler with more than the plugin's grants | It runs as the plugin's own actor | `deliveries.test.ts`: "sends each submission of a connected form once, as the plugin itself, with its fields" |
| An untrusted plugin reaching another's kv or hosts it was not given | Its own store, its own hosts over https, never an address inside the server's network | `apps/api/test/sandbox/host.test.ts`: "runs the plugin, with its own storage and the editor who called", "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https"; `apps/api/test/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused" |
| A trusted plugin's outgoing calls going where it did not declare, or into the server's network | `pluginFetch`: its declared hosts or a setting's origin, https, public addresses only, redirects checked, 10 seconds and 5 MB | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside", "gives up on an answer over 5 MB or after 10 seconds, without counting a refusal" |
| A plugin of either kind reading or changing another plugin's kv, or a user's keys under another user | Keys by the plugin core made the context for (`pluginOfContext`), never one the plugin names; a user's keys under their account's id, apart from the plugin's own | `shade/test/features/kv/server/kv.test.ts`: "keeps one plugin from another's keys" |
| A plugin using kv it was not given, or past the quotas it was given | Every call checks the capability first (refusals counted for the plugin); a new key only under a lock per plugin, in the write's transaction | `kv.test.ts`: "checks the kv capability on every call, for both kinds of plugin", "keeps to its quota", "counts atomically under concurrent increments"; `host.test.ts`: "gives an untrusted plugin kv.increment only with the kv capability, atomically" |
| A user's keys kept after they asked to be forgotten or deleted their account | kv's privacy entry: found and erased with the person, deleted with the account | `kv.test.ts`: "exports and erases a user's keys with the user account"; `shade/test/features/users/server/users.test.ts`: "lets users delete their own account, audited; a stale session needs the password" |
| A schedule running twice at once on two replicas | One worker per due time and a Redis lease per run (the `Scheduler`) | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| A schedule run twice, or not at all, on a night the clocks change | `croner` 11.0.0 works out the next run time in the schedule's time zone through `Intl`; a time that occurs twice runs once, a time that doesn't exist runs at the jump | `shade/test/kernel/schedules/cron.test.ts`: "finds the next run in Europe/Amsterdam across both clock changes, once each"; `shade/test/kernel/schedules/scheduler.test.ts`: "runs once on the night the clocks go back, and at the jump on the night they go forward", "runs a cron schedule once per due time across workers, in its time zone" |
| A cron expression read differently than its author meant (seconds, an alias, another dialect's extension) | Five fields only; anything else refused when the plugin loads | `cron.test.ts`: "refuses six fields, seconds and unknown names"; `shade/test/kernel/plugins/loader.test.ts`: "loads a cron schedule with its time zone, and refuses one it cannot read when the plugin loads (decision 0010 point 17)" |
| A user's, a team member's or a token's answer kept by a cache on the way, and served to someone else | `cache` only on public `GET` routes, refused at load and in a sandbox package; `no-store` on every other answer, set by SHADE after the handler, whatever it sent | `apps/api/src/routes/plugin-routes.test.ts`: "sets the declared cache headers on public GET routes only, and no-store on user and session routes", "never caches an error, an answer other than 200, an answer that sets a cookie, or a route that is not GET", "gives an untrusted plugin's routes the same headers: its cache on public GET routes, the SVG policy, and none of its own"; `apps/api/src/routes/plugin-user-routes.test.ts`: "never lets a user or token route be cached, even with a cache that got past the loader and headers of its own (decision 0010 point 22)"; `shade/test/kernel/plugins/loader.test.ts`: "takes a cache on public GET routes only, never on user, session or token routes, and at most a day (decision 0010 point 22)"; `shade/test/features/plugin-manager/shared/untrusted.test.ts`: "takes a cache on public GET routes only, as a trusted plugin's route, and at most a day" |
| A plugin's SVG running script on SHADE's origin | SHADE's policy on every SVG answer (no script, `sandbox`) and `nosniff` on every answer, replacing the plugin's own | `plugin-routes.test.ts`: "serves a plugin's SVG with a CSP that runs no script"; e2e `plugins-untrusted.spec.ts`: "serves an untrusted plugin's SVG with its declared cache and a policy that runs no script" |
| A plugin failing while it says it is healthy, or hanging so it says nothing | Health measured by core from what it observes; a `health` check that gives no answer in time counts as unhealthy | `shade/test/features/plugin-manager/server/health.test.ts`: "builds a plugin's health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins alike", "counts a health check that gives no answer within its time limit as unhealthy", "raises the plugin-health alert once a plugin has been unhealthy for 10 minutes, once per stretch"; `shade/test/kernel/schedules/scheduler.test.ts`: "says how each run ended, for the plugin's health, and not the due times it skipped" |
| A process escaping its memory limit, or restarting forever | Worker thread limits of at least 64 MB, the worker's memory budget, maximum restarts, backoff | `shade/test/kernel/plugins/loader.test.ts`: "refuses a process with less than 64 MB, and gives one without memoryMb 64"; `apps/api/test/threads/thread-factory.test.ts`: "gives a process its heap limit, its plugin and process, and no environment", "says a process that runs out of memory ran out of memory, and keeps a thrown error's message"; `shade/test/kernel/processes/supervisor.test.ts`: "refuses to start a process beyond the worker's memory budget, with the reason as its status", "marks a process failed after its maximum restarts and starts it no more until an admin restarts it", "restarts a crashed process with exponential backoff and records backoff between starts"; `shade/kernel/processes/backoff.test.ts`: "waits 1, 2, 4 … seconds, capped at five minutes, with at most 20 % jitter" |
| A process that hangs, or will not stop | A heartbeat every 5 s; three missed and the thread is terminated; a stop waits its stop timeout, then terminates | `supervisor.test.ts`: "terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash", "stops gracefully: aborts the signal, waits the stop timeout, then terminates"; `thread-factory.test.ts`: "carries ready and heartbeats, posts stop to end it gracefully, and terminates one that ignores it" |
| A singleton process running twice | A Redis lease, renewed while it runs; a lost renewal stops it at once | `supervisor.test.ts`: "runs a singleton process on one worker only", "starts it on another worker once the first one's lease expires", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases", "stops a singleton at once when its lease is lost" |
| A process doing more than its plugin's grants, or running as an admin | Its thread makes the plugin's own actor, with exactly its `uses` | `apps/api/test/threads/process-thread.test.ts`: "runs a trusted plugin's process as the plugin's own actor until it is stopped, then ends with code 0" |
| An untrusted plugin keeping work running | `processes` is not a part an untrusted plugin may have, and `process` is for trusted plugins only | `shade/test/kernel/plugins/loader.test.ts`: "refuses processes in an untrusted plugin, as a part and as a capability (decision 0010 point 16)"; `shade/test/features/plugin-manager/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working" |
| An untrusted plugin running code in a thread of the API | `threadTasks` is refused for untrusted plugins when they load, is no part an untrusted plugin may have, and the thread only imports the entries of the trusted plugins the API loaded at start | `shade/test/kernel/plugins/thread-tasks.test.ts`: "are for trusted plugins only: a record of functions under short names"; `apps/api/test/threads/task-thread.test.ts`: "answers with why it failed: the task threw, the manifest has no such task, the plugin isn't one the API loaded" |
| A plugin running another plugin's thread task, or naming itself another plugin | The plugin is the one core made the context for (`pluginOfContext`), never `ctx.plugin`, and only its own manifest's tasks are found | `thread-tasks.test.ts`: "throws for a call that can't be right: no plugin's context, a task the manifest lacks, a budget out of range" |
| A thread task holding up the API, running forever or eating its memory | A worker thread per run, terminated past its time budget (at most 60 s) and stopped at its heap limit (at most 512 MB); at most two at once per process, a waiting run timing out within its own budget | `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross", "runs at most maxThreads at once; …" |
| A thread task reading SHADE's secrets from its environment, or acting through SHADE's services | The thread gets an empty environment, no database, no context and no Redis | `task-threads.test.ts`: "gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers" |
| A process that keeps failing without anyone noticing | Its state, restarts and last error on the Plugins page, each crash in the error log, an admin's Restart | `apps/api/test/bootstrap/processes.test.ts`: "records a crash in the error log as the plugin's, with the process as its scope", "runs a plugin's processes as its switch, its capability and an admin's Restart say, following the plugins message"; e2e `plugins-processes.spec.ts`: "shows an admin a plugin's processes with their state, restarts and last error, and restarts a failed one" |
| A webhook sent to an internal address | Only public addresses, over https, no redirects (`postWebhook`); an address an admin enters is checked again at each try | `shade/test/features/webhooks/server/webhooks.test.ts`: "never sends into the server's own network" |
| A forged or replayed webhook to a client's system | Each request signed with the address's own secret, over its id, timestamp and body (Standard Webhooks); the secret is sealed and shown once | `signing.test.ts`: "signs as the spec's example does", "gives each try its id, its own timestamp and the signature of both with the body"; `webhooks.test.ts`: "gives a new address its secret once, keeps it sealed, and audits changes", "sends a plugin's event with its change to the addresses that take it, signed, once delivered" |
| An event stream leaking another user's events | Each stream opens only after its route ran for that caller (rate limit, auth, handler); an update carries no data, only "ask again", so what the page sees is the route's answer to that caller | `apps/api/src/routes/plugin-live.test.ts`: "streams a topic's updates to whoever may read the route, after the route ran, and only that topic's", "opens no stream for a call the route refuses, nor for one a user route doesn't let in" |
| Open streams used to tie up the API | Each stream counts against its route's rate limit, ends after five minutes, and one address keeps at most ten open per container | `plugin-live.test.ts`: "answers as usual while the optional live capability is off, and keeps how many streams one address opens in check" |
| A plugin's private file (an invoice) reached by someone who should not see it | Kept in Postgres, never served by SHADE; a plugin reaches only its own files, from the context SHADE gave its code, and serves them through its own routes after its own check | `shade/test/features/files/server/files.test.ts`: "keeps a plugin's files, replaces one by its key, lists them by prefix, and gives each plugin only its own", "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total"; `shade-plugin-commerce` `server/service.test.ts`: "makes an invoice when an order is paid…" (the download needs `commerce.orders.read`) |
| A plugin filling the database with files | At most 25 MB a file and the declared `maxBytes` together, checked under a lock per plugin so writes at the same moment can't pass it | `files.test.ts`: "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total" |
| A reminder sent twice, or after it was called off or its plugin switched off | Each notification is claimed before it is sent, by its job or a test's run; calling it off takes its job back, and a call-off and a plugin that is off are checked when it is due | `shade/test/features/notify/server/notify.test.ts`: "sends at once, or keeps it for its time, moves it by its key, and sends it once when due", "calls one off by its key, plans nothing when its change rolls back, and skips one whose plugin is off when due" |
| A plugin sending messages it may not, or another plugin's | Only from the plugin's own context with the `notify` capability; keys are the plugin's own | `notify.test.ts`: "refuses a plugin without the capability, core's own contexts, a planned one without a key, and odd messages" |
| A job that ran out of tries lost when Redis restarts | Recorded in Postgres where it belongs (a failed form delivery), before the job leaves the queue | `deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try" |

## Consequences
- Plugins stay small and consistent: one payment integration, one email provider, one form inbox.
- The providers' interfaces are contracts several plugins rely on; they are in the SDK's contract
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The manifest's `services` key went with the capabilities PR ([0004](0004-the-code-and-the-api.md) point 18): a
  plugin declares the `email`, `payments` or `users` capability instead, and a manifest with `services` is refused at
  load. The provider settings are checked in the provider registry (`features/providers`, was
  `features/capabilities` and `features/services`), fed from the declaration.
- `nodemailer` is a dependency of every instance; Brevo needs none. Today the client picks either driver on the Email
  screen; making SMTP the preselected default there is to be built.
- The plugin-specific notes of old 0006 and old 0012 are documented in shade-docs
  (`content/3.developers/5.features/6.plugins/3.shop.md` and `2.appointments.md`), not in the plugins' repositories,
  which hold a README only. Kept here so they are not lost: commerce's checkout locks stock in SKU order and its
  CONFLICT names what is short; an oversold order is never refunded silently; a pending order is released when its
  payment fails, is canceled or expires, and a schedule expires unpaid orders; stock never goes below what is reserved;
  it offers the `commerce.products` data source, four shop blocks, and a cart kept in localStorage that checks out with
  an Idempotency-Key. Appointments' booking block has a honeypot, a fill-time check and a rate limit.
- The new capabilities each need their table or Redis use designed when built, with this record's threat rows turned
  into tests.
- `croner` 10.0.1 is a dependency of `shade`, pinned exactly, since the cron schedules pull request (22 October 2026).
- Following the clock-change rule exactly, a schedule that runs every hour or more often pauses for the hour the clocks
  go back, since every time in it occurs twice.
- A process's thread loads SHADE's server code before the plugin's own: about 30 MB of its heap (measured 23 October
  2026; 32 MB ran out of memory as the thread started). So a process's `memoryMb` is at least 64 and 64 when it gives
  none (Dimitri, 23 October 2026; the design's 16 was too low to start); the most stays 256, and the worker's
  `SHADE_PROCESSES_MEMORY_MB` budget stays 192 MB, three processes at the default. A declaration below 64 is refused
  when the plugin loads and at build, saying so.
- A thread task's run imports the plugin's entry, and with it SHADE's server code, in a fresh thread: slower to start
  than core's accessibility thread was, which imported only `@shadestack/a11y` (a run of the website's check pays it
  on every publish and every draft check). `resourceLimits` caps the V8 heap only, as for processes (point 16); a
  native crash in a thread takes its container down, and the host's restart policy brings it back.

## Revisit when
- A second provider of any capability is needed (Stripe, another mail API, another channel): write it as a driver.
- The first plugin needs one of the capabilities to be built: build it with that plugin, and update this record.
- Background work outgrows one worker container (several worker containers may run,
  [0002](0002-an-instance-anywhere-docker-runs.md)).
- The forms plugin is built: move the builder and the built-in `forms` collection to it, and the deliveries onto the
  queue.
