# 0013 — Capabilities SHADE gives plugins, and channels

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built; payments (point 3) and forms (point 6) through their official plugins. Not built: the forms plugin registers no address watcher yet, so a form's notification addresses are not watched (point 22.3); Caddy's `CDN-Cache-Control` (point 18, [0016](0016-frontends-and-the-rendering-core.md) point 11). Bulk mail (point 24), plugins' editable emails (point 25) and channels (point 33) are experimental in the SDK. How it is built: `shade/modules/email/email/README.md`, `shade/kernel/providers/README.md`, `shade/kernel/queue/README.md`, `shade/modules/kv/kv/README.md`, `shade/modules/cache/cache/README.md`, `shade/modules/files/files/README.md`, `shade/modules/webhooks/webhooks/README.md`, `shade/modules/notify/notify/README.md`, `shade/modules/channels/channels/README.md`, `shade/modules/operations/health/README.md`, `shade/modules/packages/packages/README.md`, `shade/modules/business/mailing-lists` and `shade/kernel/README.md`. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 12, 16, 17 and 21; the body changes with the batch that builds each. Changes: [history](history/0013.md).

## Context
Plugins cover many kinds of client systems, and several need the same building blocks: a shop, bookings, event tickets
and donations all take payments; forms, orders and bookings all send email. Built per plugin, each would be solved
again, differently, and each copy would be a new place for a security mistake. So core offers them, and a plugin calls
one small interface. Each is a **capability** with a **provider** in the kernel or a module; the words, and what each replaced,
are the glossary's (shade-docs `content/1.start/3.glossary.md`). Some of old 0012's services left core: redirects to the
website plugin ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), analytics to its official plugin and consent to
[0017](0017-privacy-and-the-european-market.md), site search to Pagefind in a frontend's build
([0016](0016-frontends-and-the-rendering-core.md)), accounts to [0009](0009-signing-in.md). Each capability chosen on
20 October 2026 was built with its first user.

Redis is on every instance ([0004](0004-an-instance.md), [0007](0007-postgres-and-redis.md)) and holds work in flight,
never records, reached through the kernel's ports. Background work runs on the worker container role, with no fallback to
the admin's: nothing is live, and the deployment template always has a worker. A plugin calls out through one gate
(`shade/kernel/outbound.ts`, [0011](0011-trusted-and-untrusted-plugins.md) point 13): https, a declared host, a checked
public address pinned against DNS rebinding, at most five redirects, 10 seconds and 5 MB per call; a connection that
stays open is [0014](0014-one-event-bus-and-realtime.md) point 13. What "channel" means, and notify's notification
methods: [0002](0002-what-belongs-in-core.md) point 9.6.

## What it decides
### How every capability is made
1. **Capability settings in one place**: one shared table, secrets (an SMTP password, an API key) sealed with the vault;
   in tests and development a driver can be replaced. Each capability's interface is part of the SDK's contract
   ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
2. **A plugin declares each capability it uses**, with its parameters, in its `capabilities` declaration
   ([0011](0011-trusted-and-untrusted-plugins.md)), and the consent shows them. Needing email or accounts is a
   capability; a manifest with a `services` key is refused. Each definition says whether untrusted plugins may have it
   (0011 point 11): `queue`, `webhooks`, `files`, `events`, `process` and `network`'s streams are trusted only;
   `realtime` and `notify` are for both (0011 point 21); cache headers (point 18) and health (point 19) hold for both.

### The capabilities
3. **Payments through a hosted checkout, in the official payments plugin** ([0002](0002-what-belongs-in-core.md) point
   9.7). Card data never touches the instance, keeping it out of PCI DSS scope beyond the simplest questionnaire; the
   provider is the one outside service a shop cannot avoid, and it is the client's own account. The plugin's part is
   [payments:0001](https://github.com/shadehq-dev/shade-plugin-payments/blob/main/docs/decisions/0001-payments-through-a-hosted-checkout.md) points 1 to 5.
   - Core keeps the safety parts every money-touching plugin needs: idempotency, incoming webhook verification by
     fetching back, and the money type (0002 point 21.2).
   - A checkout validates the cart and the stock, reserves the stock in a transaction, starts the payment and redirects
     to the provider; how a shop does it is the commerce plugin's. Kept from old 0006: stock is locked in SKU order and a
     CONFLICT names what is short; an oversold order is never refunded silently; a pending order is released when its
     payment fails, is cancelled or expires, and a schedule releases expired reservations; stock never goes below what
     is reserved; the cart is kept by the shop, the browser holding only a reference, and checks out with an idempotency
     key. Appointments' booking has a honeypot, a fill-time check and a rate limit.
   - For tests and proxies, only the operator's environment may name another address for a plugin's own provider; that
     plugin alone may call it, over http and inside the network too, never from an admin's setting. The site tests run a
     whole purchase against a local stand-in this way.
   - Trusted plugins only (calls between plugins are, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 20).
4. **Email.** Plain text only. A plugin's mail is labelled with the plugin from its context, never a label it names. A
   send resolves to what was sent and what was suppressed (point 22), and throws when email is not set up. A failed send
   is a queued job, tried again, then given up ([0007](0007-postgres-and-redis.md) point 8.2); the test email fails at
   once. At most 5 attachments, 10 MB together. **SMTP (nodemailer) is the default driver** (Dimitri, 20 October
   2026), always encrypted, so a client uses any provider they have (an EU host, Microsoft 365, Scaleway TEM); **Brevo**
   (EU, France) is a second, and another mail API is another driver when a client needs it. The log keeps no body, and mail with a sign-in or reset link is
   never kept, not even to retry (retention: 0017). Admins test email on the Email screen; it cannot be switched off
   while accounts or a plugin need it. Untrusted plugins mail only the instance's admins and learn only counts.
5. **Calendars and availability: split** (0002 point 22). Core's calendars part and capability are gone. When something
   is open is the business layer's time rules (0002 point 21.4); what is taken is holds (0002 point 21.5), a booked time a
   confirmed hold under a lock per resource, so the last place is never taken twice; slot length, places, buffer, notice
   and horizon are the appointments plugin's. One time zone per site still holds for every rule (one instance is one
   business), handled with `Intl` alone; clock changes are tested.
