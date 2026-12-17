# 0017 — Privacy and the European market

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except a set of
retention defaults per country (point 4) and the check that no personal data source points at Redis (threat model).
How it is built: `shade/features/privacy/README.md`, `shade/features/retention/README.md`,
`shade/features/consent/README.md`, `shade/modules/accounts/accounts/README.md`, `shade/modules/programs/programs/README.md`,
`shade/modules/settings/settings/README.md`, `shade/modules/email/email/README.md` and `shade/kernel/README.md`.
Changes: [history](history/0017.md).

## Context
SHADE is built in the Netherlands, for Europe first, and runs anywhere: EU rules are the baseline for everyone, and
what differs per country can be swapped ([0001](0001-what-shade-is.md) point 25). That shapes the admin's language,
privacy, accessibility and the providers behind SHADE's capabilities. The GDPR asks for personal data to be kept no
longer than needed and to be found, exported and erased on request; Dutch law asks for bookkeeping records (orders,
paid payments) to be kept seven years. The European Accessibility Act applies to e-commerce and other consumer services.

What changed against the old records:
- Analytics was a core service (old 0012, old 0025) and became the official plugin `analytics` (old 0047 point 5).
  Old 0025's "analytics stays a core foundation service" is replaced.
- Old 0018's "each client's data stays on their own server" now reads: on their own instance
  ([0004](0004-an-instance.md)), in an EU region. Where an instance runs is host-neutral.
- Old 0018's "EU-based email delivery" is now: SMTP is the default driver, so any EU host the client has works; Brevo
  (France) is a second driver (old 0020, [0013](0013-capabilities-shade-gives-modules.md)).
- Redis is on every instance ([0007](0007-postgres-and-redis.md)). It holds only work in flight: anything that must be
  exported or erased stays in Postgres, so privacy and retention keep one place to look. A plugin's kv data is in
  Postgres too; Redis only speeds up its counters and expiring keys.
- **Names** follow the glossary (shade-docs `content/1.start/3.glossary.md`; earlier names in
  [0003](0003-the-code-and-the-api.md) point 18): team members use the admin; a **visitor** is anyone on a frontend,
  an **account** is a visitor who signed in, one per instance, kept by core; **account roles** declared in the
  manifest part `accounts`, and their memberships; **calendars**; **schedules** for timed work; **capabilities** for
  email and payments. "Visitor" keeps its meaning of anyone on the site in the render context and the tree's bindings.
