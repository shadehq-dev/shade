# 0049 — What belongs in core: the content model, its guarantees, the plugin platform and safe primitives

**Status: Accepted** (15 November 2026). Not built yet: points 7 to 9 are applied batch by batch (shade-workspace:
plans/core-boundary-batches-2026-11-15.md), from the two core principles reviews of 15 November 2026 in the same folder. Decision [0004](0004-the-code-and-the-api.md) keeps deciding
how core's code is layered; this record decides what is in core at all.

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
- The code's direction is sound: 0004's architecture test holds the layers with an empty baseline.
- Several primitives have gaps: incoming webhooks are verified by a plain HMAC only, there is no OAuth2 client, notify
  has only email, consent is declared but not enforced, and upgrades are spread over several parts.

## Decision
1. **Core is four things.**
   - The **content model**: collections, entries and their versions, the published pointer, languages, the trash,
     media and its storage, paths. ("Kernel" keeps meaning only 0004's lowest layer.)
   - The **guarantees only core can give**: permissions, data integrity, privacy and consent, audit, security,
     limits, upgrades.
   - The **plugin platform**: loading, the manifest, capabilities, packages and their trust (the sandbox and approvals
     stay, point 7), the lifecycle, the extension points.
   - **Safe primitives for the common web**: HTTP in and out, caching, key-value storage, queues, schedules,
     background processes, data migrations, realtime, files, email and notifications, events and webhooks, plugin
     dependencies and sharing, consent, and the payment safety parts (point 9.7).
2. **The primitive test.** A primitive belongs in core when it is a general web or runtime need that core makes safer
   than a plugin would. Whether a plugin uses it today doesn't decide it. Each primitive has a stated purpose, a fixture
   plugin and a test that prove it works, and its intended users written down; one that serves nothing planned is the
   only kind that goes. Core builds the common web's primitives ahead of their users, so plugin authors find them
   ready (Dimitri, 15 November 2026; reading (b) of shade-workspace: plans/core-structure-review-2026-11-15.md): the
   primitive gaps (point 9.9) are built before the first release. "When a first plugin needs it" holds for product
   features only, which are plugins anyway (point 3).
3. **Product features are plugins.** Forms, a payment provider's logic, calendars, editorial workflow (schedules,
   reviews, releases, comments, translation state), and entry import and export are plugins, official or not.
   Purging the caches in front of the API and frontends stays in core with frontends and rebuilds: it serves every
   frontend, the content API and media, not one plugin (Dimitri, 15 November 2026). Core knows draft and published;
   one guarantee stays core's: what the AI writes is a draft, and a person publishes it.
