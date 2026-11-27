# 0002 — What belongs in core: the platform, its primitives and the business layer

**Status: Accepted** (points accepted from 15 November 2026; renumbered 26 November 2026). Built, except the two threat-model rows marked "to be built", and the bookkeeping connector with the switch that turns commerce's own invoices off while one is on (point 25). Point 8 holds for each part that still leaves core. The business layer's twelve parts are in `shade/business/`, each with its `README.md`. Changes: [history](history/0002.md).

## Context
By 15 November 2026 core had grown to 36 features, about 73k lines and 80 tables in four weeks (a count of that day;
there are more since). Dimitri asked to step back (15 November 2026):
core has to be strict, give plugins freedom outside, give less by default than WordPress does, and some features are
over-complicated in themselves.

A first review judged every part by who uses it today: the five official plugins use 37 of 52 manifest parts, 18 of
28 capabilities and 3 of 9 hooks, so it proposed freezing or removing the rest. Dimitri found that too short
(15 November 2026): core exists to give plugins the protocols and functions most of the web uses, done once and
safely, and many unused parts are there for plugins on the roadmap. A second review judged each capability, manifest
part and hook by the web need it serves, the safety core adds and its planned users. Both reviews agree on the rest:
- Core holds product features that are a client's choice: scheduled publishing, review requests, releases,
  translation state, entry import, calendars, the Mollie provider and the forms builder.
- Nine mechanisms decide what someone may do, with four overlapping lists of what is never allowed.
- The code's direction is sound: 0003's architecture test holds the layers with an empty baseline.
- Several primitives have gaps: incoming webhooks are verified by a plain HMAC only, there is no OAuth2 client, notify
  has only email, consent is declared but not enforced, and upgrades are spread over several parts.

An evaluation of phase E's first move (E1, calendars into appointments) on 18 November 2026 found that the calendars
part mixes two things: generic time primitives (opening periods, closed days, an atomic hold on a place) and
appointments' product logic (slot length, notice, horizon, the booking-rule editor). Moving it whole would put the
primitives in one plugin, and rentals, restaurants and events would then depend on appointments. A sweep of the
official plugins and the catalogue the same day found more such primitives, each written by hand in one plugin today
or planned in several: commerce's stock reservations and its two invoice number tables, its VAT rules (K3), invoices
kept for seven years, the confirmation links of appointments and of point 24, and the status guard of
deliveries. Dimitri accepted a new layer for them that day.

point 3 puts product features in plugins; 0012 point 23 keeps plugins apart. Both still hold. The parts below are
not product features: each is a fact that two or more product plugins must state the same way, and where getting it
wrong breaks a law, money or capacity.

## Decision
1. **Core is four things.**
   - The **content model**: collections, entries and their versions, the published pointer, languages, the trash,
     media and its storage, paths. ("Kernel" keeps meaning only 0003's lowest layer.)
   - The **guarantees only core can give**: permissions, data integrity, privacy and consent, audit, security,
     limits, upgrades.
   - The **plugin platform**: loading, the manifest, capabilities, packages and their trust (the sandbox and approvals
     stay, point 7), the lifecycle, the extension points.
   - **Safe primitives for the common web**: HTTP in and out, caching, key-value storage, queues, schedules,
     background processes, data migrations, realtime, files, email and notifications, events and webhooks, plugin
     dependencies and sharing, consent, and the payment safety parts (point 9.7).
   The safe primitives include the **business layer** (points 15 to 23): facts two or more product plugins must agree
   on (a person, place, time, amount, count, number or proof), where a mistake breaks law, money or capacity. A part
   that one plugin alone needs stays in that plugin; a general web need with no business fact in it is foundation's
   (point 2). The layer sits between foundation and content ([0003](0003-the-code-and-the-api.md) point 5) and holds
   no product decisions.
2. **The primitive test.** A primitive belongs in core when it is a general web or runtime need that core makes safer
   than a plugin would. Whether a plugin uses it today doesn't decide it. Each primitive has a stated purpose, a fixture
   plugin and a test that prove it works, and its intended users written down; one that serves nothing planned is the
   only kind that goes. Core builds the common web's primitives ahead of their users, so plugin authors find them
   ready (Dimitri, 15 November 2026; reading (b) of shade-workspace: plans/core-structure-review-2026-11-15.md): the
   primitive gaps (point 9.9) are built before the first release. "When a first plugin needs it" holds for product
   features only, which are plugins anyway (point 3); no product feature is built on speculation. **Never without a
   user**: each primitive ships with its first user, written against the public SDK only, never core's internals: an
   official plugin, or a fixture that follows a planned plugin's real flow.
3. **Product features are plugins.** Forms, a payment provider's logic, booking rules, editorial workflow (schedules,
   reviews, releases, comments, translation state), and entry import and export are plugins, official or not.
   Calendars are split (point 22): opening rules and holds are business parts, slot
   length, notice, horizon and slot generation move into appointments. A part several product plugins must agree on
   passes the business layer's test (point 1) instead of this one.
   Purging the caches in front of the API and frontends stays in core with frontends and rebuilds: it serves every
   frontend, the content API and media, not one plugin (Dimitri, 15 November 2026). Core knows draft and published;
   one guarantee stays core's: what the AI writes is a draft, and a person publishes it.