6. **Forms: the official forms plugin owns the builder and the intake** (the contact form plugin merged into it, old
   0025; Dimitri, 21 October 2026). Core has no forms feature, table, route, manifest part or capability. The plugin's part
   is [forms:0001](https://github.com/shadehq-dev/shade-plugin-forms/blob/main/docs/decisions/0001-the-forms-plugin-owns-the-builder-and-the-intake.md) points 1 to 5.
7. **Media storage drivers**: a local volume or S3 ([0008](0008-content.md)). Private files (point 17) do not use them:
   what they hold is served.
8. **Retention and privacy are capabilities core keeps**: a plugin registers its kinds of personal data and its sources,
   and core purges and exports them ([0017](0017-privacy-and-the-european-market.md)).
9. **`kv` for untrusted plugins**: each has its own store, answered by point 14's service as the plugin itself, so the
   quotas and rules are the trusted plugins'.
10. **Schedules** run on an interval or by a cron expression (point 13), on the worker, as the plugin's own actor, each
    run one transaction; with several workers one takes each due time under a Redis lease, and a lost lease aborts and
    rolls the run back. A due time is skipped while the previous run goes on, and for a plugin that is off; errors go to
    the error log. An untrusted plugin's schedules run on the same scheduler, each a call into its sandbox (0011 point
    20). "Job" means only a queued job (point 15).
11. **Cross-origin public routes**: a public route may allow being loaded from other sites (a script such as
    analytics').
12. **Processes** (trusted plugins only): long-running work a plugin declares (a connection to a device, a queue
    consumer), on the worker only, each in a worker thread with a memory limit, restarted with backoff up to a maximum,
    stopped gracefully, watched by a heartbeat. A singleton runs once per instance through a Redis lease. A thread runs
    the process as the plugin's own actor, with its own small pool and no environment. A process's memory is at least
    64 MB, since the thread loads SHADE's server code first (about 30 MB): 64 by default, at most 256, within the
    worker's budget of 192. What runs follows the plugin switch and an admin's audited Restart; each process's state
    shows on the Plugins page and each crash in the error log. The kernel's scheduler, process supervisor and queue
    consumer use the ports only, and "worker" stays out of their names. A process may hold long-lived connections
    (0014 point 13), with `ws` shared with the visitors' sockets. The numbers: `shade/kernel/README.md`.
13. **Cron schedules**: five fields with the usual lists, ranges, steps and names; seconds, aliases and other dialects'
    extensions are refused at load. An expression runs in its own time zone or the site's, a change of the site's
    applying from the next due time. On the nights the clocks change, a repeated time runs once (the first) and a
    missing one at the jump, so an hourly schedule pauses for the hour the clocks go back. The `croner` library (MIT,
    no dependencies, `Intl`), pinned exactly, only works out the next time; SHADE's scheduler decides who runs. A
    schedule's capability line names its expression and time zone, so changing either asks again.
14. **`kv` for every plugin**, in Postgres (durable, in backups, found and erased by privacy), with atomic counters.
    Redis may only speed up counters and expiring keys, holding nothing kv can't rebuild; it holds nothing yet. The
    plugin is the one core made the context for, never one it names. Every call checks the capability and its quotas
    (10 000 keys by default, at most 100 000; values 256 KB, at most 1 MB), a new key under a lock per plugin. An account's
    keys are found, exported and erased with them; untrusted plugins keep nothing about a person in kv. Expired keys
    are purged every 15 minutes, keys older than the declared retention kind with retention; uninstalling backs up
    then deletes. kv is not a cache: what a trusted plugin can
    rebuild goes in its cache in Redis, cleared when its content changes ([0007](0007-postgres-and-redis.md) point 3).
15. **A job queue with retries**: a job is written in the transaction of the change that asks for it, so none is lost
    with Redis; a relay sends it to Redis and again when Redis lost it; the worker runs it with backoff. A job past its
    retries shows where it belongs (a failed webhook delivery on the Webhooks screen, sent again from there) and on its
    plugin's health card, not in a dead-letter list (Dimitri, 31 October 2026). A job may wait until a time and carry a
    key, one waiting per key (0007 point 8). Trusted plugins declare their own kinds of job; untrusted plugins get no
    queue, since its work outlives the sandbox's limits (0011 point 21).
16. **Outgoing signed webhooks** (trusted plugins only): an admin sets up addresses on one Webhooks screen, each with
    the events it takes (core's and those of plugins that are on and declare the capability) and its delivery log with
    Send again. Each request is signed per the Standard Webhooks spec with a secret per address, sealed and shown once.
    An entry's drafts go only where an admin asked, with a warning; an event whose view holds personal data says so.
    The webhooks are a durable subscriber of the event bus ([0014](0014-one-event-bus-and-realtime.md)): one delivery
    and job per address, six tries over about half an hour, https and public addresses only, no redirects, the address
    checked at each try. The log keeps 30 days by default and is found and erased with a person it names. The same
    events reach the trusted plugins that listen (0014 point 12) after the sender's change commits.
17. **Private file storage per plugin** (trusted plugins only, until untrusted plugins have a personal data part, 0011
    point 21), in Postgres, not on the media drivers, which serve what they hold. A file is never served by SHADE, is
    saved in the transaction of its change (an invoice exactly when its order is paid) and is in every backup. At most
    25 MB a file, and a plugin's declared `maxBytes`, at most 1 GB, under a lock: enough for invoices, labels, UBL
    files and signatures; a plugin that needs large files (video) brings this point back. A plugin reaches only its own files and serves them through its
    own routes after its own check; files follow its retention kind and privacy, and leave with it. The shop numbers
    invoices in an unbroken series per year, attaches the PDF, makes a credit invoice per refund, with a writer of its own.
18. **Cache headers on routes** (trusted and untrusted plugins alike): a public `GET` route may declare how long its
    answer may be cached, up to a day, as part of its `http` line. SHADE sets the headers after the handler: public
    caching only on a 200 that sets no cookie, `no-store` on everything else (account, session and token routes, errors);
    no `private` cache. The plugin's own cache headers are dropped; an SVG answer gets a policy that runs no script,
    every answer `nosniff` ([0018](0018-errors-alerts-and-security-testing.md)). An untrusted plugin may answer SVG
    besides JSON and plain text, never HTML. Purging caches in front of frontends is 0016 point 11.
19. **Health per plugin**, measured by SHADE, not reported: its processes, its schedules' last runs, 10 or more errors
    in this hour and the last (browsers' left out), and its failed form deliveries, webhooks and given-up jobs of the
    past week, for trusted and untrusted plugins alike. A plugin may add its own check, called every 5 minutes with 10
    seconds to answer; no answer or a throw is unhealthy. Unhealthy for 10 minutes raises the `package-health` alert of
    0018 once per stretch, never quoting the plugin's note. Health is no capability: watching gives the plugin nothing.
20. **Notifications**: one interface, at once or at a set time (a queued job, 0007 point 8.3), moved by the plugin's
    own key, called off, claimed before sending so never sent twice, and only while the plugin is on with the capability.
    - Notification methods (0002 point 9.6) each name their provider and work while it is ready; email is the first,
      covered by `notify` itself. Others (WhatsApp, SMS) come with their provider's first plugin. A blocked address is
      `skipped` (point 22.6).
    - A message goes through the methods the person chose, decided when it goes, among those the plugin declares;
      email when they chose nothing. The choice is their opt-in, kept and erased with their account (0017 point 3);
      every method but email needs it. When none can take it, email, written on the row; when email can't either, a
      CONFLICT or `failed`. Files go by email only. Only the signed-in account of the plugin's own account route reads or
      changes their choice.
    - Planned messages are found and erased with their person, purged 30 days after they end, deleted with the plugin.
    - Untrusted plugins notify the instance's admins only, at most 50 (0011 point 21).
    - The appointments plugin plans a reminder with each booking, in its transaction (24 hours before by default, 0 for
      none, none for an appointment sooner), with when, where and the cancel link; it is called off with a cancellation,
      can't be turned off apart from the booking, and goes through the visitor's chosen method, chosen when signed in.
21. **Thread tasks** (trusted plugins only): work a plugin runs in a worker thread with a time budget (at most 60 s)
    and a memory budget (64 to 512 MB, 256 by default), so a slow run never holds up the API's event loop; the website's
    accessibility check is the first ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md),
    [0015](0015-pages-are-typed-data.md)). A task is a function of plain data under a short name; it is no capability,
    since it gives a trusted plugin nothing it couldn't do already. Only the calling plugin's own tasks run, the plugin
    found from its context. At most two run at once per API process. The thread gets no database, context, Redis or
    environment, so SHADE's secrets are not handed to it. It loads SHADE's code with the plugin's entry, so it starts
    slower; the limit caps the heap only, and a native crash takes its container down for the host to restart.
22. **Bounces and complaints for SHADE's email**: mail that keeps going to dead or unwilling addresses hurts the
    sender's reputation, and then the business's own mail lands in spam too. So SHADE learns which addresses bounce or
    complain, stops mailing them, and still sends what a person just asked for.
    - **22.1 How SHADE learns of it, per driver.** Brevo's webhook is only a hint, at a random sealed token address with
      its own rate limit, since Brevo does not sign it; SHADE reads only the event, address and message id and asks
      Brevo's API whether it happened, as payments ask Mollie, keeping to Brevo's limits (hard bounces and complaints
      one call each, soft bounces together once an hour, an hourly backstop). An SMTP server's 5xx to a recipient is a
      hard bounce, not retried; a 4xx and connection errors stay retries. Later bounces go to the sender's mailbox,
      which SHADE does not read; the docs say so, and an admin blocks such an address by hand (22.5).
    - **22.2 A suppression list per address**, with no message text. A hard bounce, complaint or an admin's block holds
      until an admin lifts it, or (hard only) a link mail is delivered (22.3); three soft bounces in seven days block
      for seven days. A complaint is the strongest reason and never weakened, then an admin's block, then a hard bounce;
      a soft bounce on an address blocked otherwise only moves its last time.
    - **22.3 What stops and what still goes.** Mail with a link (a reset, an invitation, account mail) always goes, and
      once delivered lifts a hard or soft block (a complaint stays until an admin lifts it). Everything else skips a
      blocked address and logs it `suppressed`: a message to several goes to the others, one with none left is not
      sent, and the test email to a blocked address is refused, saying so. A blocked address someone relies on raises
      the `email-suppressed` alert (0018 point 7: listed, emailed to the other admins, once an hour), since the business
      must hear that its own inbox is not getting mail; it names "the team member Ann", never the address. The forms plugin registers no watcher yet, so a form's addresses are not watched.
    - **22.4 The email log** keeps the provider's message id and the statuses `suppressed`, `bounced` and `complained`,
      which the Email screen's status filter has.
    - **22.5 The admin.** A Blocked addresses card on the Email screen, with Unblock and Block an address, audited with
      the entry's id, never the address; the Brevo card shows its webhook address and whether events arrive.
    - **22.6 What plugins see.** No new capability: a send says what was suppressed and never throws for it; notify marks
      a planned message `skipped`. Plugins get no bounce events and not the list; untrusted plugins get counts only.
    - **22.7 Personal data.** The list is found, exported and erased with the address (erasing it means mail may reach
      it again, and the label says so), kept 365 days by default, at least 30. The webhook's body is never stored.
    - **22.8 No `List-Unsubscribe` for transactional mail**: everything SHADE sends is transactional; RFC 8058 applies
      to marketing mail, which point 24 covers.
23. **The wording of SHADE's own emails, edited by admins**: subject and text per language, with a way back to the
    default; still plain text.
    - **23.1 The emails** are core's team, account and alert mails, each with its placeholders and a default in
      English and Dutch; the test email is not one, and a plugin's mail is its own text (point 25).
    - **23.2 Languages**: English and Dutch can be edited, chosen as before (a team member's admin language, else the
      site's; an account's by the page they came from); another site language gets the English text. Editing more
      languages, with a default to fall back on, is a later step.
    - **23.3 Stored**: only an edited version per email and language, saved against the version the form loaded so no
      one's change is overwritten; one that no longer fits after an update is passed over for the default and logged.
      The instance export carries them (0007 point 11).
    - **23.4 Placeholders**: a save that names an unknown placeholder or loses a required one (every link, and what a
      security notice is about) is refused. Values are filled once, as plain text; the subject is one line of at most
      200 characters; a line holding only an empty placeholder goes.
    - **23.5 The admin**: the Messages screen, grouped, with a tab per language, a preview, Reset to default and a test
      to the admin's own address only; admins only, with the session, never a token ([0010](0010-permissions.md) point
      14); audited.
    - **23.6 Plugins**: point 25.