4. **Strict inside, general extension points outside.** Core offers general extension points (collections, json fields with a
   plugin's check, hooks, one event bus, routes, admin and editor slots, data sources) rather than a manifest part per
   need.
5. **Optional means removable.** What an instance can do without can be switched off without its code running.
6. **A complexity budget.** A feature is explained on one page; every table has an owner and a reason; a decision
   record fits a few pages, with its history in an appendix.
7. (built 16 November 2026: trust, batch B4a; the one install screen, batch B4b) **Third-party plugins stay.** The untrusted sandbox and the approval flow ([0007](0007-trusted-and-untrusted-plugins.md))
   stay (Dimitri, 15 November 2026) and are refactored: trust becomes one property of a capability instead of a second
   path through every capability and manifest part, and consent becomes one install screen with a switch per optional
   capability.
8. (to be built) **Moving a part out needs its extension point first.** A part leaves core only once the platform offers what its plugin needs
   (editor slots, entry-list columns and filters, a save hook with the previous data, `publishMany` in one transaction,
   events for a finished build and a deleted media file), each built as a general extension point in its own change.
   The events are built ([0051](0051-one-event-bus.md), 16 November 2026): `publishing.build.succeeded` and
   `media.file.deleted`, which the purge hears and plugins may too.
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
   3. (built: the manifest 15 November 2026, batch B3a; the banner for every framework, batch B3b; embeds behind consent, batch B3c; proof 16 November 2026, batch B3d, [0018](0018-privacy-and-the-european-market.md) point 6) **Consent.** Enforced, not only declared: a plugin with site `allowedSources` or a site `head` part declares
      consent categories, or an exemption with a reason, at load and at `shade-plugin build`. Categories carry purpose,
      hosts, cookies with durations and a privacy link, and a version that asks again when anything changes. One
      framework-neutral banner for every frontend, with equal buttons, withdrawal that stops what loaded, and a consent
      facade for embeds. Proof: the browser keeps the choice and the server logs every published banner version; a
      category a plugin marks as needing proof (marketing, advertising) also stores a receipt per choice (a random id,
      no IP address or user agent, fixed retention, in privacy export and erasure). `GivenConsent` stays in core.
   4. (built 15 November 2026, batch A2) **Containers.** `services` (shade-programs, [0002](0002-an-instance-anywhere-docker-runs.md) point 14) is the one
      way to run a container next to SHADE. `sideContainer` is dropped; a plugin that needs a container names the
      service it requires, registered and approved on the usual path.
   5. (built 15 November 2026, batch A3) **Streams.** `process` and outbound streams stay as primitives for streaming
      connectors; `connections` merged into `network` as its `streams` option, with the same limits.
   6. (to be built) **Notifications.** notify is the channel layer: email is one channel now, WhatsApp and SMS later, with a
      per-person channel choice and opt-in.
   7. (to be built) **Payments.** The provider logic (Mollie, later Stripe) becomes an official payments plugin, which commerce and
      appointments' deposits call. Core keeps the safety parts every integration and money-touching plugin needs:
      idempotency, incoming webhook verification and a money amount type.
   8. (to be built) **Forms.** Forms leave core completely for an official forms plugin: the intake, inbox, tables, the built-in
      `forms` collection, the capability and part. Sites post through plugin routes (`callRoute`); `sendForm` goes.
      Delivery to other plugins stays per form (an admin connects a form to a plugin and can send again), rebuilt on
      events. Core keeps `GivenConsent`, `ConsentText`, rate limiting and the queue.
   9. (to be built) **Gaps planned.** Every gap the second review found gets a batch: incoming webhook verification (timestamps,
      replay window, rotation, Standard Webhooks, verify by fetching back, dedupe by delivery id), an OAuth2 client
      with tokens sealed in the vault, notify channels, bulk mail rules, outbound rate limits per plugin and host,
      untrusted schedules, a shared spam helper, and editable email templates and address watchers for plugins.
10. **Paused work is judged by this record.** KA15–KA17, KA4, the quick wins, the update and fleet items and the
    AI-native pass resume only after each is checked against points 1–3.

## Rejected alternatives
- **Freezing or removing what no plugin uses today** (the first review): it judged primitives by current users, while
  core's job is to have the common web's protocols ready and safe before a plugin needs them (Dimitri,
  15 November 2026). Replaced by point 2.
- **Removing the sandbox and approvals.** About 6k lines no official plugin uses, but safe third-party plugins are part
  of what SHADE offers against WordPress (Dimitri, 15 November 2026). Refactored instead (point 7).
- **Keeping forms' intake in core** ([0010](0010-services-shade-gives-plugins.md) point 9): not every site wants forms,
  and the form builder is the plugin that should own them.
- **A side container per plugin** beside services: two ways to run the same thing (point 9.4).
- **No consent proof on the server** ([0018](0018-privacy-and-the-european-market.md) point 6): the controller must be
  able to demonstrate consent; banner versions alone are enough for most sites, receipts for marketing categories.
- **One rewrite.** Nothing is in production, but a rewrite stops everything at once; batches each ship with their
  migration and tests.
- **Admin-defined content types.** Freedom outside core comes from plugins (point 4); a schema editor in the admin is
  a decision of its own.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A move to a plugin loses a check core made (permissions, field rules, audit) | The plugin calls the same SDK checks (`assertCan`, `recordAudit`, the entry service's save path); a move keeps its tests and adds a permission sweep for the plugin's routes | (to be built) per batch |
| AI drafts published without a person once reviews leave core | The rule stays in core's publish path, not in the editorial plugin (point 3) | (to be built) a publishing test: an AI-written version can't be published by the AI or a token |
| A plugin loads trackers without consent | Load and build refuse site `allowedSources` or `head` parts without a category or exemption; head parts stay inert until granted (point 9.3) | loader and build tests (`test/features/consent/server/manifest.test.ts`), the banner conformance fixture (`@shadestack/client/consent/conformance`) |
| A forged or replayed provider webhook | Core's verification with timestamps, a replay window and dedupe by delivery id (points 9.7, 9.9) | (to be built) protection tests |
| An unused primitive rots | Each has a fixture plugin and a test (point 2) | (to be built) one fixture per primitive |

## Consequences
- Leaves core for official plugins: editorial (schedules, reviews, releases, translation state, comments),
  import/export, forms, payments (provider logic); calendars move into appointments.
- Stays and is kept working: WebSockets, the plugin cache, data tasks (as data migrations), `requires` and `shares`,
  the consent part, kv, cache, events, process, notify, `onDisable`, `onUninstall`, `onSecretsRotated`, `searchText`,
  `export`.
- Renamed: `live` to `realtime`, data tasks to data migrations; dropped: `sideContainer`, `sendForm`.
- New in core: `kernel/upgrades`, consent enforcement and proof, the extension points of point 8, and the gaps of point 9.9.
- Changes other records once accepted: 0001 and 0008 (`sideContainer`), 0002 (upgrades), 0005, 0010, 0013 and 0017
  (forms), 0008, 0010 and 0011 (`live`), 0018 point 6 (consent proof).
- Simplifications proposed by the first review are judged per batch against point 6: one permission model, refusals as
  audit events, one event bus with outgoing webhooks as a subscriber, one "take my data" path, shorter decision records.

## Revisit when
- A product feature that left core is needed by core itself: it comes back through point 2.
- Third-party plugins don't arrive by the first stable release plus a year: the sandbox's place is looked at again.
- Clients ask for content types they make themselves.

## History
- 15 November 2026: proposed after the first core principles review (as 0023).
- 15 November 2026: rewritten after the second review and Dimitri's answers (four parts of core, the primitive test,
  realtime, upgrades, consent, services, payments' safety parts, forms out of core).
- 15 November 2026: accepted by Dimitri.
- 15 November 2026: CDN purging kept in core (point 3); the new official plugins are public (Dimitri).
- 15 November 2026: point 9.1 built (batch A1): `live` is `realtime`, the feature switch row and capability states
  moved by migration 0060, the old names read as aliases where packages and trees store them.
- 15 November 2026: point 9.4 built (batch A2): `sideContainer` dropped from the declaration, its judge, types and
  locales; 0001, 0002, 0003, 0005, 0007, 0008 and 0010 amended.
- 15 November 2026: point 9.5 built (batch A3): `connections` is `network`'s `streams` option; 0008 and 0010
  amended.
- 15 November 2026: point 9.2's names built (batch A4): data migrations in the docs and the SDK (`dataMigrations`,
  `PluginDataMigration`), `dataTasks` read as the earlier name; the kernel part stays to be built (B1, B2). 0002
  amended.
- 15 November 2026: batch A5 built: client services are programs (`features/programs`, the capability `programs`,
  the token kind `program`, actions `programs.*`, migration 0061; the host's settings `SHADE_PROGRAMS_*`); 0002, 0004,
  0006, 0008, 0010, 0018 and 0019 amended. The host's GitHub repository becomes `shade-programs` when Dimitri renames it.
- 15 November 2026: point 2 settled (batch A6): core builds the common web's primitives ahead of their users;
  "when a first plugin needs it" applies to product features only. 0008 point 11, 0010 point 3 and the index amended.
- 16 November 2026: point 9.3 built with batch B3d: the banner's configurations logged, receipts for categories that
  need proof (a random id, no IP address or user agent, 3 years, in privacy's find, download and erase); 0018 points
  6 and 7 amended, with analytics' legal basis and its *Ask for consent* setting.
- 16 November 2026: point 7's trust built with batch B4a: one `untrusted` property per capability replaces
  `allowedFor` and `trustProblems`, and decides an untrusted plugin's parts (capability-free parts kept open,
  Dimitri); 0004, 0007, 0008, 0010 and 0050 amended. The one install screen follows in B4b.
- 16 November 2026: "door" renamed "extension point" (points 4 and 8), one word for one thing; "front door" keeps
  meaning a part's `index.ts` ([0004](0004-the-code-and-the-api.md)) (Dimitri).
- 16 November 2026: point 7 built with batch B4b: one install screen for server packages, approvals and sandbox
  packages (`PluginInstallModal`, `InstallConsent`), confirmed by typing the plugin's name where it becomes trusted and
  with a checkbox for a sandbox package (Dimitri); 0008 point 2 amended. That ends the B batches.
- 16 November 2026: the host is `shade-programs` (was `shade-services`) in point 4.4 (Dimitri).
- 16 November 2026: the build and media events of point 8 (D5) are built as catalog events of the event bus
  ([0051](0051-one-event-bus.md), P2b part 4).
- 17 November 2026: point 9.1's and 9.2's stored names amended (batch K0): until 0.1.0 no stored name stays for old
  data; the data migrations' table, queue and audit actions renamed ([0002](0002-an-instance-anywhere-docker-runs.md)
  point 6).
- 17 November 2026: the Context's counts are dated as that day's (batch K2, mess review 7b).
- 17 November 2026: the earlier names of points 9.1 and 9.2 are removed: the capability names `live`, `services` and `events`, `repeat.live`, `shade.live.send` and the manifest part `dataTasks`, batch K2 (mess review rank 2).
