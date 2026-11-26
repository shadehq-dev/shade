# 0049 — What belongs in core: the content model, its guarantees, the plugin platform and safe primitives

**Status: Accepted** (15 November 2026). Built batch by batch (shade-workspace: plans/core-boundary-batches-2026-11-15.md),
from the two core principles reviews of 15 November 2026 in the same folder: point 7 (16 November 2026) and point 9
(15 to 18 November 2026) are built, except an outbound limit per plugin and host (point 9.9: the limit is per plugin
only) and the two threat-model rows marked "to be built"; point 8 holds for each part that still leaves core. Decision [0004](0004-the-code-and-the-api.md) keeps deciding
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
   The safe primitives include the **business layer** ([0055](0055-the-business-layer.md)): facts two or more product
   plugins must agree on (a person, place, time, amount, count, number or proof), where a mistake breaks law, money or
   capacity. It sits between foundation and content and holds no product decisions.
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
   Calendars are split ([0055](0055-the-business-layer.md) point 8): opening rules and holds are business parts, slot
   length, notice, horizon and slot generation move into appointments. A part several product plugins must agree on
   passes 0055's test instead of this one.
   Purging the caches in front of the API and frontends stays in core with frontends and rebuilds: it serves every
   frontend, the content API and media, not one plugin (Dimitri, 15 November 2026). Core knows draft and published;
   one guarantee stays core's: what the AI writes is a draft, and a person publishes it.