24. **Bulk mail rules** (experimental until a second, different plugin uses them, 0012 point 6). Marketing mail has rules
    transactional mail does not. The lists are the business layer's mailing lists, per contact (0002 point 21.1).
    - **24.1 Two kinds of mail, two doors.** Transactional mail never waits for a list; a plugin's list mail goes only
      through the bulk door, which core marks as bulk. Bulk mail is not counted toward the emails-per-day limit
      ([0004](0004-an-instance.md) points 15.1 and 15.4) and has its own cap, 5000 a day per plugin, so a newsletter never takes the room
      of an order confirmation. Trusted plugins with `email` only; core's own code has no lists.
    - **24.2 Double opt-in with proof**: the consent text as the person saw it, where and when they asked, when they
      confirmed; no IP address or user agent. The token is 256 random bits, stored hashed, valid seven days, and a link
      from before an unsubscribe never joins them again. The confirmation is confirmed by `POST`, as scanners follow `GET`.
    - **24.3 One click and the headers**: every bulk mail has RFC 8058 one-click `List-Unsubscribe`, `Precedence: bulk`
      and the link in a footer; one message per subscriber, each link unsubscribing one address from one list.
    - **24.4 Suppression per list**: only confirmed people get bulk mail; a hard bounce or complaint ends every
      subscription of the address and a standing block refuses a sign-up; a retry checks the list again.
    - **24.5 Against sign-up abuse**: one confirmation an hour per subscription and 200 an hour per plugin; the visitor
      is answered the same whatever happened, so it never says whether an address is known.
    - **24.6 Privacy**: subscriptions are personal data; an unconfirmed sign-up is purged after 30 days. Erasing someone
      who unsubscribed or complained keeps only a keyed hash of the address (GDPR Art. 21(3)), checked before every bulk
      send, retry and import across all lists; only their own confirmation of a new sign-up lifts it. The key is derived
      once and kept sealed, resealed on rotation (0007 point 12), so the hashes survive; one no secret opens stops the
      send with an error. An instance export carries no key.
    - **24.7 Imports** add people who agreed elsewhere as confirmed, with the plugin's proof, at most 1000 a call, never a
      blocked, objected or departed address, answering counts only.
    - **24.8 The Lists screen**: read only, counts per status, each plugin's bulk mail against its cap, kept objections;
      it shows addresses, so it needs `private.read`.
    - **24.9 Not covered**: per-person open and click tracking, a provider's own contact lists, a separate sending address.
