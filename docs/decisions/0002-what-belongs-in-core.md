# 0002 — What belongs in core: the platform, its primitives and the business layer

**Status: Accepted** (points accepted from 15 November 2026; renumbered 26 November 2026). Built, except the threat-model row marked "to be built", file uploads on plugins' public routes (point 8), the manual check of the OAuth2 client against Google (point 9.9), and the bookkeeping connector with the switch that turns commerce's own invoices off while one is on (point 25). Point 8 holds for each part that still leaves core. How it is built: the business layer's eleven parts in `shade/modules/business/`, each with its `README.md`, and contacts in `shade/modules/contacts/contacts/`; `shade/kernel/upgrades/README.md`, `shade/kernel/protection/README.md`, `shade/features/consent/README.md`, `shade/modules/notify/notify/README.md`, `shade/modules/realtime/realtime/README.md`, `shade/modules/operations/data-migrations/README.md`, `shade/modules/packages/packages/README.md`, `shade/kernel/providers/README.md`, the repository's `README.md`, and the commerce plugin's `README.md` for point 25. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026): points 1, 5, 7, 12, 19 and 24 (point 24 built, the others to be built); the body changes with the batch that builds each. Changes: [history](history/0002.md).

## Context
By 15 November 2026 core had grown to 36 features, about 73k lines and 80 tables in four weeks (a count of that day;
there are more since). Dimitri asked to step back (15 November 2026):
core has to be strict, give plugins freedom outside, give less by default than WordPress does, and some features are
over-complicated in themselves. [0003](0003-the-code-and-the-api.md) keeps deciding how core's code is layered; this
record decides what is in core at all.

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

An evaluation on 18 November 2026 of moving calendars into appointments found that the calendars part mixes generic
time primitives (opening periods, closed days, an atomic hold on a place) with appointments' product logic (slot
length, notice, horizon, the booking-rule editor); moved whole, rentals, restaurants and events would depend on
appointments. A sweep of the official plugins and the catalogue the same day found more such primitives, written by
hand in one plugin or planned in several: commerce's stock reservations, its two invoice number tables and its VAT
rules, invoices kept for seven years, the confirmation links of appointments and of point 24, and the status guard of
deliveries. Dimitri accepted a new layer for them that day. Point 3 puts product features in plugins and 0012 point
23 keeps plugins apart; both still hold. The business parts are not product features: each is a fact two or more
product plugins must state the same way, where getting it wrong breaks a law, money or capacity.

## What it decides
1. **Core is four things.**
   - The **content model**: collections, entries and their versions, the published pointer, languages, the trash,
     media and its storage, paths. ("Kernel" keeps meaning only 0003's lowest layer.)
   - The **guarantees only core can give**: permissions, data integrity, privacy and consent, audit, security,
     limits, upgrades.
   - The **plugin platform**: loading, the manifest, capabilities, packages and their trust (point 7), the lifecycle,
     the extension points.
   - **Safe primitives for the common web**: HTTP in and out, caching, key-value storage, queues, schedules,
     background processes, data migrations, realtime, files, email and notifications, events and webhooks, plugin
     dependencies and sharing, consent, and the payment safety parts (point 9.7).
   The safe primitives include the **business layer** (points 15 to 23): facts two or more product plugins must agree
   on (a person, place, time, amount, count, number or proof), where a mistake breaks law, money or capacity. A part
   that one plugin alone needs stays in that plugin; a general web need with no business fact in it belongs to the general modules
   (point 2). The business modules sit beside the general ones ([0003](0003-the-code-and-the-api.md) point 5) and hold
   no product decisions.
2. **The primitive test.** A primitive belongs in core when it is a general web or runtime need that core makes safer
   than a plugin would; whether a plugin uses it today doesn't decide it. Each has a stated purpose, a fixture plugin
   and a test, and its intended users written down; one that serves nothing planned is the only kind that goes. Core
   builds the common web's primitives ahead of their users (Dimitri, 15 November 2026, reading (b) of the core
   structure review): the gaps of point 9.9 come before the first release; "when a first plugin needs it" holds for
   product features only, which are plugins (point 3), and none is built on speculation. **Never without a user**:
   each primitive ships with its first user, on the public SDK only: an official plugin, or a fixture that follows a
   planned plugin's real flow. The second review kept the rest working: WebSockets, the plugin cache, `requires` and
   `shares`, kv, cache, events, processes, notify, and the hooks for disabling, uninstalling, rotating secrets,
   search text and export.
