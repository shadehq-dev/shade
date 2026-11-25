# 0018 — Privacy and the European market

**Status: Accepted** (21 October 2026). Built, except the bookkeeping connector and the switch that turns commerce's
own invoices off while one is on (point 9). Consolidates what being built for Dutch and European clients means: old
records 0019 (the Dutch and European market), 0026 (retention), 0027 (the consent banner), 0028, 0029 and 0030 (VAT and
shipping in the shop), 0012 (analytics; one time zone per site), 0025 (analytics in core, replaced), 0041 section 2
(analytics for other sites), 0047 (the analytics plan), 0054 point 7 (the error log's retention and privacy), 0053
point 2 (visitor tables covered by personal data sources), 0070 (memberships are personal data) and 0020 (email
providers).

## Context
SHADE is built in the Netherlands, for Europe first, and runs anywhere: EU rules are the baseline for everyone, and
what differs per country can be swapped ([0057](0057-an-open-project-for-the-business.md) point 15). That shapes the
admin's language, privacy,
accessibility and the providers behind SHADE's capabilities. The GDPR asks for personal data to be kept no longer than
needed and to be found, exported and erased on request; Dutch law asks for bookkeeping records (orders, paid payments)
to be kept seven years. The European Accessibility Act applies to e-commerce and other consumer services.

What changed against the old records:
- Analytics was a core service (old 0012, old 0025) and became the official plugin `analytics` (old 0047 point 5).
  Old 0025's "analytics stays a core foundation service" is replaced.
- Old 0019's "each client's data stays on their own server" now reads: on their own instance
  ([0002](0002-an-instance-anywhere-docker-runs.md)), in an EU region. Where an instance runs is host-neutral.
- Old 0019's "EU-based email delivery" is now: SMTP is the default driver, so any EU host the client has works; Brevo
  (France) is a second driver (old 0020, [0010](0010-services-shade-gives-plugins.md)).
- Redis is on every instance ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). It holds only work
  in flight: anything that must be exported or erased stays in Postgres, so privacy and retention keep one place to
  look. A plugin's kv data is in Postgres too; Redis only speeds up its counters and expiring keys.