25. **Editable emails and address watchers for plugins** (experimental until a second, different plugin uses them;
    commerce's order and appointments' booking confirmations are the first two).
    - **25.1 Templates**: a plugin declares its emails by key, with a title, description, placeholders and default
      subject and body in `en` and `nl`; the loader refuses one that does not hold together or takes a core id. Edits are
      stored, checked and audited as core's (point 23.3), shown in a Plugins group only while the plugin is on.
    - **25.2 Writing one** gives the edited wording or the default, filled as core's (point 23.4), from the context's own
      plugin only; a declared placeholder without a value throws.
    - **25.3 Address watchers are events**: a team member's changed address is an event on the bus (0014), heard with
      `subscribe` in its full view, with no external view since it is personal. Accounts' address changes come with that
      feature. The blocked-address watchers of point 22 stay core's own.
    - **25.4 Not covered**: HTML or rich text, more languages than English and Dutch, a plugin's data in attachments.
26. **A module of its own, Channels**: core owns the transport to the team's chats, a plugin its message (Dimitri, 19
    November 2026). An admin adds the chats (a Slack or Discord channel by its incoming
    webhook's address, a Matrix room with a bot's token, or a generic webhook). Admins only, as webhooks (point 16).
    Always on: a site with no channel sends nothing.
27. **Plugins declare their kinds of message** in their `channels` capability, each a line of the consent. An admin ticks
    which kinds a channel takes; a plugin never names a channel, and a kind no channel takes goes nowhere. Trusted only.
28. **The plugin writes the message, core draws it**: plain text in parts (a title, text, fields, sections, one link, a
    status), drawn in each chat's syntax and escaped there, so a visitor's words never become markup, a mention or a
    link. A generic webhook gets the structure as JSON, signed as webhooks are.
29. **Two layouts**: `compact` (title and link) and `detailed`, the default, with the status as a colour where it can.
30. **Sent with the change, delivered on the queue**: written in the change's transaction and sent by the worker through
    the kernel's way out (https, public addresses, pinned, no redirects, a breaker per host, 0018 point 13). Six tries
    over about half an hour; a failed one is in the error log and the channel's log, to send again. Admins can test.
31. **Secrets stay sealed**: a Slack or Discord address and a Matrix token are secrets, never shown again and kept when a
    change leaves them out; a generic webhook's signing secret is shown once. All are resealed on rotation (0007 point 12).
32. **What it keeps**: each message as sent, purged after 30 days by default, found and erased with a person it names
    (0017). A plugin should still send links, not personal data: the forms plugin sends the form's title, when, and a
    link to the inbox, never the answers.
33. **Experimental in the SDK** until a second, different plugin uses it (0012 point 6): commerce's order messages, later.

## Rejected alternatives
- **Capabilities as plugins**, or **a plugin depending on another for payments**: one payment integration should serve
  every plugin that charges money, and a plugin must be able to count on it.
- **A `services` list beside the capabilities**: two lists for one question, what a plugin needs.
- **A `source` argument naming the plugin**: the plugin is the one in its context, so it can't name another.
- **The form builder or the intake in core**: how a form looks and is received belongs to a plugin.
- **Card data on the server**: it would pull the instance into PCI DSS scope.
- **Rich HTML email**: plain text only; no HTML templates to sanitise (point 23 is plain text too).
- **A date library**: `Intl` handles the time zones. **`cron-parser`**: it pulls in luxon, a date library.
- **A cron parser of SHADE's own**: it would get the clock changes wrong, running a schedule twice or not at all.
- **Health only as each plugin reports it**: a plugin that hangs reports nothing, and a failing one could say it is
  fine. **Health as a capability**: it gives the plugin nothing to agree to.
- **A time zone per calendar**: one instance is one business.
- **Core connecting forms to plugins** (a per-form connection, resend and log): plugins hear the event and filter on the
  form (0014 point 10; Dimitri, 18 November 2026).
- **Redis as the store of dead letters or delivery logs**: they must survive and be exported (0007).
- **A dead-letter list of its own**: a failed job shows where it belongs and on its plugin's health card.
- **Private files on the media drivers**: a private file would be one guessed address away from anyone.
- **Processes for untrusted plugins**: long-running code needs the trust of the process.
- **Thread tasks as named module files**: a server package is one bundled file, so no other file is there to start.
  **A fixed check per use in core**: it kept the website editor's checker inside core.
- **Schedules or processes on the admin container role when no worker runs**: nothing is live; the template always has
  a worker, and the admin says clearly when none answers.
- **Building capabilities only with their first user**: authors would find a primitive missing, each shaped by one
  plugin (0002 point 2).
- **Plugins calling each other's functions** (0014 point 12): it ties their versions and runs code with another's rights.
- **Listening to SHADE's own webhooks over the network**: it leaves the server and needs an address and secret for nothing.
- **Listeners inside the change's transaction**: a slow or failing listener would hold up or undo the sender's change.
- **Trusted plugins opening sockets themselves** (0014 point 13): it bypasses the address rules, consent and limits.
- **Raising `pluginFetch`'s timeout and size**: a stream needs reconnecting, backpressure and per-message limits.
- **Connections in a thread task**: it lasts at most a minute; a connection needs a home that lasts, a process.
- **Connections in routes**: a route answers in seconds and would multiply connections per container.
- **Node's own `WebSocket`**: a second lookup would sit between the address check and the connection. **Our own
  WebSocket code**: `ws` was approved on 11 November 2026 instead.
- **A bounce mailbox read over IMAP** (point 22): second credentials, a Return-Path SHADE controls and bounce formats
  per host, for users who mostly send little.