3. **Product features are plugins**, official or not: forms, a payment provider's logic, booking rules, editorial
   workflow (schedules, reviews, releases, comments, translation state), entry import and export. Calendars are split
   (point 22). A part several product plugins must agree on passes the business layer's test (point 1) instead.
   Purging the caches in front of the API and frontends stays in core: it serves every frontend, the content API and
   media (Dimitri, 15 November 2026). Core knows draft and published, and keeps one guarantee: what the AI writes is a
   draft, and a person publishes it.
4. **Strict inside, general extension points outside.** Core offers general extension points (collections, json
   fields with a plugin's check, hooks, one event bus, routes, admin and editor slots, data sources), not a manifest
   part per need.
5. **Optional means removable.** What an instance can do without can be switched off without its code running. The
   guarantees (point 1) and the business layer (point 19) are always on.
6. **A complexity budget.** A feature is explained on one page; every table has an owner and a reason; a decision
   record fits a few pages, with its history in an appendix. The first review's simplifications (one permission
   model, refusals as audit events, one event bus with outgoing webhooks as a subscriber, one "take my data" path,
   shorter records) are judged by this point, one change at a time.
7. (built 16 November 2026) **Third-party plugins stay.** The untrusted sandbox and the approval flow
   ([0011](0011-trusted-and-untrusted-plugins.md)) stay (Dimitri, 15 November 2026), refactored: trust is one property
   of a capability, not a second path through every capability and manifest part, and consent is one install screen
   with a switch per optional capability.
8. (to be built) **Moving a part out needs its extension point first**, each built as a general extension point in
   its own change: editor slots, entry-list columns and filters, a save hook with the previous data, publishing many
   in one transaction, events for a finished build and a deleted media file ([0014](0014-one-event-bus-and-realtime.md),
   built), which the purge hears and plugins may too. A plugin's session route may be personal, as core's are ([0010](0010-permissions.md) point 14): a signed-in
   team member's session, never an automation token (built; the forms plugin's CSV export is its first user). File
   uploads on plugins' public routes wait for the plugin that first needs them, after 0.1.0 (Dimitri).