- **Names** follow the glossary (shade-docs `content/1.start/3.glossary.md`; earlier names in
  [0004](0004-the-code-and-the-api.md) point 18): team members use the admin; a **visitor** is anyone on a frontend, a
  **user** a visitor who signed in; **user accounts**, one per instance, kept by core; **user roles** declared in the
  manifest part `users`, and their memberships; **calendars**; **schedules** for timed work; **capabilities** for email
  and payments. The user API's paths are `/api/v1/user/*`; "visitor" keeps its meaning of anyone on the site in the
  render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts`.
- Accessibility (old 0019's section) is SHADE's commitment here; how it is enforced on what the team builds is
  [0016](0016-accessibility-blocks-only-wcag-failures.md).
- The shop's rules (old 0028 to old 0030) live in the official plugin `commerce` (`shade-plugin-commerce`), not in core.

## Decision
1. **The admin in Dutch and English** (old 0019). Every admin text goes through translation keys; Dutch and English
   ship, more European languages can be added as files. Each team member picks their admin language (the default
   follows the browser); dates, numbers and currency are formatted for it, EUR by default. Plugins bring their own admin
   texts in their `admin/` part, in both languages. This is separate from content languages
   ([0005](0005-collections-fields-languages-and-media.md)). The admin translates with Nuxt's i18n module
   (`@nuxtjs/i18n`, a dependency of `apps/admin`). The server's errors are shown in the team member's language too: a
   refusal carries a key beside its English sentence ([0004](0004-the-code-and-the-api.md) point 19), and the admin
   shows that key's text with its values filled in, falling back to the sentence only where it has no text for the key.
2. **Accessibility is a commitment: WCAG 2.1 AA** for what visitors use (blocks and components, the site's live parts,
   visitor flows such as checkout, booking and sign-in) and for SHADE's own admin screens. Pages the team builds are
   checked on publish ([0016](0016-accessibility-blocks-only-wcag-failures.md)); SHADE's own screens and site are
   checked with axe in the browser tests (`e2e/a11y.ts`).
3. **Privacy by default.**
   - Each client's data is on their own instance, chosen in an EU region; clients' data is never combined
     ([0002](0002-an-instance-anywhere-docker-runs.md)).
   - **No outside service receives visitor or client data unless the business chooses it.** SHADE needs no outside
     service to run ([0001](0001-what-shade-is.md) point 10): every outside call is declared, off by default, made through
     the kernel's outbound path with a breaker, and goes to the EU or the client's own servers unless the docs name the
     transfer. A host outside the EU is the business's named choice, never a default.
     So the forwarder for static frontends on Cloudflare (a Worker that forwards the user API on the site's own domain)
     stays, off by default, and the docs name its transfer outside the EU and list EU static hosts first. SHADE's own
     parts need none:
     payments go to a hosted checkout, email through the client's own SMTP host, errors stay in the instance. What may
     leave, only where the operator says so ([0019](0019-errors-alerts-and-security-testing.md) point 11): traces and
     logs to the operator's own collector (`OTEL_EXPORTER_OTLP_ENDPOINT`), metrics read by it from a port of their own
     (`SHADE_METRICS_PORT`), and error reports through core's error-reporting port (`SHADE_ERROR_REPORTING_DSN`) or the
     forwarding plugin (point 8). The collector and the port are set only through the environment, never by a plugin;
     the docs say each server must be in the EU or the client's own, and that the client must know of it. None of them
     carries personal data: no request or answer body, header, cookie, IP or email address, user's or team member's id
     or name, query string or token; `scrub` runs over every message and field
     ([0019](0019-errors-alerts-and-security-testing.md) point 11.6).
   - **Personal data is registered.** Core and every plugin register where they keep personal data
     (`registerPersonalData`; a plugin's manifest `personalData`), so an admin can find, export and erase everything
     about one address across core and every plugin, including plugins that are switched off and the backups of
     uninstalled ones (found, but kept whole, since a backup holds other people's data too). What the law keeps (orders,
     paid payments) is counted instead of deleted, and so are a team member's account and their entries in the audit
     log, which are security records. A fiscal record ([0055](0055-the-business-layer.md) point 7.9)
     (an issued invoice, credit invoice or receipt) is kept by law: core's privacy owns that rule, so an erasure
     counts it as kept, with its end date (seven years in the Netherlands), and erases it once that date has passed.
     A source that keeps nothing personal says why (`keepReason`). A source that fails
     stops the erase; what was erased before it, and which source failed, are in the audit entry. A lookup is audited
     without the address. The Personal data screen also finds failed sign-in entries of the audit log by the address
     tried (`team.login-failed`, `shade/features/team/server/kept-data.ts`; old 0054 point 7).
   - **The client's programs take part** ([0002](0002-an-instance-anywhere-docker-runs.md) point 14.8). A program that
     declares `personalData` answers find and erase through its host; core's source `programs`
     (`shade/features/programs/server/kept-data.ts`) asks every approved one, by the person's address
     (`kept: person`) or by the ids of their user accounts (`kept: user`), and one that cannot answer fails the lookup
     or the erase rather than being left out. To give those ids, a personal data source's `find` and `erase` get a
     third argument: the ids of the accounts with the address, read before anything is erased. Deleting a user account
     erases what `kept: user` services keep for it through a queued job (`services.erase-accounts`), tried again while
     the host cannot be reached.
   - **One account per instance, kept by core.** A user signs in once for the whole instance; sign-in, its security and
     the privacy export and erase of an account are core's, never a plugin's own
     ([0011](0011-visitors-routes-and-groups.md)).
   - **Tables referring to user accounts are covered.** A plugin table with a foreign key to user accounts
     (`userReference`) must be in the `tables` of one of the plugin's personal data sources that erases, or the plugin
     doesn't load (old 0053 point 2). A plugin may keep one profile table keyed to the account (the `users` part's
     `profile: { table, column }`), erased with the account. Privacy keeps a registry of account tables
     (`registerAccountTable`), so the check names no other part. A user's id kept in a plain column without the foreign
     key can't be checked: that is the plugin's own fault, and the plugins guide says so. The same holds for tables
     referring to a contact (`contactReference`, [0053](0053-plugins-stay-apart-and-connect.md) point 6): every source
     gets the person's contact ids (the contact of the address and those linked to its accounts), and the contacts
     are erased after every other source and before the accounts; a contact that rows the law keeps still refer to
     (on delete restrict) stays, counted as kept. A source may both erase and give a `keepReason`: it deletes what
     may go and the rest is counted as kept. (to be built) Likewise tables referring to an organisation
     (`organisationReference`, [0054](0054-organisations-group-accounts.md) point 7), erased when the organisation is
     deleted.
   - **Users get their own data**: a user with a confirmed address downloads what is kept for that address
     (`GET /api/v1/user/account/data`), and can delete their own account
     ([0011](0011-visitors-routes-and-groups.md)).
   - **User role memberships** (`user_memberships`) are personal data: kept while the account exists, found, exported,
     erased, and gone with the account (old 0070).
   - **Data kept by account id** (a plugin's kv keys for one user, `forUser`, `personal: 'user'`;
     [0010](0010-services-shade-gives-plugins.md) point 18) is registered with privacy by the part that keeps it
     (`registerAccountData`), and the part that keeps accounts says where they are (`registerAccountDirectory`). A
     person's lookup, export and erase find it by the accounts with their address (erased first, while those accounts
     can still be found), and deleting an account, by an admin or by the user, deletes it in the same step
     (`eraseAccountData`). A plugin keeps nothing for an id that is no account.
   - **An erasure keeps an objection to list mail, as a keyed hash only** (GDPR Art. 21(3)). Erasing a person who had
     unsubscribed from a plugin's mailing list or complained keeps an HMAC-SHA256 of the normalised address, with a key
     derived from APP_SECRET and stored sealed (so a rotation keeps it), and nothing else: no readable address, list or
     plugin. Every bulk send and import checks it, and only the person's own confirmation of a new sign-up lifts it; the
     person's lookup and the erase's result count it as kept ([0010](0010-services-shade-gives-plugins.md) point 31.6).
   - **Postgres holds whatever must be exported or erased**
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). Nothing personal lives only in Redis.
   - **Copies an admin makes.** The export here is one person's. Two other files hold personal data: the audit log
     export ([0019](0019-errors-alerts-and-security-testing.md) point 12) and the instance export
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11), which holds the team, the users,
     form submissions and plugins' data. Both leave the instance the one way every copy of its data does
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10): for admins only, after signing in
     again, audited (`data.taken`) and emailed to every admin, and both say plainly that the file holds personal data. Since an erase keeps a person's audit entries, an
     audit export after an erase holds what the screen shows. Neither retention nor an erase reaches a file once it is
     downloaded: its lifetime is the business's, and the docs page on erasure says so.
   - Plain deletion, no anonymisation: the counts in the audit log show it happened.
4. **Retention: one period per kind of data**, in days, with a default and a minimum (old 0026, as extended):

   | Kind (key) | Default | Minimum | Counted from |
   | --- | --- | --- | --- |
   | Email log (`email-log`) | 90 | 7 | sending |
   | Blocked email addresses (`email-suppressions`, [0010](0010-services-shade-gives-plugins.md) point 29.7) | 365 | 30 | the last bounce or complaint |
   | Form submissions (`form-submissions`) | 365 | 30 | sending |
   | Audit log (`audit-log`), failed sign-ins included | 730 | 180 | the entry |
   | Error log (`error-log`), with its counts per hour, the refusals and the alerts | 30 | 7 | last seen |
   | Old versions of entries (`versions`), never the latest or the published one | 730 | 30 | the version |
   | Paid payments (`payments`) | 2557 (7 years) | 2557 | the payment |
   | Unpaid payments (`unpaid-payments`) | 90 | 30 | the payment |
   | Notifications (`notifications`), never one still waiting or sending | 30 | 7 | the time it was due |
   | Webhook deliveries (`webhook-deliveries`) | 30 | 7 | the delivery |
   | Finished queued jobs (`queue-jobs`, [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8) | 7 | 1 | finishing |
   | Backups of uninstalled plugins (`plugin-backups`) | 90 | 7 | uninstalling |
   | Expired API tokens (`expired-tokens`) | 90 | 1 | expiry |
   | API tokens' calls (`token-requests`, at most 10,000 per token; [0006](0006-accounts-roles-and-permissions.md) point 12) | 30 | 7 | the call |
   | Expired sessions, the team's and users' (`expired-sessions`, `expired-user-sessions`) | 1 | 1 | expiry |
   | Request protection (`request-protection`: idempotency keys) | 1, fixed | — | the window |
   | Appointments (plugin `appointments`) | 365 | 1 | the end of the appointment |
   | Carts (plugin `commerce.carts`), which hold nothing personal | 30 | 1 | the last change |
   | Orders (plugin `commerce.orders`), lines and reservations with them | 2557 (7 years) | 2557 | the order |
   | Unpaid orders (plugin `commerce.unpaid-orders`) | 90 | 30 | the order |
   | Analytics: recognising a visitor (plugin `analytics.visitors`) | 1, fixed | — | the day |
   | Analytics counts (plugin `analytics.counts`) | 730 | 90 | the day |

   - The defaults follow Dutch law, the default for Dutch setups; a business elsewhere follows its own law. A set of
     defaults per country is to be built ([0057](0057-an-open-project-for-the-business.md) point 15).
   - Admins change periods in **Settings → Data retention** (`settings.update`), never below the minimum; the change
     is audited.
   - Core and plugins register their kinds (`registerRetention`; a plugin's manifest `retention`, keys prefixed with the
     plugin's name). A plugin's kinds apply while it is switched off too, since switching off keeps the data.
   - A core schedule, `retention.purge`, runs hourly on the `worker` container role (and `all`) with a Redis lease,
     never on `admin`. Each kind is deleted in its own transaction; one that fails doesn't stop the others. Each
     clean-up that deleted something leaves an audit entry with the count, never the data.
   - **kv's purge**, `kv.purge`, a core schedule on the worker container role every 15 minutes: it deletes plugins'
     expired kv keys, and the keys of a plugin whose kv names a retention kind of its own
     (`capabilities.kv.data.retention`) not written within that kind's period (by `updated_at`), audited like the
     retention purge. A kind kv uses keeps its own `purge` too (it may delete nothing).
   - Admins see what the next clean-up deletes (every kind's purge run in a transaction that is rolled back) and can run
     it at once.
   - **Backups and erasure** ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9). An erase does
     not reach into the built-in backups: they are encrypted before they leave the instance and kept by their own
     retention, the newest of each of the last 7 days, 4 weeks and 6 months, so an erased person is gone from every
     backup about six months after the erase. A restore lists the erasures (`privacy.erase` in the audit log) made
     after the backup for an admin to do again, and the restored instance starts in maintenance mode until an admin
     has done so; the import of an instance export, when it is built, does the same
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11.7). What a client's service keeps is
     in volumes of its own, outside the built-in backup, and is erased again the same way, since the erase asks the
     services. A backup an admin downloaded or the operator handed over is, like any copy, beyond SHADE's reach.
5. **One time zone per site** (old 0012 update): `timeZone`, a site setting (Settings → Site), used by every calendar,
   by retention and by analytics for their days. One instance is one business. A time zone stored in a calendar is
   ignored.
6. **A consent banner in core, for plugins** (old 0027). SHADE's own parts need no consent: analytics set no cookie and
   keep nothing that identifies a visitor past the day, and the users' sign-in cookie is strictly necessary.
   - Plugins declare consent categories in their manifest (`consent.categories`: a key, a label, a description and a
     purpose in Dutch and English). The site sees them as `<plugin>.<key>`, only for plugins that are on.
   - **What a category declares** (15 November 2026, [0049](0049-what-belongs-in-core.md) point 9.3, batch B3a): the
     outside hosts it loads from (`hosts`, each one of the plugin's site `allowedSources`), the cookies it sets with
     whether the site sets them itself and how long they live (`cookies`), the outside party's privacy statement
     (`privacyUrl`, required once it names hosts) and whether each choice needs a receipt kept as proof (`needsProof`,
     see *Proof* below). Each category has a version, a hash of everything it declares in both languages, which the
     site gets with it, so a change can ask again.
   - **Declared, or refused.** A plugin with site `allowedSources`, or with a site part that has a head part, declares
     the categories that load from each of those sources, or an exemption with a reason (`consent.exempt: { reason }`,
     a head part that sets no cookie and sends nothing elsewhere, such as analytics'); `shade-plugin build` and the API
     refuse it otherwise, and it may not declare both. The categories or the exemption are lines of the `consent`
     capability entry, so the install consent, the Plugins page and the approval show them, and a change asks the admin
     again. Admin sources need no consent: only the site's visitors are asked. The legal texts are the site owner's.
   - **Asked when the owner chooses** (16 November 2026, [0049](0049-what-belongs-in-core.md) point 9.3, batch B3d). A
     plugin that needs no consent as built may also declare the categories an owner can put it behind, with
     `consent.askWhen(ctx)`, called as the plugin, answering whether to ask now (from its own settings). Then the
     exemption applies while it answers false, and the categories, which gate its head part, while it answers true or
     when it fails. `askWhen` needs both an exemption and categories; both without it are refused. The consent entry
     shows both, saying which applies when. Analytics is the first user (point 7).
   - The site shows the banner only when at least one category exists, never in the editor's preview. Without such
     plugins there is no banner and no banner script.
   - Nothing is allowed before the visitor chooses. *Only necessary*, *Save choice* and *Allow all* sit side by side
     and look the same, with no pre-ticked boxes and no dark patterns. Each category shows, behind a disclosure, why it
     is asked, where it loads from, its cookies and how long they live, and the outside party's privacy statement.
   - **One banner for every framework** (15 November 2026, [0049](0049-what-belongs-in-core.md) point 9.3, batch B3b).
     `@shadestack/client/consent` writes its markup (`consentBannerHtml`) and holds everything it does in the browser
     (`startConsent`); the Astro, Next, Nuxt and SvelteKit packages each give a thin `ConsentBanner` and
     `ConsentSettingsLink`, held to one conformance fixture (`@shadestack/client/consent/conformance`).
   - **Reopening.** The site's footer has a *Privacy settings* link (`ConsentSettingsLink`); a page without one shows a
     floating *Privacy settings* button once the visitor chose, so the choice can always be changed.
   - **Head parts wait.** A plugin with categories and a site head part names the category that gates it
     (`consent.head: '<key>'`, required then). The site renders that head part inside an inert
     `<template data-shade-consent="<plugin>.<key>">`: nothing in it runs or loads. Once the visitor allows the category,
     the banner's runtime clones it into the head; its inline scripts were hashed with the rest of the head when the page
     was built, so they run under the page's policy, never with `'unsafe-inline'`. Only Astro sites render plugins'
     head parts; the other frameworks have none to gate.
   - **Embeds behind consent** (16 November 2026, [0049](0049-what-belongs-in-core.md) point 9.3, batch B3c). An
     outside player or map is the `shade:embed` widget ([0017](0017-frontends-and-the-rendering-core.md)), or
     `consentEmbedHtml` of `@shadestack/client/consent` on a page written by hand: until the visitor allows its
     category, a notice stands in its place with its title, the host it loads from, the provider's privacy statement,
     *Load this one* (that frame only, on that page, nothing kept) and *Always allow* (the category granted in the stored
     choice, `shadeConsent.grant(key)`). The frame is made only then: lazy, named by the title, with a referrer policy,
     an `allow` list and a sandbox, its address checked against the category's hosts again; the site's `frame-src`
     comes from the plugin's site sources. The website plugin is the first user: one category per provider
     (`website.youtube` through youtube-nocookie.com, `website.vimeo`, `website.maps` for OpenStreetMap; no Google
     Maps), and a "Video or map" starter that turns a pasted watch or share link into the embed address.
   - **Withdrawal.** Taking a category back expires the first-party cookies it declared (an exact name, or a prefix for
     `name*`), on the site's host and its parent domains, and reloads the page, so nothing it loaded keeps running.
   - The choice stays in the visitor's browser (localStorage `shade-consent`) with the categories and versions it
     covered; a new category, or a changed one (another version), asks again. No cookie is set, and nothing is sent to
     SHADE unless a category needs proof.
   - **Proof** (16 November 2026, [0049](0049-what-belongs-in-core.md) point 9.3, batch B3d). Every distinct banner
     configuration is logged (`consent_configurations`): its categories as declared, in both languages, with hosts,
     cookies, privacy statement, proof mark and version, SHADE's version, and when it was live, from and to. It is
     logged when the site first reads it, one row per stretch it was live, kept for good; admins read it under Privacy.
     The site gets the live configuration's id with the categories. Where an asked category needs proof
     (`needsProof`), each choice is also sent to the user API (`/api/v1/user/account/consent-receipt`, rate limited)
     and kept as a receipt (`consent_receipts`): a random id the browser makes once and keeps with the choice (every
     choice of that visitor shares it), the configuration's id, each asked category with its version and whether it
     was allowed, and the time. Nothing else: no IP address, no browser string; the account id only when a signed-in
     user chose. A receipt must answer exactly the configuration's categories at their versions. Receipts are kept 3
     years after the choice, purged by retention, a period nobody changes (`consent-receipts`). A signed-in user's
     receipts are their account's data (in the download, found and erased by email, erased with the account); anyone
     else reads their receipt's id in the banner's settings, and an admin finds and deletes it by that id on the
     Privacy screen (audited without the id).
   - Plugin scripts ask before loading: `window.shadeConsent.has('<plugin>.<key>')`, and the `shade:consent` event on
     `document` (detail `{ granted }`) when the visitor chooses.
   - Texts follow the page's language, else English: a category's label, description and purpose are keys in its
     plugin's locale files (`locales/<language>.json`), each read in the page's language, its primary code, the site's
     default language or English, the first that has it. A language is one more file, never code (batch ES2).
   - In the frontend packages the consent gate is the packages' own ([0017](0017-frontends-and-the-rendering-core.md)).
   - **Restyled, never rebuilt.** The banner stays core's and stays as it is; a site restyles it with its own
     variables ([0017](0017-frontends-and-the-rendering-core.md)), never by building it from elements. Its colours stay
     readable: once a site sets one of its variables, saving the styles or the theme is refused when the banner's
     text, its buttons' text or its main button's text would fall below 4.5:1 in any mode (`consentContrastIssues` in
     `@shadestack/styles`), so visitors can read what they agree to.
7. **Analytics is the official plugin `analytics`** (`shade-plugin-analytics`; old 0047 point 5), installed like any
   official plugin. Without it there is no counting and no script on the site.
   - No cookies; no IP address or browser string stored. A visitor is recognised within one day only, by a keyed hash of
     IP, browser and date (`analytics_seen`), deleted the next day; visitors add up per day.
   - Bots, Do Not Track and Global Privacy Control are respected (the script doesn't send), as are the site's own paths
     (`/preview`, `/account`). Only addresses the site has are counted, once it knows them.
   - Stored: views and visitors per day and path (`analytics_daily`) and referring hosts per day
     (`analytics_referrers`), in the site's time zone.
   - **Goals** (batch AN1, 17 November 2026): the admin keeps a list of goal names (`analytics_goals`, at most 50),
     and a site reports one reached through `POST /api/v1/user/analytics/event` (a goal and a path), under the same
     rules and rate limit as a hit. Stored: a count per site, day, goal and page (`analytics_goals_daily`), at most
     2,000 goal–page pairs per site and day (the rest counted on the goal's `(other)` page). A goal counts how often
     something happened, never who: it doesn't touch the day's visitor hash. Unlike `/hit`, `/event` answers 404 for
     a goal not on the list and 400 for a malformed body, so a site's wiring mistakes show. Removing a goal deletes
     its counts; the retention purge and deleting a site cover them. The head part and other sites' script send a goal
     when an element with `data-goal`, or one inside it, is clicked, with the page's path, as a beacon (batch AN2); the
     plugin gives the website editor *Counted button* and *Counted link* for it. Nothing more is stored.
   - **Campaigns** (batch AN3): a hit carries the page address's `utm_source`, `utm_medium` and `utm_campaign`, and
     nothing else of its query. Stored: views per site, day, source, medium and campaign (`analytics_campaigns`), each
     value in lower case and at most 100 characters, a value with `@` dropped (it may be an email address), at most
     500 campaigns per site and day (the rest under `(other)`). No visitors: a campaign is never joined to the day's
     hash.
   - **Page paths** (batch AN4): when a hit's own referrer is another counted page of the same site, the pair is
     counted. Stored: views per site, day, from-page and to-page (`analytics_paths`), at most 2,000 pairs per site and
     day (the rest under `(other)`). Each view stands alone: pairs are never chained into a visitor's route, and never
     joined to the day's hash.
   - **Devices, countries, languages and not-found pages** (batch AN5): per site and day, each counted alone
     (`analytics_breakdowns`, never combined with each other or the day's hash): the device class (phone, tablet or
     desktop, worked out in the browser; only the class is sent); the country, as its two-letter code only, looked up
     on the instance in DB-IP's IP to Country Lite (CC BY 4.0, shipped with the plugin and updated with its releases,
     credited in its NOTICE and on its screen; no outside service, no region or city, the address not kept); the
     page's language with the visitor's preferred one (primary codes, from `Accept-Language`); and own-site views of
     paths the site doesn't have, by path, as not-found pages instead of page views. Caps: 200 language pairs and
     2,000 missing paths per site and day.
   - **For AI assistants** (batch AN6): three read-only MCP tools (`analytics_summary`, `analytics_goals`,
     `analytics_paths`), `safe-for-ai`, gated by the plugin's `analytics.read` (granted to `ai`) and reading through the
     same services as the screen (`content.read`). They give the counts above and nothing else: no visitor hash, nothing
     about a person.
   - **Other sites:** admins register a site (a name and its address) and get a site key and a script tag
     (`<script defer src="https://<instance>/api/v1/user/analytics/script.js" data-site="<key>">`). A hit counts only
     when its `Origin` is the registered site's. The screen shows one site at a time.
   - Its routes are on the user API (`/api/v1/user/analytics/hit`, `event`, `script.js`); the hit route answers 204
     whatever the body, only its rate limit answers 429. Its beacon is rendered through the plugins' head part and
     hashed by the Content-Security-Policy like any inline script; `script.js` is a cross-origin public route.
   - Its tables are in its own migrations (the registered sites in `analytics_sites`); reading needs `content.read`
     and managing `settings.update` (core actions).
   - **Its screen** (`/plugins/analytics/analytics`, a sidebar entry for those with `content.read`): totals, a daily
     chart, the top pages and the top referrers over 7, 30 or 90 days, one site at a time. The team's routes for it are
     the plugin's session routes under `/api/plugins/analytics/…` (`/report`, `/sites`).
   - **Its legal basis** (16 November 2026, batch B3d, Dimitri). SHADE's position: counting needs no consent under the
     Telecommunicatiewet, article 11.7a, the Dutch form of the ePrivacy Directive's article 5(3), because nothing is
     stored on or read from the visitor's device: no cookie, no local storage, and the request is one the page makes
     anyway. The one-day keyed hash of IP address, browser and date is personal data for a day, processed on legitimate
     interest (GDPR article 6(1)(f)): knowing which pages are used is a real interest of the site owner; counting
     needs only that day's hash, never the address or the browser string; it is gone the next day and is never
     combined across days or sites; the visitor expects a site to know its visits, and Do Not Track and Global Privacy
     Control stop it. The risk is named too: the EDPB's Guidelines 2/2023 on the technical scope of article 5(3) read
     the rule more widely, and techniques that recognise a device without storing anything on it, as fingerprinting
     does, can count. So the site owner confirms the position with their own counsel, and the plugin has a setting,
     *Ask for consent* (`askConsent`, off by default), that puts its counting behind the category `analytics.statistics`
     through `consent.askWhen` (point 6): while it is on, nothing is counted until a visitor allows it.
8. **EU-first providers** behind SHADE's capabilities, swappable per country ([0010](0010-services-shade-gives-plugins.md)): Mollie for
   payments (Dutch; card data never touches the instance), SMTP as the default email (any EU host, Microsoft 365,
   Scaleway TEM) with Brevo (France) as a second driver, and error forwarding only to a server the client picks
   ([0019](0019-errors-alerts-and-security-testing.md) points 8 and 11.5): the official plugin
   `shade-plugin-error-forwarding` (`plugins/error-forwarding`), whose servers are its settings, and core's
   error-reporting port. Both are off until set; the docs say to keep the server in the EU.
9. **The shop's tax and shipping rules** (the commerce plugin; old 0028, old 0029, old 0030). (to be built) The VAT
   categories, rates, reverse charge, exports and the One-Stop-Shop split move out of commerce into the business
   layer's tax part ([0055](0055-the-business-layer.md) point 7.6), so events, memberships, rentals and quotes charge
   VAT the same way; invoice numbers and the invoices themselves become its numbering and fiscal records (points 7.7
   and 7.9). The rules below stay as they are:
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
     core's tax part, [0055](0055-the-business-layer.md) point 7.6), which the business may override per country and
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
     is checked. A VIES check is optional and declared ([0055](0055-the-business-layer.md) point 7.6): one
     switch on Settings, *VAT rates*, off by default, since no outside service is called unless the business chooses it
     (point 3); VIES saying no refuses the number, and when VIES does not answer the format check decides and the
     order says so.
   - **Shipping by weight**: a weight per variant in grams with packaging (empty weighs nothing; a nullable
     `weight_grams` column on the variant tables); the parcel's weight is the sum of each line's weight × quantity. Up
     to 10 weight bands add a surcharge on top of the country's amount (or the shop's one amount); the heaviest band the
     parcel reaches counts, and below the lightest band nothing is added. Free shipping still wins: a shop that doesn't
     want that for heavy goods leaves the free-shipping amount at 0. Heavy orders are not split into several parcels: a
     shop that needs it sets a high band.
   - **Money is the SDK's type** (batch C9, 17 November 2026): the shop's amounts are money amounts (`Money`, made by `money`) from the plugin SDK
     (`shade/business/money`, decision 0055 point 7.2; experimental, [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6): an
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
- **Anonymising instead of deleting** (old 0026): the audit log's counts are enough to show the deletion happened, and
  anonymised data is often still personal.
- **A consent banner per plugin** (old 0019, old 0027): visitors would get several, each its own way.
- **Proof of consent with the visitor's address or browser** (old 0027, narrowed in batch B3d): a receipt keeps only
  a random id the visitor can read, and only where a category needs proof. A plugin that needs other proof (marketing
  email) records it itself.
- **Analytics in core** (old 0025, replaced by old 0047): not every client wants it and no other part of core needs it.
- **OSS on by default**, or without the threshold (old 0029): a shop under it may keep Dutch VAT and must register
  first.
- **VIES lookups** from the instance (old 0029): an outside service; the business checks the number itself.
- **A country × weight grid** (old 0030): up to 140 amounts for what a base price per country plus weight bands gives
  roughly, as most carriers' rates do.
- **Prices excluding VAT for business shops** (old 0028): not needed by today's clients (see Revisit).
- **An outside error service by default** (old 0054): errors carry paths and messages that can hold personal data.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Personal data or secrets in the error log (addresses, IPs, tokens, credentials in URLs, payment keys) | Capture points pass no bodies, headers, cookies or IPs; paths lose their query string; `scrub` takes the rest out | `shade/test/features/errors/server/errors.test.ts`: "stores nothing personal: no body, no address, no query string"; `shade/test/features/errors/server/fingerprint.test.ts`: "takes out email addresses, IP addresses, tokens and query strings", "takes out credentials in URLs, basic credentials and payment providers' keys" |
| Personal data leaving the instance in logs, traces or metrics (point 3) | No bodies, headers, cookies, addresses or ids; route patterns only; `scrub` on every message | `apps/api/test/http/middleware/request-log.test.ts`: "exports nothing personal: no path, query, header, cookie, body or address in any span or log record"; `shade/test/kernel/scrub.test.ts` |
| Error reports forwarded where the client didn't choose (point 8) | Nothing goes until the operator sets the port's DSN or the forwarding plugin's servers; the plugin's rules can keep a source in | `shade/test/features/errors/server/forwarding.test.ts`: "sends nothing without a port, and nothing without a DSN", "sends browser errors only when the operator allowed them, through the plugin as well"; `plugins/error-forwarding/test/server/forward.test.ts`: "sends to the other server when a rule says so, and declines when a rule says not to forward" |
| A plugin keeping users' data the privacy tools can't find or erase | The loader refuses a table referring to user accounts not covered by an erasing personal data source | `shade/test/kernel/plugins/loader.test.ts`: "refuses a table referring to user accounts unless a personal data source erases it (decision 0011)" |
| Erasing one person taking someone else's data, or deleting what the law keeps | Erase matches the address only; legal records and security records are counted, not deleted | `shade/test/features/privacy/server/privacy.test.ts`: "deletes everything about the person and nothing about anyone else", "counts what the law keeps instead of deleting it", "finds an editor's account and what they did, and keeps both (architecture review, bug 8)" |
| An erase that fails part way passing as done | A failing source stops the erase; the audit entry names what was erased and which source failed | `privacy.test.ts`: "records what it erased before a source failed, and which one, then fails (review F2)" |
| The privacy lookup itself leaking who was looked up, or used by a non-admin | Admins only; the audit entry keeps no address | `privacy.test.ts`: "finds what is kept about one address, without case, and audits the lookup without the address", "is for admins only, and needs a real address" |
| A stranger downloading what is kept for someone's address | Export only for a user with a confirmed address; confirming needs the token and the account's password ([0006](0006-accounts-roles-and-permissions.md)) | `privacy.test.ts`: "hands a user their own data, only for a verified address"; `apps/api/test/flows/user-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| A retention job deleting too much, or an admin setting a period below the legal minimum | Periods never below the minimum, audited; each kind in its own transaction; the latest and published versions kept | `shade/test/features/retention/server/retention.test.ts`: "lets admins change periods, never below the minimum, and audits the change", "deletes what is older than its period, keeps the rest, and audits the count", "thins out old versions, never the latest or the published one…", "follows a changed period, and keeps going when one kind fails", "is only for admins and the system" |
| A restore bringing back a person who was erased (point 4) | The restore lists the erasures made after the backup for an admin to redo; the instance starts in maintenance mode | `apps/api/test/console/restore.test.ts`: "with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup" |
| A user's roles kept after they asked to be forgotten | Role memberships registered as personal data, erased, gone with the account | `shade/test/features/accounts/server/roles.test.ts`: "is personal data: found, exported to the user, erased, and gone with the account" |
| A plugin's kv keys for a user kept after they asked to be forgotten, past their period, or after the account went | kv's privacy entry by account id, erased before the account; kv's purge by the declared retention kind; deleting an account deletes its keys | `shade/test/features/kv/server/kv.test.ts`: "exports and erases a user's keys with the user account", "purges by the declared retention kind"; `shade/test/features/accounts/server/users.test.ts`: "lets users delete their own account, audited; a stale session needs the password" |
| The privacy screen naming the wrong person in security alerts | Alerts are found by the team member's account id kept on each alert, never by a name in other text | `shade/test/features/errors/server/alerts.test.ts`: "finds the alerts about an editor by the account's id, never by a name other text contains" |
| Analytics identifying or following a visitor | No cookie, no IP or browser string stored; a daily keyed hash deleted the next day | `plugins/analytics/test/server/analytics.test.ts`: "counts views, and visitors once a day, without keeping who they are"; `plugins/analytics/e2e/site/analytics.spec.ts`: "counts a page view without cookies" |
| Another site's page counting hits under a registered site's key | A hit counts only when its `Origin` is the registered site's | `analytics.test.ts`: "counts another site registered with a key, only from its own address (decision 0018)" |
| Made-up paths filling the analytics tables | Only addresses the site has are counted; bots and the site's own tools ignored | `analytics.test.ts`: "counts only addresses the site has, once it knows them", "ignores bots and the site's own tools" |
| A plugin's script loading before the visitor chose | The banner allows nothing before the choice; scripts ask `window.shadeConsent` | `site/e2e/site.spec.ts`: "consent banner: asks before anything that needs consent, and keeps the choice in the browser" |
| A restyled consent banner visitors can't read | Saving styles or the theme is refused below 4.5:1 for the banner's texts | `packages/styles/test/contrast.test.ts`: "refuses a banner whose text can't be read, against the theme where the site sets only one side"; `plugins/website/test/server/theme.test.ts`: "keeps the consent banner readable: its own colours and the theme's it falls back to (decision 0018)" |
| A business dodging VAT with a made-up or foreign VAT number | The number must have the delivery country's format, or checkout refuses it | `plugins/commerce/test/server/eu-vat.test.ts`: "checks VAT numbers by the format of their country", "charges a business abroad the price without VAT, and no VAT" |
| The cart showing another price or VAT than the checkout charges | One calculation, on the server, for both | `plugins/commerce/test/server/vat.test.ts`: "works out the VAT in prices that include it", "splits shipping over the rates by their share of the goods"; `eu-vat.test.ts`: "keeps the price for a consumer abroad, with the VAT of their country inside it"; `plugins/commerce/test/shared/shipping.test.ts`: "adds the surcharge of the heaviest weight band the parcel reaches (decision 0018)" |
| Personal data lost or not erasable because it sits only in Redis | Postgres holds every record; Redis only work in flight | To be built: a check that no personal data source points at Redis ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) |

