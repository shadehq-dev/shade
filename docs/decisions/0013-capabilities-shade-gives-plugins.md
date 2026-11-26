# 0013 — Capabilities SHADE gives plugins, and channels

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built; payments (point 3) and forms (point 6) through their official plugins, channels (points 26 to 33) in batch FO6a. Changes: [history](history/0013.md).

## Context
Plugins cover many kinds of client systems, and several need the same building blocks: a shop, bookings, event tickets
and donations all take payments; forms, orders and bookings all send email. Built per plugin, each would be solved
again, differently, and each copy would be a new place for a security mistake. So core offers them (old 0012 called
them services), and a plugin calls one small interface.

- **Names** (21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): each service is a
  **capability** with a **provider** in foundation (was "foundation service"); **capability settings** in
  `provider_settings` (was `service_settings`, then `capability_settings`) and the **provider registry**
  (`features/providers`, was the services registry `features/services`, then the capability registry); the manifest's
  `services` key is gone; `schedule` and the manifest part `schedules` (was `jobs`; "job" now means only a queued job);
  `process` and `processes` (was "supervised service"); `kv` (was key-value storage), `realtime` (was `live`, before that live updates),
  `notify` (was notifications); **calendars** (was `scheduling`; `TimeSlot` was `Slot`); **user accounts** (was visitor
  accounts); **forms intake** (was core's; the forms plugin's since 18 November 2026); `SHADE_API_URL` (was `PUBLIC_URL`); team
  members (was editors). The code was renamed by the naming pull requests ([0003](0003-the-code-and-the-api.md) point
  18).
- **Forms**: the forms plugin owns the visual form builder and the intake; core has no forms feature (point 6 and [0014](0014-one-event-bus-and-realtime.md) point 10; built 18 November 2026, batch E3a).
- Some of old 0012's services left core. Redirects belong to the website plugin
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); analytics is the official plugin `analytics`
  ([0017](0017-privacy-and-the-european-market.md)); site search is Pagefind in a frontend's build
  ([0016](0016-frontends-and-the-rendering-core.md)). User accounts are in
  [0009](0009-signing-in.md), consent in [0017](0017-privacy-and-the-european-market.md).
- SMTP is the default email driver (Dimitri, 20 October 2026); Brevo stays a second driver.
- On 20 October 2026 Dimitri chose a set of capabilities beyond the first ones: processes, cron schedules, kv for every
  plugin, a job queue, outgoing signed webhooks, cache headers, health per plugin, live updates, private file storage
  and notifications. Each was built with its first user (points 12 to 20, and [0014](0014-one-event-bus-and-realtime.md) point 11). Thread tasks (point 21), events between
  plugins (0014 point 12) and long-lived connections for processes (0014 point 13) came later.
- Redis is on every instance ([0004](0004-an-instance.md),
  [0007](0007-postgres-and-redis.md)); several providers use it for work in flight,
  never for records. Redis is reached through the kernel's ports; the providers are in foundation.
- The worker container role ([0004](0004-an-instance.md)) is where background work runs, with no
  fallback to the admin container role: nothing is live, and the deployment template always has a worker.
- A plugin calls out through one gate (`shade/kernel/outbound.ts`): `pluginFetch` for a trusted plugin, `fetch` through
  the sandbox's egress for an untrusted one: a request and its answer over HTTPS, to a declared host, on a checked public
  address pinned against DNS rebinding, with at most five redirects, 10 seconds and 5 MB per call. Some client systems
  need a connection that stays open (a broker or device feed over WebSocket, a price stream, a chat service, an event
  stream that runs for hours), which a 10-second call does not fit (0014 point 13).
- A plugin tells other systems about its changes through outgoing webhooks (point 16), but another plugin on the same
  instance could not hear them without going out over the internet or reading the sender's tables, which it may not
  ([0011](0011-trusted-and-untrusted-plugins.md)). Core's own hooks cover only core's events (each feature's
  `server/hooks.ts`), and plugins' contributions ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)) are data,
  not events (0014 point 12).
- Mail that keeps going to dead or unwilling addresses hurts the sender's reputation, and then the business's own mail
  lands in spam too. Before 11 November 2026 nothing in SHADE heard a bounce or a complaint, and a mail server's "550
  no such user" was retried like a time-out (point 22).

The forms plugin's next batch (FO6, plan shade-workspace: plans/forms-next-2026-11-17.md) tells the team in a chat
that a form was sent, with a link and never the answers. Slack, Discord and Matrix were asked for, and a generic
webhook. The first proposal put the chats into core's webhooks as message formats. Dimitri turned that down on 19
November 2026: what a message looks like must not be tied to core's webhooks, since plugins such as commerce will
want their own, richer messages (an order with its lines and its total). He split transport from format: core owns
the chats, a plugin owns its message.

"Channel" already named notify's per-person ways (email now, SMS and WhatsApp later, decision 0002 point 9.6).
Slack, Discord and Matrix call their rooms channels, and admins will say it that way. So the new part takes the plain
name, and notify's ways become notification methods.

## Decision
### How every capability is made

1. **Capability settings in one place**, replacing "foundation services": settings are kept in one shared table
   (`provider_settings`); secrets (an SMTP password, an API key) are sealed with the vault. In tests and development,
   `ServiceContext` replaces a driver (`mail`).
2. **A plugin declares each capability it uses**, with its parameters, in its `capabilities` declaration
   ([0011](0011-trusted-and-untrusted-plugins.md)), and the consent shows them. Needing email or user accounts
   is a capability (`email`, `users`); the manifest has no `services` key. Which capabilities untrusted
   plugins may have is said per capability below, and is enforced by each definition's `untrusted` ([0011](0011-trusted-and-untrusted-plugins.md) point 11): `queue`,
   `webhooks`, `files`, `events` and `process` are for trusted plugins only, and so are `network`'s streams (0014 point 13); `realtime` and `notify` are for
   both ([0011](0011-trusted-and-untrusted-plugins.md) point 21); cache headers (point 18) are part of a route's `http`
   line and hold for both; health (point 19) is no capability and covers both.