9. **The primitives, decided (Dimitri, 15 November 2026).**
   1. (built) **Realtime.** `live` is `realtime`: one part and capability with two channels, SSE updates and WebSocket
      sockets, kept apart on the consent screen. Stored names moved with it.
   2. (built) **Upgrades.** The kernel owns the policy, state and order of an upgrade: the pending migrations of core
      and every plugin in one list, a plan for a target version (migrations, plugins that no longer fit, data
      migrations still open), a backup through a kernel port before any migration, and a history row. Data tasks are
      **data migrations** (admin label "background tasks"): registry, types and version rule in the kernel, the
      runner on the queue, and a plugin's mark that lets a later version require one done. Stored names moved too.
   3. (built) **Consent.** Enforced, not only declared: a plugin with site sources or a site head part declares consent
      categories, or an exemption with a reason, checked at load and at build. Categories carry purpose, hosts,
      cookies with durations, a privacy link and a version that asks again on any change. One framework-neutral
      banner for every frontend, with equal buttons, withdrawal that stops what loaded and a facade for embeds. Proof:
      the browser keeps the choice and the server logs every published banner version; a category that needs proof
      (marketing, advertising) also stores a receipt per choice (a random id, no IP address or user agent, fixed
      retention, in privacy's export and erasure; [0017](0017-privacy-and-the-european-market.md) point 6). The type
      of a given consent stays in core.
   4. (built) **Containers.** `services` (shade-programs, [0006](0006-programs-and-shade-desk.md) point 2) is the one way
      to run a container next to SHADE; `sideContainer` is dropped. A plugin that needs one names the service it
      requires, registered and approved on the usual path.
   5. (built) **Streams.** `process` and outbound streams stay as primitives for streaming connectors; `connections`
      merged into `network` as its `streams` option, with the same limits.
   6. (built) **Notifications.** notify is the notification method layer: email now, WhatsApp and SMS later, each a
      method registered in notify that names its provider in the provider registry and is usable while that provider
      is ready. A message's methods are decided when it goes, a planned one's too: those the person chose, the plugin declares and are
      ready, email when they chose nothing. Choosing is the person's opt-in, kept with their account by its id (found, downloaded and erased with
      them, deleted with the account; [0017](0017-privacy-and-the-european-market.md) point 3) and needed by every
      method but email. When no chosen
      method can take it the message falls back to email, written on its row; when email can't either, notify refuses
      and a planned message fails with the reason, never skipped quietly. Only the signed-in account of a plugin's account
      route reads or changes its own choice, among that plugin's methods (experimental,
      [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6). The appointments plugin's reminders are the
      first user; WhatsApp and SMS providers come with their first plugin. "Channel" means only the team's chats a
      plugin's messages go to ([0013](0013-capabilities-shade-gives-plugins.md) point 26), never a notification
      method: Slack, Discord and Matrix call their rooms channels, and admins say it that way (19 November 2026).
   7. **Payments.** The provider logic (Mollie, later Stripe) is the official payments plugin (built 18 November
      2026), which commerce calls ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 25) and appointments'
      deposits will. Core keeps the safety parts every integration and money-touching plugin needs: idempotency, incoming webhook
      verification and a money amount type (point 21.2).
   8. (built 18 November 2026) **Forms.** Forms leave core completely for an official forms plugin: the intake, inbox,
      tables, the built-in collection, the capability and part. Sites post through plugin routes; core's own form
      sending goes. Delivery to other
      plugins is not per form (Dimitri, 18 November 2026): the plugin emits one event per submission and a subscriber
      filters on the form's key itself; an admin's per-form connect, resend and webhook consent wait until after
      0.1.0. Core keeps the consent types, rate limiting and the queue.
   9. (built) **Gaps planned.** Every gap the second review found is built: incoming webhook verification, an OAuth2
      client, notify's methods (point 9.6), bulk mail rules ([0013](0013-capabilities-shade-gives-plugins.md) point
      24), outbound rate limits (one limit per plugin, counted for each host it calls;
      [0011](0011-trusted-and-untrusted-plugins.md) point 13), untrusted schedules
      ([0011](0011-trusted-and-untrusted-plugins.md) point 20), a shared spam helper (stable: the forms plugin is its
      second user), and editable email templates and address watchers for plugins.
      - **Incoming webhook verification** is the kernel's, for trusted plugins' routes only (a sandbox package's routes
        cannot declare one yet), with three schemes: plain HMAC, Stripe's and Standard Webhooks. Over the raw body as
        it arrived: the timestamp first, within five minutes either way, so a captured request is refused before any
        signature is computed; then the signature with the current or the previous secret (at most two, sealed in
        the vault and again on a secrets rotation), compared in constant time; then the delivery id as the route's idempotency key, kept a day, so a
        delivery runs once. Every refusal is the same 401, why audited once per route a minute. A provider that signs
        nothing (Mollie) is verified by fetching back: the body is trusted for an id of the provider's shape, whole,
        and the state is what its API answers. Users: the fixture `webhook-probe`, and the payments plugin (stable).
      - **The OAuth2 client** is the plugin manager's. A trusted plugin names its providers in its manifest, their
        token and revocation endpoints on hosts its `network` capability names, so the consent lists them. An admin
        who may manage plugins (a session, never a token) connects an account with the authorization code flow and
        PKCE (`S256` only, the verifier never leaving the server), the state bound to the admin's session and team
        member and taken once within ten minutes, one redirect address made from the configuration, never the request,
        and a callback that leads back only to the admin; every refused callback is the same 403, why audited once per
        plugin a minute. SHADE calls the token and revocation endpoints itself, to exactly their origin with no
        redirect, and the plugin's calls never follow a redirect to another origin. The tokens are core's: sealed and
        sealed again on a secrets rotation, refreshed by one container at a time with no transaction open during the
        provider's call and never spending a refresh token twice, never in a backup, an export or an answer, and
        revoked at the provider on uninstall or disconnect. A refused refresh token marks the account broken, audited
        once; a provider that does not answer is audited once a minute and the call is unavailable. Experimental until a second, different plugin uses it; the fixture `oauth-probe` is
        its first user, and one manual check against Google (read-only) is to be made before it is called done.
10. **Paused work is judged by this record.** The core items, the quick wins, the update and fleet items and the
    AI-native pass paused on 15 November 2026 resume only after each is checked against points 1–3.
11. **Core's entry points are named lists**, never a star export; names only tests use are in a testing entry, and
    the full sets core's own tests need stay internal. A name is exported only when something outside core imports
    it through that entry point (the API, the admin, the kit, the site, scripts) or the docs name it. Plugins never
    count: they reach core through the SDK ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 1).
12. **Capabilities are core, not plugins.** Each has a **provider** in the kernel or a module with one small documented interface
    that plugins call, and swappable drivers behind it, like the storage drivers. Where it needs Redis it goes through
    the kernel's ports (leases, queue, messages, counters, cache); the Redis client is only in the API
    ([0007](0007-postgres-and-redis.md)). Changing an interface updates its users in the same change.
13. **Dormant until used.** A capability does nothing until a plugin that needs it is on, or the client uses it
    directly; its settings screen is always there for admins. Through the **provider registry**, a plugin can be
    switched on only once the capabilities it needs are set up, and a capability cannot be switched off while a plugin
    that is on needs it.