## Consequences
- An instance that upgrades deletes data past its period within the hour after start; release notes say so when a kind
  is added.
- Every new table holding personal data registers with privacy and retention, or (for plugins with tables referring to
  user accounts) doesn't load. This is a security rule for every step
  ([0019](0019-errors-alerts-and-security-testing.md)).
- An erased person stays in the encrypted backups until they expire, and in any file an admin downloaded; the docs
  page on erasure says so for downloaded files.
- The first plugin with a consent category adds a browser test of its own use of the banner.
- Countries outside the shop's 14 (`SHIPPING_COUNTRIES`) are not offered.
- Release notes and the docs are public ([0020](0020-releases-licence-and-names.md)): no client names or data in them.

## Revisit when
- WCAG 2.2 AA or EU rules (the Accessibility Act, VAT, the GDPR's guidance) change what is required.
- A client needs B2B prices excluding VAT, a maximum weight per parcel, or heavy orders split into several parcels.
- A client's bookkeeping software has no connector and no import for SHADE's invoices.
- A client needs analytics or error reports in a service outside the instance.
- A regulator or court settles whether recognising a visitor without storing anything needs consent (point 7).

## History
- 20 October 2026: written, consolidating old 0019, 0026, 0027, 0028, 0029, 0030, 0012, 0025, 0041 section 2, 0047,
  0054 point 7, 0053 point 2, 0070 and 0020.
- 21 October 2026: accepted; names revised to the glossary's; paths and names follow naming pull requests 2 and 3
  ([0004](0004-the-code-and-the-api.md) point 18).
- 22 October 2026: the team and users rename: `team.login-failed`, `features/team`, `user_memberships`, the privacy
  kinds `user-account` and `user-roles`, the retention key `expired-user-sessions` (points 3 and 4).
- 22 October 2026: the retention purge moved from the `admin` container role's single-runner lock to the worker
  container role on a Redis lease (point 4).
- 22 October 2026: data kept by account id (a plugin's kv keys for a user) registered with privacy, and kv's purge
  (points 3 and 4).
- 22 October 2026: the visitor API became the user API, `/api/v1/user/*` (points 3 and 7).
- 30 October 2026: the consent banner stays core's, restyled only by a site's variables, its contrast checked
  (point 6).
- 30 October 2026: the shop's cart worked out on the server, the browser keeping only its id; carts' retention kind
  (points 4 and 9).
- 31 October 2026: retention kinds for notifications and webhook deliveries (point 4).
- 4 November 2026: the client's services take part in find, export and erase (point 3;
  [0002](0002-an-instance-anywhere-docker-runs.md) point 14.8).
- 4 November 2026: finished queued jobs kept by the kind `queue-jobs` (point 4).
- 4 November 2026: the server's errors shown in the team member's language by key (point 1).
- 11 November 2026: what may leave an instance: traces, logs, metrics and error reports, none of them personal; the
  forwarding plugin built (points 3 and 8; [0019](0019-errors-alerts-and-security-testing.md) point 11).
- 11 November 2026: backups and erasure (point 4; [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
  point 9).
- 11 November 2026: blocked email addresses' retention kind (point 4; [0010](0010-services-shade-gives-plugins.md)
  point 29).
- 11 November 2026: the audit log export and the instance export as copies of personal data (point 3).
- 13 November 2026: rewritten to one current text, with the amendments later records promised; statuses and paths
  checked against the code.
- 15 November 2026: the client's services are programs; the privacy source is `programs` (point 3)
  ([0049](0049-what-belongs-in-core.md), batch A5).
- 15 November 2026: consent categories declare their purpose, hosts, cookies with how long they live, a privacy
  statement and a proof mark, with a version; site sources and head parts need a category or an exemption, refused at
  build and load; the `consent` capability entry shows them (point 6; [0049](0049-what-belongs-in-core.md) point 9.3,
  batch B3a).
- 15 November 2026: one consent banner for every framework from `@shadestack/client/consent`, held to one
  conformance fixture; equal buttons; the footer's settings link with a floating fallback; head parts inert until
  their category (`consent.head`) is allowed; withdrawal expires declared first-party cookies and reloads (point 6;
  [0049](0049-what-belongs-in-core.md) point 9.3, batch B3b).
- 16 November 2026: point 9 describes the shop's invoices (built 31 October 2026) and draws the line: SHADE does no
  bookkeeping; a bookkeeping connector sends what happens after the sale to the client's software, commerce's own
  invoices are off by default while one is on, and e-invoices go out through that software (Dimitri).
- 16 November 2026: embeds behind consent, the `shade:embed` widget and `consentEmbedHtml`, with the website
  plugin's YouTube, Vimeo and OpenStreetMap categories as their first user (point 6; [0049](0049-what-belongs-in-core.md)
  point 9.3, batch B3c).