4. **Strict inside, general extension points outside.** Core offers general extension points (collections, json fields with a
   plugin's check, hooks, one event bus, routes, admin and editor slots, data sources) rather than a manifest part per
   need.
5. **Optional means removable.** What an instance can do without can be switched off without its code running. The
   guarantees (point 1) and the business layer ([0055](0055-the-business-layer.md) point 5) are not optional: they are always
   on.
6. **A complexity budget.** A feature is explained on one page; every table has an owner and a reason; a decision
   record fits a few pages, with its history in an appendix.
7. (built 16 November 2026: trust, batch B4a; the one install screen, batch B4b) **Third-party plugins stay.** The untrusted sandbox and the approval flow ([0007](0007-trusted-and-untrusted-plugins.md))
   stay (Dimitri, 15 November 2026) and are refactored: trust becomes one property of a capability instead of a second
   path through every capability and manifest part, and consent becomes one install screen with a switch per optional
   capability.
8. (to be built) **Moving a part out needs its extension point first.** A part leaves core only once the platform offers what its plugin needs
   (editor slots, entry-list columns and filters, a save hook with the previous data, `publishMany` in one transaction,
   events for a finished build and a deleted media file), each built as a general extension point in its own change.
   The events are built ([0051](0051-one-event-bus.md), 16 November 2026): `content-delivery.build.succeeded` and
   `media.file.deleted`, which the purge hears and plugins may too. For the forms plugin (E3a, 18 November 2026) a
   plugin route may declare `personal: true` (session routes only: a signed-in team member's session, never an
   automation token, as core's `personal` routes, [0006](0006-accounts-roles-and-permissions.md) point 12), built; the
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
   6. (built 17 November 2026, batch C3) **Notifications.** notify is the notification method layer: email is one notification method now, WhatsApp and SMS later, with a
      per-person notification method choice and opt-in. A notification method is registered in notify (`registerNotificationMethod`) and names the
      provider behind it in the provider registry; it is usable while that provider is ready. A message's notification methods are
      decided when it goes, a planned one's too: the notification methods the person chose that the plugin declares and that are
      ready, email when they chose nothing. Choosing a notification method is the person's opt-in, kept with their user account
      (by account id, found, downloaded and erased with them and deleted with the account, [0018](0018-privacy-and-the-european-market.md)
      point 3); every notification method but email needs it. When none of their chosen notification methods can take a message it falls back
      to email, written on the planned row; when email can't either, `notify` refuses with CONFLICT and a planned one
      is `failed` with the reason, never skipped quietly. Only the signed-in user of a plugin's user route reads or
      changes their own choice, among the notification methods that plugin declares (`notifyChoices`, `chooseNotificationMethods`,
      experimental, [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6). The appointments plugin's
      reminders are the first user; WhatsApp and SMS providers come with their first plugin.
   7. **Payments.** The provider logic (Mollie, later Stripe) is the official payments plugin (built in batch E2, 18
      November 2026: `shadehq-dev/shade-plugin-payments`), which commerce calls ([0053](0053-plugins-stay-apart-and-connect.md)
      point 3) and appointments' deposits will. Core keeps the safety parts every integration and money-touching plugin
      needs: idempotency, incoming webhook verification and a money amount type ([0055](0055-the-business-layer.md)
      point 7.2).
   8. (built 18 November 2026, batch E3a) **Forms.** Forms leave core completely for an official forms plugin: the intake, inbox, tables, the built-in
      `forms` collection, the capability and part. Sites post through plugin routes (`callRoute`); `sendForm` goes.
      Delivery to other plugins is not per form any more (Dimitri, 18 November 2026, a change of this point's first
      wording): the plugin emits the event `forms.submission.received` and a subscriber hears it in its manifest's `on`
      and filters on `form.key` itself; an admin's per-form connect, resend and per-form webhook consent wait until
      after 0.1.0. Core keeps `GivenConsent`, `ConsentText`, rate limiting and the queue.
   9. (built, except outbound limits per plugin and host: they count per plugin only) **Gaps planned.** Every gap the second review found gets a batch: incoming webhook verification (timestamps,
      replay window, rotation, Standard Webhooks, verify by fetching back, dedupe by delivery id; built 17 November
      2026 with batch C1, below), an OAuth2 client
      with tokens sealed in the vault (built 17 November 2026 with batch C2, below), notify notification methods (built with batch C3, point 6), bulk mail rules (built 17 November 2026 with batch C4: [0010](0010-services-shade-gives-plugins.md) point 31), outbound rate limits per plugin and host,
      untrusted schedules (built 17 November 2026, batch C6: [0008](0008-one-capabilities-declaration.md) point 11), a shared spam helper (built 18 November 2026, batch C7: `kernel/spam.ts`; stable since the forms plugin, a second user, batch E3a), and editable email templates and address watchers for plugins.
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
        [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6).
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
        [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6) until a second, different plugin uses it.
10. **Paused work is judged by this record.** KA15–KA17, KA4, the quick wins, the update and fleet items and the
    AI-native pass resume only after each is checked against points 1–3.

11. **Core's entry points are named lists.** `@shadestack/core` gives each entry point (`/services`, `/schema`,
    `/tables` and the others) as a list of names, never `export *`; names only tests use are in `/testing` (and
    `/db/testing`), and the full sets core's own tests need stay internal. A name is exported only when something
    outside core imports it through that entry point (the API, the admin, the kit, the site, scripts), or the docs name
    it. Plugins never count: they reach core through the SDK ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 1).

## Rejected alternatives
- **Freezing or removing what no plugin uses today** (the first review): it judged primitives by current users, while
  core's job is to have the common web's protocols ready and safe before a plugin needs them (Dimitri,
  15 November 2026). Replaced by point 2.
- **Removing the sandbox and approvals.** About 6k lines no official plugin uses, but safe third-party plugins are part
  of what SHADE offers against WordPress (Dimitri, 15 November 2026). Refactored instead (point 7).
- **Keeping forms' intake in core** ([0010](0010-services-shade-gives-plugins.md) point 9): not every site wants forms,
  and the form builder is the plugin that should own them (done 18 November 2026, batch E3a).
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
| AI drafts published without a person once reviews leave core | The rule stays in core's publish path, not in the editorial plugin (point 3) | `shade/test/contract/ai-publish-guarantee.test.ts` (batch E0, E4): "keeps publishing from the AI by the ceiling, not only by what its role is granted", and the ways to published that stay in core refused to the AI role, its MCP, data and automation tokens and to read, build and read-only tokens: "refuses a direct publish…", "refuses a batch publish to the AI and to every token it has"; "lets a person publish what the AI wrote, by each way: directly and in a batch". The editorial plugin's own ways (a review's approval, a release, a schedule) are refused in `shade-plugin-editorial`'s tests (`test/server/reviews.test.ts`, `releases.test.ts`, `schedules.test.ts`) |
| A plugin loads trackers without consent | Load and build refuse site `allowedSources` or `head` parts without a category or exemption; head parts stay inert until granted (point 9.3) | loader and build tests (`test/features/consent/server/manifest.test.ts`), the banner conformance fixture (`@shadestack/client/consent/conformance`) |
| A forged provider webhook: another secret, a changed body or a moved timestamp (point 9.9) | The signature over the raw body as it arrived, with the plugin's sealed secret, every candidate compared in constant time; any refusal 401 without saying why | `shade/test/kernel/protection/webhooks.test.ts`: "refuses other bodies, other secrets, garbage, no signature and empty secrets", "refuses a timestamp changed after signing, a changed body, and a header without t or v1"; `apps/api/test/http/controllers/plugins.webhooks.test.ts`: "refuses forged, changed, stale and unsigned Stripe calls with 401, audited once a minute with why" |
| A captured webhook sent again later (point 9.9) | The signed timestamp within five minutes either way, checked before the signature | `webhooks.test.ts`: "checks the timestamp before the signature: an old or future request is stale, whoever signed it", "refuses a replay outside the window before checking the signature, a forged id and a missing header"; `apps/api/test/http/middleware/protection.test.ts`: "refuses a captured Standard Webhooks request sent again: as a duplicate inside the window, as stale after it" |
| A delivery replayed inside the window, or a provider's retry handled twice (point 9.9) | The delivery id is an idempotency key of the route, kept a day: the first answer again, the handler not run; a failed delivery frees its id. Standard Webhooks signs the id, so another one cannot be put on a captured request | `protection.test.ts`: "runs a delivery once: its retry gets the first answer, a failed one runs again (decision 0049 point 9.9)"; `plugins.webhooks.test.ts`: "takes a Stripe event signed with the secret, once, however often Stripe delivers it", "takes Standard Webhooks deliveries once each, and refuses one replayed after the window"; e2e `incoming-webhooks.spec.ts` |
| An old signing secret accepted for ever after a rotation (point 9.9) | At most two secrets, the previous only while its setting is set | `webhooks.test.ts`: "accepts the previous secret while rotating, and never a third"; `plugins.webhooks.test.ts`: "takes the previous secret while the provider rotates, and only while it is set" |
| A signing secret read from the database (point 9.9) | Secret settings, sealed in the vault and sealed again by `rotate-secrets`; never shown again in the admin | `plugins.webhooks.test.ts`: "keeps the signing secrets sealed in the vault, never as they were typed"; e2e `incoming-webhooks.spec.ts` |
| A forged status for an unsigned provider (Mollie), or its API made to fetch something else (points 9.7, 9.9) | Verified by fetching back: only an id of the provider's shape, whole, is asked about, and the state is what its API answers | `webhooks.test.ts`: "trusts the body for an id of the provider's shape only, and the state the provider answers", "never asks the provider about an id of another shape, even one the pattern would find inside it"; shade-plugin-payments `test/server/mollie.test.ts`: "verifies a webhook by fetching back: only a payment id of Mollie's shape is asked about (decision 0049 point 9.9)" |
| Forged webhooks unseen, or flooding the audit log (point 9.9) | Each refusal's reason audited as `protection.webhook-refused`, once per route a minute; the answer stays 401 when the audit fails | `protection.test.ts`: "audits refused webhook calls once a minute per route, with why, and still refuses when it cannot audit"; e2e `incoming-webhooks.spec.ts` |
| An authorization code stolen on its way back (point 9.9) | PKCE `S256`: the code is exchanged only with the verifier, sealed on the server and never sent to the browser; the callback takes a `state` only once and only in the session that started it, so a code brought with another state or replayed finishes nothing | `apps/api/test/http/controllers/plugin-oauth.test.ts`: "makes a stolen or replayed code worthless: it needs the session's state and the verifier, once"; `shade/test/kernel/protection/oauth.test.ts`: "makes a fresh 43-character verifier with its S256 challenge, and fresh states" |
| CSRF on the callback: an admin sent to a callback another browser started, connecting the attacker's account (point 9.9) | The `state`, kept as a keyed hash, is bound to the session and team member that started it and taken once, ten minutes at most; any refusal 403 without saying why, audited once per plugin a minute | `plugin-oauth.test.ts`: "finishes a connection only in the session that started it (CSRF on the callback), audited once a minute" |
| A redirect address moved elsewhere, or an open redirect after the callback (point 9.9) | One redirect address from `SHADE_ADMIN_URL` or `SHADE_API_URL`, never from the request's host, the same in the authorization request and the exchange; SHADE's own parameters cannot be replaced by a provider's; the callback leads only to a path on the admin | `plugin-oauth.test.ts`: "sends the one configured redirect address, whatever host the request names, and only back to admin paths"; `oauth.test.ts`: "never lets a provider's parameters replace SHADE's own", "takes only paths on the admin's own origin"; `shade/test/features/plugin-manager/server/oauth.test.ts`: "has one redirect address: the admin's, else the API's, with the callback path" |
| A token leaked from the database, a backup, a log or an answer (point 9.9) | Sealed with the vault and sealed again by `rotate-secrets`; never in a plugin's backup or export, a list of accounts or an error; sent only to the declared token, revocation and API hosts over https; revoked at the provider on uninstall and on disconnect | `plugin-oauth.test.ts`: "connects an account with PKCE, reads the provider with it, and keeps its tokens sealed", "revokes the tokens at the provider when the plugin is uninstalled, and never backs them up", "revokes an account an admin disconnects", "seals the tokens again with the new key on rotate-secrets"; `oauth.test.ts`: "tells a refused grant from a provider that is down or answers nonsense, without a token in the error"; `shade/test/features/plugin-manager/server/oauth.test.ts`: "refuses endpoints SHADE would call off its declared hosts, plain http, credentials and a bad name" |
| A refresh that fails: a refused refresh token used for ever, a provider that is down taken for a refusal, or two containers spending a rotated refresh token twice (point 9.9) | Refreshed a minute before the end by one container under the lease `oauth-refresh:<grant>`; the refresh token claimed in the row (`refreshing_until`, outlasting a lost lease) before the provider is called, with no transaction or row lock held during the call (up to its 10 s limit); the new tokens written only while the claim is the row's; other requests wait for them; a refused refresh token marks the account broken (audited once, no further calls until an admin connects it again); no answer is UNAVAILABLE, audited once a minute, the account kept | `plugin-oauth.test.ts`: "refreshes the access token before it ends, keeping the rotated refresh token", "refreshes once when several requests find the token ending at the same time", "holds no transaction or row lock while a slow provider answers, and the others wait for its token", "never sends a refresh token twice when the lease is lost mid-call: the claim in the row outlasts it", "marks the account broken when the provider refuses its refresh token, audited once", "answers 503 while the provider does not answer a refresh, audited once a minute, keeping the account"; `oauth.test.ts`: "refreshes a token that ends within the margin, and never one without an end" |
| An unused primitive rots | Each has a fixture plugin and a test (point 2) | (to be built) one fixture per primitive |

## Consequences
- Leaves core for official plugins: editorial (schedules, reviews, releases, translation state, comments),
  import/export, forms, payments (provider logic); calendars are split between the business layer and appointments
  ([0055](0055-the-business-layer.md)).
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
- 17 November 2026: point 9.9's incoming webhook verification built with batch C1 (`kernel/protection/webhooks.ts`: Stripe, Standard Webhooks and plain HMAC, the replay window, two secrets, dedupe by delivery id, verifying by fetching back), with Mollie's webhook and the `webhook-probe` fixture as its users; experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6); its threat rows proven.
- 17 November 2026: point 9.9's untrusted schedules built with batch C6 ([0008](0008-one-capabilities-declaration.md) point 11: in the sandbox, at most 5, never more often than every 15 minutes, kept in line with the plugins by the worker at each reload), with the `ticker` sandbox package as its user (`apps/api/test/flows/sandbox-schedules.test.ts`); experimental until a second plugin uses them; its threat rows proven.
- 17 November 2026: point 9.9's OAuth2 client built with batch C2 (`features/plugin-manager/server/oauth.ts`, the manifest part `oauth`: the authorization code flow with PKCE, the state bound to the session, one redirect address, tokens sealed, refreshed, sealed again and revoked by core), with the `oauth-probe` fixture against a mock authorization server as its user; experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6); its threat rows proven; the manual check against Google is Dimitri's.
- 17 November 2026: point 9.9's token refresh holds no transaction across the provider's call (Dimitri, at phase C wave 1's integration): one container under the kernel's lease, the refresh token claimed in the row (`refreshing_until`) and written back only under that claim, others waiting for the fresh token; the threat row's tests added (concurrent refreshes, a slow provider, a lost lease).
- 17 November 2026: point 9.6 built with batch C3: notify's channels named by their provider in the provider registry, email the first; each person's channel choice and opt-in kept with their account; routed when a message goes, falling back to email or failing visibly; the appointments plugin's reminders as its user; `notifyChoices` and `chooseNotifyChannels` experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6); 0010 point 25 amended and its threat rows proven.
- 17 November 2026: point 9.9's bulk mail rules built with batch C4 (double opt-in with proof, one-click `List-Unsubscribe`, suppression per list, bulk apart from transactional mail; [0010](0010-services-shade-gives-plugins.md) point 31), with the `newsletter-probe` fixture as its user; experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6); its threat rows are in 0010.
- 17 November 2026: point 9.9's editable emails for plugins and address watchers built with batch C8 ([0010](0010-services-shade-gives-plugins.md) point 32): the manifest part `emailTemplates` with commerce's order confirmation and appointments' booking confirmation as users, and address changes as the event `team.member.email-changed`; experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6).
- 18 November 2026: point 9.9's shared spam helper built with batch C7 (`kernel/spam.ts`: the honeypot `website`, the fill time `elapsedMs` of at least 3 seconds and 5 posts per IP in 10 minutes, as the forms and appointments checked them by hand), exported as `SpamCheckFields`, `isSpam` and `SPAM_CHECK_RATE_LIMIT`; core's forms and appointments' bookings use it, visitors see no change; experimental ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6).
- 18 November 2026: the business layer ([0055](0055-the-business-layer.md)) added to point 1's safe primitives; point 3 splits calendars between business time rules and holds and appointments' booking rules (Dimitri).
- 18 November 2026: the threat row "AI drafts published without a person" proven in core with batch E0 (`ai-publish-guarantee.test.ts`), before reviews, schedules and releases leave for the editorial plugin (E4); no path let it through. A person's own token holding the publish action (a data token with write) is that person publishing, as before.
- 18 November 2026: principles review (Dimitri): point 2 takes in the batch plan's "built with a user" (each primitive ships with its first user, on the public SDK only; no speculative product features); point 5 exempts the guarantees and the business layer.
- 18 November 2026: point 6's short records begun (F5a and F5b): 0019 brought to the short shape with its history in an appendix, a check that every cited point is still in its record, the index made a table, and the shape written into the index's "How records change".
- 18 November 2026: entry import and export left core for the official `import` plugin (batch E5; [0005](0005-collections-fields-languages-and-media.md) point 15), which saves as the member who started it through [0050](0050-one-permission-model.md) point 11. The instance's export and import stay in core.
- 18 November 2026: batch E3a built point 8's forms (9.8) and left core: the intake, inbox, tables, built-in collection, capability and `sendForm` are gone; delivery to other plugins became the event `forms.submission.received` with subscribers filtering on `form.key`, and the admin's per-form connect, resend and webhook consent wait until after 0.1.0 (Dimitri). Point 8 gains session-only plugin routes (`personal: true`, built; uploads on public routes wait). The spam check (C7) and the email templates (C8) are stable: the forms plugin is their second user.
- 18 November 2026: point 9.7 built with batch E2: the payments plugin, called by commerce through `requires` (0053 point 3, D8, built with it); point 9.9's incoming webhook verification stable, the payments plugin its second user.
- 19 November 2026: notify's per-person channels are renamed notification methods (`registerNotificationMethod`…), freeing "channel" for the team's chats of [0056](0056-channels.md), which amends point 9.6 (Dimitri).
- 19 November 2026: point 3's editorial workflow left core with batch E4: scheduled publish, review requests, releases and translation state are the editorial plugin's (`shade-plugin-editorial`), with core's extension points `publishMany`, `keptVersions`, version-set previews and the admin's `entryActions`, `entryChips` and `entryColumns`; the AI-publish guarantee stays in core, and the AI changes screen publishes and reverts on its own ([0012](0012-drafts-schedules-reviews-and-releases.md) amended).
- 24 November 2026: batch S5 renamed core's `publishing` feature `content-delivery` ([0004](0004-the-code-and-the-api.md) point 18); the event is `content-delivery.build.succeeded`.
- 25 November 2026: point 11 written: core's entry points are named lists with a `/testing` entry (inventory refactor, step 4, batches C1 to C6).