14. **Primitives ahead of their users, product features with theirs** (changed 15 November 2026, point 2). Until
    then capabilities were built with their first user, except the error log, which core needs itself
    ([0018](0018-errors-alerts-and-security-testing.md)), and long-lived connections (0014 point 13), built ahead by
    Dimitri's choice. Now only product features wait for a first plugin, and they are plugins.
15. **The business parts are modules like the others**: see [0003](0003-the-code-and-the-api.md) point 5.
16. **The test**: see point 1.
17. **No product decisions.** A business part holds no prices, booking rules, flows or screens beyond its own
    settings. It answers "is this time open", "hold one of these", "the next number", never "what does a booking
    cost" or "may this customer book".
18. **What it may use.** Business parts use the general modules (audit, privacy, retention, files, accounts, the queue, events)
    and each other where the map lists it. Content, publishing, management and the frontends may read them. A
    business part never reads entries.
19. **Always on.** Business parts have no switch of their own: plugins depend on them and their data is often kept by law.
    Fiscal records follow the files switch, since their documents live there.
20. **Each part is offered through the plugin SDK**, experimental until a second, different plugin uses it (0012
    point 6), and built with its first user (point 2). Experimental covers the SDK's shape only: what a part stores
    follows the release rules, and the second user is a different plugin, not a fixture.