- 16 November 2026: proof of consent: the banner's configurations logged for good, receipts for categories that need
  proof with a random id and no address or browser, kept 3 years, in privacy's find, download and erase; categories an
  owner may choose to ask for (`consent.askWhen`); analytics' legal basis written down with its risk, and its *Ask for
  consent* setting (points 6 and 7; [0049](0049-what-belongs-in-core.md) point 9.3, batch B3d; Dimitri). The rejected
  alternative of proof on the server narrowed to proof with the visitor's address or browser.
- 16 November 2026: One-Stop-Shop's rates are dated defaults a shop may override per country and kind, now or from a
  start date, with a rate check in commerce's release step (point 9; commerce plan V1).
- 17 November 2026: products store a VAT category instead of the Dutch rate; VAT countries (all 27) apart from the
  *Shipping countries* setting; exports outside the EU at 0% (point 9; batch K3). Analytics goals: the goal list, the
  event route and the counts per day, goal and page (point 7; batch AN1).
- 17 November 2026: analytics goals counted from clicks on elements with `data-goal`, by the head part's beacon, and
  the *Counted button* and *Counted link* starters (point 7; batch AN2). Analytics campaigns: views per day and
  utm source, medium and campaign (point 7; batch AN3). Analytics page paths: views per day from one page of the
  site to another, from each view's own referrer (point 7; batch AN4). Analytics devices, countries (DB-IP Lite,
  looked up on the instance, the code only), languages and not-found pages (point 7; batch AN5; Dimitri).