### The capabilities
3. **Payments through a hosted checkout, in the official payments plugin** (a core capability, `features/payments`,
   until batch E2 moved it out on 18 November 2026; [0002](0002-what-belongs-in-core.md) point 9.7). Card data never
   touches the instance, which keeps it out of PCI DSS scope beyond the simplest questionnaire; the provider is the one
   outside service a shop cannot avoid, and it is the client's own account.
   - The provider's logic is the plugin `payments` (`shadehq-dev/shade-plugin-payments`): Mollie over `fetch` (its
     `pluginFetch`, https to `api.mollie.com` only), the payments table, the key as its secret setting (test or live
     comes from the key), the Payments screen. Core keeps the safety parts every money-touching plugin needs:
     idempotency, incoming webhook verification (`verifyByFetchingBack`) and the money type
     ([0002](0002-what-belongs-in-core.md) point 21.2).
   - A plugin that takes money `requires` the payments plugin and calls it ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)
     point 25): `start`, `get`, `getMany`, `cancel`, `refund`, amounts as `Money` in euros. Each call reaches only the
     caller's own payments, so another plugin's payment is not found. The same idempotency key returns the same payment,
     also for two requests at the same moment.
   - The webhook (`POST /api/v1/user/payments/webhook`, the plugin's public route, 300 a minute per IP) only names a
     payment; the plugin fetches it again from Mollie before anything changes. A paid amount or currency that differs
     counts as failed. The address given to Mollie is built from `SHADE_API_URL`.
   - A checkout validates the cart and the stock, reserves the stock in a transaction, starts the payment and redirects
     to the provider (old 0006); how a shop does that is the commerce plugin's (see *Consequences*).
   - Every change is an event, `payments.payment.<status>` and `payments.payment.refunded` (a refund made in Mollie's
     dashboard too), heard durably in the starting plugin's `on` ([0014](0014-one-event-bus-and-realtime.md) point 6): retried when
     its handler fails, kept while it is off. The `onStatus` handler and its `handled_status` are gone.
   - A refund is at most what is left, refunds made at the same moment are all recorded, and a refund is never made twice.
   - Tests and proxies: the operator may name another address for a plugin's provider in `SHADE_PROVIDER_URLS`
     (`<plugin>.<provider>=<url>`, replacing `MOLLIE_API_URL`; Dimitri, 18 November 2026). Only the environment sets
     it, never an admin; the plugin reads its own with `providerUrl(ctx, name)`, and its `pluginFetch` may call that
     origin, over http and inside the network too, while no other plugin may (`networkVerdict`'s `providers`). The
     site tests point the payments plugin's Mollie at a local stand-in with it, so a whole purchase is tested end to end.
   - Trusted plugins only (calls between plugins are, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 20).
4. **Email** (capability `email`, `features/email`).
   - `sendEmail(ctx, { to, subject, text, replyTo, attachments })`: plain text only. A plugin's email is labelled with
     the plugin from its context, never a label it names; core's own mail names its label (`{ source: 'team' }`). It
     throws CONFLICT when email is not set up, and resolves to `{ sent, suppressed }`: an address blocked after a hard
     bounce, a complaint or an admin's block is skipped, unless the mail has a link (point 22).
   - A failed send is a job of the queue (`email.send`, [0007](0007-postgres-and-redis.md)
     point 8.2), tried again, then given up; an SMTP 5xx to a recipient is a hard bounce and is not retried (point 22);
     the test email fails at once.
   - Attachments: at most 5, 10 MB together, kept as base64 while a message waits to be tried again (the shop's
     invoices, point 17).
   - **SMTP is the default driver** (nodemailer, always encrypted: TLS, or STARTTLS required), so a client uses any
     provider they already have (an EU host, Microsoft 365, Scaleway TEM); the Email screen preselects it. **Brevo**
     (EU, France) over `fetch` is a second driver. Another mail API is another driver, written when a client needs it,
     with its own way of hearing bounces (point 22.1).
   - `email_log` records every attempt without its body (it may be personal); an email with a sign-in or reset link is
     never kept, not even to try again. Its retention is in [0017](0017-privacy-and-the-european-market.md).
   - An Email screen with a test email, in the admin's language, for admins (`settings.update`), with the blocked
     addresses (point 22.5).
   - Email cannot be switched off while user accounts or a plugin need it.
   - Untrusted plugins: `email` reaches only the instance's admins, never other addresses
     ([0011](0011-trusted-and-untrusted-plugins.md)); `email.toAdmins` resolves to counts only, so a sandbox never
     learns the admins' addresses.
5. **Calendars and availability: split** (built in batch E1, 18 November 2026, by [0002](0002-what-belongs-in-core.md)
   point 22). Core's calendars part (`features/calendars`, was `features/scheduling`) is gone, with the `calendars`
   capability and its feature switch:
   - when something is open is the business layer's time rules (0002 point 21.4): a plugin's named rules, a week of
     opening periods and exceptions that recur, with the opening-hours admin field (`OpeningHoursField`);
   - what is taken is holds (0002 point 21.5): a booked time is a confirmed hold on a time range, under a lock per
     resource, so the last place is never taken twice;
   - slot length, places, buffer, notice, horizon and slot generation are the appointments plugin's own, with the
     booking-rule half of the old editor.
   - One time zone per site (the site setting `timeZone`, Europe/Amsterdam by default) still holds for every rule: one
     instance is one business. Times are handled with `Intl` alone, no date library; clock changes are tested.
6. **Forms: the official forms plugin owns the builder and the intake** (the contact form plugin was merged into it,
   old 0025; Dimitri, 21 October 2026; built 18 November 2026, batch E3a, which took the intake out of core too).
   - **Core has no forms feature.** The forms plugin (`shade-plugin-forms`, plugin name `forms`) owns the visual form
     builder, receiving safely, storing submissions and the inbox. Core's `features/forms`, the built-in `forms`
     collection, `form_submissions` and its delivery tables, `/api/forms/*`, the `forms` manifest part and capability,
     the `lead-probe` fixture, the dashboard count and `sendForm` in the shared rendering packages are gone.
   - **The builder** is the plugin's collection `forms-forms`: a name, fields (label, kind, required, choices, help), a
     button, a message after sending, the consent it asks for and where submissions are emailed (left out of the
     content API). Every field and choice has a stable `key`, following its label until the form is published and then
     kept; a field may carry a purpose (`role`, from HTML's autocomplete names); the form has its own `key`. The
     publish check refuses a published form's key changing and a field's key changing its kind.
   - **Visitors post** to `POST /api/v1/user/forms/submit` (the plugin's route, the same prefix as before), rate-limited
     per IP. Only published forms and only their fields are accepted, each checked against its kind; answers are
     keyed by field key. The shared spam check (honeypot, fill time, rate limit) drops bots quietly. Only a keyed hash
     of the IP is kept. Each published version has a JSON Schema of its answers (`forms_contracts`).
   - **A contact form** is a form with name, email and message fields. On a website page it is the forms plugin's Form
     starter, which the website editor lists with a pick of the form (point 17 of
     [0012](0012-the-plugin-sdk-and-how-plugins-connect.md); [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 26)
     and which sends with the tree's `callRoute` action ([0015](0015-pages-are-typed-data.md)); placing it on
     a page is the website plugin's.
   - **Submissions** (`forms_submissions`) keep each answer's key, kind, purpose and value, the form's key and version,
     the language and the consent, and are linked to a contact through the field with the purpose `email`, unconfirmed
     ([0002](0002-what-belongs-in-core.md) point 24). They are emailed to the form's addresses in each
     recipient's language with the plugin's own email template `forms.submission` (point 25), reply-to the sender.
   - **The inbox** is the plugin's own screen (`/plugins/forms/submissions`) with a dashboard widget: new submissions
     counted, read and unread, a CSV export (UTF-8 with BOM, values that would be spreadsheet formulas defused; a
     session-only route, `personal: true`, experimental), delete on request. Its actions are the plugin's own,
     `forms.submissions.read` and `forms.submissions.delete`: editors have both, the AI neither ([0010](0010-permissions.md)).
     Building forms is the collection's own actions.
7. **Media storage drivers.** Local volume or S3 behind `FilesDriver` (the `files` port)
    ([0008](0008-content.md)). Private file storage per plugin (`files`, point 17) does
    not use them: what they hold is served.
8. **Retention and privacy as capabilities core keeps.** A plugin registers its kinds of personal data
    (`registerRetention`, the manifest's `retention`, keys prefixed with its name) and its personal data sources; core
    purges and exports them ([0017](0017-privacy-and-the-european-market.md)).
9. **`kv` for untrusted plugins.** Each untrusted plugin has its own kv store (`kv.get/set/delete/list/increment` on
    the sandbox bridge, was `storage.*`, through the `shade` module's `kv`), in Postgres. The bridge answers it with
    point 14's service, as the plugin itself, so untrusted plugins have the same quotas and rules as trusted ones; their
    keys moved from `uploaded_plugin_data` into `plugin_kv` in one migration.
10. **Schedules** (capability `schedule`, manifest part `schedules`, was `jobs`). A plugin's `schedules` run on an
    interval (`{ name, intervalMs, run(ctx, signal) }`), due at the multiples of the interval, or by a cron expression
    (`{ name, cron, timeZone?, run }`, point 13), a due time skipped while the previous run goes on, as the plugin's own
    actor, each run one transaction. They run on the worker container role (and `all`) through the kernel's `Scheduler`
    (point 12): with several workers one takes each due time, and the run holds a Redis lease; a lost lease aborts
    `signal` and rolls the run back. Schedules of plugins that are off skip their due times; errors go to the error log
    and never crash the process. An untrusted plugin's schedules run on the same `Scheduler`, each run a call into its
    sandbox, with the limits of [0011](0011-trusted-and-untrusted-plugins.md) point 20. "Job" means only a
    queued job (point 15).
11. **Cross-origin public routes** (capability `http`). A public route may say `crossOrigin: true`
    (`Cross-Origin-Resource-Policy: cross-origin`), so a script such as analytics' can be loaded from other sites.
12. **Processes** (built 23 October 2026; capability `process`, manifest part `processes`, was "supervised services";
    trusted plugins only): long-running work a plugin declares (a connection to a device, a queue consumer). They run on
    the worker container role, each in a worker thread (`node:worker_threads`), restarted with backoff, with a memory
    limit, a maximum number of restarts and a graceful stop. Processes never run outside the worker. A singleton process
    runs once per instance through a Redis lease. Each process's status is kept in a Postgres table and shown in the
    admin.
    - A process is `{ name, run(ctx, signal) }` in the manifest's `processes`, with its parameters under its name in
      the `process` capability: `mode` (`singleton` or `per-instance`), `memoryMb` (64–256, default 64; see
      *Consequences*), `stopTimeoutMs` (1000–30000, default 10000), `maxRestarts` (1–50, default 10). The worker runs
      what the signed (or loaded) declaration says. An untrusted plugin can have no `processes`, and its `process`
      capability is refused when required and skipped when optional.
    - The supervisor's numbers: backoff from 1 s doubling to 5 min, plus 0–20 % jitter (`backoffDelay`, shared with the
      queue and webhooks); `failed` after `maxRestarts`, until an admin's Restart, a switch on or an update; restarts
      back to 0 after 10 minutes of running; a heartbeat every 5 s, and a thread that misses three is terminated as a
      crash; a stop posts `stop` (the signal aborts), waits `stopTimeoutMs`, then terminates; a process whose
      `memoryMb` exceeds what is left of `SHADE_PROCESSES_MEMORY_MB` (192 by default) is `failed` with that reason; a
      singleton's lease `process:<plugin>:<process>` lives 30 s and is renewed every 10 s, a lost renewal stops it at
      once, and a worker in standby tries again every 10 s (its lease token is the process's `ctx.leaseToken`).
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
      `QueueConsumer` in `kernel/queue/consumer.ts`. They use the ports only. "Worker" stays out of their names, so
      they are not confused with the worker container role or worker threads.
    - A process may hold long-lived connections (WebSockets, https streams) through `ctx.connections` (0014 point 13); each
      connection's state shows beside its process.
13. **Cron or interval schedules** (built 22 October 2026): a schedule may give a cron expression instead of an
    interval. The single-runner lock is a Redis lease, and schedules run on the worker container role, with no
    fallback to the admin container role: the deployment template always has a worker, `all` runs everything for
    development, and with no worker heartbeat the admin shows a clear error
    ([0004](0004-an-instance.md)).
    - A cron expression has five fields (minute, hour, day of month, month, day of week) with `*`, lists, ranges, steps
      and the names `jan`–`dec` and `sun`–`sat`. Seconds, `@daily` aliases and the `L`, `W`, `#` and `?` of other
      dialects are refused when the plugin loads (`parseCron`, `shade/kernel/schedules/cron.ts`).
    - It runs in the schedule's `timeZone` (an IANA name), or in the site's time zone (the site setting) when it names
      none. A change of the site's time zone reaches the worker through the `site` message
      ([0007](0007-postgres-and-redis.md)) and applies from the next due time on.
    - On the nights the clocks change, a time that occurs twice runs once (the first time), and a time that doesn't
      exist runs at the first minute after the jump; several such times in one jump are one run.
    - Cron expressions are read by the `croner` library, pinned to exactly 11.0.0 in `shade/package.json`. It has the
      MIT licence, no dependencies of its own, and works out time zones through Node's `Intl`. Croner 11 by itself runs
      a time a clock change skips at the first valid time and runs an expression with more than one hour or minute on
      both occurrences of a repeated time; SHADE's `nextRun` still runs every expression once on the night the clocks
      go back and at the jump on the night they go forward.
    - `croner` only works out the next run time (`nextRun`). SHADE's own `Scheduler`, with its leases, decides who runs:
      a cron schedule's due times get the same once-marks, lease, skip while running and abort as an interval's.
    - A schedule's capability line names its expression and time zone, so changing either asks again
      ([0011](0011-trusted-and-untrusted-plugins.md)).
14. **`kv` with atomic counters for every plugin** (built 22 October 2026, `features/kv`), trusted plugins too: a
    plugin's keys stored in Postgres (durable, in backups, found and erased by privacy), with atomic increments,
    exported and erased with the plugin's data. Redis may only speed up its counters and expiring keys, and would hold
    nothing kv can't rebuild from Postgres; it holds nothing of kv yet.
    - A trusted plugin calls `pluginKv(ctx)` (`get`, `set` with an optional `ttlMs`, `delete`, `list` by prefix with a
      cursor, `increment`, `forUser(id)`); an untrusted one `shade.kv`, answered by the same service. The plugin is
      the one core made the context for (`pluginOfContext`), never `ctx.plugin`.
    - Every call checks the `kv` capability first, through the kernel's `requireCapability`, which also gives the
      quotas the admin agreed to: `maxKeys` (default 10 000, at most 100 000; a user's keys count too) and
      `maxValueBytes` (default 256 KB, at most 1 MB). A new key is added under a lock per plugin, in the write's
      transaction, so concurrent writes never pass the quota.
    - `increment` is one atomic statement on the row.
    - `forUser(id)` keeps keys for one user account: found and exported with the person, erased on their request and
      when the account is deleted ([0017](0017-privacy-and-the-european-market.md)). Untrusted plugins keep nothing
      about a person in kv.
    - Expired keys, and keys older than the plugin's declared retention kind, are deleted by the core schedule
      `kv.purge` on the worker container role, every 15 minutes.
    - Uninstalling a trusted plugin backs its keys up with its data, then deletes them; removing an untrusted one
      deletes them (its export saves them first).
    - kv is not a cache: what a trusted plugin can rebuild goes in its cache in Redis (`pluginCache`, the `cache`
      capability, built 14 November 2026), cleared when the content it depends on changes
      ([0007](0007-postgres-and-redis.md) point 3).
15. **A job queue with retries** (`queue`, `features/queue`; built 31 October 2026, form deliveries first): a job is
    written in the transaction of the change that asks for it (`queue_outbox`), so no job is lost with Redis. The
    worker's relay sends it to the queue (Redis) under its outbox id when the commit announces it on the `queue`
    channel and every 5 seconds, and again after an hour when Redis lost it; the kernel's `QueueConsumer` runs it on
    the worker container role (point 12), retried with backoff (`backoffMs × 2^(attempt − 1)`), and a job done leaves
    the outbox. A part defines a queue with `defineQueue`.
    - A job past its retries shows where it belongs, not in a dead-letter list of its own (Dimitri, 31 October 2026): a
      webhook delivery (point 16) as failed on the Webhooks screen, sent again from there, and counted on its
      plugin's health card (point 19); only the last failure goes to the error log.
    - A job may wait in Postgres until a time (`runAt`) and carry a key: one waiting job per key, replaced by the next
      ([0007](0007-postgres-and-redis.md) point 8). Email's retries and notifications
      at a set time (point 20) are jobs.
    - Trusted plugins declare their own kinds of job (manifest part `jobs`, parameters in the `queue` capability) and
      ask for one with `enqueueJob`; each runs as the plugin, and one that gave up is in the error log and on its
      health card. Untrusted plugins get no queue: it runs work on the worker that outlives the request, which the
      sandbox's limits do not cover yet ([0011](0011-trusted-and-untrusted-plugins.md) point 21).
16. **Outgoing signed webhooks** (`webhooks`, outgoing only, `features/webhooks`; built 31 October 2026, the shop's
    order events first): a plugin sends events to other systems, to the addresses an admin sets up.
    - Each request is signed with the Standard Webhooks spec (`webhook-id`, `webhook-timestamp`, `webhook-signature`:
      HMAC-SHA256 with a secret per address, `whsec_…`, sealed with the vault and shown once), so the receiver can
      check it came from this instance.
    - Admins set up where events go on one Webhooks screen (`plugins.manage`): an address, its events from core and
      from every plugin that is on, and its delivery log with Send again. Every catalog event with an external view goes
      ([0014](0014-one-event-bus-and-realtime.md)): core's (`entries.entry.published`, `media.file.uploaded`…) and a plugin's while it
      declares the `webhooks` capability (its events in `emits`). An entry's saved drafts (`entries.entry.saved`) go only to an address where an admin ticked "Also send
      drafts", with a warning; an event whose view holds personal data says so beside it.
    - The webhooks are a durable subscriber of those events: an event is written with its change, and on the worker
      each address that takes it gets one delivery and a job of core's queue (point 15). A plugin sends
      one with `emit`; `sendWebhookEvent` was removed in batch K2.
      Six tries, about 1, 2, 4, 8 and 16 minutes apart, through `postWebhook` (https, public addresses only, no
      redirects, the address checked again at each try); a plugin's failed events count on its health card.
    - The delivery log is in Postgres and keeps 30 days by default (retention `webhook-deliveries`), found and erased
      with a person it names.
    - The shop sends `order.created`, `order.paid`, `order.cancelled` (also a payment that failed or expired) and
      `order.refunded`, optional.
    - The same events reach the trusted plugins that listen (0014 point 12), each through a job of the queue, after the
      sender's change commits, as the listener.
    - Trusted plugins only.
17. **Private file storage per plugin** (`files`, `features/files`; built 31 October 2026, the shop's invoices first),
    in Postgres (`plugin_files`), not on the media drivers. The media drivers serve what they hold (the local
    `/uploads` folder serves PDFs, and an S3 bucket behind media is publicly readable), so a private file there would
    be one guessed address away from anyone. In Postgres a file is never served by SHADE, is saved in the transaction
    of the change it belongs to (an invoice exactly when its order is paid), is in every backup, and needs no setting
    of its own.
    - A file is at most 25 MB, and a plugin's files together at most its `files` capability's `maxBytes` (at most
      1 GB), checked under a lock per plugin. 1 GB is what the planned users need: invoices (about 8 KB each from the
      shop's writer, so over 100,000), shipping labels, UBL files and signatures. Every byte is in the database and in
      each `pg_dump`, so a plugin that needs large private files brings this point back (lowered from 10 GB, Q1). A plugin reaches only its own files, from the context SHADE gave its
      code, and serves them through its own routes after its own check.
    - Files are purged by the declared retention kind (by when they were written), found through the plugin's own
      personal data part (a source named `files`), and backed up and deleted when the plugin is uninstalled.
    - Large files (video) would need the drivers back, with a private bucket, when a plugin needs them.
    - Trusted plugins only, until untrusted plugins have a personal data part
      ([0011](0011-trusted-and-untrusted-plugins.md) point 21).
    - The shop numbers its invoices in their own unbroken series per year, given when an order is paid, attaches the
      PDF to the customer's email, makes a credit invoice naming it for each refund, and lets the team download both
      from the order; the PDFs are made by a small writer of the shop's own (standard Helvetica, no dependency).
18. **Cache headers on routes** (built 23 October 2026, for trusted and untrusted plugins alike): a plugin's public
    route declares how long its answer may be cached; core sets the headers, and never for user or session routes
    (always `no-store`).
    - A public `GET` route declares `cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, whole seconds up to a day
      (`PluginRoute.cache`, and a sandbox package's route). The loader and the sandbox package's schema refuse it on any
      other route; it is part of the route's `http` line ([0011](0011-trusted-and-untrusted-plugins.md)).
    - SHADE sets `Cache-Control` on every plugin route's answer once it is final (`apps/api/src/http/plugin-answers.ts`,
      from the app's security middleware): `public, max-age=…, stale-while-revalidate=…` only on a 200 answer to a
      `GET` of such a route that sets no cookie; `no-store` on everything else: user, session and token routes, errors
      and refusals, other statuses, answers that set a cookie. There is no `private` cache: an answer that knows who
      asked is never kept.
    - The plugin's own `Cache-Control`, `Expires`, `Pragma`, `Surrogate-Control`, `X-Accel-Expires` and CDN cache
      headers are dropped, and its `Content-Security-Policy` and `X-Content-Type-Options` replaced: an SVG answer
      (`image/svg+xml`) gets `default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none';
      sandbox`, so a plugin's SVG never runs script on SHADE's origin, even opened on its own; every other answer the
      API's own policy, which loads and runs nothing; all with `nosniff`
      ([0018](0018-errors-alerts-and-security-testing.md)).
    - An untrusted plugin may answer `image/svg+xml` beside JSON and plain text (never HTML); the sandbox's own limits
      are unchanged.
    - Purging the caches in front of frontends on publish is [0016](0016-frontends-and-the-rendering-core.md) point 11 (built,
      except Caddy's `CDN-Cache-Control`).
19. **Health per plugin with alerts** (built 23 October 2026), measured by SHADE, not reported by the plugin:
    - Core builds each plugin's health from what it observes: its processes on the current workers (failed or in
      backoff is unhealthy), how its schedules' last runs ended (the scheduler keeps the last run of each in Redis for
      eight days), the errors SHADE recorded for it in this hour and the hour before (10 or more is unhealthy; what
      browsers report is left out), and its failed form deliveries, failed outgoing webhooks and jobs that gave up in
      the past week. This holds for trusted and untrusted plugins alike.
    - A plugin may add a `health` check function (manifest part `health`), for what only it knows, such as an expired
      key at a provider. The worker container role calls it every 5 minutes as the plugin's own actor, with a
      10-second limit. No answer in time counts as unhealthy, and so does a check that throws. An untrusted plugin says
      `health: true` in its sandbox package and answers `GET /__shade/health`.
    - The Plugins page shows both. A plugin unhealthy for 10 minutes raises the `plugin-health` alert of
      [0018](0018-errors-alerts-and-security-testing.md), once per stretch; the plugin's own note is never quoted in it.
    - Health is not a capability ([0011](0011-trusted-and-untrusted-plugins.md)): watching a plugin gives it nothing.
20. **Notifications** (`notify`, `features/notify`; built 31 October 2026, the appointments plugin's booking reminders
    first): one `notify` interface, at once or at a set time, with notification methods as drivers.
    - `notify(ctx, message, { key, at })` tells a person something now, or keeps it in Postgres (`notifications`)
      under the plugin's own key to send at `at`, as a job of the queue (`notify.send`,
      [0007](0007-postgres-and-redis.md) point 8.3); the same key again moves it,
      `cancelNotification` calls it off. Each is claimed before it is sent, so it is never sent twice, and only while
      the plugin is on with the capability (otherwise `skipped`).
    - Channels (amended 17 November 2026, [0002](0002-what-belongs-in-core.md) point 9.6, batch C3): each is registered
      in notify and names the provider behind it in the provider registry (0002 point 13), usable while that provider is
      ready. Email is the first, through the email service (SMTP or Brevo); the `notify` capability covers it, so a
      plugin needs no `email` capability for it. The capability's `methods` names the ones a plugin may use; one no
      provider gives is never used. Others (WhatsApp, SMS) come with their provider's first plugin. A message to a
      blocked address is `skipped` with the error `suppressed` (point 22.6).
    - Each person's choice (17 November 2026, batch C3): a message goes through the notification methods the person chose, decided
      when it goes, among those the plugin declares and that are ready; email when they chose nothing. Choosing a
      notification method is their opt-in, kept with their user account and found, downloaded and erased with them
      ([0017](0017-privacy-and-the-european-market.md) point 3); every notification method but email needs it. None of their chosen
      notification methods can take it: email, written on the planned row (`methods`, and the fallback in its note); email can't
      either: CONFLICT at once, `failed` with the reason when planned. Files go by email only. Only the signed-in user
      of a plugin's user route reads or changes their own choice (`notifyChoices`, `chooseNotificationMethods`), among the
      notification methods that plugin declares; other plugins' notification methods stay as chosen.
    - Planned messages are found and erased with the person they are for, purged after 30 days once sent, called off
      or skipped (retention `notifications`), and deleted with the plugin.
    - Untrusted plugins notify the instance's admins only: `notify.admins { subject, text, at?, key? }` (one
      notification per active admin, at most 50, under `<key>:<admin id>`) and `notify.cancel { key }`
      ([0011](0011-trusted-and-untrusted-plugins.md) point 21).
    - The appointments plugin plans a reminder with each booking (in its transaction), its *Reminder (hours before)*
      setting deciding when (24 by default, 0 for none; none for an appointment sooner than that), with when, where and
      the cancel link, and calls it off with a cancellation. It can't be turned off apart from the booking. It goes
      through the visitor's chosen notification method (email so far), which a signed-in visitor sees and chooses at
      `/my/reminders` (batch C3).
21. **Thread tasks** (built 7 November 2026, the website's accessibility check first; manifest part `threadTasks`):
    work a trusted plugin runs in a worker thread with a time and a memory budget, so a slow or runaway run never
    holds up the API's event loop. They replaced core's own accessibility check in a worker thread (`ThreadChecks`,
    `checkAccessibilityOnServer`), which the website plugin now runs as a thread task of its own
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md), [0015](0015-pages-are-typed-data.md)).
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
      budget. The thread is the process threads' machinery (point 12) without their context: it registers the plugin
      module hooks, imports the plugin's entry from the trusted plugins the API loaded at start (`pluginEntries`),
      runs the task, posts what it returned and is terminated. Without the port (scripts, tests, a process's own
      thread) the task runs in the calling thread, its input and result still structured clones, so it behaves the
      same; no budget stops it there.
    - **What the thread can reach**: whatever Node code can, as the plugin's code in the API's process can: it is the
      plugin's own trusted code. It gets no database pool, no service context, no Redis and an empty environment, so
      SHADE's secrets (`APP_SECRET`, `DATABASE_URL`) are not handed to it, and it can't act as anyone through
      SHADE's services; what it needs comes in its input.
22. **Bounces and complaints for SHADE's email** (built 11 November 2026, migration `0043_email_suppressions`; the code
    is listed in `shade/features/email/README.md`). SHADE learns which addresses bounce or complain, stops mailing them,
    and still sends what a person just asked for.
    - **22.1 How SHADE learns of it, per driver.** The email driver interface (`EmailDriver`, `shade/kernel/ports.ts`)
      gives `send` a result `{ messageId?, rejected? }` (or nothing, so test drivers stay as they are), with optional
      `parseEvent`, `confirmEvent` and `recentEvents`, and the errors `EmailRejectedError` and `EmailRateLimitedError`.
      - **Brevo: a webhook as a hint, confirmed with Brevo** (`shade/features/email/server/drivers/brevo.ts`,
        `shade/features/email/server/events.ts`). The message id Brevo answers with is kept on the log entry. The
        webhook is `POST /api/v1/user/email/events/<token>`, rate limit `email.events` (300 a minute per address). The
        token is random, made when Brevo is saved, sealed as a provider secret, and its address is shown in that
        answer only, to paste into Brevo; **New webhook address** replaces it. Brevo does not sign its webhooks (it
        offers a secret in the address, basic auth, a bearer token or fixed headers), hence the token and the
        confirmation. SHADE reads only the event (`hard_bounce`, `soft_bounce`, `spam`), the address (`email`) and the
        message id (`message-id`), answers at once, and asks Brevo's API with the stored key whether it happened, as
        payments ask Mollie. What Brevo does not confirm is dropped. The webhook also marks in the cache that an event
        arrived (30 days), for the screen. The calls follow Brevo's rate limits:
        - a hard bounce or a complaint becomes a queued job (`email.events`) that asks the blocked list
          (`GET /v3/smtp/blockedContacts`, reasons `hardBounce` and `contactFlaggedAsSpam`) for the last six hours; that
          endpoint's limit is the one sending has (3.6 million requests an hour on every plan);
        - soft bounces are confirmed together by the hourly core schedule `email.events`, with one query of the events
          endpoint (`GET /v3/smtp/statistics/events`, `event=softBounces`), never one call per webhook: that endpoint
          allows 300 requests an hour on the general plans;
        - the same hourly run reads the blocked list as a backstop for missed webhooks, both since its last run (kept
          in the cache; two hours back when it is not known), so a soft bounce is counted once;
        - a `429` queues the same confirmation again for Brevo's reset time (`x-sib-ratelimit-reset`), five times at
          most.

        So a busy instance makes about two calls an hour plus one per hard bounce or complaint.
      - **SMTP: the server's own answer** (`shade/features/email/server/drivers/smtp.ts`). A 5xx reply to a recipient
        while sending (nodemailer's `EENVELOPE` with a `responseCode` of 500–599) is a hard bounce: not retried, the
        address blocked, the entry logged `bounced` at once. For every recipient it throws `EmailRejectedError`; for
        some of them `rejected` names them and the others get the mail. A 4xx and connection errors stay retries.
        Bounces that arrive later go to the sender's mailbox; SHADE does not read it. The docs say so, and an admin
        blocks such an address by hand (29.5).
    - **22.2 A suppression list per address**, table `email_suppressions`
      (`shade/features/email/server/suppressions.ts`): the address (lower case, unique), the reason (`hard`, `soft`,
      `complaint`, `manual`), where it came from (`brevo`, `smtp`, `admin`), first and last time, and a soft-bounce
      count. No message text, and of the provider's diagnostic only a code of up to 20 letters, digits and `.-_`.
      - Hard bounce, complaint, manual: blocked until an admin lifts it, or (hard only) a link mail to it is delivered
        (29.3).
      - Soft bounce: three within seven days block the address for seven days; then it is tried again.
      - A complaint is the strongest reason and is never weakened; an admin's block next; then a hard bounce; a soft
        bounce on an address blocked for another reason only moves `last_at`.
    - **22.3 What stops and what still goes.**
      - **Mail with a link always goes** (`link: true`: a password reset, an invitation, an email change, user-account
        mail). The person asked for it just now; a mailbox fixed since should work. If it is delivered, a `hard` or
        `soft` entry for that address is removed; a `complaint` stays, and only an admin lifts it.
      - **Everything else skips a blocked address**: notify (planned and at once), a plugin's `sendEmail`, form
        notifications, alerts and turn-off notices. A message to several recipients goes to the others; one with none
        left is not sent. The skipped ones are logged as `suppressed`. The test email to a blocked address is refused
        with a message that says so.
      - A blocked address that someone relies on raises the alert rule `email-suppressed`
        ([0018](0018-errors-alerts-and-security-testing.md) point 7: listed, emailed to the other admins, once an
        hour). The business must hear that its own inbox is not getting mail. The team registers an address watcher
        (`registerAddressWatcher`), which names "the team member Ann", never the address. The forms watcher ("the form
        Contact") left with core's forms in batch E3a and the forms plugin does not register one yet, so a form's
        notification addresses are not watched; its submissions stay in the plugin's inbox.
    - **22.4 The email log.** A column `provider_message_id`, with an index. The statuses `suppressed` (not sent, with
      which addresses were skipped), `bounced` and `complained` (an entry that was `sent`, moved by a confirmed event);
      the statuses are text, so they needed no column change. The status filter on the Email screen has them.
    - **22.5 The admin.** The Email screen has a **Blocked addresses** card (`settings.update`): address, reason, since,
      until, paged, with **Unblock** and **Block an address**. Both are audited (`email.suppressions.update`, with
      `meta.change` `block` or `unblock`) with the entry's id, never the address. The Brevo card shows the webhook
      address and whether an event arrived in the last 30 days.
    - **22.6 What plugins see.** No new capability ([0011](0011-trusted-and-untrusted-plugins.md)). `sendEmail` resolves
      to `{ sent: string[], suppressed: string[] }` (`SendEmailResult` in the SDK), so a plugin knows a mail did not
      go; it never throws for a blocked address. `notify` marks a planned message to a blocked address `skipped` with
      the error `suppressed`. Plugins get no bounce events and not the list itself; an untrusted plugin's
      `email.toAdmins` resolves to counts only (`{ sent, suppressed }` as numbers).
    - **22.7 Personal data** ([0017](0017-privacy-and-the-european-market.md)). The list is registered with
      `registerPersonalData` (key `email-suppressions`): found and exported with the address, and erased with it.
      Erasing it means mail may reach that address again; the Personal data screen's label for the kind says so. The
      retention kind `email-suppressions` keeps an entry 365 days by default, at least 30, counted from the last event.
      The webhook's body is never stored.
    - **22.8 No `List-Unsubscribe` for now.** Everything SHADE sends is transactional: a reset, a form submission, a
      booking reminder that goes with the booking (point 20). The bulk-mail rules for one-click unsubscribe (RFC 8058)
      apply to marketing mail. The roadmap's newsletter (item 8) adds the headers and its own unsubscribe list when it is
      built; it can add `unsubscribed` as a fifth reason here.
23. **The wording of SHADE's own emails, edited by admins** (built 14 November 2026, migration `0055_email_templates`; the
    code is listed in `shade/features/email/README.md`). Admins change the subject and text of the emails core sends, per
    language, and go back to the default. Still plain text (point 4, "Rich HTML email" below).
    - **23.1 The emails.** Each has an id, a group and the placeholders it fills, with a default subject and body in English and
      Dutch: the texts core sent before, unchanged (`EMAIL_TEMPLATES`, `shade/features/email/shared/templates.ts`). Team:
      `team.invite`, `team.password-reset`, `team.email-change` (to the new address) and `team.email-change-notice` (to the
      old one). Users: `users.confirm`, `users.account-exists` and `users.password-reset`. Alerts: `alerts.security` (every alert rule; the alert's title and lines stay
      SHADE's), `alerts.backup-downloaded`, `alerts.instance-exported`, `alerts.audit-exported` and
      `alerts.plugin-switched-off`. The test email is not one: it checks the settings. Core sends no other mail of its own
      today (two-factor is an authenticator app or a passkey; reviews send no confirmation to a visitor); a plugin's
      mail (`sendEmail`, notify) is the plugin's text.
    - **23.2 Languages.** The two languages core's emails are written in ([0017](0017-privacy-and-the-european-market.md)),
      chosen as before: a team member's admin language, else the site's default (`nl…` is Dutch, anything else English); a
      user's mail by the language of the page they came from. Only English and Dutch can be edited: a site language beyond
      those two gets the English text, edited or not. Editing more languages (with a default to fall back on) is a later step.
    - **23.3 Stored.** Only an edited version, one row per email and language (`email_templates`: `template`, `language`,
      `subject`, `body`, `updated_at`); a text equal to the default stores nothing. Saves and resets are checked against the
      `updatedAt` the form loaded (`assertUnchangedSince`): someone else's change is never overwritten. An edited version that
      no longer fits its email after an update (a placeholder dropped or made required) is passed over for the default, and
      logged. The instance export carries the edited versions in `settings.json` (`emailTemplates`;
      [0007](0007-postgres-and-redis.md) point 11), as the other settings.
    - **23.4 Placeholders.** `{name}` in the subject or the text. A save is refused (VALIDATION, naming it) when the text names
      a placeholder the email does not fill, or lost a required one: the link of every mail that carries one (a reset, an
      invitation, a confirmation), and what a security notice is about: `{newEmail}` in the email-change notice, `{who}` in
      the backup-downloaded, instance-exported, audit-exported and plugin-switched-off notices, and `{plugin}` in the last.
      Values are filled in as plain text, once (a value is never read as a placeholder), so a
      link stays a link on its own line; the subject is one line of at most 200 characters (`EmailSubject`); a line holding
      only a placeholder whose value is empty goes (the switched-off notice without redirects).
    - **23.5 The admin.** Settings › Email › **Messages** (`/email/messages`): the emails grouped Team, Users, Alerts and each plugin's own (the forms plugin's `forms.submission` is one, point 25),
      with the languages edited. Editing one: a tab per language, the subject and text, the placeholders to insert at the
      cursor (required ones marked), a preview with sample values, **Save**, **Reset to default** and **Send test to me**: the
      text being edited, filled with the sample values, to the signed-in admin's own address only (as a test email, never to
      another address). Permission `settings.update` (admins only, as the Email screen); saving and resetting take the
      session, never a token ([0010](0010-permissions.md) point 14), as the email settings do. Audited as
      `email.templates.update` (target `email-template`, `meta.change` `edit` or `reset`, `meta.language`).
    - **23.6 Plugins.** Built in point 25: a plugin declares its emails in its manifest and admins edit them on this screen.
24. **Bulk mail rules** (built 17 November 2026, batch C4 of [0002](0002-what-belongs-in-core.md) point 9.9, migration
    `0004_email_bulk_subscriptions`; experimental in the SDK, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)
    point 6, until a second, different plugin uses it: the `newsletter-probe` fixture is the first user, the newsletter
    plugin of `plans/newsletter-next-2026-11-17.md` the second). Marketing mail has rules transactional mail does not.
    The lists are the business layer's mailing lists since EB1 ([0002](0002-what-belongs-in-core.md) point 21.1): a
    subscription is kept per contact, not per address (migration `0012_mailing_lists`), and email sends their mail.
    - **24.1 Two kinds of mail, two doors.** `sendEmail` is transactional (a confirmation, an order, a form reply) and
      never waits for a list. A plugin's list mail goes only through `sendBulkEmail`, which marks the send as bulk in
      core (`BulkDelivery`; a plugin cannot add headers or call a mail bulk through `sendEmail`). The email log has a
      column `kind` (`transactional` or `bulk`). Bulk mail is **not counted** toward the emails-per-day limit (point 13 of
      [0004](0004-an-instance.md)) and has a cap of its own, 5000 in 24 hours per plugin, so a
      newsletter can never take the room of an order confirmation. A plugin needs the `email` capability for both; the
      calls are trusted plugins' only. Core's own code has no lists.
    - **24.2 Double opt-in with proof.** `requestBulkSubscription` keeps a `pending` row per plugin, list and contact
      (`mailing_list_subscriptions`) with the proof: the consent text exactly as the person saw it, where they signed up, when
      they asked and, once they follow the link in the confirmation mail, when they confirmed (`confirmed`). No IP address
      and no user agent are kept. The token is 256 random bits, only its SHA-256 is stored, and it works for seven days; a
      link from before the person unsubscribed never joins them again. The confirmation mail is transactional and carries no
      list content; a plugin's route confirms with a `POST`, because a mail scanner follows every `GET`.
    - **24.3 One click and the headers.** Every bulk mail has `List-Unsubscribe: <link>` and `List-Unsubscribe-Post:
      List-Unsubscribe=One-Click` (RFC 8058), `Precedence: bulk`, and the same link in a footer (English or Dutch). The
      link is the plugin's own public route plus `?token=`, https only (http on localhost for development); the token is 256
      random bits that belong to one subscription, so it unsubscribes one address from one list and nothing else.
      `unsubscribeBulk` takes `via: 'one-click'` (the mail program's `POST`) or `'link'` (the page's button) and is idempotent.
      One message per subscriber, so each has their own link. The drivers pass `headers` on (SMTP, Brevo).
    - **24.4 Suppression per list.** Only `confirmed` rows get bulk mail. A person who unsubscribed gets none until they go
      through a new confirmation; a hard bounce or a complaint (point 22) ends every subscription of the address
      (`bounced`, `complained`), and while a block stands (point 22, also an admin's) a sign-up is refused (`blocked`) with no
      mail. A failed bulk mail tried again from the queue checks its list again, so someone who left meanwhile gets nothing.
    - **24.5 Against sign-up abuse.** One confirmation mail per subscription an hour (`cooldown`) and 200 an hour per
      plugin (`limited`): sign-ups can neither fill one inbox nor make the instance send mail at will. The statuses are for
      the plugin; its public route answers the visitor the same whatever happened, so it never says whether an address is known.
    - **24.6 Privacy.** The subscriptions are personal data (found, exported and erased with the address); a sign-up never
      confirmed is purged after 30 days (retention kind `email-bulk-pending`). Erasing a person who had unsubscribed from a
      list or complained (point 22) still honours that objection (GDPR Art. 21(3)): it keeps one row in `email_objections`,
      an HMAC-SHA256 of the normalised address and when, and nothing else (no readable address, list or plugin). The
      person's lookup reports it as kept (`privacy.kinds.emailObjectionKept`), without the hash. It is checked before every
      bulk send (`sendBulkEmail` answers `suppressed`), again on a retry from the queue, and on every import
      (`importBulkSubscribers` counts it as `objected`), across every plugin and list, since the hash names neither. Only
      the person's own confirmation of a new sign-up lifts it: that is fresh consent. A bounce alone keeps nothing.
      - **The key.** 32 bytes derived from APP_SECRET through the vault's HKDF hash key under the purpose label
        `shade:email-objections` the first time an objection is kept, then stored sealed in core's state
        (`provider_settings`, row `email-objections`) like a provider's secret. A one-way hash cannot be computed again under a
        new key without the address, so a key that followed APP_SECRET would lose every objection once APP_SECRET_PREVIOUS
        goes; sealed, it is resealed by `rotate-secrets` with the providers' secrets ([0007](0007-postgres-and-redis.md)
        point 12), and the hashes stay valid. A key no secret of the instance opens stops a bulk send and an import with
        an error rather than mailing past an objection. An instance export carries no secrets, so it carries no key either.
    - **24.7 Imports.** `importBulkSubscribers` adds people who agreed elsewhere (a list moved from another tool) as
      `confirmed` with the proof the plugin gives (the consent text, where, and when), up to 1000 a call and with no
      confirmation mail. It never adds a blocked address, an erased person's objection, or anyone who left the list (only
      a new confirmation joins them again), and answers counts only (`imported`, `already`, `left`, `blocked`, `objected`),
      never which addresses.
    - **24.8 The Lists screen.** The Email screen's Lists tab shows every plugin's lists with how many people are
      subscribed, waiting for their confirmation, unsubscribed and suppressed (a bounce, a complaint, or a block that stands
      now), each plugin's bulk mail of the last 24 hours against its cap of 5000, and how many erased people's objections are
      kept; opening a list shows who is on it, by status. It is read only: people join and leave through the plugin's own
      routes, an admin blocks an address on the Settings tab. It shows addresses, so it needs `private.read` (admins), as
      the email log does; no new action.
    - **24.9 Not covered.** Per-person open and click tracking (the newsletter plan, NW4), a provider's own contact lists
      (NW2), and a separate sending address or IP for bulk mail.
25. **Editable emails and address watchers for plugins** (built 17 November 2026, batch C8 of [0002](0002-what-belongs-in-core.md)
    point 9.9; experimental in the SDK, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6, until a second,
    different plugin uses them: commerce's order confirmation and appointments' booking confirmation are the first two).
    - **25.1 Templates.** The manifest part `emailTemplates` (needs the `email` capability) declares a plugin's emails by
      key (lower case letters, digits and hyphens): a title and description in `en` and `nl`, the placeholders (`{name}`,
      `required` ones must stay in an edited body, a sample for the preview) and the default subject and body in both
      languages. The loader refuses a plugin whose default uses a placeholder it does not declare or drops a required one,
      one with a language missing, a key that is not lower case, or an id that is one of core's. The id is
      `<plugin>.<key>`; edited versions are stored in the same table as core's (`email_templates`, point 23.3), with the
      same checks, the same `baseUpdatedAt` guard and the same audit action. The Messages screen shows them in a group
      **Plugins**, named by the plugin in the admin's language, only while the plugin is on (an off plugin's id is NOT_FOUND).
    - **25.2 Writing one.** `composePluginEmail(ctx, key, language, values)` gives `{ subject, text }` for `sendEmail`: the
      edited wording or the default, filled as plain text exactly as core's are (point 23.4: a value is never read as a
      placeholder, the subject is one line, a line that held only an empty placeholder goes). It reads the declaration of the
      plugin the context belongs to, never another's; a declared placeholder without a value throws (a bug in the plugin),
      and an edited text that no longer fits is passed over for the default and logged. Core's `composeEmail` is unchanged.
    - **25.3 Address watchers are events.** A person's address changing is an event on the bus ([0014](0014-one-event-bus-and-realtime.md)),
      not a mechanism of its own: `team.member.email-changed` (`{ from, to }`, subject the member), emitted in the
      transaction of the change, by a member's confirmed change of their own address and by an admin's edit. A plugin with the
      `subscribe` capability hears it in `on` (its full view; the addresses are personal data, so there is no external view for
      webhooks) and follows the new address in its own records. Visitors' accounts cannot change their address yet; their event
      comes with that feature. The blocked-address watchers of point 22 (`registerAddressWatcher`, which name the team member or booking
      address an alert is about) stay core's own; the forms plugin (batch E3a) does not use them yet.
    - **25.4 Not covered.** HTML or rich text (plain text only), more languages than English and Dutch, and the plugin's data in a
      mail's attachments (a plugin builds those itself, as appointments' `.ics`).
26. **A foundation part, Channels.** An admin adds the team's chats on Settings, Channels: a Slack channel or a
   Discord channel (by its incoming webhook's address), a Matrix room (its server, the room's id and a bot account's
   access token) or a generic webhook. Admins only (`plugins.manage`): where plugins' messages go is theirs to decide,
   as for webhooks (point 16). Always on: a site with no channel sends nothing.
27. **Plugins declare their kinds of message.** A plugin lists the kinds it sends in its `channels` capability, each
   with what it is about, and each is a line of the consent. An admin ticks which kinds a channel takes, as a webhook
   address picks its events; a plugin never names a channel, and a kind no channel takes goes nowhere. Trusted
   plugins only.
28. **The plugin writes the message, core draws it.** A message is plain text in parts: a title, an optional text,
   short fields, sections, one link and a status. Core draws it in each chat's own syntax (Slack blocks, Discord
   embeds, Matrix HTML) and escapes every part there, so a visitor's words never become markup, a mention or a link.
   A generic webhook gets the structure itself as JSON, signed as webhooks are (Standard Webhooks).
29. **Two layouts.** `compact` is the title and the link on one line; `detailed`, the default, shows every part, with
   the status as a colour where the chat has one. A plugin picks one, or fills the parts it needs.
30. **Sent with the change, delivered on the queue.** A message is written in the transaction of the change it is
   about, so it exists exactly when the change commits, and is sent by the worker. Each try goes through the kernel's
   way out: https only, public addresses only, the address pinned, no redirects, a breaker per host (0018 point 13).
   Six tries over about half an hour; a failed one is in the error log and its channel's log, where an admin sends it
   again. An admin can send a test message.
31. **Secrets stay sealed.** A Slack or Discord address is a secret (whoever has it can post), as is a Matrix token;
   both are sealed with the vault, never shown again, and kept when a change leaves them out. A generic webhook's
   signing secret is shown once. All are sealed again when APP_SECRET is rotated (0007 point 12).
32. **What it keeps.** The log keeps each message as the plugin sent it, purged after 30 days by default; a person's
   export finds the messages that name their address, and erasing them removes those (0017). A plugin should still
   send links, not personal data: the forms plugin sends the form's title, when, and a link to the inbox, never the
   answers.
33. **Experimental in the SDK** until a second, different plugin uses it (0012 point 6): commerce's order messages are
   the second user, later.

## Rejected alternatives
- **Capabilities as plugins** (old 0012's "services as plugins"), or **a plugin depending on another plugin for
  payments**: one payment integration should serve every plugin that charges money, and a plugin must be able to count
  on it.
- **A `services` list in the manifest beside the capabilities** (how foundation services were named): two lists for one
  question, "what does this plugin need". Needing email or payments is a capability.
- **A `source` argument naming the plugin** for payments, calendars and email: the plugin is the one in the context
  SHADE gave its code, so it can't name another.
- **The form builder in core** (and, since batch E3a, the intake too): how a form looks, is laid out and is received
  belongs to a plugin, rendered the same by every frontend from its data.
- **Each plugin its own Mollie client and webhook**: commerce had one; it was removed for one payments integration (the
  payments plugin since 18 November 2026).
- **A payment SDK**: Mollie over `fetch` is enough and adds no dependency.
- **Card data on the server**: it would pull the instance into PCI DSS scope.
- **Rich HTML email**: plain text only; no HTML templates to sanitise (the wording admins edit, point 23, is plain text).
- **A date library** for scheduling: `Intl` handles the time zones.
- **`cron-parser`** for cron expressions: it pulls in luxon, a date library.
- **A cron parser of SHADE's own**: it would get the nights the clocks change for summer time wrong, running a schedule
  twice or not at all.
- **Health only as each plugin reports it**: a plugin that hangs or crashes reports nothing, and one that fails could
  still report itself healthy. Measured health covers untrusted plugins too.
- **Health as a capability**: it gives the plugin nothing, so there is nothing to agree to.
- **A time zone per calendar**: one instance is one business; nothing could set it anyway.
- **Two form features** (a contact form plugin beside the form builder): they did almost the same thing.
- **Core connecting forms to plugins** (an admin's per-form connection, resend and delivery log): not rebuilt with the
  forms plugin; plugins hear the event and filter on the form (0014 point 10; Dimitri, 18 November 2026).
- **Redis as the store of dead letters or delivery logs**: they must survive and be exported
  ([0007](0007-postgres-and-redis.md)).
- **A dead-letter list of its own** for jobs past their retries: a failed job shows where it belongs (a failed webhook
  delivery on the Webhooks screen) and on its plugin's health card.
- **Private files on the media drivers**: they serve what they hold, so a private file would be one guessed address
  away from anyone.
- **Processes for untrusted plugins**: long-running code needs the trust of the process.
- **Thread tasks as named module files** (`new URL('./task.ts', import.meta.url)`): a server package is one bundled
  `plugin.mjs` (`shade-plugin build`), so no other file is there to start; the manifest's functions are, in the
  entry the API already loads. **A fixed check per use in core** (the accessibility check's `ThreadChecks`) kept the
  website editor's checker inside core.
- **Running schedules or processes on the admin container role when no worker runs**: nothing is live, so no fallback
  is needed; the template always has a worker, and the admin says clearly when none answers.
- **Building capabilities only with their first user** (0002 point 14 until 15 November 2026): plugin authors would find a
  primitive missing when they need it, and each would be shaped by one plugin ([0002](0002-what-belongs-in-core.md)
  point 2).
- **Plugins calling each other's functions** (0014 point 12): it ties their versions together and lets one run the other's
  code with its own rights.
- **Listening to SHADE's own webhooks over the network** (0014 point 12): it leaves the instance and comes back, and needs an
  address and a secret for something that never left the server.
- **Listeners inside the change's transaction** (0014 point 12): a slow or failing listener would hold up or undo the
  sender's change.
- **Letting trusted plugins open sockets themselves** (0014 point 13): it works, but bypasses the address rules, the consent
  screen and every limit; reviewing each plugin's network code by hand doesn't scale.
- **Raising `pluginFetch`'s timeout and size** (0014 point 13): a stream is not a long call; it needs reconnecting,
  backpressure and per-message limits that a single call has no place for.
- **Opening connections in a thread task** (0014 point 13): a thread task runs at most a minute and is terminated when it
  returns; a connection needs a home that lasts and is restarted, which is what a process is. The connections reuse
  the process threads' machinery, which thread tasks already share.
- **Connections in routes** (0014 point 13): a route answers a request in seconds; a connection held by a route would die
  with the container role's request handling and multiply per container.
- **Node's own `WebSocket`** (0014 point 13): it connects by host name, so a second lookup would sit between the address
  check and the connection. **Writing our own WebSocket protocol code**: `ws` was approved on 11 November 2026
  instead.
- **A bounce mailbox read over IMAP** (point 22): it needs a second set of credentials, a Return-Path SHADE controls
  (many SMTP relays rewrite it), and parsing bounce reports that differ per host. Much code for SMTP users who mostly
  send little; admins block such addresses by hand.
- **Trusting the bounce webhook's body** (point 22): anyone who finds the address could block a customer's mail.
  Confirming with the provider, as payments do, makes a forged event do nothing.
- **Polling Brevo only, no webhook** (point 22): simpler and nothing public, but a reminder could still go out within
  the hour. The schedule stays as the backstop.
- **Confirming each soft bounce with its own call** (point 22): Brevo's events endpoint allows 300 requests an hour on
  the general plans; one query an hour confirms them together.
- **Keeping a hash of erased addresses** (point 22): it keeps suppressions after an erase, but it is pseudonymous
  personal data, and [0017](0017-privacy-and-the-european-market.md) chose plain deletion.
- **Throwing for a blocked address** (point 22): every caller wraps `sendEmail` in `try/catch` and goes on; a thrown
  error would look like an outage. A result says what happened.
- **Blocking link mail too** (point 22): a person locked out because their mailbox was full once is worse than one more
  bounce.

- **Message formats in core's webhooks**: ties a message's look to webhooks' events, and plugins could not send a
  richer message of their own (Dimitri, 19 November 2026).
- **Each plugin sends to the chats itself**: every plugin would keep its own chat settings and secrets, and Matrix
  servers and webhooks are any host, which a plugin's `network` capability does not allow.
- **Each plugin's settings pick its channels**: the admin would set the same chat in every plugin; one screen with
  kinds per channel is the webhooks' model and easier to audit.
- **Calling them team chats, keeping "channels" for notify**: Slack, Discord and Matrix say channel; notify's ways are
  better named for what they are.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A job lost between a change and the queue (Redis down, a worker gone) | The job is written in the change's transaction (`queue_outbox`); the relay sends it again after an hour when it is not done; a claimed job not acked comes back after a minute | `shade/test/features/queue/server/queue.test.ts`: "writes a job only when its change commits", "sends each job to the queue once while it is in flight, again after an hour, and forgets it once done"; `shade/test/kernel/queue/consumer.test.ts`: "runs each job once, acks it and says it is done" |
| A failing job hammered | Retries wait 1, 2, 4 and 8 minutes, then stop | `consumer.test.ts`: "tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error" |
| A job that ran out of tries lost when Redis restarts | Recorded in Postgres where it belongs (a failed webhook delivery), before the job leaves the queue | `consumer.test.ts`: "tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error" |
| A job that ran out of tries lost when Redis restarts | Recorded in Postgres where it belongs (a failed form delivery), before the job leaves the queue | `deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try" |
| A forged webhook marking an order paid | The webhook only names a payment; the payments plugin fetches it from Mollie | shade-plugin-payments `test/server/mollie.test.ts`: "verifies a webhook by fetching back: only a payment id of Mollie's shape is asked about (decision 0002 point 9.9)"; `test/server/service.test.ts`: "follows Mollie on webhooks, and states each change once as an event", "refuses a webhook naming no Mollie payment, ignores one it does not know, and records both once a minute" |
| A payment of a lower amount counting as paid | A differing amount or currency counts as failed | shade-plugin-payments `service.test.ts`: "counts a payment of the wrong amount as failed" |
| A double charge on a retried checkout | One payment per idempotency key, also at the same moment | shade-plugin-payments `service.test.ts`: "starts a payment once per idempotency key, with the webhook address, for the plugin that calls", "gives two starts with the same key at the same moment one payment" |
| Refunding more than was paid, or twice | At most what is left; concurrent refunds recorded | shade-plugin-payments `service.test.ts`: "refunds at most what was paid, and records refunds made at the same moment", "keeps a refund Mollie made whose record was lost, and never refunds it twice" |
| An admin, or another plugin, pointing a plugin's provider inside the network | Only `SHADE_PROVIDER_URLS`, from the environment, names another address, and only for the plugin it names; a setting's origin stays https and public | `shade/test/features/plugin-manager/server/network.test.ts`: "calls the operator's address for the plugin's own provider inside the network, never for another plugin, and never from an admin's setting (point 3)"; `apps/api/test/config.test.ts`: "reads SHADE_PROVIDER_URLS as none by default, …" |
| A plugin reaching another plugin's payments | Each call reaches only the caller's own; a plugin that does not require payments calls nothing | shade-plugin-payments `service.test.ts`: "keeps a plugin to its own payments: …"; `shade/test/kernel/plugins/calls.test.ts`: "refuses a plugin that does not require the other, …" |
| A lost status when the shop fails or is off | Each change is an event, delivered durably: retried, kept while the plugin is off | `shade/test/features/events/` (the bus's durable delivery); shade-plugin-commerce `test/server/service.test.ts` |
| Email switched off under a plugin that needs it | The provider registry refuses | `shade/test/features/email/server/email.test.ts`: "refuses to switch email off while user accounts or a plugin need it …"; `shade/test/features/providers/server/registry.test.ts`: "says what still needs a provider: …" |
| A sign-in or reset link kept in the email log | Such emails are never kept | `email.test.ts`: "never keeps an email with a sign-in or reset link, not even to try again" |
| An email lost while the provider is down | Kept and tried again, then given up | `email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" |
| The last slot taken twice | A booked time is a hold, counted under a lock per resource (0002 point 21.5) | `shade/test/business/holds/server/holds.test.ts`: "never holds the last place twice when callers race" |
| A plugin reaching another plugin's opening hours or bookings | Time rules and holds are per plugin, the plugin from its context | `shade/test/business/time-rules/server/time-rules.test.ts`: "keeps each plugin to its own rules, and removes them"; `holds.test.ts`: "keeps each plugin to its own holds" |
| An untrusted plugin reaching another's kv or hosts it was not given | Its own store, its own hosts over https, never an address inside the server's network | `apps/api/test/sandbox/host.test.ts`: "runs the plugin, with its own storage and the editor who called", "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https"; `apps/api/test/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused" |
| A trusted plugin's outgoing calls going where it did not declare, or into the server's network | `pluginFetch`: its declared hosts or a setting's origin, https, public addresses only, redirects checked, 10 seconds and 5 MB | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside", "gives up on an answer over 5 MB or after 10 seconds, without counting a refusal" |
| A plugin of either kind reading or changing another plugin's kv, or a user's keys under another user | Keys by the plugin core made the context for (`pluginOfContext`), never one the plugin names; a user's keys under their account's id, apart from the plugin's own | `shade/test/features/kv/server/kv.test.ts`: "keeps one plugin from another's keys" |
| A plugin using kv it was not given, or past the quotas it was given | Every call checks the capability first (refusals counted for the plugin); a new key only under a lock per plugin, in the write's transaction | `kv.test.ts`: "checks the kv capability on every call, for both kinds of plugin", "keeps to its quota", "counts atomically under concurrent increments"; `host.test.ts`: "gives an untrusted plugin kv.increment only with the kv capability, atomically" |
| A user's keys kept after they asked to be forgotten or deleted their account | kv's privacy entry: found and erased with the person, deleted with the account | `kv.test.ts`: "exports and erases a user's keys with the user account"; `shade/test/features/accounts/server/users.test.ts`: "lets users delete their own account, audited; a stale session needs the password" |
| A schedule running twice at once on two replicas | One worker per due time and a Redis lease per run (the `Scheduler`) | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| A schedule run twice, or not at all, on a night the clocks change | `croner` 11.0.0 works out the next run time in the schedule's time zone through `Intl`; a time that occurs twice runs once, a time that doesn't exist runs at the jump | `shade/test/kernel/schedules/cron.test.ts`: "finds the next run in Europe/Amsterdam across both clock changes, once each"; `scheduler.test.ts`: "runs once on the night the clocks go back, and at the jump on the night they go forward", "runs a cron schedule once per due time across workers, in its time zone" |
| A cron expression read differently than its author meant (seconds, an alias, another dialect's extension) | Five fields only; anything else refused when the plugin loads | `cron.test.ts`: "refuses six fields, seconds and unknown names"; `shade/test/kernel/plugins/loader.test.ts`: "loads a cron schedule with its time zone, and refuses one it cannot read when the plugin loads (point 13)" |
| A user's, a team member's or a token's answer kept by a cache on the way, and served to someone else | `cache` only on public `GET` routes, refused at load and in a sandbox package; `no-store` on every other answer, set by SHADE after the handler, whatever it sent | `apps/api/test/http/plugin-answers.test.ts`: "sets the declared cache headers on public GET routes only, and no-store on user and session routes", "never caches an error, an answer other than 200, an answer that sets a cookie, or a route that is not GET", "gives an untrusted plugin's routes the same headers: its cache on public GET routes, the SVG policy, and none of its own"; `apps/api/test/http/controllers/plugins.user-routes.test.ts`: "never lets a user or token route be cached, even with a cache that got past the loader and headers of its own (point 18)"; `loader.test.ts`: "takes a cache on public GET routes only, never on user, session or token routes, and at most a day (point 18)"; `shade/test/features/plugin-manager/shared/untrusted.test.ts`: "takes a cache on public GET routes only, as a trusted plugin's route, and at most a day" |
| A plugin's SVG running script on SHADE's origin | SHADE's policy on every SVG answer (no script, `sandbox`) and `nosniff` on every answer, replacing the plugin's own | `plugin-answers.test.ts`: "serves a plugin's SVG with a CSP that runs no script"; e2e `shade/e2e/tests/plugins-untrusted.spec.ts`: "serves an untrusted plugin's SVG with its declared cache and a policy that runs no script" |
| A plugin failing while it says it is healthy, or hanging so it says nothing | Health measured by core from what it observes; a `health` check that gives no answer in time counts as unhealthy | `shade/test/features/plugin-manager/server/health.test.ts`: "builds a plugin's health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins alike", "counts a health check that gives no answer within its time limit as unhealthy", "raises the plugin-health alert once a plugin has been unhealthy for 10 minutes, once per stretch"; `scheduler.test.ts`: "says how each run ended, for the plugin's health, and not the due times it skipped" |
| A process escaping its memory limit, or restarting forever | Worker thread limits of at least 64 MB, the worker's memory budget, maximum restarts, backoff | `loader.test.ts`: "refuses a process with less than 64 MB, and gives one without memoryMb 64"; `apps/api/test/threads/thread-factory.test.ts`: "gives a process its heap limit, its plugin and process, and no environment", "says a process that runs out of memory ran out of memory, and keeps a thrown error's message"; `shade/test/kernel/processes/supervisor.test.ts`: "refuses to start a process beyond the worker's memory budget, with the reason as its status", "marks a process failed after its maximum restarts and starts it no more until an admin restarts it", "restarts a crashed process with exponential backoff and records backoff between starts"; `shade/test/kernel/backoff.test.ts`: "waits 1, 2, 4 … seconds, capped at five minutes, with at most 20 % jitter" |
| A process that hangs, or will not stop | A heartbeat every 5 s; three missed and the thread is terminated; a stop waits its stop timeout, then terminates | `supervisor.test.ts`: "terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash", "stops gracefully: aborts the signal, waits the stop timeout, then terminates"; `thread-factory.test.ts`: "carries ready and heartbeats, posts stop to end it gracefully, and terminates one that ignores it" |
| A singleton process running twice | A Redis lease, renewed while it runs; a lost renewal stops it at once | `supervisor.test.ts`: "runs a singleton process on one worker only", "starts it on another worker once the first one's lease expires", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases", "stops a singleton at once when its lease is lost" |
| A process doing more than its plugin's grants, or running as an admin | Its thread makes the plugin's own actor, with exactly its `uses` | `apps/api/test/threads/process-thread.test.ts`: "runs a trusted plugin's process as the plugin's own actor until it is stopped, then ends with code 0" |
| An untrusted plugin keeping work running | `processes` is not a part an untrusted plugin may have, and `process` is for trusted plugins only | `loader.test.ts`: "refuses processes in an untrusted plugin, as a part and as a capability (point 12)"; `shade/test/features/plugin-manager/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working" |
| A process that keeps failing without anyone noticing | Its state, restarts and last error on the Plugins page, each crash in the error log, an admin's Restart | `apps/api/test/bootstrap/processes.test.ts`: "records a crash in the error log as the plugin's, with the process as its scope", "runs a plugin's processes as its switch, its capability and an admin's Restart say, following the plugins message"; e2e `shade/e2e/tests/plugins-processes.spec.ts`: "shows an admin a plugin's processes with their state, restarts and last error, and restarts a failed one" |
| An untrusted plugin running code in a thread of the API | `threadTasks` is refused for untrusted plugins when they load, is no part an untrusted plugin may have, and the thread only imports the entries of the trusted plugins the API loaded at start | `shade/test/kernel/plugins/thread-tasks.test.ts`: "are for trusted plugins only: a record of functions under short names"; `apps/api/test/threads/task-thread.test.ts`: "answers with why it failed: the task threw, the manifest has no such task, the plugin isn't one the API loaded" |
| A plugin running another plugin's thread task, or naming itself another plugin | The plugin is the one core made the context for (`pluginOfContext`), never `ctx.plugin`, and only its own manifest's tasks are found | `thread-tasks.test.ts`: "throws for a call that can't be right: no plugin's context, a task the manifest lacks, a budget out of range" |
| A thread task holding up the API, running forever or eating its memory | A worker thread per run, terminated past its time budget (at most 60 s) and stopped at its heap limit (at most 512 MB); at most two at once per process, a waiting run timing out within its own budget | `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross", "runs at most maxThreads at once; …" |
| A thread task reading SHADE's secrets from its environment, or acting through SHADE's services | The thread gets an empty environment, no database, no context and no Redis | `task-threads.test.ts`: "gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers" |
| A webhook sent to an internal address | Only public addresses, over https, no redirects (`postWebhook`); an address an admin enters is checked again at each try | `shade/test/features/webhooks/server/webhooks.test.ts`: "never sends into the server's own network" |
| A forged or replayed webhook to a client's system | Each request signed with the address's own secret, over its id, timestamp and body (Standard Webhooks); the secret is sealed and shown once | `shade/test/features/webhooks/server/signing.test.ts`: "signs as the spec's example does", "gives each try its id, its own timestamp and the signature of both with the body"; `webhooks.test.ts`: "gives a new address its secret once, keeps it sealed, and audits changes", "sends a plugin's event with its change to the addresses that take it, signed, once delivered" |
| An event stream leaking another user's events | Each stream opens only after its route ran for that caller (rate limit, auth, handler); an update carries no data, only "ask again", so what the page sees is the route's answer to that caller | `apps/api/test/http/realtime.test.ts`: "streams a topic's updates to whoever may read the route, after the route ran, and only that topic's", "opens no stream for a call the route refuses, nor for one a user route doesn't let in" |
| Open streams used to tie up the API | Each stream counts against its route's rate limit, ends after five minutes, and one address keeps at most ten open per container | `realtime.test.ts`: "answers as usual while the optional realtime capability is off, and keeps how many streams one address opens in check" |
| A plugin's private file (an invoice) reached by someone who should not see it | Kept in Postgres, never served by SHADE; a plugin reaches only its own files, from the context SHADE gave its code, and serves them through its own routes after its own check | `shade/test/features/files/server/files.test.ts`: "keeps a plugin's files, replaces one by its key, lists them by prefix, and gives each plugin only its own", "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total"; `shade-plugin-commerce` `test/server/invoices.test.ts`: "makes an invoice when an order is paid, numbered without gaps, …" (the download needs `commerce.orders.read`) |
| A plugin filling the database with files | At most 25 MB a file and the declared `maxBytes` together, checked under a lock per plugin so writes at the same moment can't pass it | `files.test.ts`: "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total" |
| A reminder sent twice, or after it was called off or its plugin switched off | Each notification is claimed before it is sent, by its job or a test's run; calling it off takes its job back, and a call-off and a plugin that is off are checked when it is due | `shade/test/features/notify/server/notify.test.ts`: "sends at once, or keeps it for its time, moves it by its key, and sends it once when due", "calls one off by its key, plans nothing when its change rolls back, and skips one whose plugin is off when due" |
| A plugin sending messages it may not, or another plugin's | Only from the plugin's own context with the `notify` capability; keys are the plugin's own | `notify.test.ts`: "refuses a plugin without the capability, core's own contexts, a planned one without a key, and odd messages" |
| A notification sent through a notification method the person didn't opt into (batch C3) | A message's notification methods are only those the person chose, decided when it goes; every notification method but email needs that choice, whatever the plugin declares; files go by email only | `notify.test.ts`: "never takes a method the person did not opt into, though the plugin declares it and it is ready (threat: a method without opt-in)", "goes through the methods the person chose, decided when it goes, and only those the plugin declares" |
| Spoofed notification method choices: a plugin or visitor opting someone else in, or changing their choice (batch C3) | Only the signed-in user of the plugin's own user route reads or writes their own choice (`requestUserOf`, never an id from a body, a schedule or a public route); only among the notification methods that plugin declares; another plugin's notification methods stay as chosen | `preferences.test.ts`: "refuses anyone but the signed-in user of the request, a notification method the plugin does not offer, and a plugin without notify (threat: spoofed choices)" |
| A notification lost quietly when a chosen notification method is down (batch C3) | It falls back to email, written on the row; with no notification method at all it is refused (CONFLICT) or `failed` with the reason | `notify.test.ts`: "falls back to email when a chosen method is not ready, and fails visibly when nothing can take it" |
| A listener seeing a change that rolled back (0014 point 12) | Its job is written in the sender's transaction | `shade/test/features/webhooks/server/events.test.ts`: "reaches a listener after the sender's change commits, as the listener, with the sender's data only" |
| A listener acting with the sender's rights (0014 point 12) | It runs as its own actor (`asPlugin`) and gets only the event | `events.test.ts`: "reaches a listener after the sender's change commits, as the listener, with the sender's data only" |
| A listener that is off still acting (0014 point 12) | It is checked when its job runs: off or without the capability, nothing happens | `events.test.ts`: "is quiet while the listener is off, and in the error log as the listener's after its last try" |
| An untrusted plugin listening, or a plugin hearing what its consent doesn't list (0014 point 12) | `on` is refused for untrusted plugins and without the `subscribe` capability, whose lines are the events | `events.test.ts`: "refuses a listener of its own events, one without the capability, and odd listeners" |
| A plugin reaching an internal service (cloud metadata, the database) through a connection (0014 point 13) | The same address checks and pinning as `pluginFetch`; no redirect on upgrade | `shade/test/kernel/connections.test.ts` (refusals, internal and mixed answers, a literal address); `apps/api/test/threads/websocket-client.test.ts` (the connection goes to the checked address) |
| A plugin connecting somewhere the admin never agreed to (0014 point 13) | Hosts and protocols declared and shown on the consent screen; undeclared refused | `shade/test/features/plugin-manager/server/connections.test.ts` |
| A feed flooding the worker's memory (0014 point 13) | 1 MB per message, backpressure, idle timeout, the process's heap limit | `websocket-client.test.ts` (too large, too slow, idle, the hold reaching the socket); `shade/test/kernel/connections.test.ts` (a stream) |
| A plugin holding many connections (0014 point 13) | At most 8 per plugin per worker | `websocket-client.test.ts` (local and shared counts) |
| A token sent to the wrong host after a redirect (0014 point 13) | No redirects on upgrade; credentials only to their origin | `websocket-client.test.ts` (an upgrade) and `shade/test/kernel/connections.test.ts` (a stream), each answered with a redirect |
| A forged bounce webhook blocking someone's mail (point 22) | The body is only a hint; SHADE asks Brevo with its own key and drops what Brevo does not confirm | `shade/test/features/email/server/events.test.ts` |
| The bounce webhook's address guessed or replayed in bulk (point 22) | A random token per instance, sealed; its own rate limit; a wrong token answers 404 | `shade/test/features/email/server/events.test.ts`; the access sweep (`apps/api/test/sweep/access-table.ts`); e2e `shade/e2e/tests/email-bounces.spec.ts` |
| A plugin learning who bounced (point 22) | Plugins see only their own send result; no events, no list | `shade/test/features/email/server/suppressions.test.ts` (the result); nothing else is exported to plugins |
| Personal data in the webhook's body or the provider's diagnostic kept (point 22) | Only kind, address and message id read; only a short code kept; the body never stored | `shade/test/features/email/server/events.test.ts`, `suppressions.test.ts` |
| A blocked address kept forever (point 22) | Retention kind `email-suppressions`; found, exported and erased with the address | `suppressions.test.ts` |
| Bots or forged fields in a form | Published forms only, each field checked; honeypot and fill time | `plugins/forms/test/server/submit.test.ts`: "refuses what the form doesn't take, every field at once, in the page's language", "drops spam quietly and takes only published forms" |
| A CSV export running formulas in a spreadsheet | Formula-like values defused | `plugins/forms/test/server/inbox.test.ts`: "exports a form's submissions as CSV, by key, a formula defused, and audits it" |
| A team member locked out by a stale block (point 22) | Link mail always goes and lifts `hard` and `soft`; admins can unblock | `suppressions.test.ts` |
| The business silently missing form submissions (point 22) | Alert `email-suppressed` for team addresses (a form's addresses are not watched since batch E3a) | `shade/test/features/errors/server/alerts.test.ts`, `suppressions.test.ts` |
| A mail server's time-out misread as a hard bounce (point 22) | Only `EENVELOPE` with a 5xx `responseCode` counts; connection errors stay retries | `shade/test/features/email/server/drivers/smtp.test.ts` |
| Unsubscribe link forgery: one address unsubscribed by guessing another's link, or one link unsubscribing everything (point 24) | The token is 256 random bits of one subscription, looked up exactly and only within the plugin's own rows; any other token is NOT_FOUND | `shade/test/business/mailing-lists/server/subscriptions.test.ts`: "unsubscribes with one click, only that list and that address, and stops the mail" |
| A mail-bomb through sign-ups: one inbox filled, or the instance made to send mail at will (point 24) | One confirmation an hour per subscription and 200 an hour per plugin; the visitor is answered the same either way | `bulk.test.ts`: "sends one confirmation an hour per subscription and a few hundred per plugin, so sign-ups cannot fill an inbox" |
| Re-subscribing a suppressed address, or an old confirmation link joining someone who left (point 24) | A block refuses the sign-up with no mail; after an unsubscribe only a new confirmation joins; a link from before never does | `bulk.test.ts`: "never mails a bounced or complaining address again on any list, and refuses its sign-ups", "lets a person who left join again, but only through a new confirmation, and never mails them before it", "refuses a confirmation that is wrong, expired, from a link of another plugin, or from before the person left" |
| Bulk mail using up the room of transactional mail (point 24) | Bulk is logged as `bulk`, left out of the day's limit and capped per plugin on its own | `bulk.test.ts`: "keeps bulk mail out of the day's limit, so a confirmation of an order still goes", "has its own cap per plugin, which another plugin's mail and transactional mail never feel" |
| A plugin adding headers or its own unsubscribe link, or a header injected through a link (point 24) | Headers are set by core on the bulk door only; links are validated URLs (https), the subject is one line | `bulk.test.ts`: "cannot be reached through sendEmail: a plugin cannot add headers or call a mail bulk itself", "is for plugins with the email capability only, with https links, and a placeholder in the confirmation text" |
| Mail to someone who left while a failed bulk mail waited on the queue (point 24) | The queue checks the list again on every try | `bulk.test.ts`: "checks again when a failed bulk mail is tried again: someone who left meanwhile gets nothing" |
| An erased person mailed again after an import, or a readable address kept to stop it (point 24.6) | Erasing keeps only an HMAC of the address with a sealed key; sends, retries and imports check it; only the person's own confirmation lifts it | `shade/test/features/email/server/objections.test.ts`: "keeps only a keyed hash when a person who unsubscribed is erased, and refuses to import them again", "refuses a send even if a confirmed row came back for an objected address", "lifts the objection only when the person confirms a new sign-up themselves" |
| An erased person's objection lost when APP_SECRET is rotated (point 24.6) | The key is sealed, resealed by `rotate-secrets`; one no secret opens stops the send with an error | `objections.test.ts`: "keeps every objection valid across a rotation of APP_SECRET, once the old secret is gone", "fails loudly rather than mail an objected address when the key cannot be opened" |
| An import used to subscribe people who left or are blocked (point 24.7) | Blocked, objected and left addresses are skipped and only counted | `objections.test.ts`: "imports people who agreed elsewhere as confirmed, with the proof, but never anyone blocked or who left" |
| Subscribers' addresses shown to someone who may not read personal data (point 24.8) | The Lists reads need `private.read`; the tab and route are hidden and refused without it | `shade/test/business/mailing-lists/server/lists.test.ts`: "is for admins only, and answers NOT_FOUND for a list nobody is on"; the access sweep (`apps/api/test/sweep/access-table.ts`) |
| A value or an edit injecting placeholders, markup or header lines into a plugin's email (point 25) | Plain text only; values are filled once and never read as placeholders; the subject is one line of at most 200 characters; an edit may name only declared placeholders | `shade/test/features/email/server/plugin-templates.test.ts`: "fills the placeholders as plain text: a value is never read as a placeholder or as a new header line", "sends the admin's edited wording, refuses an edit that loses a required placeholder or names an unknown one, and goes back to the default" |
| A plugin reading or writing another plugin's, or core's, email wording (point 25) | `composePluginEmail` reads the declaration of the context's own plugin; an id that is one of core's is refused at load; editing needs `settings.update` | `plugin-templates.test.ts`: "is for the plugin that declared it, and every placeholder needs a value", "refuses a plugin whose declaration does not hold together", "shows them on the Messages screen in a group of their own, named by the plugin, and only while the plugin is on" |
| A plugin's own records left on an address that changed, or a plugin learning addresses it should not (point 25) | The change is an event heard with `subscribe`, in the full view for trusted plugins only; no external view | `shade/test/features/team/server/password-links.test.ts`: "announces a changed address as an event, for the plugins whose records follow it (point 25)" |

| Threat | Answer | Test |
|---|---|---|
| A visitor's words become a mention (`@everyone`, `<!channel>`), markup or a link in the chat | Every part is escaped for its chat; Discord's mentions are parsed for nobody | `channels.test.ts`, "drawn for its chat and escaped" |
| A plugin posts to a chat no admin chose for it | Plugins name kinds, never channels; only kinds it declares | `channels.test.ts`, "sends a plugin's message" |
| A channel's address points into the server's own network | The kernel's way out refuses private addresses | `channels.test.ts`, "never sends into the server's own network" |
| A Slack or Discord address, or a Matrix token, leaks from the screen or the API | Sealed with the vault, never in an answer | `channels.test.ts`, "keeps each chat's secret sealed" |
| A message sent for a change that rolled back | Written in the change's transaction | `channels.test.ts`, "sends a plugin's message" |
| An editor redirects messages | `plugins.manage` only, audited | `channels.test.ts`, "keeps channels to admins" |

## Consequences
- Plugins stay small and consistent: one payment integration, one email provider, one form inbox.
- The providers' interfaces are contracts several plugins rely on; they are in the SDK's contract
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). Each new capability and context member (`connections`, now `network`'s streams,
  `SendEmailResult`, `PluginEvent`) was a direct change of the contract with a release note, as allowed until 0.1.0.
- A plugin declares the `email` or `users` capability instead of a `services` key, and a manifest with
  `services` is refused at load. The provider settings are checked in the provider registry (`features/providers`),
  fed from the declaration.
- `nodemailer` is a dependency of every instance; Brevo needs none. The client picks either driver on the Email screen,
  SMTP preselected.
- The plugin-specific notes of old 0006 and old 0012 are documented in shade-docs (`content/3.guide/6.plugins/3.shop.md`
  and `2.appointments.md`), not in the plugins' repositories, which hold a README only. Kept here so they are not lost:
  commerce's checkout locks stock in SKU order and its CONFLICT names what is short; an oversold order is never
  refunded silently; a pending order is released when its payment fails, is cancelled or expires, and a schedule
  releases expired reservations; stock never goes below what is reserved; it offers a products data source, four
  starter components for the website editor (product grid, add to cart, cart and checkout, order status), and a cart
  kept by the shop, the browser keeping only a reference, that checks out with an idempotency key. Appointments'
  booking has a honeypot, a fill-time check and a rate limit.
- `croner` 11.0.0 is a dependency of `shade`, pinned exactly.
- Following the clock-change rule exactly, a schedule that runs every hour or more often pauses for the hour the clocks
  go back, since every time in it occurs twice.
- A process's thread loads SHADE's server code before the plugin's own: about 30 MB of its heap (measured 23 October
  2026; 32 MB ran out of memory as the thread started). So a process's `memoryMb` is at least 64 and 64 when it gives
  none (Dimitri, 23 October 2026); the most stays 256, and the worker's `SHADE_PROCESSES_MEMORY_MB` budget stays
  192 MB, three processes at the default. A declaration below 64 is refused when the plugin loads and at build, saying
  so.
- A thread task's run imports the plugin's entry, and with it SHADE's server code, in a fresh thread: slower to start
  than core's accessibility thread was, which imported only `@shadestack/a11y` (a run of the website's check pays it
  on every publish and every draft check). `resourceLimits` caps the V8 heap only, as for processes (point 12); a
  native crash in a thread takes its container down, and the host's restart policy brings it back.
- The queue's first plugin-facing user was events between plugins (0014 point 12); plugins' own jobs (point 15) follow the
  same path.
- Device feeds, price streams and chat services can be integrated by a trusted plugin's process (0014 point 13). `ws` is a
  dependency of `apps/api`, shared with the visitors' sockets ([0014](0014-one-event-bus-and-realtime.md) point 15).
- An SMTP user gets fewer pointless retries but still reads late bounces in their own mailbox; a Brevo user pastes one
  more address into Brevo. The docs' email page (shade-docs `content/3.guide/5.services/1.email.md`) explains bounces
  for both drivers (point 22).
- `EmailDriver.send` returns a result and `sendEmail` resolves to one: the plugins that call it needed no change
  (point 22).

## Revisit when
- A second provider of any capability is needed (Stripe, another mail API, another channel): write it as a driver;
  another mail API brings its own `parseEvent` and `confirmEvent` (point 22).
- Background work outgrows one worker container (several worker containers may run,
  [0004](0004-an-instance.md)).
- An admin's per-form connection of forms to plugins, with a resend and a webhook consent, is wanted (after 0.1.0).
- Team members' screens need live updates (0014 point 11), or an untrusted plugin needs to listen to events (0014 point 12).
- A client needs a protocol other than WebSocket or an HTTP stream (0014 point 13).
- An untrusted plugin needs a feed: then a bounded, pull-based form through the sandbox, not `network`'s streams
  (0014 point 13).
- The newsletter is built: `List-Unsubscribe` headers and its own unsubscribe list, perhaps `unsubscribed` as a reason
  (point 22.8).

- A second, different plugin sends messages (commerce's orders): the SDK part leaves experimental.
- A chat needs more than a webhook address or a token (OAuth apps, threads, replies from the chat).
