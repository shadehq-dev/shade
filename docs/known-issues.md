# Known issues

Everything the [feature reference](features/index.md) found that is wrong, missing or out of step, in one list,
ranked. It was compiled in October 2026 from the *Open points* of all 28 feature pages (269 points). Each item
links to the page with the details, the code locations and how it was found.

- **Verified** means the claim was checked against the code by a second reading, not only by the page's author.
  Nothing here has been fixed yet, unless it says so.
- When an issue is fixed, move it to *Fixed* below and remove it from its feature page's Open points, in the same
  pull request.
- Plans that are already on the [roadmap](roadmap.md) (scheduled publishing, custom roles, review workflows,
  releases, the release pipeline) are not repeated here.

## 1. Bugs

Wrong behaviour that users or visitors can run into.

None known: all fifteen are fixed (see *Fixed* below).

## 2. Security and privacy

None known: all are fixed (see *Fixed* below).

## 3. Gaps for the Dutch and European market, and for launch

None known: all are fixed (see *Fixed* below).

## 4. Decisions out of step with the code

None known: all are fixed (see *Fixed* below).

## 5. Smaller points, per feature

UI wording, missing filters, test gaps, stale comments and edge cases, kept on each page's Open points. None known:
every feature page's Open points say *None known*. Points that wait on the roadmap or a recorded decision are in
*Planned*, *By design* or *Kept open by decision* notes on their pages.

## Fixed

Items keep their numbers when they are fixed, so references to them stay valid.