- 17 November 2026: the Status and point 9 mark the bookkeeping connector and the switch for commerce's invoices as to be built (batch
  K2, mess review 7b and 6c).
- 17 November 2026: analytics' read-only MCP tools, counts only (point 7; batch AN6).
- 17 November 2026: the shop's amounts are the SDK's money type, rounding half-up, shipping split by allocation (point 9; batch C9).
- 17 November 2026: tables referring to a contact or an organisation are covered as account tables are (point 3;
  [0053](0053-plugins-stay-apart-and-connect.md) and [0054](0054-organisations-group-accounts.md), to be built).
- 18 November 2026: privacy finds, exports and erases by contact (point 3; batch C12b); a source may erase part and keep the rest.
- 18 November 2026: an erasure keeps an objection to list mail as a keyed hash of the address only (point 3; [0010](0010-services-shade-gives-plugins.md) point 31.6).
- 18 November 2026: a fiscal record is kept by law with an end date, a rule of core's privacy (point 3); VAT moves to the business layer's tax part and VIES becomes an optional, declared check (point 9; [0055](0055-the-business-layer.md)) (Dimitri).
- 18 November 2026: principles review (Dimitri): point 3: SHADE needs no outside service to run; every outside call is declared, off by default, through the outbound path with a breaker, to the EU or the client's own servers unless the docs name the transfer; "European first" became the EU or the client's own servers by default; the Cloudflare forwarder stays, off by default, its transfer named.
- 18 November 2026 (EB4): point 9: the VAT rates are the business's, on Settings, *VAT rates*, in core's tax part, with the
  VIES switch there; the rate check before a release is SHADE's ([0055](0055-the-business-layer.md) point 7.6).
- 18 November 2026 (EB5): point 3: fiscal records built; an erasure counts them as kept until 1 January of the eighth
  year after their year of issue, and retention deletes them after ([0055](0055-the-business-layer.md) point 7.9).
- 18 November 2026: the audit log export and the instance export leave the instance the one way every copy of its data does (point 3; [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10, F4b and F4c).
- 18 November 2026 (ES2, Dimitri): point 6: the consent texts follow the page's language, else English, from the plugins'
  locale files; a third language is a file, not code. Core's email defaults come from its own locale files too.
- 24 November 2026: positioning update ([0057](0057-an-open-project-for-the-business.md) point 15): the Context says built in Europe first and usable anywhere; point 4's defaults follow Dutch law as the default for Dutch setups, with defaults per country to be built; point 8's providers are swappable per country.