- **Trusting the bounce webhook's body**: anyone with the address could block a customer's mail.
- **Polling Brevo only**: a reminder could still go out within the hour; the schedule stays as the backstop.
- **Confirming each soft bounce with its own call**: Brevo's events endpoint allows 300 requests an hour.
- **Keeping a hash of erased addresses for suppressions**: pseudonymous personal data; 0017 chose plain deletion.
- **Throwing for a blocked address**: callers catch and go on, so a throw would look like an outage.
- **Blocking link mail too**: a person locked out over a full mailbox once is worse than one more bounce.
- **Message formats in core's webhooks**: it ties a message's look to webhooks, and plugins could not send richer
  messages of their own (Dimitri, 19 November 2026).
- **Each plugin sending to the chats itself**: its own settings and secrets each, and chat hosts `network` does not allow.
- **Each plugin's settings picking its channels**: the same chat set in every plugin; one screen is easier to audit.
- **Calling them team chats, keeping "channels" for notify**: the chats say channel; notify's ways are named for what
  they are.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A job lost between a change and the queue (Redis down, a worker gone) | The job is written in the change's transaction (`queue_outbox`); the relay sends it again after an hour when it is not done; a claimed job not acked comes back after a minute | `shade/test/kernel/queue/queue.test.ts`: "writes a job only when its change commits", "sends each job to the queue once while it is in flight, again after an hour, and forgets it once done"; `shade/test/kernel/queue/consumer.test.ts`: "runs each job once, acks it and says it is done" |