21. **The parts** (all built; see each part's `README.md` in `shade/modules/business/`; contacts: `shade/modules/contacts/contacts/`).
   1. **Contacts**: one contact per person, as point 24 decides: a part of the always-on `contacts` module since
      2 December 2026, not of `business`. Plugins' bulk mail lists are keyed to contacts as a business part of their own
      (point 21.12), since email may not use contacts.
   2. **Money**: the money amount type, with a browser-safe shared export for frontends and admin code. Its VAT
      helpers are tax's (point 21.6).
   3. **Locations**: a place of the business with its address; countries with their EU membership; address formats
      and postcode checks per country. First users: the invoice's seller, appointments per location, rentals, the
      website's structured data.
   4. **Time rules**: opening rules (weekly periods with no overlap, closed dates, intervals open between two
      moments, correct across clock changes) and recurrence (weekly, the nth weekday of a month, monthly, yearly,
      with exceptions), plus an opening-hours admin field. The site's time zone stays in the kernel. First users:
      appointments, restaurants, rentals, events and courses.
   5. **Holds**: hold N of a resource until an expiry, or a time range (overlap beyond the capacity refused, with an
      optional buffer); confirm or release; atomic in Postgres; expired holds swept; live counts through realtime. A
      waitlist is a feature of holds: ordered claims and offers that expire. A plugin names its resources; holds keep
      no catalogue. First users: commerce's stock reservations and appointments' slots, then events, rentals and
      restaurants.
   6. **Tax (VAT)**: categories and rates for the 27 EU countries, reverse charge for EU businesses, exports at 0%,
      and the One-Stop-Shop split per country as a report for the business's return. A VIES check of a VAT number is
      optional and declared: off by default, since SHADE calls no outside service unless the business chooses it
      (0017 point 3); when VIES does not answer the format check decides and the order says so. First users:
      commerce, then events, memberships, rentals and quotes. Donations are outside VAT.
   7. **Numbering**: gap-free series per plugin per year, taken inside the caller's transaction, as Dutch invoice law
      asks; a Postgres sequence leaves gaps and is not used. First users: commerce's orders, invoices and credit
      invoices, then memberships, donations and quotes.
   8. **Codes and signed links**: bound to one purpose, expiring, kept only as a keyed hash whose key outlives a
      rotation of APP_SECRET, redeemed atomically under a use limit, with a readable alphabet for typed codes (or a
      text the owner chose, read back by case only: a shop's `SUMMER25`), and a use given back when what used it did
      not happen. A link names the contact it is sent to and confirms it when used (point 24.3). SHADE serves links
      itself: the owner gives what a link shows and does as data, never HTML, shown on SHADE's page (in the site's
      theme when a plugin gives one) or a frontend's own, through the account API. First users: appointments' confirm,
      cancel and reschedule links, then tickets' QR codes, discount codes, organisation invites (0009 point 24) and
      newsletter double opt-in.
   9. **Fiscal records**: an issued document (its number from point 21.7, an immutable file, its legal retention:
      seven years in the Netherlands). Erasure counts it as kept until its end date, a rule core's privacy owns
      (0017 point 3). First users: commerce's invoices and credit invoices, then memberships and donations.
   10. **Lifecycle guard**: an SDK helper, not a workflow engine. A plugin gives its allowed transitions; a change
       updates only where the status is one of the sources, with the audit entry and the event in the same
       transaction. First users: commerce's orders, then bookings, memberships and editorial reviews.
   11. **Terms acceptance**: which version of which terms a person accepted and when, and the EU's 14-day right of
       withdrawal with its exceptions (dated leisure services such as events are exempt). It keeps its proof in
       consent's receipt store (point 9.3): consent is about what a site may load, terms are a contract, and the
       plugins that sell need the second. First users: commerce, then events, rentals, memberships and appointments.
   12. **Mailing lists**: plugins' bulk mail lists (0013 point 24), a subscription per plugin, list and contact, with
       double opt-in and the proof of consent. Email sends their mail; blocked addresses and erased people's
       objections stay email's. First users: the `newsletter-probe` fixture, then the newsletter plugin.
22. **Calendars split** (built). Core's calendars part is gone: opening rules became time rules (point 21.4),
    bookings became holds (point 21.5), and slot length, notice, horizon, slot generation, the calendar settings and
    the booking-rule half of the editor moved into appointments, with the `calendars` capability and its switch.
23. **Plugins depend on business parts, not on each other**: see [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 23.4.
24. **One contact per person, kept by core** (built; how: `shade/modules/contacts/contacts/README.md`). A contact is one row
    per email address a plugin met, with or without an account. Contacts are always on, a
    module of its own, outside the business modules (0019 point 3.1).
   1. A contact holds the address (normalised), when it was confirmed, the language last used and the account it
      belongs to, if any. Nothing else: what a plugin knows about the person stays in the plugin's tables.
   2. The SDK gets a column referring to a contact and a find-or-add by address and language, which returns the
      contact's id and never says whether it was new.
   3. A contact is confirmed only when the person proves the address: core's signed link that names it (point 21.8),
      or signing in, which also links the account. An account is linked only by a confirmed address. A plugin that
      proved the address another way confirms the contact itself.
   4. Plugins' rows that refer to a contact are personal data by construction: privacy finds, exports and erases by
      contact through each plugin's personal data source, and a contact is erased with everything that refers to it;
      rows the law keeps keep their contact. Find by email stays for plain columns that predate it.
   5. A plugin sees only its own rows of a contact. Seeing what others know is the admin's People screen, for whoever may read
      personal data, where each plugin adds a panel (0012 point 27); the team member needs each plugin's own read action.
   6. The profile table of 0009 point 16 stays for what a plugin keeps about an account; a contact is the person
      before and beside any account. An organisation groups accounts ([0009](0009-signing-in.md)); it holds no
      contacts.
   7. A contact is found by its email address now. It may later carry a confirmed phone number for notify's WhatsApp
      and SMS methods: a second way to find and confirm the same contact, not a second kind of contact.
   The SDK's contact names are experimental until a second, different plugin's data refers to contacts. First users:
   commerce's orders and appointments' bookings (its confirm link confirms the contact); the forms plugin links a
   submission to the contact of its email field, unconfirmed, and its confirmation to the sender carries core's link
   while the contact is unconfirmed.
25. **The shop's tax rules** (the commerce plugin; old 0028, old 0029, old 0030; its shipping rules are
   [commerce:0001](https://github.com/shadehq-dev/shade-plugin-commerce/blob/main/docs/decisions/0001-the-shops-shipping-rules.md) points 1 and 2). (to be built) The VAT
   rules live in the business layer's tax part (point 21.6), so events, memberships, rentals and quotes charge VAT
   the same way; invoice numbers and invoices are its numbering and fiscal records (points 21.7 and 21.9). How
   commerce builds them: its `README.md`. The rules:
   - **Prices include VAT, with a VAT category per product** (standard by default, reduced or zero), shared by its
     variants, charged at the category's rate in the VAT country (in the Netherlands 21, 9 or 0); a stored category
     the code doesn't know fails loudly, never charged at the standard rate. VAT is worked out per rate from the
     gross amount (VAT = round(amount × rate / (100 + rate))), and the cart, the emails
     and the admin's order view show "including VAT N%" per rate.
   - **VAT countries apart from shipping countries**: commerce knows all 27 EU countries' rates and VAT number
     formats. A delivery outside the EU is an **export at 0%**: the customer pays the price without Dutch VAT, as with
     reverse charge, and the order, emails and invoice say so. The order's VAT
     country is the delivery country with One-Stop-Shop or for an export, and otherwise NL.
   - **One-Stop-Shop** (*Charge the customer's country VAT*) is off by default: under the €10,000 threshold a Dutch
     shop may keep Dutch VAT, and must register first. With it a category is charged at the delivery country's rates;
     a reduced rate that differs per country is approximated by the main one, so a shop checks its goods with its
     bookkeeper. The rates are **defaults with a date**, which the business may override per country and kind (0–30,
     one decimal), now or from a start date (one pending rate each, from 00:00 that day in the site's time zone); the
     cart and checkout charge the rates in force, and orders keep the rates they were charged. Rates are never
     fetched: a check warns before a release when the defaults are older than 12 months. A consumer pays the same
     price everywhere; only the VAT inside it changes, so the cart never surprises anyone.
   - **Reverse charge** (*Sell to businesses*, off by default): a business in another EU country whose VAT number has
     that country's format pays no VAT ("VAT reverse-charged (Article 196 VAT Directive)", with company and number);
     a Dutch business pays Dutch VAT; a number that doesn't fit the delivery country is refused at checkout, and the
     number's format is always checked. The optional VIES check (point 21.6) is one switch, off by default, since no
     outside service is called unless the business chooses it (0017 point 3); VIES saying no refuses the number, and
     when VIES does not answer the format check decides and the order says so.
   - **Money is the SDK's type** (point 21.2): integer minor units and a currency, never a float, no mixing
     currencies, exact products; the shop works in euro, in integer cents. **Rounding is half-up** (away from zero, so
     a refund rounds like its charge), as the Dutch tax office's examples assume; half-even is in the type for a rule that says so, and the shop
     uses none. VAT from gross is round(gross × tenths / (1000 + tenths)), the rate in tenths of a percent (5.5 and
     25.5 exact; more decimals refused). The refund field is read as money, never multiplied by 100. Shipping split over the rates gives the
     leftover to the largest share, then the highest rate, so the parts add up. Every amount is the same to the cent
     as before the type.
   - **One calculation, on the server**, when the cart is shown and again at checkout, so they always agree; the
     browser keeps only the cart's id. Each order keeps what was charged: line prices and rates (one decimal), VAT per
     rate, the VAT country, reverse charge, the company and number, and the shipping.
   - **Invoices at the sale, nothing after it**: an invoice when an order is paid and a credit invoice for each
     refund, one unbroken series per year, a PDF in the shop's private files with the seller's name, address, KvK and VAT numbers, sent to the
     customer, downloadable by the team and kept with its order for seven years: a fallback for shops without
     bookkeeping software.
   - **SHADE does no bookkeeping.** Ledgers, VAT and One-Stop-Shop returns, annual accounts and payroll follow rules
     that change after the sale; bookkeeping software keeps them. What happens after the sale goes there through a
     **bookkeeping connector** (to be built: an official plugin after the first release, Moneybird and Exact Online
     first) that sends invoices, credit invoices, payments and customers from commerce's events (later appointments'
     deposits) and holds no tax rules. With one on, the software may issue the invoices and commerce's own are **off
     by default** (the switch is to be built with it): one series in one place. E-invoices (UBL, Peppol BIS) go out
     through that software; SHADE never runs a Peppol access point.

## Rejected alternatives
- **Freezing or removing what no plugin uses today** (the first review): it judged primitives by current users, while
  core's job is to have the common web's protocols ready and safe before a plugin needs them (Dimitri,
  15 November 2026). Replaced by point 2.
- **Removing the sandbox and approvals.** About 6k lines no official plugin uses, but safe third-party plugins are part
  of what SHADE offers against WordPress (Dimitri, 15 November 2026). Refactored instead (point 7).
- **Keeping forms' intake in core** ([0013](0013-capabilities-shade-gives-plugins.md) point 6): not every site wants
  forms, and the form builder is the plugin that should own them.
- **A side container per plugin** beside services: two ways to run the same thing (point 9.4).
- **No consent proof on the server** ([0017](0017-privacy-and-the-european-market.md) point 6): the controller must be
  able to demonstrate consent; banner versions alone are enough for most sites, receipts for marketing categories.
- **One rewrite.** Nothing is in production, but a rewrite stops everything at once; each change ships with its
  migration and tests.
- **Admin-defined content types.** Freedom outside core comes from plugins (point 4); a schema editor in the admin is
  a decision of its own.
- **Calendars into appointments whole**: rentals, restaurants and events would require appointments for its time
  rules, or copy them.
- **A business plugin the others require**: every selling plugin would require it, it would be core in all but name,
  and erasure's "kept by law" would depend on a plugin being on (the same reason as the contacts, point 24).
- **The parts spread over the general modules**: those are the general web; these are facts of a business, and a layer of
  their own keeps the test (point 16) visible in review and in the map.
- **Form intake schemas**: the forms plugin's contract is one plugin's; others read it through its event.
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
| AI drafts published without a person once reviews leave core | The rule stays in core's publish path, not in the editorial plugin (point 3) | `shade/test/contract/ai-publish-guarantee.test.ts`: "keeps publishing from the AI by the ceiling, not only by what its role is granted", and the ways to published that stay in core refused to the AI role, its MCP, data and automation tokens and to read, build and read-only tokens: "refuses a direct publish…", "refuses a batch publish to the AI and to every token it has"; "lets a person publish what the AI wrote, by each way: directly and in a batch". The editorial plugin's own ways (a review's approval, a release, a schedule) are refused in `shade-plugin-editorial`'s tests (`test/server/reviews.test.ts`, `releases.test.ts`, `schedules.test.ts`) |
| A plugin loads trackers without consent | Load and build refuse site `allowedSources` or `head` parts without a category or exemption; head parts stay inert until granted (point 9.3) | loader and build tests (`test/features/consent/server/manifest.test.ts`), the banner conformance fixture (`@shadestack/client/consent/conformance`) |
| A forged provider webhook: another secret, a changed body or a moved timestamp (point 9.9) | The signature over the raw body as it arrived, with the plugin's sealed secret, every candidate compared in constant time; any refusal 401 without saying why | `shade/test/kernel/protection/webhooks.test.ts`: "refuses other bodies, other secrets, garbage, no signature and empty secrets", "refuses a timestamp changed after signing, a changed body, and a header without t or v1"; `apps/api/test/http/controllers/modules.webhooks.test.ts`: "refuses forged, changed, stale and unsigned Stripe calls with 401, audited once a minute with why" |
| A captured webhook sent again later (point 9.9) | The signed timestamp within five minutes either way, checked before the signature | `webhooks.test.ts`: "checks the timestamp before the signature: an old or future request is stale, whoever signed it", "refuses a replay outside the window before checking the signature, a forged id and a missing header"; `apps/api/test/http/middleware/protection.test.ts`: "refuses a captured Standard Webhooks request sent again: as a duplicate inside the window, as stale after it" |
| A delivery replayed inside the window, or a provider's retry handled twice (point 9.9) | The delivery id is an idempotency key of the route, kept a day: the first answer again, the handler not run; a failed delivery frees its id. Standard Webhooks signs the id, so another one cannot be put on a captured request | `protection.test.ts`: "runs a delivery once: its retry gets the first answer, a failed one runs again (point 9.9)"; `plugins.webhooks.test.ts`: "takes a Stripe event signed with the secret, once, however often Stripe delivers it", "takes Standard Webhooks deliveries once each, and refuses one replayed after the window"; e2e `incoming-webhooks.spec.ts` |
| An old signing secret accepted for ever after a rotation (point 9.9) | At most two secrets, the previous only while its setting is set | `webhooks.test.ts`: "accepts the previous secret while rotating, and never a third"; `plugins.webhooks.test.ts`: "takes the previous secret while the provider rotates, and only while it is set" |
| A signing secret read from the database (point 9.9) | Secret settings, sealed in the vault and sealed again by `rotate-secrets`; never shown again in the admin | `plugins.webhooks.test.ts`: "keeps the signing secrets sealed in the vault, never as they were typed"; e2e `incoming-webhooks.spec.ts` |
| A forged status for an unsigned provider (Mollie), or its API made to fetch something else (points 9.7, 9.9) | Verified by fetching back: only an id of the provider's shape, whole, is asked about, and the state is what its API answers | `webhooks.test.ts`: "trusts the body for an id of the provider's shape only, and the state the provider answers", "never asks the provider about an id of another shape, even one the pattern would find inside it"; shade-plugin-payments `test/server/mollie.test.ts`: "verifies a webhook by fetching back: only a payment id of Mollie's shape is asked about (point 9.9)" |
| Forged webhooks unseen, or flooding the audit log (point 9.9) | Each refusal's reason audited as `protection.webhook-refused`, once per route a minute; the answer stays 401 when the audit fails | `protection.test.ts`: "audits refused webhook calls once a minute per route, with why, and still refuses when it cannot audit"; e2e `incoming-webhooks.spec.ts` |
| An authorization code stolen on its way back (point 9.9) | PKCE `S256`: the code is exchanged only with the verifier, sealed on the server and never sent to the browser; the callback takes a `state` only once and only in the session that started it, so a code brought with another state or replayed finishes nothing | `apps/api/test/http/controllers/module-oauth.test.ts`: "makes a stolen or replayed code worthless: it needs the session's state and the verifier, once"; `shade/test/kernel/protection/oauth.test.ts`: "makes a fresh 43-character verifier with its S256 challenge, and fresh states" |
| CSRF on the callback: an admin sent to a callback another browser started, connecting the attacker's account (point 9.9) | The `state`, kept as a keyed hash, is bound to the session and team member that started it and taken once, ten minutes at most; any refusal 403 without saying why, audited once per plugin a minute | `plugin-oauth.test.ts`: "finishes a connection only in the session that started it (CSRF on the callback), audited once a minute" |
| A redirect address moved elsewhere, or an open redirect after the callback (point 9.9) | One redirect address from `SHADE_ADMIN_URL` or `SHADE_API_URL`, never from the request's host, the same in the authorization request and the exchange; SHADE's own parameters cannot be replaced by a provider's; the callback leads only to a path on the admin | `plugin-oauth.test.ts`: "sends the one configured redirect address, whatever host the request names, and only back to admin paths"; `oauth.test.ts`: "never lets a provider's parameters replace SHADE's own", "takes only paths on the admin's own origin"; `shade/test/modules/packages/packages/server/oauth.test.ts`: "has one redirect address: the admin's, else the API's, with the callback path" |
| A token leaked from the database, a backup, a log or an answer (point 9.9) | Sealed with the vault and sealed again by `rotate-secrets`; never in a plugin's backup or export, a list of accounts or an error; sent only to the declared token, revocation and API hosts over https; revoked at the provider on uninstall and on disconnect | `plugin-oauth.test.ts`: "connects an account with PKCE, reads the provider with it, and keeps its tokens sealed", "revokes the tokens at the provider when the plugin is uninstalled, and never backs them up", "revokes an account an admin disconnects", "seals the tokens again with the new key on rotate-secrets"; `oauth.test.ts`: "tells a refused grant from a provider that is down or answers nonsense, without a token in the error"; `shade/test/modules/packages/packages/server/oauth.test.ts`: "refuses endpoints SHADE would call off its declared hosts, plain http, credentials and a bad name" |
| A refresh that fails: a refused refresh token used for ever, a provider that is down taken for a refusal, or two containers spending a rotated refresh token twice (point 9.9) | Refreshed a minute before the end by one container under a lease; the refresh token claimed in the row (outlasting a lost lease) before the provider is called, with no transaction or row lock held during the call (up to its 10 s limit); the new tokens written only while the claim is the row's; other requests wait for them; a refused refresh token marks the account broken (audited once, no further calls until an admin connects it again); no answer is UNAVAILABLE, audited once a minute, the account kept | `plugin-oauth.test.ts`: "refreshes the access token before it ends, keeping the rotated refresh token", "refreshes once when several requests find the token ending at the same time", "holds no transaction or row lock while a slow provider answers, and the others wait for its token", "never sends a refresh token twice when the lease is lost mid-call: the claim in the row outlasts it", "marks the account broken when the provider refuses its refresh token, audited once", "answers 503 while the provider does not answer a refresh, audited once a minute, keeping the account"; `oauth.test.ts`: "refreshes a token that ends within the margin, and never one without an end" |
| An unused primitive rots | Each has a fixture plugin and a test (point 2) | One fixture per capability, each with a test beside the feature it uses: the table in `shade/test/testing/fixtures/modules/README.md` |
| The last place held twice, or a time range double-booked | Holds are atomic in Postgres: a count under a lock per resource, for a time range too (its overlaps, widened by the buffer) | `shade/test/business/holds/server/holds.test.ts` |
| Held stock never released after an abandoned checkout | Every hold has an expiry: it stops counting then, a sweep marks it, and a confirm after expiry is refused | `shade/test/business/holds/server/holds.test.ts` |
| A gap or a duplicate in an invoice series | The number is taken in the caller's transaction from a row per series, never a sequence; a rollback returns it | `shade/test/business/numbering/server/numbering.test.ts` |
| A code guessed, replayed or used beyond its limit | Codes are long enough for their purpose, kept as hashes, bound to one purpose, expiring, redeemed atomically under the limit; a refusal never says why | `shade/test/business/codes/server/codes.test.ts` |
| An invoice erased, or changed after it was issued | A fiscal record's file is immutable; erasure counts it as kept by law until its end date | `shade/test/business/fiscal-records/server/fiscal-records.test.ts` |
| A status jumps a step, or two changes race | The guard updates only where the status is a source; the loser changes nothing and is told | `shade/test/business/lifecycle/server/lifecycle.test.ts` |
| A VAT number sent abroad without the business choosing it | VIES is off by default and declared on the consent screen when on | `shade/test/business/tax/server/tax.test.ts` |
| A business part grows product rules | Point 17, checked in each change's review | Review |

## Revisit when
- A product feature that left core is needed by core itself: it comes back through point 2.
- Third-party plugins don't arrive by the first stable release plus a year: the sandbox's place is looked at again.
- Clients ask for content types they make themselves.
- A third plugin needs a fact the parts don't hold, the same way: it is a new part through point 16.
- A business part is used by one plugin only a year after 0.1.0: it moves into that plugin.
- A client sells outside the EU or in another currency.