4. **Strict inside, general extension points outside.** Core offers general extension points (collections, json fields with a
   plugin's check, hooks, one event bus, routes, admin and editor slots, data sources) rather than a manifest part per
   need.
5. **Optional means removable.** What an instance can do without can be switched off without its code running. The
   guarantees (point 1) and the business layer (point 19) are not optional: they are always
   on.
6. **A complexity budget.** A feature is explained on one page; every table has an owner and a reason; a decision
   record fits a few pages, with its history in an appendix.
7. (built 16 November 2026: trust, batch B4a; the one install screen, batch B4b) **Third-party plugins stay.** The untrusted sandbox and the approval flow ([0011](0011-trusted-and-untrusted-plugins.md))
   stay (Dimitri, 15 November 2026) and are refactored: trust becomes one property of a capability instead of a second
   path through every capability and manifest part, and consent becomes one install screen with a switch per optional
   capability.
8. (to be built) **Moving a part out needs its extension point first.** A part leaves core only once the platform offers what its plugin needs
   (editor slots, entry-list columns and filters, a save hook with the previous data, `publishMany` in one transaction,
   events for a finished build and a deleted media file), each built as a general extension point in its own change.
   The events are built ([0014](0014-one-event-bus-and-realtime.md), 16 November 2026): `content-delivery.build.succeeded` and
   `media.file.deleted`, which the purge hears and plugins may too. For the forms plugin (E3a, 18 November 2026) a
   plugin route may declare `personal: true` (session routes only: a signed-in team member's session, never an
   automation token, as core's `personal` routes, [0010](0010-permissions.md) point 14), built; the
   forms plugin's CSV export is its first user. File uploads on plugin public routes are not built: they wait for the
   plugin that first needs them, after 0.1.0 (Dimitri).
9. **The primitives, decided (Dimitri, 15 November 2026).**
   1. (built 15 November 2026, batch A1) **Realtime.** `live` is renamed `realtime`: one part and capability with two channels, SSE updates and WebSocket
      sockets, kept apart on the consent screen. Stored names moved with it (the feature switch row); signed
      packages' `capabilities.live` and `repeat.live` in stored trees were read as aliases until batch K2, which removed them.
   2. (built 15 November 2026: the names in batch A4; `pendingMigrations`, the backup port and the history row in
      batch B1; the data migrations' registry, `contractAfter`, `upgradePlan` and the order in batch B2) **Upgrades.** A `kernel/upgrades` part owns the policy, state and order of an upgrade: one `pendingMigrations()`
      over core and every plugin, an `upgradePlan(target)` (migrations, plugins that no longer fit, data migrations
      still open), a backup through a kernel port before core's and plugins' migrations, and a history row. Data tasks
      become **data migrations** (admin label "background tasks"): registry, types and version rule in the kernel, the
      runner on the queue, and a plugin's `contractAfter` mark so a later version can require one to be done. Stored
      names moved too (batch K0: `data_migrations`, `data-migrations.run`, audit actions `data-migrations.*`); the
      manifest part `dataTasks` was an alias until batch K2, which removed it.
   3. (built: the manifest 15 November 2026, batch B3a; the banner for every framework, batch B3b; embeds behind consent, batch B3c; proof 16 November 2026, batch B3d, [0017](0017-privacy-and-the-european-market.md) point 6) **Consent.** Enforced, not only declared: a plugin with site `allowedSources` or a site `head` part declares
      consent categories, or an exemption with a reason, at load and at `shade-plugin build`. Categories carry purpose,
      hosts, cookies with durations and a privacy link, and a version that asks again when anything changes. One
      framework-neutral banner for every frontend, with equal buttons, withdrawal that stops what loaded, and a consent
      facade for embeds. Proof: the browser keeps the choice and the server logs every published banner version; a
      category a plugin marks as needing proof (marketing, advertising) also stores a receipt per choice (a random id,
      no IP address or user agent, fixed retention, in privacy export and erasure). `GivenConsent` stays in core.
   4. (built 15 November 2026, batch A2) **Containers.** `services` (shade-programs, [0006](0006-programs-and-shade-desk.md) point 2) is the one
      way to run a container next to SHADE. `sideContainer` is dropped; a plugin that needs a container names the
      service it requires, registered and approved on the usual path.
   5. (built 15 November 2026, batch A3) **Streams.** `process` and outbound streams stay as primitives for streaming
      connectors; `connections` merged into `network` as its `streams` option, with the same limits.
   6. (built 17 November 2026, batch C3) **Notifications.** notify is the notification method layer: email is one notification method now, WhatsApp and SMS later, with a
      per-person notification method choice and opt-in. A notification method is registered in notify (`registerNotificationMethod`) and names the
      provider behind it in the provider registry; it is usable while that provider is ready. A message's notification methods are
      decided when it goes, a planned one's too: the notification methods the person chose that the plugin declares and that are
      ready, email when they chose nothing. Choosing a notification method is the person's opt-in, kept with their user account
      (by account id, found, downloaded and erased with them and deleted with the account, [0017](0017-privacy-and-the-european-market.md)
      point 3); every notification method but email needs it. When none of their chosen notification methods can take a message it falls back
      to email, written on the planned row; when email can't either, `notify` refuses with CONFLICT and a planned one
      is `failed` with the reason, never skipped quietly. Only the signed-in user of a plugin's user route reads or
      changes their own choice, among the notification methods that plugin declares (`notifyChoices`, `chooseNotificationMethods`,
      experimental, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6). The appointments plugin's
      reminders are the first user; WhatsApp and SMS providers come with their first plugin. "Channel" means only the
      team's chats a plugin's messages go to ([0013](0013-capabilities-shade-gives-plugins.md) point 26), never one of
      notify's notification methods: Slack, Discord and Matrix call their rooms channels, and admins say it that way
      (19 November 2026).
   7. **Payments.** The provider logic (Mollie, later Stripe) is the official payments plugin (built in batch E2, 18
      November 2026: `shadehq-dev/shade-plugin-payments`), which commerce calls ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)
      point 25) and appointments' deposits will. Core keeps the safety parts every integration and money-touching plugin
      needs: idempotency, incoming webhook verification and a money amount type ([0002](0002-what-belongs-in-core.md)
      point 21.2).
   8. (built 18 November 2026, batch E3a) **Forms.** Forms leave core completely for an official forms plugin: the intake, inbox, tables, the built-in
      `forms` collection, the capability and part. Sites post through plugin routes (`callRoute`); `sendForm` goes.
      Delivery to other plugins is not per form any more (Dimitri, 18 November 2026, a change of this point's first
      wording): the plugin emits the event `forms.submission.received` and a subscriber hears it in its manifest's `on`
      and filters on `form.key` itself; an admin's per-form connect, resend and per-form webhook consent wait until
      after 0.1.0. Core keeps `GivenConsent`, `ConsentText`, rate limiting and the queue.
   9. (built) **Gaps planned.** Every gap the second review found gets a batch: incoming webhook verification (timestamps,
      replay window, rotation, Standard Webhooks, verify by fetching back, dedupe by delivery id; built 17 November
      2026 with batch C1, below), an OAuth2 client
      with tokens sealed in the vault (built 17 November 2026 with batch C2, below), notify notification methods (built with batch C3, point 6), bulk mail rules (built 17 November 2026 with batch C4: [0013](0013-capabilities-shade-gives-plugins.md) point 24), outbound rate limits (one limit per plugin, counted for each host it calls; built 17 November 2026 with batch C5: [0011](0011-trusted-and-untrusted-plugins.md) point 13),
      untrusted schedules (built 17 November 2026, batch C6: [0011](0011-trusted-and-untrusted-plugins.md) point 20), a shared spam helper (built 18 November 2026, batch C7: `kernel/spam.ts`; stable since the forms plugin, a second user, batch E3a), and editable email templates and address watchers for plugins.
      - (built 17 November 2026, batch C1) **Incoming webhook verification** is the kernel's
        (`kernel/protection/webhooks.ts`, `verifyWebhook`). A trusted plugin's route declares `webhook: { scheme,
        secret, previousSecret? }` (`PluginRouteWebhook`), the scheme `hmac` (a header, maybe a delivery id header),
        `stripe` (`t=,v1=`) or `standard` (Standard Webhooks). Before its handler, over the raw body as it arrived:
        the timestamp first, within five minutes either way, so a captured request is refused before any signature
        is computed; then the signature with the current or the previous secret (secret settings, sealed in the vault
        and sealed again on `rotate-secrets`; at most two), every candidate compared in constant time; then the
        delivery id (`webhook-id`, Stripe's event id, or the declared header) as an idempotency key of the route,
        kept a day, so a delivery runs once and its retries get the first answer. Every refusal is 401 "Invalid
        signature", never saying why; why is audited (`protection.webhook-refused`) once per route a minute. A
        provider that signs nothing (Mollie) is verified by fetching back (`verifyByFetchingBack`): the body is
        trusted for an id of the provider's shape, whole, and nothing else; the state is what its API answers. Its users:
        core's fixture `webhook-probe` (public SDK only) receives Stripe and Standard Webhooks end to end, and the
        payments plugin verifies Mollie's webhook by fetching back (batch E2), which made it stable (decision
        [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6).
        Webhook routes are trusted plugins' only; a sandbox package's routes cannot declare one yet.
      - (built 17 November 2026, batch C2) **The OAuth2 client** is the plugin manager's
        (`features/plugin-manager/server/oauth.ts`; the protocol parts in `kernel/protection/oauth.ts`). A trusted
        plugin names its providers in the manifest part `oauth` (`PluginOAuthProvider`: the authorization, token and
        revocation endpoints, scopes, a client id setting and a secret client secret setting); the token and
        revocation endpoints must be on hosts its `network` capability names, so the consent lists them. An admin
        (`plugins.manage`, a session, never a token) connects an account with the authorization code flow and PKCE
        (`S256` only): the `state` is kept as a keyed hash, bound to the admin's session and team member, taken once
        and good for ten minutes; the verifier is sealed and never leaves the server; the redirect address is the
        instance's one, `<SHADE_ADMIN_URL or SHADE_API_URL>/api/plugins/oauth/callback`, made from the configuration,
        never from the request, and the same in the authorization request and the code exchange; the callback leads
        back only to a path on the admin. Every refused callback is one 403 that never says why; why is audited
        (`protection.oauth-refused`) once per plugin a minute. The tokens are core's, not the plugin's
        (`plugin_oauth_grants`): sealed with the vault, refreshed a minute before they end by one container at a time
        under the kernel's lease (`oauth-refresh:<grant>`), the refresh token first claimed in the row
        (`refreshing_until`, a statement of its own), the provider called with no transaction open, the new tokens
        written only while that claim is still the row's, and anyone else waiting for them (so a provider that rotates
        refresh tokens never sees one twice, even when the lease is lost mid-call), sealed again by `rotate-secrets` as one of core's
        stores, never in a backup, an export or an answer, and revoked at the provider (RFC 7009) once an uninstall
        has committed or an admin disconnects the account. A refresh token the provider refuses marks the account
        broken, audited once (`plugins.oauth.refresh-failed`); a provider that does not answer is audited once a
        minute and the call is UNAVAILABLE. SHADE calls the token and revocation endpoints itself, through the
        kernel's outbound gate, to exactly their origin, with no redirect; the plugin calls the provider's API with
        `oauthFetch` (`pluginFetch` with the bearer token, which never follows a redirect to another origin). So a
        plugin needs no `onUninstall` or `onSecretsRotated` for its tokens. Core's fixture `oauth-probe` (public SDK
        only) runs the whole flow against a mock authorization server in the API's tests; one manual check against
        Google (read-only) is still to be made before it is called done. Experimental (decision
        [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6) until a second, different plugin uses it.
10. **Paused work is judged by this record.** KA15–KA17, KA4, the quick wins, the update and fleet items and the
    AI-native pass resume only after each is checked against points 1–3.
11. **Core's entry points are named lists.** `@shadestack/core` gives each entry point (`/services`, `/schema`,
    `/tables` and the others) as a list of names, never `export *`; names only tests use are in `/testing` (and
    `/db/testing`), and the full sets core's own tests need stay internal. A name is exported only when something
    outside core imports it through that entry point (the API, the admin, the kit, the site, scripts), or the docs name
    it. Plugins never count: they reach core through the SDK ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 1).
12. **Capabilities are core, not plugins.** Each has a **provider** in foundation (`shade/features/<name>/`) with one
   small documented interface that plugins call, and swappable drivers behind it, like the storage drivers. Where it
   needs Redis it goes through the kernel's ports (leases, queue, messages, counters, cache); the Redis client is only
   in `apps/api` ([0007](0007-postgres-and-redis.md)). Changing an interface means
   updating its users in the same change.
13. **Dormant until used.** A capability does nothing until a plugin that needs it is on, or the client uses it directly.
   Its settings screen is always there for admins. A plugin can only be switched on once the capabilities it needs are
   set up, and a capability cannot be switched off while a plugin that is on needs it (the **provider registry**,
   `features/providers`).
14. **Primitives ahead of their users, product features with theirs** (changed 15 November 2026,
   point 2). The capabilities here were built with their first user until then,
   except the error log, which core needs itself ([0018](0018-errors-alerts-and-security-testing.md)), and long-lived
   connections (0014 point 13), built ahead by Dimitri's choice. Core now builds the common web's primitives ahead of their
   users; only product features wait for a first plugin that needs them, and they are plugins.
15. **A `business` layer between foundation and content**: see [0003](0003-the-code-and-the-api.md) point 5.
16. **The test**: see point 1.
17. **No product decisions.** A business part holds no prices, booking rules, flows or screens beyond its own
   settings. It answers "is this time open", "hold one of these", "the next number", never "what does a booking
   cost" or "may this customer book".
18. **What it may use.** Business parts use foundation (audit, privacy, retention, files, users, the queue, events)
   and each other where the map lists it. Content, publishing, management and the frontends may read them. A business
   part never reads entries.
19. **Always on.** Business parts have no feature switch: plugins depend on them and their data is often kept by law.
   Fiscal records follow the `files` switch, since their documents live there.
20. **Each part is offered through the plugin SDK**, experimental until a second, different plugin uses it (0012
   point 6), and built with its first user (point 2). Experimental covers the
   SDK's shape only: what a business part stores follows the release rules, and the second user is a different plugin,
   not a fixture.
21. **The parts.**
   1. **Contacts** (built, C12b; moved from foundation in EB1): one contact per person, as point 24 decides. The bulk
      mail lists of 0013 point 24 are keyed to contacts when it moves, not later: they are a business part of their
      own, the mailing lists (point 21.12), since email (foundation) may not use contacts.
   2. **Money** (built, C9; moved from the kernel in EB1): the money amount type, with a browser-safe shared export for
      frontends and admin code. Its VAT helpers went to tax (point 21.6) in EB4.
   3. **Locations** (built in EB2): a place of the business with its address; countries with their EU membership; address formats
      and postcode checks per country. First users: the invoice's seller, appointments per location, rentals, the
      website's structured data.
   4. **Time rules** (built in E1): opening rules (weekly periods with no overlap, closed dates, intervals that are open between
      two moments, correct across clock changes) and recurrence (every week, the nth weekday of a month, monthly,
      yearly, with exceptions), plus an opening-hours admin field. The site's time zone and its helpers stay in the
      kernel. First users: appointments, restaurants, rentals, events and courses.
   5. **Holds** (built in E1b, waitlists in E1): hold N of a resource until an expiry, or a time range (overlap beyond the capacity refused, with an optional buffer);
      confirm or release; atomic in Postgres; expired holds swept; live counts through the realtime islands (C13). A
      waitlist is a feature of holds: ordered claims and offers that expire. A plugin names its resources; holds keep
      no resource catalogue. First users: commerce's stock reservations (replacing its own) and appointments' slots
      (replacing calendar bookings), then events, rentals and restaurants.
   6. **Tax (VAT)** (built in EB4): categories and rates for the 27 EU countries (moved out of commerce, K3), reverse charge for EU
      businesses, exports at 0%, and the One-Stop-Shop split per country as a report for the business's return. A VIES
      check of a VAT number is optional and declared: off by default, since SHADE calls no outside service unless
      the business chooses it (0017 point 3), and when VIES does not answer the format check decides and the order
      says so. First users: commerce, then events, memberships, rentals and quotes. Donations are outside VAT.
   7. **Numbering** (built in EB2): gap-free series per plugin per year, taken inside the caller's transaction, as Dutch invoice law
      asks; a Postgres sequence leaves gaps and is not used. First users: commerce's invoices, orders and credit
      invoices (replacing its two tables), then memberships, donations and quotes.
   8. **Codes and signed links** (built, EB3): a code or link bound to one purpose, expiring, kept only as a keyed
      hash (its key sealed like a provider's secret, so codes outlive a rotation of APP_SECRET), redeemed atomically
      under a use limit, with a readable alphabet for codes people type (or a text the owner chose, letters and digits
      read back by case only: a shop's `SUMMER25`), and a use given back when what used it did not happen. A link names the contact it is sent to, and
      using it confirms that contact: this is the contact confirmation link of point 24.3. SHADE serves links
      itself: the owner of a purpose gives what a link shows and does as data, never HTML, and SHADE shows it on its own
      page (styled with the site's theme when a plugin gives one) or on a frontend's page of its own, which reads the
      same data through the user API. First users: appointments' confirm, cancel and reschedule links, then event
      tickets' QR codes, discount codes (commerce-next SH1), organisation invites (0009 point 24) and newsletter double
      opt-in.
   9. **Fiscal records** (built in EB5): an issued document (its number from point 21.7, an immutable file, its legal retention:
      seven years in the Netherlands). A fiscal record is kept by law: an erasure counts it as kept until its end
      date, and core's privacy owns that rule (0017 point 3). First users: commerce's invoices and credit invoices,
      then memberships and donations.
   10. **Lifecycle guard** (built in EB6): an SDK helper, not a workflow engine. A plugin gives a table of allowed transitions; a
       change updates only where the status is one of the sources, and writes the audit entry and the event in the
       same transaction (the shape the deliveries already use). First users: commerce's orders, then bookings,
       memberships and editorial reviews.
   11. **Terms acceptance** (built in EB7): which version of which terms a person accepted and when, and the EU's 14-day right of
       withdrawal with its exceptions (dated leisure services such as events are exempt). It lives in `business` and
       keeps its proof in consent's receipt store (point 9.3): consent is about what a site may load, terms are
       a contract, and the plugins that sell need the second. First users: commerce, then events, rentals,
       memberships and appointments.
   12. **Mailing lists** (built, C4; moved from email in EB1): plugins' bulk mail lists (0013 point 24), a subscription
       per plugin, list and contact, with double opt-in and the proof of consent. Email (foundation) may not use
       contacts, so the lists sit here and email sends their mail; blocked addresses and erased people's objections
       stay email's. First users: the `newsletter-probe` fixture, then the newsletter plugin.
22. **Calendars split** (built in E1). Core's calendars part goes: opening rules become time rules (point 21.4), bookings become
   holds (point 21.5), and slot length, notice, horizon, slot generation, the calendar settings and the booking-rule
   half of the editor move into appointments. The `calendars` capability and its feature switch go with it.
23. **Plugins depend on business parts, not on each other**: see [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 23.4.
24. **One contact per person, kept by core.** Contacts are a part of the business layer
   (point 21.1). Core keeps a `contacts` table: one row per email address a plugin met,
   with or without an account.
   1. A contact holds the address (normalised), when it was confirmed, the language last used and the account it
      belongs to, if any. Nothing else: what a plugin knows about the person stays in the plugin's own tables.
   2. The SDK gets `contactReference(name)` (a column referring to a contact, like `userReference`) and
      `findOrAddContact(ctx, { email, language })`, which returns the contact's id and never says whether it was new.
   3. A contact is confirmed only when the person proves the address: a confirmation link a plugin sends through
      core, or signing in. An account is linked to a contact only by a confirmed address. The confirmation link is
      core's signed link (point 21.8) that names the contact it was sent to: using it confirms the contact (built
      with EB3, 18 November 2026).
   4. Plugins' tables with a `contactReference` are personal data by construction: privacy finds, exports and erases
      by contact, through each plugin's `personalData` source, and a contact is erased with everything that refers to
      it. Find by email stays for plain columns that predate it.
   5. A plugin sees only its own rows of a contact. Seeing what others know is the admin's People screen, where each
      plugin adds a panel for a contact (0012 point 27); the team member needs each plugin's own read action.
   6. The profile table of 0009 point 16 stays for what a plugin keeps about an account; a contact is the person
      before and beside any account. An organisation groups accounts ([0009](0009-signing-in.md));
      it holds no contacts.
   7. A contact is found by its email address now. It may later carry a confirmed phone number, for notify's
      WhatsApp and SMS notification methods (C3): a second way to find and confirm the same contact, confirmed the same way, not a
      second kind of contact.
   Built as batch C12b (18 November 2026): core's `contacts` part with the People screen (`/people`, permission
   `private.read`) and the `admin` part's `contactPanels`; the SDK's `findOrAddContact`, `confirmContact`,
   `contactReference` (on delete restrict, so rows the law keeps keep their contact), `contactEmail` and
   `ownedByContact`, all experimental until a second, different plugin's data refers to contacts. Signing in confirms
   the contact of the address and links it to the account. Commerce's orders and appointments' bookings are its first
   users (appointments' confirm link confirms the contact); the forms plugin's submissions are linked to a contact
   through the field with the purpose `email`, unconfirmed (built 18 November 2026, batch E3a); its confirmation to
   the sender carries core's confirmation link while the contact is unconfirmed (batch FO1, 19 November 2026; the SDK's
   `contactConfirmed` says which). Core's confirmation link came with the business layer's codes and signed links (point 21.8, EB3): a
   link that names its contact confirms it when used; a plugin that proved the address another way still calls
   `confirmContact`.
25. **The shop's tax and shipping rules** (the commerce plugin; old 0028, old 0029, old 0030). (to be built) The VAT
   categories, rates, reverse charge, exports and the One-Stop-Shop split move out of commerce into the business
   layer's tax part (point 21.6), so events, memberships, rentals and quotes charge
   VAT the same way; invoice numbers and the invoices themselves become its numbering and fiscal records (points 21.7
   and 21.9). The rules below stay as they are:
   - **Prices include VAT, with a VAT category per product**: standard (the default), reduced or zero (batch K3,
     17 November 2026; before, the product stored the Dutch percentage); all variants share it. The rate charged is the
     category's in the VAT country: in the Netherlands 21, 9 or 0. A stored category the code doesn't know fails
     loudly instead of being charged at the standard rate. VAT is worked out per rate from the gross amount: VAT = round(amount × rate / (100 + rate)). The cart, the
     customer's and the shop's emails, and the admin's order view show "including VAT N%" per rate.
   - **Shipping follows the goods**: on an order with several rates, shipping and its VAT are split over the rates in
     proportion to the goods at each rate (the Dutch tax office's rule); shipping alone counts at the standard rate.
     With OSS, shipping follows the goods at the delivery country's rates; when reverse-charged, it goes without VAT in
     the same proportion as the goods. The shop ships to the countries in its *Shipping countries* setting
     (`shippingCountries`: EU countries and up to 8 export countries, each with an optional amount of its own; checkout
     refuses any other), and shipping is that country's amount or the shop's one amount. Free shipping from an amount (0 means never) still wins over any weight.
   - **VAT countries apart from shipping countries** (batch K3): commerce knows all 27 EU countries' rates and VAT
     number formats, whichever countries the shop ships to. A delivery outside the EU is an **export at 0%**: the
     customer pays the price without Dutch VAT, as with reverse charge, and the order, emails and invoice say it is an
     export. The order's VAT country is the delivery country with One-Stop-Shop or for an export, and otherwise NL.
   - **One-Stop-Shop** is a shop setting (*Charge the customer's country VAT*), off by default: under the €10,000
     threshold a Dutch shop may keep charging Dutch VAT, and must register for OSS before switching it on. With OSS a
     product's category is charged at the delivery country's rates (standard, the main reduced rate, zero); a reduced
     category that differs per country is approximated by the main reduced rate, so a shop checks its goods with its
     bookkeeper. The rates are **defaults with a date** (`EU_VAT_RATES` and `EU_VAT_RATES_AS_OF` in
     core's tax part, point 21.6), which the business may override per country and
     kind on Settings, *VAT rates* (0–30, one decimal), now or from a start date (one pending rate per country and kind, from 00:00 that day in the site's time
     zone); the cart and checkout charge the rates in force when they compute, the Dutch ones too, and orders keep the
     rates they were charged. Rates are never fetched: SHADE's `pnpm vat-rates:check` warns before a release when the
     defaults are older than 12 months, and tax's README has the check against the European Commission's published
     rates. A consumer pays the same price everywhere; only the VAT
     inside it changes. One gross price is how most Dutch webshops do it, and the cart never surprises anyone.
   - **Reverse charge** (*Sell to businesses*, off by default): "I am ordering for a business", with company name and
     VAT number. A business in another EU country whose number has that country's format pays the price without Dutch
     VAT and no VAT is charged ("VAT reverse-charged (Article 196 VAT Directive)", with company and number); a Dutch
     business pays Dutch VAT; a number that doesn't fit the delivery country is refused at checkout. The number's format
     is checked. A VIES check is optional and declared (point 21.6): one
     switch on Settings, *VAT rates*, off by default, since no outside service is called unless the business chooses it
     (0017 point 3); VIES saying no refuses the number, and when VIES does not answer the format check decides and the
     order says so.
   - **Shipping by weight**: a weight per variant in grams with packaging (empty weighs nothing; a nullable
     `weight_grams` column on the variant tables); the parcel's weight is the sum of each line's weight × quantity. Up
     to 10 weight bands add a surcharge on top of the country's amount (or the shop's one amount); the heaviest band the
     parcel reaches counts, and below the lightest band nothing is added. Free shipping still wins: a shop that doesn't
     want that for heavy goods leaves the free-shipping amount at 0. Heavy orders are not split into several parcels: a
     shop that needs it sets a high band.
   - **Money is the SDK's type** (batch C9, 17 November 2026): the shop's amounts are money amounts (`Money`, made by `money`) from the plugin SDK
     (`shade/business/money`, point 21.2; experimental, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6): an
     integer of minor units and an ISO 4217 currency, never a float, arithmetic that refuses to mix currencies, and
     exact products (BigInt), so no amount passes through `x * rate / y` as a float. The columns stay integer cents
     (`…Cents`) and the shop works in euro only (`shared/money.ts`). **Rounding is half-up** (half away from zero, so a
     refund rounds like its charge), which is what the shop did with `Math.round` on positive amounts and what the
     Dutch tax office's examples assume; half-even is in the type for a rule that says so and the shop uses none.
     VAT from gross is `round(gross × tenths / (1000 + tenths))` with the rate in tenths of a percent (so 5.5 and 25.5
     are exact); a rate with more than one decimal is refused, as the settings already do. Shipping split over the VAT
     rates is `allocateMoney` with the leftover on the largest share (then the highest rate): every share but that one
     is rounded half-up, the largest takes the rest, so the parts add up to the shipping. A refund's share of an
     invoice's VAT lines and reverse-charged shipping are `scaleMoney`. The admin's refund field is read by
     `parseMoney`, not multiplied by 100. Amounts are written by the SDK's `formatMoney` of the shop's money amount (`eur(cents)`; `nl-NL`, `en-GB`), with no cents formatter of the shop's own. Every
     amount the shop computed before is the same to the cent (a property test holds the new code to the old formulas).
   - **One calculation, on the server.** The cart is worked out on the server (`server/eu-vat.ts`: `chargeOrder`;
     `shared/shipping.ts`: `shippingFor`) when it is shown (`GET /api/v1/user/commerce/cart/view`, which adds up the
     parcel's weight) and again at checkout, so they always agree; the browser keeps only the cart's id. Each order
     keeps what was charged: line prices and rates (`numeric(4,1)`: 5.5, 13.5, 25.5), VAT per rate, the VAT country,
     whether it was reverse-charged, the company and number, and the shipping (not the weight).
   - **Invoices at the sale, nothing after it** (built 31 October 2026; the line drawn 16 November 2026): an invoice
     when an order is paid and a credit invoice for each refund, one unbroken series per year (`2026-0001`), a PDF in
     the shop's private files with the seller's name, address, KvK and VAT numbers from the shop's settings, sent to
     the customer and downloadable by the team, kept with its order for seven years (`server/invoices.ts`). They are
     a fallback for shops without bookkeeping software.
   - **SHADE does no bookkeeping.** Ledgers, VAT returns, One-Stop-Shop returns, annual accounts and payroll follow tax
     rules that change after the sale, and bookkeeping software keeps them up to date; SHADE does not. What happens
     after the sale goes to that software through a **bookkeeping connector** (to be built: an official plugin, after
     the first release; Moneybird and Exact Online first): it sends invoices, credit invoices, payments and customers, reads them
     from commerce's events (and later appointments' deposits), and holds no tax rules of its own. With a connector on,
     the software may issue the invoices instead, and commerce's own invoices are then **off by default** (the switch is
     to be built with the connector), so there is one series in one place. E-invoices (UBL, Peppol BIS) go out through that software; SHADE never runs a Peppol
     access point.

## Rejected alternatives
- **Freezing or removing what no plugin uses today** (the first review): it judged primitives by current users, while
  core's job is to have the common web's protocols ready and safe before a plugin needs them (Dimitri,
  15 November 2026). Replaced by point 2.
- **Removing the sandbox and approvals.** About 6k lines no official plugin uses, but safe third-party plugins are part
  of what SHADE offers against WordPress (Dimitri, 15 November 2026). Refactored instead (point 7).
- **Keeping forms' intake in core** ([0013](0013-capabilities-shade-gives-plugins.md) point 6): not every site wants forms,
  and the form builder is the plugin that should own them (done 18 November 2026, batch E3a).
- **A side container per plugin** beside services: two ways to run the same thing (point 9.4).
- **No consent proof on the server** ([0017](0017-privacy-and-the-european-market.md) point 6): the controller must be
  able to demonstrate consent; banner versions alone are enough for most sites, receipts for marketing categories.
- **One rewrite.** Nothing is in production, but a rewrite stops everything at once; batches each ship with their
  migration and tests.
- **Admin-defined content types.** Freedom outside core comes from plugins (point 4); a schema editor in the admin is
  a decision of its own.

- **Calendars into appointments whole** (E1 as first planned): rentals, restaurants and events would require
  appointments for its time rules, or copy them.
- **A business plugin the others require**: every selling plugin would require it, it would be core in all but name,
  and erasure's "kept by law" would depend on a plugin being on (the same reason as 0012's contacts).
- **The parts spread over foundation**: foundation is the general web; these are facts of a business, and a layer of
  their own keeps the test (point 16) visible in review and in the map.
- **Form intake schemas**: the forms plugin's contract (forms-next) is one plugin's; others read it through its event.
- **A workflow engine**: flows are product decisions (point 17); the lifecycle guard is the shared part.
- **Payment ledgers**: bookkeeping software keeps ledgers (point 25); payments and fiscal records cover the sale.
- **Resources as a part** (a catalogue of rooms, bikes, staff): each plugin's resources differ; holds take a
  plugin's resource key.
- **A new scheduler**: core's schedules and the queue serve the expiry sweeps and reminders.
- **The PDF writer**: not a business fact; it becomes an SDK package when tickets need it.
- **Currencies beyond the euro**: one business, EUR only; the money type keeps its currency field.
- **Refunds as a part**: a refund is a payment (the payments plugin) and a credit invoice (fiscal records).
- **The lowest price of the last 30 days**: a rule of price reductions in a shop, commerce's.
- **Reviews and age checks**: product features of one plugin each, not facts several must agree on.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A move to a plugin loses a check core made (permissions, field rules, audit) | The plugin calls the same SDK checks (`assertCan`, `recordAudit`, the entry service's save path); a move keeps its tests and adds a permission sweep for the plugin's routes | `shade/test/contract/service-access.test.ts`: "every service against every principal and token kind, by the one permission model", for every service core and the SDK export, the business layer's included: each lets in exactly whom `decide()` and the rules its line in `service-principals.ts` names let in; a plugin's own routes: (to be built) in each plugin |
| AI drafts published without a person once reviews leave core | The rule stays in core's publish path, not in the editorial plugin (point 3) | `shade/test/contract/ai-publish-guarantee.test.ts` (batch E0, E4): "keeps publishing from the AI by the ceiling, not only by what its role is granted", and the ways to published that stay in core refused to the AI role, its MCP, data and automation tokens and to read, build and read-only tokens: "refuses a direct publish…", "refuses a batch publish to the AI and to every token it has"; "lets a person publish what the AI wrote, by each way: directly and in a batch". The editorial plugin's own ways (a review's approval, a release, a schedule) are refused in `shade-plugin-editorial`'s tests (`test/server/reviews.test.ts`, `releases.test.ts`, `schedules.test.ts`) |
| A plugin loads trackers without consent | Load and build refuse site `allowedSources` or `head` parts without a category or exemption; head parts stay inert until granted (point 9.3) | loader and build tests (`test/features/consent/server/manifest.test.ts`), the banner conformance fixture (`@shadestack/client/consent/conformance`) |
| A forged provider webhook: another secret, a changed body or a moved timestamp (point 9.9) | The signature over the raw body as it arrived, with the plugin's sealed secret, every candidate compared in constant time; any refusal 401 without saying why | `shade/test/kernel/protection/webhooks.test.ts`: "refuses other bodies, other secrets, garbage, no signature and empty secrets", "refuses a timestamp changed after signing, a changed body, and a header without t or v1"; `apps/api/test/http/controllers/plugins.webhooks.test.ts`: "refuses forged, changed, stale and unsigned Stripe calls with 401, audited once a minute with why" |
| A captured webhook sent again later (point 9.9) | The signed timestamp within five minutes either way, checked before the signature | `webhooks.test.ts`: "checks the timestamp before the signature: an old or future request is stale, whoever signed it", "refuses a replay outside the window before checking the signature, a forged id and a missing header"; `apps/api/test/http/middleware/protection.test.ts`: "refuses a captured Standard Webhooks request sent again: as a duplicate inside the window, as stale after it" |
| A delivery replayed inside the window, or a provider's retry handled twice (point 9.9) | The delivery id is an idempotency key of the route, kept a day: the first answer again, the handler not run; a failed delivery frees its id. Standard Webhooks signs the id, so another one cannot be put on a captured request | `protection.test.ts`: "runs a delivery once: its retry gets the first answer, a failed one runs again (point 9.9)"; `plugins.webhooks.test.ts`: "takes a Stripe event signed with the secret, once, however often Stripe delivers it", "takes Standard Webhooks deliveries once each, and refuses one replayed after the window"; e2e `incoming-webhooks.spec.ts` |
| An old signing secret accepted for ever after a rotation (point 9.9) | At most two secrets, the previous only while its setting is set | `webhooks.test.ts`: "accepts the previous secret while rotating, and never a third"; `plugins.webhooks.test.ts`: "takes the previous secret while the provider rotates, and only while it is set" |
| A signing secret read from the database (point 9.9) | Secret settings, sealed in the vault and sealed again by `rotate-secrets`; never shown again in the admin | `plugins.webhooks.test.ts`: "keeps the signing secrets sealed in the vault, never as they were typed"; e2e `incoming-webhooks.spec.ts` |
| A forged status for an unsigned provider (Mollie), or its API made to fetch something else (points 9.7, 9.9) | Verified by fetching back: only an id of the provider's shape, whole, is asked about, and the state is what its API answers | `webhooks.test.ts`: "trusts the body for an id of the provider's shape only, and the state the provider answers", "never asks the provider about an id of another shape, even one the pattern would find inside it"; shade-plugin-payments `test/server/mollie.test.ts`: "verifies a webhook by fetching back: only a payment id of Mollie's shape is asked about (point 9.9)" |
| Forged webhooks unseen, or flooding the audit log (point 9.9) | Each refusal's reason audited as `protection.webhook-refused`, once per route a minute; the answer stays 401 when the audit fails | `protection.test.ts`: "audits refused webhook calls once a minute per route, with why, and still refuses when it cannot audit"; e2e `incoming-webhooks.spec.ts` |
| An authorization code stolen on its way back (point 9.9) | PKCE `S256`: the code is exchanged only with the verifier, sealed on the server and never sent to the browser; the callback takes a `state` only once and only in the session that started it, so a code brought with another state or replayed finishes nothing | `apps/api/test/http/controllers/plugin-oauth.test.ts`: "makes a stolen or replayed code worthless: it needs the session's state and the verifier, once"; `shade/test/kernel/protection/oauth.test.ts`: "makes a fresh 43-character verifier with its S256 challenge, and fresh states" |
| CSRF on the callback: an admin sent to a callback another browser started, connecting the attacker's account (point 9.9) | The `state`, kept as a keyed hash, is bound to the session and team member that started it and taken once, ten minutes at most; any refusal 403 without saying why, audited once per plugin a minute | `plugin-oauth.test.ts`: "finishes a connection only in the session that started it (CSRF on the callback), audited once a minute" |
| A redirect address moved elsewhere, or an open redirect after the callback (point 9.9) | One redirect address from `SHADE_ADMIN_URL` or `SHADE_API_URL`, never from the request's host, the same in the authorization request and the exchange; SHADE's own parameters cannot be replaced by a provider's; the callback leads only to a path on the admin | `plugin-oauth.test.ts`: "sends the one configured redirect address, whatever host the request names, and only back to admin paths"; `oauth.test.ts`: "never lets a provider's parameters replace SHADE's own", "takes only paths on the admin's own origin"; `shade/test/features/plugin-manager/server/oauth.test.ts`: "has one redirect address: the admin's, else the API's, with the callback path" |
| A token leaked from the database, a backup, a log or an answer (point 9.9) | Sealed with the vault and sealed again by `rotate-secrets`; never in a plugin's backup or export, a list of accounts or an error; sent only to the declared token, revocation and API hosts over https; revoked at the provider on uninstall and on disconnect | `plugin-oauth.test.ts`: "connects an account with PKCE, reads the provider with it, and keeps its tokens sealed", "revokes the tokens at the provider when the plugin is uninstalled, and never backs them up", "revokes an account an admin disconnects", "seals the tokens again with the new key on rotate-secrets"; `oauth.test.ts`: "tells a refused grant from a provider that is down or answers nonsense, without a token in the error"; `shade/test/features/plugin-manager/server/oauth.test.ts`: "refuses endpoints SHADE would call off its declared hosts, plain http, credentials and a bad name" |
| A refresh that fails: a refused refresh token used for ever, a provider that is down taken for a refusal, or two containers spending a rotated refresh token twice (point 9.9) | Refreshed a minute before the end by one container under the lease `oauth-refresh:<grant>`; the refresh token claimed in the row (`refreshing_until`, outlasting a lost lease) before the provider is called, with no transaction or row lock held during the call (up to its 10 s limit); the new tokens written only while the claim is the row's; other requests wait for them; a refused refresh token marks the account broken (audited once, no further calls until an admin connects it again); no answer is UNAVAILABLE, audited once a minute, the account kept | `plugin-oauth.test.ts`: "refreshes the access token before it ends, keeping the rotated refresh token", "refreshes once when several requests find the token ending at the same time", "holds no transaction or row lock while a slow provider answers, and the others wait for its token", "never sends a refresh token twice when the lease is lost mid-call: the claim in the row outlasts it", "marks the account broken when the provider refuses its refresh token, audited once", "answers 503 while the provider does not answer a refresh, audited once a minute, keeping the account"; `oauth.test.ts`: "refreshes a token that ends within the margin, and never one without an end" |
| An unused primitive rots | Each has a fixture plugin and a test (point 2) | (to be built) one fixture per primitive |

| Threat | Answer | Test |
| --- | --- | --- |
| The last place held twice, or a time range double-booked | Holds are atomic in Postgres: a count under a lock per resource, for a time range too (its overlaps, widened by the buffer) | `shade/test/business/holds/server/holds.test.ts` |
| Held stock never released after an abandoned checkout | Every hold has an expiry: it stops counting then, a sweep marks it, and a confirm after expiry is refused | `shade/test/business/holds/server/holds.test.ts` |
| A gap or a duplicate in an invoice series | The number is taken in the caller's transaction from a row per series, never a sequence; a rollback returns it | `shade/test/business/numbering/server/numbering.test.ts` |
| A code guessed, replayed or used beyond its limit | Codes are long enough for their purpose, kept as hashes, bound to one purpose, expiring, redeemed atomically under the limit; a refusal never says why | `shade/test/business/codes/server/codes.test.ts` |
| An invoice erased, or changed after it was issued | A fiscal record's file is immutable; erasure counts it as kept by law until its end date | `shade/test/business/fiscal-records/server/fiscal-records.test.ts` |
| A status jumps a step, or two changes race | The guard updates only where the status is a source; the loser changes nothing and is told | `shade/test/business/lifecycle/server/lifecycle.test.ts` |
| A VAT number sent abroad without the business choosing it | VIES is off by default and declared on the consent screen when on | `shade/test/business/tax/server/tax.test.ts` |
| A business part grows product rules | point 17, checked in each batch's review | Review |

## Consequences
- Leaves core for official plugins: editorial (schedules, reviews, releases, translation state, comments),
  import/export, forms, payments (provider logic); calendars are split between the business layer and appointments
  ([0002](0002-what-belongs-in-core.md)).
- Stays and is kept working: WebSockets, the plugin cache, data tasks (as data migrations), `requires` and `shares`,
  the consent part, kv, cache, events, process, notify, `onDisable`, `onUninstall`, `onSecretsRotated`, `searchText`,
  `export`.
- Renamed: `live` to `realtime`, data tasks to data migrations; dropped: `sideContainer`, `sendForm`.
- New in core: `kernel/upgrades`, consent enforcement and proof, the extension points of point 8, and the gaps of point 9.9.
- Changes other records once accepted: 0001 and 0011 (`sideContainer`), 0004 (upgrades), 0008, 0013, 0012 and 0016
  (forms), 0011, 0013 and 0009 (`live`), 0017 point 6 (consent proof).
- Simplifications proposed by the first review are judged per batch against point 6: one permission model, refusals as
  audit events, one event bus with outgoing webhooks as a subscriber, one "take my data" path, shorter decision records.

## Revisit when
- A product feature that left core is needed by core itself: it comes back through point 2.
- Third-party plugins don't arrive by the first stable release plus a year: the sandbox's place is looked at again.
- Clients ask for content types they make themselves.

- A third plugin needs a fact the parts don't hold, the same way: it is a new part through point 16.
- A business part is used by one plugin only a year after 0.1.0: it moves into that plugin.
- A client sells outside the EU or in another currency.