| A failing job hammered | Retries wait 1, 2, 4 and 8 minutes, then stop | `consumer.test.ts`: "tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error" |
| A job that ran out of tries lost when Redis restarts | Recorded in Postgres where it belongs (a failed webhook delivery), before the job leaves the queue | `consumer.test.ts`: "tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error" |
| A job that ran out of tries lost when Redis restarts | Recorded in Postgres where it belongs (a failed form delivery), before the job leaves the queue | `deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try" |
| An admin, or another plugin, pointing a plugin's provider inside the network | Only `SHADE_PROVIDER_URLS`, from the environment, names another address, and only for the plugin it names; a setting's origin stays https and public | `shade/test/modules/packages/packages/server/network.test.ts`: "calls the operator's address for the plugin's own provider inside the network, never for another plugin, and never from an admin's setting (point 3)"; `apps/api/test/config.test.ts`: "reads SHADE_PROVIDER_URLS as none by default, …" |
| A plugin reaching another plugin's payments | Each call reaches only the caller's own; a plugin that does not require payments calls nothing | shade-plugin-payments `service.test.ts`: "keeps a plugin to its own payments: …"; `shade/test/kernel/modules/calls.test.ts`: "refuses a plugin that does not require the other, …" |
| A lost status when the shop fails or is off | Each change is an event, delivered durably: retried, kept while the plugin is off | `shade/test/features/events/` (the bus's durable delivery); shade-plugin-commerce `test/server/service.test.ts` |
| Email switched off under a plugin that needs it | The provider registry refuses | `shade/test/modules/email/email/server/email.test.ts`: "refuses to switch email off while accounts or a plugin need it …"; `shade/test/kernel/providers/registry.test.ts`: "says what still needs a provider: …" |
| A sign-in or reset link kept in the email log | Such emails are never kept | `email.test.ts`: "never keeps an email with a sign-in or reset link, not even to try again" |
| An email lost while the provider is down | Kept and tried again, then given up | `email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" |
| The last slot taken twice | A booked time is a hold, counted under a lock per resource (0002 point 21.5) | `shade/test/business/holds/server/holds.test.ts`: "never holds the last place twice when callers race" |
| A plugin reaching another plugin's opening hours or bookings | Time rules and holds are per plugin, the plugin from its context | `shade/test/business/time-rules/server/time-rules.test.ts`: "keeps each plugin to its own rules, and removes them"; `holds.test.ts`: "keeps each plugin to its own holds" |
| An untrusted plugin reaching another's kv or hosts it was not given | Its own store, its own hosts over https, never an address inside the server's network | `apps/api/test/sandbox/host.test.ts`: "runs the plugin, with its own storage and the editor who called", "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https"; `apps/api/test/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused" |
| A trusted plugin's outgoing calls going where it did not declare, or into the server's network | `pluginFetch`: its declared hosts or a setting's origin, https, public addresses only, redirects checked, 10 seconds and 5 MB | `shade/test/modules/packages/packages/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside", "gives up on an answer over 5 MB or after 10 seconds, without counting a refusal" |
| A plugin of either kind reading or changing another plugin's kv, or an account's keys under another account | Keys by the plugin core made the context for (`pluginOfContext`), never one the plugin names; an account's keys under its id, apart from the plugin's own | `shade/test/modules/kv/kv/server/kv.test.ts`: "keeps one plugin from another's keys" |
| A plugin using kv it was not given, or past the quotas it was given | Every call checks the capability first (refusals counted for the plugin); a new key only under a lock per plugin, in the write's transaction | `kv.test.ts`: "checks the kv capability on every call, for both kinds of plugin", "keeps to its quota", "counts atomically under concurrent increments"; `host.test.ts`: "gives an untrusted plugin kv.increment only with the kv capability, atomically" |
| An account's keys kept after they asked to be forgotten or deleted their account | kv's privacy entry: found and erased with the person, deleted with the account | `kv.test.ts`: "exports and erases an account's keys with the account"; `shade/test/modules/accounts/accounts/server/accounts.test.ts`: "lets accounts delete their own account, audited; a stale session needs the password" |
| A schedule running twice at once on two replicas | One worker per due time and a Redis lease per run (the `Scheduler`) | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| A schedule run twice, or not at all, on a night the clocks change | `croner` 11.0.0 works out the next run time in the schedule's time zone through `Intl`; a time that occurs twice runs once, a time that doesn't exist runs at the jump | `shade/test/kernel/schedules/cron.test.ts`: "finds the next run in Europe/Amsterdam across both clock changes, once each"; `scheduler.test.ts`: "runs once on the night the clocks go back, and at the jump on the night they go forward", "runs a cron schedule once per due time across workers, in its time zone" |
| A cron expression read differently than its author meant (seconds, an alias, another dialect's extension) | Five fields only; anything else refused when the plugin loads | `cron.test.ts`: "refuses six fields, seconds and unknown names"; `shade/test/kernel/modules/loader.test.ts`: "loads a cron schedule with its time zone, and refuses one it cannot read when the plugin loads (point 13)" |
| An account's, a team member's or a token's answer kept by a cache on the way, and served to someone else | `cache` only on public `GET` routes, refused at load and in a sandbox package; `no-store` on every other answer, set by SHADE after the handler, whatever it sent | `apps/api/test/http/module-answers.test.ts`: "sets the declared cache headers on public GET routes only, and no-store on account and session routes", "never caches an error, an answer other than 200, an answer that sets a cookie, or a route that is not GET", "gives an untrusted plugin's routes the same headers: its cache on public GET routes, the SVG policy, and none of its own"; `apps/api/test/http/controllers/modules.account-routes.test.ts`: "never lets an account or token route be cached, even with a cache that got past the loader and headers of its own (point 18)"; `loader.test.ts`: "takes a cache on public GET routes only, never on account, session or token routes, and at most a day (point 18)"; `shade/test/modules/packages/packages/shared/untrusted.test.ts`: "takes a cache on public GET routes only, as a trusted plugin's route, and at most a day" |
| A plugin's SVG running script on SHADE's origin | SHADE's policy on every SVG answer (no script, `sandbox`) and `nosniff` on every answer, replacing the plugin's own | `plugin-answers.test.ts`: "serves a plugin's SVG with a CSP that runs no script"; e2e `shade/e2e/tests/modules-untrusted.spec.ts`: "serves an untrusted plugin's SVG with its declared cache and a policy that runs no script" |
| A plugin failing while it says it is healthy, or hanging so it says nothing | Health measured by core from what it observes; a `health` check that gives no answer in time counts as unhealthy | `shade/test/modules/packages/packages/server/health.test.ts`: "builds a plugin's health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins alike", "counts a health check that gives no answer within its time limit as unhealthy", "raises the package-health alert once a plugin has been unhealthy for 10 minutes, once per stretch"; `scheduler.test.ts`: "says how each run ended, for the plugin's health, and not the due times it skipped" |
| A process escaping its memory limit, or restarting forever | Worker thread limits of at least 64 MB, the worker's memory budget, maximum restarts, backoff | `loader.test.ts`: "refuses a process with less than 64 MB, and gives one without memoryMb 64"; `apps/api/test/threads/thread-factory.test.ts`: "gives a process its heap limit, its plugin and process, and no environment", "says a process that runs out of memory ran out of memory, and keeps a thrown error's message"; `shade/test/kernel/processes/supervisor.test.ts`: "refuses to start a process beyond the worker's memory budget, with the reason as its status", "marks a process failed after its maximum restarts and starts it no more until an admin restarts it", "restarts a crashed process with exponential backoff and records backoff between starts"; `shade/test/kernel/backoff.test.ts`: "waits 1, 2, 4 … seconds, capped at five minutes, with at most 20 % jitter" |
| A process that hangs, or will not stop | A heartbeat every 5 s; three missed and the thread is terminated; a stop waits its stop timeout, then terminates | `supervisor.test.ts`: "terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash", "stops gracefully: aborts the signal, waits the stop timeout, then terminates"; `thread-factory.test.ts`: "carries ready and heartbeats, posts stop to end it gracefully, and terminates one that ignores it" |
| A singleton process running twice | A Redis lease, renewed while it runs; a lost renewal stops it at once | `supervisor.test.ts`: "runs a singleton process on one worker only", "starts it on another worker once the first one's lease expires", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases", "stops a singleton at once when its lease is lost" |
| A process doing more than its plugin's grants, or running as an admin | Its thread makes the plugin's own actor, with exactly its `uses` | `apps/api/test/threads/process-thread.test.ts`: "runs a trusted plugin's process as the plugin's own actor until it is stopped, then ends with code 0" |
| An untrusted plugin keeping work running | `processes` is not a part an untrusted plugin may have, and `process` is for trusted plugins only | `loader.test.ts`: "refuses processes in an untrusted plugin, as a part and as a capability (point 12)"; `shade/test/modules/packages/packages/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working" |
| A process that keeps failing without anyone noticing | Its state, restarts and last error on the Plugins page, each crash in the error log, an admin's Restart | `apps/api/test/bootstrap/processes.test.ts`: "records a crash in the error log as the plugin's, with the process as its scope", "runs a plugin's processes as its switch, its capability and an admin's Restart say, following the plugins message"; e2e `shade/e2e/tests/modules-processes.spec.ts`: "shows an admin a plugin's processes with their state, restarts and last error, and restarts a failed one" |
| An untrusted plugin running code in a thread of the API | `threadTasks` is refused for untrusted plugins when they load, is no part an untrusted plugin may have, and the thread only imports the entries of the trusted plugins the API loaded at start | `shade/test/kernel/modules/thread-tasks.test.ts`: "are for trusted plugins only: a record of functions under short names"; `apps/api/test/threads/task-thread.test.ts`: "answers with why it failed: the task threw, the manifest has no such task, the plugin isn't one the API loaded" |
| A plugin running another plugin's thread task, or naming itself another plugin | The plugin is the one core made the context for (`pluginOfContext`), never `ctx.plugin`, and only its own manifest's tasks are found | `thread-tasks.test.ts`: "throws for a call that can't be right: no plugin's context, a task the manifest lacks, a budget out of range" |
| A thread task holding up the API, running forever or eating its memory | A worker thread per run, terminated past its time budget (at most 60 s) and stopped at its heap limit (at most 512 MB); at most two at once per process, a waiting run timing out within its own budget | `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross", "runs at most maxThreads at once; …" |
| A thread task reading SHADE's secrets from its environment, or acting through SHADE's services | The thread gets an empty environment, no database, no context and no Redis | `task-threads.test.ts`: "gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers" |
| A webhook sent to an internal address | Only public addresses, over https, no redirects (`postWebhook`); an address an admin enters is checked again at each try | `shade/test/modules/webhooks/webhooks/server/webhooks.test.ts`: "never sends into the server's own network" |
| A forged or replayed webhook to a client's system | Each request signed with the address's own secret, over its id, timestamp and body (Standard Webhooks); the secret is sealed and shown once | `shade/test/modules/webhooks/webhooks/server/signing.test.ts`: "signs as the spec's example does", "gives each try its id, its own timestamp and the signature of both with the body"; `webhooks.test.ts`: "gives a new address its secret once, keeps it sealed, and audits changes", "sends a plugin's event with its change to the addresses that take it, signed, once delivered" |
| An event stream leaking another account's events | Each stream opens only after its route ran for that caller (rate limit, auth, handler); an update carries no data, only "ask again", so what the page sees is the route's answer to that caller | `apps/api/test/http/realtime.test.ts`: "streams a topic's updates to whoever may read the route, after the route ran, and only that topic's", "opens no stream for a call the route refuses, nor for one an account route doesn't let in" |
| Open streams used to tie up the API | Each stream counts against its route's rate limit, ends after five minutes, and one address keeps at most ten open per container | `realtime.test.ts`: "answers as usual while the optional realtime capability is off, and keeps how many streams one address opens in check" |
| A plugin's private file (an invoice) reached by someone who should not see it | Kept in Postgres, never served by SHADE; a plugin reaches only its own files, from the context SHADE gave its code, and serves them through its own routes after its own check | `shade/test/modules/files/files/server/files.test.ts`: "keeps a plugin's files, replaces one by its key, lists them by prefix, and gives each plugin only its own", "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total"; `shade-plugin-commerce` `test/server/invoices.test.ts`: "makes an invoice when an order is paid, numbered without gaps, …" (the download needs `commerce.orders.read`) |
| A plugin filling the database with files | At most 25 MB a file and the declared `maxBytes` together, checked under a lock per plugin so writes at the same moment can't pass it | `files.test.ts`: "refuses a plugin without the capability, core's own contexts, odd keys, and files past the plugin's total" |
| A reminder sent twice, or after it was called off or its plugin switched off | Each notification is claimed before it is sent, by its job or a test's run; calling it off takes its job back, and a call-off and a plugin that is off are checked when it is due | `shade/test/modules/notify/notify/server/notify.test.ts`: "sends at once, or keeps it for its time, moves it by its key, and sends it once when due", "calls one off by its key, plans nothing when its change rolls back, and skips one whose plugin is off when due" |
| A plugin sending messages it may not, or another plugin's | Only from the plugin's own context with the `notify` capability; keys are the plugin's own | `notify.test.ts`: "refuses a plugin without the capability, core's own contexts, a planned one without a key, and odd messages" |
| A notification sent through a notification method the person didn't opt into | A message's notification methods are only those the person chose, decided when it goes; every notification method but email needs that choice, whatever the plugin declares; files go by email only | `notify.test.ts`: "never takes a method the person did not opt into, though the plugin declares it and it is ready (threat: a method without opt-in)", "goes through the methods the person chose, decided when it goes, and only those the plugin declares" |
| Spoofed notification method choices: a plugin or visitor opting someone else in, or changing their choice | Only the signed-in account of the plugin's own account route reads or writes their own choice (`requestUserOf`, never an id from a body, a schedule or a public route); only among the notification methods that plugin declares; another plugin's notification methods stay as chosen | `preferences.test.ts`: "refuses anyone but the signed-in account of the request, a method the plugin does not offer, and a plugin without notify (threat: spoofed choices)" |
| A notification lost quietly when a chosen notification method is down | It falls back to email, written on the row; with no notification method at all it is refused (CONFLICT) or `failed` with the reason | `notify.test.ts`: "falls back to email when a chosen method is not ready, and fails visibly when nothing can take it" |
| A listener seeing a change that rolled back (0014 point 12) | Its job is written in the sender's transaction | `shade/test/modules/webhooks/webhooks/server/events.test.ts`: "reaches a listener after the sender's change commits, as the listener, with the sender's data only" |
| A listener acting with the sender's rights (0014 point 12) | It runs as its own actor (`asPlugin`) and gets only the event | `events.test.ts`: "reaches a listener after the sender's change commits, as the listener, with the sender's data only" |
| A listener that is off still acting (0014 point 12) | It is checked when its job runs: off or without the capability, nothing happens | `events.test.ts`: "is quiet while the listener is off, and in the error log as the listener's after its last try" |
| An untrusted plugin listening, or a plugin hearing what its consent doesn't list (0014 point 12) | `on` is refused for untrusted plugins and without the `subscribe` capability, whose lines are the events | `events.test.ts`: "refuses a listener of its own events, one without the capability, and odd listeners" |
| A plugin reaching an internal service (cloud metadata, the database) through a connection (0014 point 13) | The same address checks and pinning as `pluginFetch`; no redirect on upgrade | `shade/test/kernel/connections.test.ts` (refusals, internal and mixed answers, a literal address); `apps/api/test/threads/websocket-client.test.ts` (the connection goes to the checked address) |
| A plugin connecting somewhere the admin never agreed to (0014 point 13) | Hosts and protocols declared and shown on the consent screen; undeclared refused | `shade/test/modules/packages/packages/server/connections.test.ts` |
| A feed flooding the worker's memory (0014 point 13) | 1 MB per message, backpressure, idle timeout, the process's heap limit | `websocket-client.test.ts` (too large, too slow, idle, the hold reaching the socket); `shade/test/kernel/connections.test.ts` (a stream) |
| A plugin holding many connections (0014 point 13) | At most 8 per plugin per worker | `websocket-client.test.ts` (local and shared counts) |
| A plugin reconnecting in a loop, or opening sockets to flood a host (0014 point 13.6) | Each attempt, the first and every reconnect, counts against the plugin's 120 a minute for the host and is refused at once over it; a standard socket never reconnects by itself | `shade/test/kernel/connections.test.ts`: "counts every attempt, the first and each reconnect, and lets the counter refuse one"; `shade/test/modules/packages/packages/server/module-socket.test.ts`: "counts each attempt against the plugin's limit for the host and refuses the next at once, sending nothing" |
| A token sent to the wrong host after a redirect (0014 point 13) | No redirects on upgrade; credentials only to their origin | `websocket-client.test.ts` (an upgrade) and `shade/test/kernel/connections.test.ts` (a stream), each answered with a redirect |
| A forged bounce webhook blocking someone's mail (point 22) | The body is only a hint; SHADE asks Brevo with its own key and drops what Brevo does not confirm | `shade/test/modules/email/email/server/events.test.ts` |
| The bounce webhook's address guessed or replayed in bulk (point 22) | A random token per instance, sealed; its own rate limit; a wrong token answers 404 | `shade/test/modules/email/email/server/events.test.ts`; the access sweep (`apps/api/test/sweep/access-table.ts`); e2e `shade/e2e/tests/email-bounces.spec.ts` |
| A plugin learning who bounced (point 22) | Plugins see only their own send result; no events, no list | `shade/test/modules/email/email/server/suppressions.test.ts` (the result); nothing else is exported to plugins |
| Personal data in the webhook's body or the provider's diagnostic kept (point 22) | Only kind, address and message id read; only a short code kept; the body never stored | `shade/test/modules/email/email/server/events.test.ts`, `suppressions.test.ts` |
| A blocked address kept forever (point 22) | Retention kind `email-suppressions`; found, exported and erased with the address | `suppressions.test.ts` |
| A team member locked out by a stale block (point 22) | Link mail always goes and lifts `hard` and `soft`; admins can unblock | `suppressions.test.ts` |
| The business silently missing form submissions (point 22) | Alert `email-suppressed` for team addresses (a form's addresses are not watched yet) | `shade/test/modules/errors/errors/server/alerts.test.ts`, `suppressions.test.ts` |
| A mail server's time-out misread as a hard bounce (point 22) | Only `EENVELOPE` with a 5xx `responseCode` counts; connection errors stay retries | `shade/test/modules/email/email/server/drivers/smtp.test.ts` |
| Unsubscribe link forgery: one address unsubscribed by guessing another's link, or one link unsubscribing everything (point 24) | The token is 256 random bits of one subscription, looked up exactly and only within the plugin's own rows; any other token is NOT_FOUND | `shade/test/business/mailing-lists/server/subscriptions.test.ts`: "unsubscribes with one click, only that list and that address, and stops the mail" |
| A mail-bomb through sign-ups: one inbox filled, or the instance made to send mail at will (point 24) | One confirmation an hour per subscription and 200 an hour per plugin; the visitor is answered the same either way | `bulk.test.ts`: "sends one confirmation an hour per subscription and a few hundred per plugin, so sign-ups cannot fill an inbox" |
| Re-subscribing a suppressed address, or an old confirmation link joining someone who left (point 24) | A block refuses the sign-up with no mail; after an unsubscribe only a new confirmation joins; a link from before never does | `bulk.test.ts`: "never mails a bounced or complaining address again on any list, and refuses its sign-ups", "lets a person who left join again, but only through a new confirmation, and never mails them before it", "refuses a confirmation that is wrong, expired, from a link of another plugin, or from before the person left" |
| Bulk mail using up the room of transactional mail (point 24) | Bulk is logged as `bulk`, left out of the day's limit and capped per plugin on its own | `bulk.test.ts`: "keeps bulk mail out of the day's limit, so a confirmation of an order still goes", "has its own cap per plugin, which another plugin's mail and transactional mail never feel" |
| A plugin adding headers or its own unsubscribe link, or a header injected through a link (point 24) | Headers are set by core on the bulk door only; links are validated URLs (https), the subject is one line | `bulk.test.ts`: "cannot be reached through sendEmail: a plugin cannot add headers or call a mail bulk itself", "is for plugins with the email capability only, with https links, and a placeholder in the confirmation text" |
| Mail to someone who left while a failed bulk mail waited on the queue (point 24) | The queue checks the list again on every try | `bulk.test.ts`: "checks again when a failed bulk mail is tried again: someone who left meanwhile gets nothing" |
| An erased person mailed again after an import, or a readable address kept to stop it (point 24.6) | Erasing keeps only an HMAC of the address with a sealed key; sends, retries and imports check it; only the person's own confirmation lifts it | `shade/test/modules/email/email/server/objections.test.ts`: "keeps only a keyed hash when a person who unsubscribed is erased, and refuses to import them again", "refuses a send even if a confirmed row came back for an objected address", "lifts the objection only when the person confirms a new sign-up themselves" |
| An erased person's objection lost when APP_SECRET is rotated (point 24.6) | The key is sealed, resealed by `rotate-secrets`; one no secret opens stops the send with an error | `objections.test.ts`: "keeps every objection valid across a rotation of APP_SECRET, once the old secret is gone", "fails loudly rather than mail an objected address when the key cannot be opened" |
| An import used to subscribe people who left or are blocked (point 24.7) | Blocked, objected and left addresses are skipped and only counted | `objections.test.ts`: "imports people who agreed elsewhere as confirmed, with the proof, but never anyone blocked or who left" |
| Subscribers' addresses shown to someone who may not read personal data (point 24.8) | The Lists reads need `private.read`; the tab and route are hidden and refused without it | `shade/test/business/mailing-lists/server/lists.test.ts`: "is for admins only, and answers NOT_FOUND for a list nobody is on"; the access sweep (`apps/api/test/sweep/access-table.ts`) |
| A value or an edit injecting placeholders, markup or header lines into a plugin's email (point 25) | Plain text only; values are filled once and never read as placeholders; the subject is one line of at most 200 characters; an edit may name only declared placeholders | `shade/test/modules/email/email/server/module-templates.test.ts`: "fills the placeholders as plain text: a value is never read as a placeholder or as a new header line", "sends the admin's edited wording, refuses an edit that loses a required placeholder or names an unknown one, and goes back to the default" |
| A plugin reading or writing another plugin's, or core's, email wording (point 25) | `composePluginEmail` reads the declaration of the context's own plugin; an id that is one of core's is refused at load; editing needs `settings.update` | `plugin-templates.test.ts`: "is for the plugin that declared it, and every placeholder needs a value", "refuses a plugin whose declaration does not hold together", "shows them on the Messages screen in a group of their own, named by the plugin, and only while the plugin is on" |
| A plugin's own records left on an address that changed, or a plugin learning addresses it should not (point 25) | The change is an event heard with `subscribe`, in the full view for trusted plugins only; no external view | `shade/test/modules/team/team/server/password-links.test.ts`: "announces a changed address as an event, for the plugins whose records follow it (point 25)" |
| A visitor's words become a mention (`@everyone`, `<!channel>`), markup or a link in the chat | Every part is escaped for its chat; Discord's mentions are parsed for nobody | `shade/test/modules/channels/channels/server/channels.test.ts`: "drawn for its chat and escaped" |
| A plugin posts to a chat no admin chose for it | Plugins name kinds, never channels; only kinds it declares | `shade/test/modules/channels/channels/server/channels.test.ts`: "sends a plugin's message" |
| A channel's address points into the server's own network | The kernel's way out refuses private addresses | `shade/test/modules/channels/channels/server/channels.test.ts`: "never sends into the server's own network" |
| A Slack or Discord address, or a Matrix token, leaks from the screen or the API | Sealed with the vault, never in an answer | `shade/test/modules/channels/channels/server/channels.test.ts`: "keeps each chat's secret sealed" |
| A message sent for a change that rolled back | Written in the change's transaction | `shade/test/modules/channels/channels/server/channels.test.ts`: "sends a plugin's message" |
| An editor redirects messages | `packages.manage` only, audited | `shade/test/modules/channels/channels/server/channels.test.ts`: "keeps channels to admins" |

## Revisit when
- A second provider of any capability is needed (Stripe, another mail API, another chat): write it as a driver;
  another mail API brings its own way of hearing and confirming bounces (point 22).
- Background work outgrows one worker container (several may run, [0004](0004-an-instance.md)).
- An admin's per-form connection of forms to plugins, with a resend and a webhook consent, is wanted (after 0.1.0).
- Team members' screens need live updates (0014 point 11), or an untrusted plugin needs to listen to events (0014 point 12).
- A client needs a protocol other than WebSocket or an HTTP stream (0014 point 13).
- An untrusted plugin needs a feed: then a bounded, pull-based form through the sandbox, not `network`'s streams
  (0014 point 13).
- The newsletter is built: `List-Unsubscribe` headers and its own unsubscribe list, perhaps `unsubscribed` as a reason
  (point 22.8).
- A second, different plugin sends messages (commerce's orders): the channels SDK part leaves experimental.
- A chat needs more than a webhook address or a token (OAuth apps, threads, replies from the chat).