- API token prefix `vsl_`, now `shd_` (#74).
- 1.1 Refunds of one payment made at the same moment were under-recorded: payments and orders are now locked
  during a refund.
- 1.2 An order paid after it was cancelled was ignored: it now becomes Paid, and the shop's email says it was paid
  after it was cancelled.
- 1.3 Text inside a block's repeater (FAQ, Features) could not be translated: repeater items now have ids, and
  their text is translated per item.
- 1.4 A form with translated choices refused them: choices from any language are accepted and stored in the
  default language.
- 1.5 `og:image` was a relative URL: media URLs in `<meta>` tags and JSON-LD are now absolute (the site's URL).
- 1.6 "Hidden" blocks of a switched-off plugin still showed on the site: the public API now leaves them out
  (`withoutUnavailableBlocks`); pages keep them for when the plugin returns.
- 1.7 Navigation and footer had no way in from the admin: they are now under **Layout** in the sidebar.
- 1.8 Posts were unreachable for AI users: posts now grant the ai role read, create and update; pages stay with
  the page tools (`ai: false`); `validateCollections` refuses an `ai` option without the matching grants.
- 1.9 Uninstalling Appointments left its calendar bookings: uninstalling a plugin now also removes the calendars
  it owns in the scheduling service (in the backup, like its own tables).
- 1.10 Redirects were meta-refresh pages with status 200: the build writes Caddy rules (`redirects.caddy`) and both
  Caddyfiles answer old addresses with a real 301/302.
- 1.11 A data block inside a List got no items: the site now resolves data blocks at every depth
  (`dataBlocksIn`), so a Cards in a List's item template gets its own items.
- 1.12 The editor's live preview stopped following edits after 10 minutes: the editor renews the preview token a
  minute before it expires and sends it over the bridge (`token`), without reloading the preview.
- 1.13 "Site up to date" and the runner's health check passed when a build failed: the runner reports each build
  to the CMS (`POST /api/public/deploys/report`), the sidebar only says "Site up to date" after a successful build,
  and `/health` answers 503 after a failed one.
- 1.14 An AI user's alt-text change could reach the live site without anyone publishing: AI users may only set
  the alt text of images that published content does not use yet.
- 1.15 Orders paid while the shop plugin was off stayed Pending: switching a plugin on passes on the payment
  statuses it missed (`deliverMissedPaymentStatuses`).
- 2.1 Sign-in had no origin check (login CSRF): every change to the admin's session routes from another site is
  refused (`sameOrigin`).
- 2.2 `X-Forwarded-For` was trusted blindly: the visitor's IP is read from the right, past our own proxies (API
  and Better Auth), and the site's Caddy keeps it in the header.
- 2.3 Passkey sign-in had no rate limit of SHADE's own: its two sign-in endpoints now get the same limit as
  password sign-in, before Better Auth's handler runs.
- 2.4 A read token acted with its owner's full role on plugin routes with `auth: 'token'`: a read token now gets
  only the read actions of its owner's role.
- 2.5 There was no Content-Security-Policy: the admin screens, the API's answers and every page of the site now
  have one, with inline scripts allowed only by hash. The admin's icons no longer come from the Iconify API.
- 2.10 Visitor email links used the CMS address (`PUBLIC_URL`): they now use `SHADE_VISITOR_URL`, the address
  visitors reach the visitor API at, set on the API the same as on the site.
- 3.4 English on Dutch sites and no skip link: the header's accessible names follow the page's language, and
  every page starts with a skip link to the content.
- 2.6 Nothing holding personal data was ever deleted: each kind now has a retention period (defaults that admins
  can change, orders seven years) and an hourly job deletes what is older (decision 0026).
- 2.9 There was no consent banner: core now shows one while a switched-on plugin declares a consent category
  (decision 0027). SHADE's own parts need none.
- 3.2 Emails to the business were always English: they now go out in each recipient's language, an editor's admin
  language or else the site's. (The visitor side, account page and visitor emails per language, moved to 3.7.)
- 3.1 The shop had no VAT and only flat shipping: prices include VAT at a rate per product (21/9/0%), orders,
  cart, emails and the admin show the VAT per rate, and shipping can be free from an amount (decision 0028).
- 2.8 Consent was never stored: the text of a ticked consent or terms checkbox is now kept with the form
  submission, message, appointment or order, with the time, and shown in the admin.
- 2.7 There was no export or deletion per person: admins look up an email address on *Personal data*, download
  everything as JSON and delete what may go, across core and plugins (orders are kept by law); editor accounts can
  be deleted on the Users screen.
- 3.6 There was no Audit screen: admins read the log on *Audit log*, with search, a filter on where it came from,
  and the details of each entry.
- 3.8 There were no retries for email: a failed delivery waits in the log and is tried again five times over about
  fifteen hours before it counts as failed.
- 3.5 Editors had no forgot-password flow and no invitations: *Forgot your password?* emails a one-hour link, and
  admins send seven-day invitations from the Users screen; both let the editor choose their own password.
- 3.7 Not per language: the site name, SEO title template and description have a value per language; the 404 and
  account pages are built per visible language; visitor emails follow the page the visitor came from.
- 3.3 Parts of the admin were English on a Dutch admin: collection, block and field texts and the fixed API error
  messages are shown in Dutch from dictionaries that tests keep complete.
- 0012 (section 4) Out of step with the code: the decision now says why the Payments, Email and Analytics screens are
  always there, the analytics hit route answers 204 also for a malformed body, and the stale "not yet" line is gone.
- 0011 (section 4) Admins weren't notified after a turn-off and there was no uninstall hook: the other active admins
  get an email in their language, and plugins can declare `onUninstall`.
- 0018 (section 4) The client CSS layer didn't exist: admins write custom CSS on the Theme screen, and the site applies
  it after the theme and the blocks.
- 0015 (section 4, part) No sitemap per language: `/sitemap.xml` is now an index of one sitemap per language, with
  `hreflang` alternates.
- 0015 (section 4, part) No language switcher block: the *Language switcher* block links to the page in every
  language.
- 0015 (section 4, part) AI tools had no language: `get_page` reads a draft in another language and `translate_block`
  translates a block's text.
- 0015 (section 4, last part) No text view: while translating a page, the *Text view* lists every text next to the
  default language's. Decision 0015 now matches the code.
- 0014 (section 4) Live data sources weren't built: List and Cards blocks can be *Always up to date*, rendered per
  visit as server islands. On-demand routes and plugins' personal pages stay deferred until a plugin needs them, as
  the decision now says.
- 0025 (section 4) The form builder and the contact form plugin overlapped, and analytics had no decision: the contact
  form merged into the form builder (which got an inbox), and analytics stays in core (decision 0025).
- 0008 (section 4) The layout was edited without seeing it: the header and footer editors now have a live preview of
  the site with the unsaved changes; layout publishes on its own (decision 0008, updated).
- 0019 (section 4) Out of step through the section 3 gaps (language, VAT): all of section 3 is fixed.
- Section 5, Redirects and Publishing: edit button, translated type, note, a refused redirect from a live page's path,
  **No page here** for targets without a page (decision: keep and flag), `%` paths refused (they broke the build),
  deleted pages' paths forgotten, plugin redirects atomic and audited; interrupted deploys read as failed,
  `DEPLOY_MAX_WAIT_MS`, polling capped, and a Playwright test for the deploy status.
- Section 5, Media and Field types: upload and document texts; image and file fields (and block settings) take only
  their kind, checked on save; *Missing alt text* covers every language (decision 21); the site build keeps a media
  cache; files a failed delete left behind are retried (`media.orphans`); `showIf` in entry forms, groups and
  repeaters; required rich text and slugs; invalid defaults and `required` on groups/toggles refused; heading levels
  2–4; a clearable select; removing repeater items below `min` in drafts.
- Section 5, Plugins and API tokens: a switched-off plugin's admin pages answer not found; titles instead of
  technical names in the turn-off dialog; **Needs setup** shown next to **Off, data kept**; the `/` redirect
  default kept (decision 4); **Acts as** lists every active user; **Expired** and **User deactivated** badges;
  expired tokens deleted after 90 days (retention kind `expired-tokens`).
- Section 5, Users and Signing in: invitation on create (decision 16); own name and email, the email confirmed from
  the new address (decision 17); Users and API tokens screens refused without the permission (`meta.can`); own role
  locked; no resetting your own two-factor; two-factor sign-ins were audited twice (fixed: one `users.login` per
  sign-in); explicit two-factor timings; rate-limit route tests; passkey rename; *Sign out* wording.
- Section 5, Theme and settings: saving any setting on the Settings screen wiped the deploy webhook and the other
  languages' site texts (the route parsed the body with defaults; fixed, with a route test); the webhook is masked
  by the API; custom CSS is previewed while typing (decision 14); editors read the public settings and get *View on
  site* (decision 15); the Theme screen refuses those who cannot change it; settings tests moved to the settings
  feature; Playwright tests for the Theme and Settings screens; stale comments.
- Section 5, Pages, Languages, Header and footer: a partial SEO update cleared the social image and `noindex`
  (`PageSeoPatch`); removing a block with children asks everywhere; scroll sync in the outline; canonical URL field;
  *Changed since publishing* filter; the Account block only with visitor accounts, linking in the page's language
  (decision 22); Download under Media; translated item address and SEO hints; the icon not translated; removing a
  language keeps its text (tested); the layout preview finds the home page directly; the footer's current year.
- Section 5, Email and Visitor accounts: the log pages and filters, shows the error and next try as text, names the
  source; refusals are logged; capped shop subjects; *Ready* checks the secret opens; email cannot be switched off
  while needed (decision 6); the test email in the admin's language; self-deletion audited with an explicit
  `freshAge`; a start-up warning for a visitor URL off the site.
- Section 5, Forms: choices translated line by line, another number of lines refused (decision 7); a deleted form's
  submissions stay reachable and can be deleted all at once, and the selector lists every form (decision 8); the
  consent checkbox is a setting of the form, required by the server (decision 9); the page a submission came from
  is kept only when published and shown as *Sent from*.
- Section 5, Drafts and history: pages compare title, slug and SEO; *moved* only for real reorderings; unsaved edits
  saved or asked about before a restore; an unchanged restore adds nothing; the entry editor's conflict dialog
  offers overwrite and copy; publish notes in the audit log (decision 18); old versions thinned out by retention
  (decision 19); the history panel moved to the entries feature.
- Section 5, AI assistants: *AI changes* covers every versioned collection, compared field by field (decision 23); a
  published AI change is reviewed; the block tools take the `baseVersionId` `get_page` gave; the entry tools and
  `set_alt_text` take a language; the MCP token route tests.
- Section 5, Data sources and collections: "What to show" labels translated per language; bindings and the bind
  menu limited to fitting field kinds; the product grid locked to products (decision 20) and showing rich text;
  the products source sorts every product by price and formats prices per language; `list_data_sources` for AI
  clients; data blocks only on pages; `/collections/pages` opens the Pages screen; the bulk delete text and the
  built-in collections table corrected.
- Section 5, Audit log: filters by person, action and day on the screen (`GET /api/audit/actions`); distinct action
  names for unpublish, restore, form submission deletes, refunds, visitor deletes and opening hours; redirect
  entries point at the redirect; sign-in IPs hashed; actions checked for their format; expired orders recorded;
  summaries stay English (decision 25).
- Section 5, Retention, analytics, personal data and consent: new retention kinds for analytics counts (decision
  24), uninstall backups (decision 26), unpaid orders and payments (decision 27), paid payments and request
  protection; *Check what goes* and *Clean up now*; analytics counts only paths the site has and explains summed
  visitors; uninstall backups searched for personal data; visitors download their own data; audit summaries no
  longer name visitors.
- Section 5, Request protection: a sliding-window rate limit (no double burst at a window's edge); a form without
  `elapsedMs` counts as too fast; visitor accounts limited by SHADE's Postgres limiter instead of Better Auth's
  in-memory one; the payment webhook rate-limited; refused sign-in bursts in the audit log; the `/preview` page gets
  the site's full policy; plugins can add outside hosts to the policies (`contentSecurity`).
- Section 5, Appointments and Scheduling: the site's time zone is a setting, used by calendars, analytics and
  retention (decision 2); a sidebar count of today's and tomorrow's appointments (decision 1); canceled appointments
  can be shown; the list starts at the start of today; the booking block pages by the business's days and stops at
  the last bookable one; slot and appointment written in one transaction; overlapping periods refused, past closed
  days dropped, no 23:59–23:59 period; a plugin keeps to its own calendar; the recipients help text and the
  business emails' language corrected.
- Section 5, Payments: *Remove key* on the screen; status and plugin filters; a refund Mollie made without a record
  is taken over from Mollie (on refunds and webhooks); two checkouts with one key at once give one payment; the shop's
  refund reason fits the service's 255 characters; replacing or removing the key warns while payments still need it
  (decision 3).
- Section 5, Shop: cancelling an order cancels its Mollie payment where Mollie allows it; checkout accepts only the
  shop's countries; *Require accepting the terms* enforced at checkout (decision 11); SKUs unique on publish; the
  order page in the customer's language; refunded and cancelled texts on the order page; the compare-at price shown;
  a sidebar count of orders to ship and a "shipped" email (decision 12); status, dates and payment id in the order
  view, and a refund reason; the MCP order tool removed (decision 13); erasure within the seven years documented
  (decision 10).
- Section 5, The website and leftovers: the runner starts the previous build's server at once after a restart; the
  build warns when `SITE_URL` and the Site URL setting differ; the Search block says it works on the published site
  in the editor's preview; search on the Node server verified; the footer year and the AI tools' languages were
  already fixed; e2e tests for dragging blocks in the outline and for resetting someone's two-factor; data source
  points that are by design moved to the rules.
- Section 5, Remaining gaps: a *Require consent* setting for bookings, enforced by the server; redirects re-pointed
  while a plugin was off point at its item page again when it is back; the collection list search looks in every
  top-level text field.
- Section 5, Media: a list view and sorting in the library; replacing a file in place; cropping an image.
- Section 5, Visitor accounts: admins can resend the confirmation, confirm an address by hand, correct a name and
  sign a visitor out everywhere; the list shows where they are signed in.
- Section 5, Appointments and Scheduling: visitors cancel their own appointment with a signed link from their
  confirmation email; free time (a buffer) around every booking; holds documented as not needed (a booking is
  atomic at sending).
- Section 5, Collections and the rest: date and number list columns get range filters; points that are roadmap
  plans (review workflows, scheduled publishing, custom roles, the Coolify routing, the plugin model) or recorded
  decisions (one menu, 0008; Mollie and EUR, 0006) moved out of the Open points into *Planned* / *By design* notes on
  their pages, as this page's rule says.
- Section 5, Shop: shipping per country (a shop setting; the cart follows the chosen country).
- Section 5, Shop: EU VAT, One-Stop-Shop and reverse charge for businesses (decision 0029).
- Section 5, Theme and settings: self-hosted web fonts (WOFF2 in the media library, `@font-face` on the site, copied into the build).
- Section 5, Consent banner: a browser test of the banner, with a consent category from `test-consent`, a plugin the CMS loads only for SHADE's own tests (`SHADE_TEST_PLUGINS`).
- Section 5, The website: the Caddy configurations are tested: CI builds the site's `static` and `runner` images and checks their answers (headers, caching, redirects, not-found pages, proxies).
- Section 5, Shop: shipping by weight moved out of the Open points into a *Kept open by decision* note (decision 0028, October 2026), as this page's rule says for recorded decisions.