- Accessibility (old 0019's section) is SHADE's commitment here; how it is enforced on what the team builds is
  [0015](0015-pages-are-typed-data.md).
- The shop's rules (old 0028 to old 0030) live in the official plugin `commerce` (`shade-plugin-commerce`), not in core.

## What it decides
1. **The admin in Dutch and English** (old 0019). Every admin text goes through translation keys; Dutch and English
   ship, more European languages can be added as files. Each team member picks their admin language (the default
   follows the browser); dates, numbers and currency are formatted for it, EUR by default. Plugins bring their own
   admin texts, in both languages. This is separate from content languages ([0008](0008-content.md)). The admin
   translates with Nuxt's i18n module. The server's
   refusals carry a key beside their English sentence ([0003](0003-the-code-and-the-api.md) point 19); the admin shows
   that key's text with its values, falling back to the sentence only where it has no text for the key.
2. **Accessibility is a commitment: WCAG 2.1 AA** for what visitors use (blocks and components, the site's live parts,
   visitor flows such as checkout, booking and sign-in) and for SHADE's own admin screens. Pages the team builds are
   checked on publish ([0015](0015-pages-are-typed-data.md)); SHADE's own screens and site are checked with axe in the
   browser tests (`e2e/a11y.ts`).
3. **Privacy by default.**
   - Each client's data is on their own instance, chosen in an EU region; clients' data is never combined
     ([0006](0006-programs-and-shade-desk.md)).
   - **No outside service receives visitor or client data unless the business chooses it.** SHADE needs no outside
     service to run ([0001](0001-what-shade-is.md) point 10): every outside call is declared, off by default, made
     through the kernel's outbound path with a breaker, and goes to the EU or the client's own servers unless the docs
     name the transfer. A host outside the EU is the business's named choice, never a default. So the forwarder for
     static frontends on Cloudflare (a Worker that forwards the account API on the site's own domain) stays, off by
     default, and the docs name its transfer outside the EU and list EU static hosts first.
   - SHADE's own parts need none: payments go to a hosted checkout, email through the client's own SMTP host, errors
     stay in the instance. What may leave, only where the operator says so
     ([0018](0018-errors-alerts-and-security-testing.md) point 11): traces and logs to the operator's own collector,
     metrics from a port of their own, error reports through core's error-reporting port or the forwarding plugin
     (point 8). These are set only through the environment, never by a plugin; the docs say each server must be in the
     EU or the client's own, and that the client must know of it. None carries personal data (no body, header, cookie,
     IP or email address, id or name, query string or token), and every message is scrubbed (0018 point 11.6).
   - **Personal data is registered.** Core and every plugin register where they keep personal data, so an admin can
     find, export and erase everything about one address across core and every plugin, including switched-off plugins
     and the backups of uninstalled ones (found, but kept whole: a backup holds other people's data too). What the law
     keeps (orders, paid payments) is counted instead of deleted, and so are a team member's account and their audit
     entries, which are security records. A fiscal record ([0002](0002-what-belongs-in-core.md) point 21.9) is kept by
     law, a rule of core's privacy: an erasure counts it as kept, with its end date (seven years in the Netherlands),
     and it is erased once that date has passed. A source that keeps nothing personal says why. A source that fails
     stops the erase; what was erased before it, and which source failed, are in the audit entry. A lookup is audited
     without the address. The audit log's failed sign-ins are found by the address tried (old 0054 point 7). Every new
     table holding personal data registers with privacy and retention, or (for plugins with tables referring to accounts
     accounts) doesn't load: a security rule for every step ([0018](0018-errors-alerts-and-security-testing.md)).
   - **The client's programs take part** ([0006](0006-programs-and-shade-desk.md) point 2.8). Every approved program
     that declares personal data answers find and erase through its host, by the person's address or by the ids of
     their accounts (read before anything is erased); one that cannot answer fails the lookup or the erase rather
     than being left out. Deleting an account erases what programs keep for it through a queued job, tried again
     while the host cannot be reached.
   - **One account per instance, kept by core.** An account signs in once for the whole instance; sign-in, its security and
     the privacy export and erase of an account are core's, never a plugin's own ([0009](0009-signing-in.md)).
   - **Tables referring to accounts are covered.** A plugin table with a foreign key to accounts must be in
     the tables of one of the plugin's personal data sources that erases, or the plugin doesn't load (old 0053 point 2).
     A plugin may keep one profile table keyed to the account, erased with it. Privacy keeps a registry of account
     tables, so the check names no other part. An account's id in a plain column without
     the foreign key can't be checked: that is the plugin's own fault, and the plugins guide says so. The same holds
     for tables referring to a contact ([0002](0002-what-belongs-in-core.md) point 24): every source gets the person's
     contact ids, and the contacts are erased after every other source and before the accounts; a contact that rows
     the law keeps still refer to stays, counted as kept. A source may both erase and give a reason to keep: it deletes
     what may go and the rest is counted as kept. Likewise tables referring to an organisation
     ([0009](0009-signing-in.md) point 27), erased when the organisation is deleted.
   - **Accounts get their own data**: an account with a confirmed address downloads what is kept for that address, and can
     delete their own account ([0009](0009-signing-in.md)).
   - **User role memberships** are personal data: kept while the account exists, found, exported, erased, and gone
     with the account (old 0070).
   - **Data kept by account id** (a plugin's kv keys for one account; [0013](0013-capabilities-shade-gives-modules.md)
     point 14) is registered with privacy by the part that keeps it, and the part that keeps accounts says where they
     are. A person's lookup, export and erase find it by the accounts with their address (erased first, while those
     accounts can still be found), and deleting an account, by an admin or by the account's owner, deletes it in the same step. A
     plugin keeps nothing for an id that is no account.
   - **An erasure keeps an objection to list mail, as a keyed hash only** (GDPR Art. 21(3)). Erasing a person who had
     unsubscribed from a plugin's mailing list or complained keeps a keyed hash of the normalised address, its key
     derived from the instance's secret and stored sealed (so a rotation keeps it), and nothing else: no readable
     address, list or plugin. Every bulk send and import checks it, and only the person's own confirmation of a new
     sign-up lifts it; the lookup and the erase's result count it as kept (0013 point 24.6).
   - **Postgres holds whatever must be exported or erased** ([0007](0007-postgres-and-redis.md)). Nothing personal
     lives only in Redis.
   - **Copies an admin makes.** Besides one person's export, the audit log export
     ([0018](0018-errors-alerts-and-security-testing.md) point 12) and the instance export
     ([0007](0007-postgres-and-redis.md) point 11) hold personal data. Both leave the instance the one way every copy of
     its data does (0007 point 10): for admins only, after signing in again, audited and emailed to every admin, and
     both say plainly that the file holds personal data. Since an erase keeps a person's audit entries, an audit export
     after an erase holds what the screen shows. Neither retention nor an erase reaches a downloaded file: its lifetime
     is the business's, and the docs page on erasure says so.
   - Plain deletion, no anonymisation: the counts in the audit log show it happened.
4. **Retention: one period per kind of data**, in days, with a default and a minimum (old 0026, as extended; every
   kind, its default, minimum and what it counts from, in `shade/features/retention/README.md`). The legal ones: paid
   payments and orders (with their lines) 7 years, never less; issued fiscal records until their end date (point 3).
   The audit log, failed sign-ins included, 730 days, at least 180; the error log 30 days from last seen; form
   submissions and appointments a year; consent receipts 3 years, fixed; analytics' visitor recognition a day, fixed.
   Old versions of entries never take the latest or the published one, notifications never one still waiting or
   sending, and carts hold nothing personal.
   - The defaults follow Dutch law, the default for Dutch setups; a business elsewhere follows its own law. A set of
     defaults per country is to be built ([0001](0001-what-shade-is.md) point 25).
   - Admins change periods in Settings, *Data retention*, never below the minimum; the change is audited.
   - Core and plugins register their kinds, a plugin's keys prefixed with its name. A plugin's kinds apply while it is
     switched off too, since switching off keeps the data.
   - A core schedule purges hourly on the worker container role, one run at a time, never on the admin role. Each kind
     is deleted in its own transaction; one that fails doesn't stop the others. Each clean-up that deleted something
     leaves an audit entry with the count, never the data.
   - **kv's purge**, a core schedule every 15 minutes on the worker role, deletes plugins' expired kv keys, and the
     keys of a plugin whose kv names a retention kind of its own not written within that kind's period, audited like
     the retention purge. A kind kv uses keeps its own purge too (it may delete nothing).
   - Admins see what the next clean-up deletes (every purge run in a transaction that is rolled back) and can run it
     at once.
   - **Backups and erasure** ([0007](0007-postgres-and-redis.md) point 9). An erase does not reach into the built-in
     backups: they are encrypted before they leave the instance and kept by their own retention (the newest of each of
     the last 7 days, 4 weeks and 6 months), so an erased person is gone from every backup about six months after the
     erase. A restore lists the erasures made after the backup for an admin to do again, and the restored instance
     starts in maintenance mode until an admin has done so; the import of an instance export, when it is built, does
     the same (0007 point 11.7). What a client's service keeps is in volumes of its own, outside the built-in backup,
     and is erased again the same way, since the erase asks the services. A backup an admin downloaded or the operator
     handed over is, like any copy, beyond SHADE's reach.
   - An instance that upgrades deletes data past its period within the hour after start; release notes say so when a
     kind is added. Release notes and the docs are public ([0005](0005-releases-docs-and-the-native-flake.md)): no
     client names or data in them.
5. **One time zone per site** (old 0012 update): a site setting (Settings, *Site*), used by every calendar, by
   retention and by analytics for their days. One instance is one business. A time zone stored in a calendar is ignored.
6. **A consent banner in core, for plugins** (old 0027). SHADE's own parts need no consent: analytics set no cookie and
   keep nothing that identifies a visitor past the day, and the account sign-in cookie is strictly necessary.
   - Plugins declare consent categories in their manifest (a key, a label, a description and a purpose). The site sees
     them as `<plugin>.<key>`, only for plugins that are on.
   - **What a category declares** ([0002](0002-what-belongs-in-core.md) point 9.3): the outside hosts it loads from
     (each one of the plugin's site sources), the cookies it sets, whether first-party, and how long they live, the
     outside party's privacy statement (required once it names hosts) and whether each choice needs a receipt as
     proof. Each category has a version, a hash of everything it declares in every language, so a change asks again.
   - **Declared, or refused.** A plugin with site sources, or with a site head part, declares the categories that load
     from each source, or an exemption with a reason (a head part that sets no cookie and sends nothing elsewhere, such
     as analytics'); the plugin build and the API refuse it otherwise, and it may not declare both. They are lines of
     the `consent` capability entry, so the install consent, the Plugins page and the approval show them, and a change
     asks the admin again. Admin sources need no consent: only the site's visitors are asked. The legal texts are the
     site owner's.
   - **Asked when the owner chooses** (0002 point 9.3). A plugin that needs no consent as built may also declare the
     categories an owner can put it behind, with a check called as the plugin that answers, from its own settings,
     whether to ask now. The exemption applies while it answers false; the categories, which gate its head part, while
     it answers true or when it fails. The check needs both an exemption and categories, and both without it are
     refused. The consent entry shows both, saying which applies when. Analytics is the first user (point 7).
   - The site shows the banner only when at least one category exists, never in the editor's preview. Without such
     plugins there is no banner and no banner script.
   - Nothing is allowed before the visitor chooses. *Only necessary*, *Save choice* and *Allow all* sit side by side
     and look the same, with no pre-ticked boxes and no dark patterns. Each category shows, behind a disclosure, why it
     is asked, where it loads from, its cookies and how long they live, and the outside party's privacy statement.
   - **One banner for every framework** (0002 point 9.3): `@shadestack/client/consent` writes its markup and holds
     everything it does in the browser; each framework package gives a thin banner and settings link, held to one
     conformance fixture.
   - **Reopening.** The site's footer has a *Privacy settings* link; a page without one shows a floating *Privacy
     settings* button once the visitor chose, so the choice can always be changed.
   - **Head parts wait.** A plugin with categories and a site head part must name the category that gates it. The site
     renders that head part inert, so nothing in it runs or loads; once the visitor allows the category it is put in
     the head, its inline scripts hashed with the page's head when built, so they run under the page's policy, never
     with `'unsafe-inline'`. Only Astro sites render plugins' head parts; the other frameworks have none to gate.
   - **Embeds behind consent** (0002 point 9.3). An outside player or map is the embed widget
     ([0016](0016-frontends-and-the-rendering-core.md)), or the consent package's embed on a page written by hand:
     until the visitor allows its category, a notice stands in its place with its title, its host, the provider's
     privacy statement, *Load this one* (that frame only, on that page, nothing kept) and *Always allow* (the category
     granted in the stored choice). The frame is made only then: lazy, named by its title, with a referrer policy, an
     `allow` list and a sandbox, its address checked against
     the category's hosts again; the site's frame sources come from the plugin's site sources. The website plugin is
     the first user, one category per provider (YouTube through its no-cookie domain, Vimeo, OpenStreetMap; no Google
     Maps), and a starter that turns a pasted watch or share link into the embed.
   - **Withdrawal.** Taking a category back expires the first-party cookies it declared, on the site's host and its
     parent domains, and reloads the page, so nothing it loaded keeps running.
   - The choice stays in the visitor's browser with the categories and versions it covered; a new or changed category
     asks again. No cookie is set, and nothing is sent to SHADE unless a category needs proof.
   - **Proof** (0002 point 9.3). Every distinct banner configuration is logged when the site first reads it (its
     categories as declared, in every language, SHADE's version, and when it was live), kept for good; admins read it
     under Privacy. Where an asked category needs proof, each choice is also sent to the account API (rate limited) and
     kept as a receipt: a random id the browser makes once and keeps with the choice (every choice of that visitor
     shares it), the configuration's id, each
     asked category with its version and whether it was allowed, and the time. Nothing else: no IP address, no browser
     string; the account id only when a signed-in account chose. A receipt must answer exactly the configuration's
     categories at their versions. Receipts are kept 3 years after the choice, purged by retention, a period nobody
     changes. A signed-in account's receipts are their account's data (in the download, found and erased by address,
     erased with the account); anyone else reads their receipt's id in the banner's settings, and an admin finds and
     deletes it by that id on the Privacy screen (audited without the id).
   - Plugin scripts ask before loading, and hear when the visitor chooses.
   - Texts follow the page's language, else English: a category's texts come from its plugin's locale files, in the
     page's language, its primary code, the site's default language or English, the first that has it. A language is
     one more file, never code.
   - In the frontend packages the consent gate is the packages' own ([0016](0016-frontends-and-the-rendering-core.md)).
   - **Restyled, never rebuilt.** The banner stays core's and stays as it is; a site restyles it with its own
     variables (0016), never by building it from elements. Once a site sets one of them, saving the styles or the
     theme is refused when the banner's text, its buttons' text or its main button's text would fall below 4.5:1 in
     any mode, so visitors can read what they agree to.
   - The first plugin with a consent category adds a browser test of its own use of the banner.
7. **Analytics is the official plugin `analytics`** (`shade-plugin-analytics`; old 0047 point 5), installed like any
   official plugin. Without it there is no counting and no script on the site. What it counts, keeps and shows, and
   why counting needs no consent, are [analytics:0001](https://github.com/shadehq-dev/shade-plugin-analytics/blob/main/docs/decisions/0001-analytics-is-the-official-plugin.md)
   points 1 to 13. When the owner switches its *Ask for consent* on, its counting waits for the visitor's consent
   (point 6).
8. **EU-first providers** behind SHADE's capabilities, swappable per country
   ([0013](0013-capabilities-shade-gives-modules.md)): Mollie for payments (Dutch; card data never touches the
   instance), SMTP as the default email (any EU host, Microsoft 365, Scaleway TEM) with Brevo (France) as a second
   driver, and error forwarding only to a server the client picks
   ([0018](0018-errors-alerts-and-security-testing.md) points 8 and 11.5): the official plugin
   `shade-plugin-error-forwarding`, whose servers are its settings, and core's error-reporting port. Both are off
   until set; the docs say to keep the server in the EU.

## Rejected alternatives
- **Anonymising instead of deleting** (old 0026): the audit log's counts are enough to show the deletion happened, and
  anonymised data is often still personal.
- **A consent banner per plugin** (old 0019, old 0027): visitors would get several, each its own way.
- **Proof of consent with the visitor's address or browser** (old 0027, narrowed): a receipt keeps only a random id
  the visitor can read, and only where a category needs proof. A plugin that needs other proof (marketing email)
  records it itself.
- **Analytics in core** (old 0025, replaced by old 0047): not every client wants it and no other part of core needs it.
- **OSS on by default**, or without the threshold (old 0029): a shop under it may keep Dutch VAT and must register
  first.
- **VIES lookups** from the instance (old 0029): an outside service; the business checks the number itself.
- **Prices excluding VAT for business shops** (old 0028): not needed by today's clients (see Revisit).
- **An outside error service by default** (old 0054): errors carry paths and messages that can hold personal data.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Personal data or secrets in the error log (addresses, IPs, tokens, credentials in URLs, payment keys) | Capture points pass no bodies, headers, cookies or IPs; paths lose their query string; `scrub` takes the rest out | `shade/test/modules/errors/errors/server/errors.test.ts`: "stores nothing personal: no body, no address, no query string"; `shade/test/modules/errors/errors/server/fingerprint.test.ts`: "takes out email addresses, IP addresses, tokens and query strings", "takes out credentials in URLs, basic credentials and payment providers' keys" |
| Personal data leaving the instance in logs, traces or metrics (point 3) | No bodies, headers, cookies, addresses or ids; route patterns only; `scrub` on every message | `apps/api/test/http/middleware/request-log.test.ts`: "exports nothing personal: no path, query, header, cookie, body or address in any span or log record"; `shade/test/kernel/scrub.test.ts` |
| Error reports forwarded where the client didn't choose (point 8) | Nothing goes until the operator sets the port's DSN or the forwarding plugin's servers; the plugin's rules can keep a source in | `shade/test/modules/errors/errors/server/forwarding.test.ts`: "sends nothing without a port, and nothing without a DSN", "sends browser errors only when the operator allowed them, through the plugin as well"; `plugins/error-forwarding/test/server/forward.test.ts`: "sends to the other server when a rule says so, and declines when a rule says not to forward" |
| A plugin keeping accounts' data the privacy tools can't find or erase | The loader refuses a table referring to accounts not covered by an erasing personal data source | `shade/test/kernel/modules/loader.test.ts`: "refuses a table referring to accounts unless a personal data source erases it (decision 0009)" |
| Erasing one person taking someone else's data, or deleting what the law keeps | Erase matches the address only; legal records and security records are counted, not deleted | `shade/test/features/privacy/server/privacy.test.ts`: "deletes everything about the person and nothing about anyone else", "counts what the law keeps instead of deleting it", "finds an editor's account and what they did, and keeps both (architecture review, bug 8)" |
| An erase that fails part way passing as done | A failing source stops the erase; the audit entry names what was erased and which source failed | `privacy.test.ts`: "records what it erased before a source failed, and which one, then fails (review F2)" |
| The privacy lookup itself leaking who was looked up, or used by a non-admin | Admins only; the audit entry keeps no address | `privacy.test.ts`: "finds what is kept about one address, without case, and audits the lookup without the address", "is for admins only, and needs a real address" |
| A stranger downloading what is kept for someone's address | Export only for an account with a confirmed address; confirming needs the token and the account's password ([0010](0010-permissions.md)) | `privacy.test.ts`: "hands a user their own data, only for a verified address"; `apps/api/test/flows/account-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| A retention job deleting too much, or an admin setting a period below the legal minimum | Periods never below the minimum, audited; each kind in its own transaction; the latest and published versions kept | `shade/test/features/retention/server/retention.test.ts`: "lets admins change periods, never below the minimum, and audits the change", "deletes what is older than its period, keeps the rest, and audits the count", "thins out old versions, never the latest or the published one…", "follows a changed period, and keeps going when one kind fails", "is only for admins and the system" |
| A restore bringing back a person who was erased (point 4) | The restore lists the erasures made after the backup for an admin to redo; the instance starts in maintenance mode | `apps/api/test/console/restore.test.ts`: "with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup" |
| An account's roles kept after they asked to be forgotten | Role memberships registered as personal data, erased, gone with the account | `shade/test/modules/accounts/accounts/server/roles.test.ts`: "is personal data: found, exported to the account, erased, and gone with the account" |
| A plugin's kv keys for an account kept after they asked to be forgotten, past their period, or after the account went | kv's privacy entry by account id, erased before the account; kv's purge by the declared retention kind; deleting an account deletes its keys | `shade/test/modules/kv/kv/server/kv.test.ts`: "exports and erases an account's keys with the account", "purges by the declared retention kind"; `shade/test/modules/accounts/accounts/server/accounts.test.ts`: "lets accounts delete their own account, audited; a stale session needs the password" |
| The privacy screen naming the wrong person in security alerts | Alerts are found by the team member's account id kept on each alert, never by a name in other text | `shade/test/modules/errors/errors/server/alerts.test.ts`: "finds the alerts about an editor by the account's id, never by a name other text contains" |
| A plugin's script loading before the visitor chose | The banner allows nothing before the choice; scripts ask `window.shadeConsent` | `site/e2e/site.spec.ts`: "consent banner: asks before anything that needs consent, and keeps the choice in the browser" |
| A restyled consent banner visitors can't read | Saving styles or the theme is refused below 4.5:1 for the banner's texts | `packages/styles/test/contrast.test.ts`: "refuses a banner whose text can't be read, against the theme where the site sets only one side"; `plugins/website/test/server/theme.test.ts`: "keeps the consent banner readable: its own colours and the theme's it falls back to (decision 0017)" |
| A business dodging VAT with a made-up or foreign VAT number | The number must have the delivery country's format, or checkout refuses it | `plugins/commerce/test/server/eu-vat.test.ts`: "checks VAT numbers by the format of their country", "charges a business abroad the price without VAT, and no VAT" |
| The cart showing another price or VAT than the checkout charges | One calculation, on the server, for both | `plugins/commerce/test/server/vat.test.ts`: "works out the VAT in prices that include it", "splits shipping over the rates by their share of the goods"; `eu-vat.test.ts`: "keeps the price for a consumer abroad, with the VAT of their country inside it"; `plugins/commerce/test/shared/shipping.test.ts`: "adds the surcharge of the heaviest weight band the parcel reaches (decision 0017)" |
| Personal data lost or not erasable because it sits only in Redis | Postgres holds every record; Redis only work in flight | To be built: a check that no personal data source points at Redis ([0007](0007-postgres-and-redis.md)) |

## Revisit when
- WCAG 2.2 AA or EU rules (the Accessibility Act, VAT, the GDPR's guidance) change what is required.
- A client needs B2B prices excluding VAT.
- A client's bookkeeping software has no connector and no import for SHADE's invoices.
- A client needs analytics or error reports in a service outside the instance.
