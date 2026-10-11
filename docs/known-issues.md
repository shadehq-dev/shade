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

| # | Issue | Effect | Details |
| --- | --- | --- | --- |
| 1.2 | An order paid after it was cancelled is ignored | Money is taken, the order stays Cancelled, no email | [Shop](features/shop.md#open-points) · verified |
| 1.3 | Text inside a block's repeater (FAQ items, Features items) cannot be translated | Editors' translations of that text are lost on save, without a warning | [Languages](features/languages.md#open-points), [Field types](features/fields.md#open-points) · verified |
| 1.4 | A form with translated choices refuses the translated choices | Visitors on the translated page cannot send it ("Not a valid select") | [Forms](features/forms.md#open-points) · verified |
| 1.5 | `og:image` becomes a relative URL in the static build | Links shared on social media show no image | [The website](features/website.md#open-points) · verified |
| 1.6 | Blocks of a switched-off plugin, kept "hidden", still render on the site | Visitors see a form that posts to a route answering 404 | [Plugins](features/plugins.md#open-points) · verified in code |
| 1.7 | Navigation and footer have no way in from the admin | Editors must know `/collections/navigation` and `/collections/footer` | [Header and footer](features/layout.md#open-points) · verified |
| 1.8 | Posts (and pages, through the collection tools) are unreachable for AI users | `ai: { read, write }` has no effect without `access.ai` | [AI assistants](features/ai.md#open-points) · verified |
| 1.9 | Uninstalling Appointments leaves its calendar bookings | After a reinstall those times stay taken, with nothing to cancel | [Appointments](features/appointments.md#open-points) |
| 1.10 | Redirects are meta-refresh pages with status 200 | Search engines never see a 301 or 302 | [Redirects](features/redirects.md#open-points) · verified |
| 1.11 | A data block (Cards) inside a List gets no items | `resolveData` stops at the first data block | [Data sources](features/data-sources.md#open-points) |
| 1.12 | The editor's live preview stops following edits after 10 minutes | The preview token is not renewed; failures are silent | [Pages](features/pages.md#open-points), [Publishing](features/publishing.md#open-points) |
| 1.13 | "Site up to date" and the runner's health check pass when a build failed | A broken site build goes unnoticed | [Publishing](features/publishing.md#open-points) |
| 1.14 | An AI user's alt-text change can reach the live site without anyone publishing | Contradicts "the live site never changes until a human publishes" | [AI assistants](features/ai.md#open-points) |
| 1.15 | Paid orders while the shop plugin is off stay Pending, their stock reserved | The payment status is not passed on, and the webhook is not repeated | [Shop](features/shop.md#open-points) · unverified whether a later webhook catches up |

## 2. Security and privacy

| # | Issue | Details |
| --- | --- | --- |
| 2.1 | **Sign-in has no origin check** (login CSRF): another site can sign a browser in to an account on the instance. Contradicts `.env.example`. | [Signing in](features/sign-in.md#open-points) · verified |
| 2.2 | **`X-Forwarded-For` is trusted blindly**. To check on the Coolify test server: can clients set their own IP, and does the site's Caddy make all visitors share one rate-limit bucket? | [Request protection](features/protection.md#open-points) · verified in code |
| 2.3 | **Passkey sign-in has no rate limit** of SHADE's own, and Better Auth's is not configured for editors. | [Signing in](features/sign-in.md#open-points) |
| 2.4 | **A read token acts with its owner's full role** on plugin routes with `auth: 'token'`; an admin-owned read token is an admin there. | [API tokens](features/api-tokens.md#open-points) |
| 2.5 | **No Content-Security-Policy**; security headers cover the API only. | [Request protection](features/protection.md#open-points) |
| 2.6 | **Nothing is ever deleted** that holds personal data: email log, audit log, form submissions, contact messages, appointments, orders, visitor hashes of analytics days without hits. A retention decision is needed (GDPR). | [Audit](features/audit.md#open-points), [Email](features/email.md#open-points), [Forms](features/forms.md#open-points), [Contact form](features/contact-form.md#open-points), [Appointments](features/appointments.md#open-points), [Shop](features/shop.md#open-points) |
| 2.7 | **No data export or deletion per person**: visitors can't be exported; editors can't be deleted; one customer's orders or appointments can't be removed. | [Visitor accounts](features/visitors.md#open-points), [Users](features/users.md#open-points), [Shop](features/shop.md#open-points) |
| 2.8 | **Consent is never stored**: form, contact form and appointment consent checkboxes, and the shop's terms acceptance, exist in the browser only. | [Forms](features/forms.md#open-points), [Shop](features/shop.md#open-points) |
| 2.9 | **No consent banner**, although decision 0019 says core provides one. | [Analytics](features/analytics.md#open-points) |
| 2.10 | **Visitor email links use the CMS address** (`PUBLIC_URL`); the sign-in cookie may land on the wrong domain. To check in a real deployment. | [Visitor accounts](features/visitors.md#open-points) |

## 3. Gaps for the Dutch and European market, and for launch

| # | Gap | Details |
| --- | --- | --- |
| 3.1 | **No VAT** in the shop (no rates, no VAT lines), and shipping is one flat amount. | [Shop](features/shop.md#open-points) |
| 3.2 | **Emails to the business are always English** (forms, contact form, appointments, orders); account pages and emails to visitors use the default language only. | [Email](features/email.md#open-points), [Visitor accounts](features/visitors.md#open-points) |
| 3.3 | **Parts of the admin are English in Dutch**: collection names, field labels (including navigation and footer), block field labels, API error messages. | [Collections](features/collections.md#open-points), [Header and footer](features/layout.md#open-points) |
| 3.4 | **English on Dutch sites**: the header's accessible names ("Menu", "Main", "Language"); no skip link. | [The website](features/website.md#open-points) |
| 3.5 | **No forgot-password and no invitations** for editors; a sole admin who loses their password needs server access. | [Users](features/users.md#open-points), [Signing in](features/sign-in.md#open-points) |
| 3.6 | **No Audit screen**: the log is only readable through the API or SQL. | [Audit log](features/audit.md#open-points) |
| 3.7 | **Not per language**: site name, SEO title template and description, the 404 page, the account page. | [Languages](features/languages.md#open-points) |
| 3.8 | **No retries for email**: a provider outage loses the mails. | [Email](features/email.md#open-points) |

## 4. Decisions out of step with the code

Each needs either building or an update of the decision.

| Decision | What does not match | Details |
| --- | --- | --- |
| [0008](decisions/0008-layout-in-visual-builder.md) | Layout is not edited in the visual editor (see 1.7). | [Header and footer](features/layout.md#open-points) |
| [0011](decisions/0011-switchable-plugins.md) | "Hidden" blocks render (1.6); admins aren't notified after a turn-off; no separate uninstall hook. | [Plugins](features/plugins.md#open-points) |
| [0012](decisions/0012-foundation-services.md) | Payments, Email and Analytics are always in the sidebar; the analytics hit route doesn't always answer 204; "not yet: plugin item-page redirects" is done. | [Payments](features/payments.md#open-points), [Analytics](features/analytics.md#open-points), [Redirects](features/redirects.md#open-points) |
| [0014](decisions/0014-personal-pages-astro.md) | Live data sources and on-demand routes are not built; no plugin uses visitor accounts. | [Data sources](features/data-sources.md#open-points), [Visitor accounts](features/visitors.md#open-points) |
| [0015](decisions/0015-multi-language.md) | No text view, no sitemap per language, no language-switcher block, AI tools have no language. | [Languages](features/languages.md#open-points) |
| [0018](decisions/0018-layered-design.md) | Client CSS doesn't exist; only the theme layer. 0017 and 0023 assume it does. | [Theme](features/theme.md#open-points) |
| [0019](decisions/0019-dutch-and-european-market.md) | No consent banner; see also section 3. | [Analytics](features/analytics.md#open-points) |
| — | The form builder and the contact form plugin overlap almost completely; analytics is a "plugin candidate" without a decision. Both belong in decision 0025 (the plugin model). | [Forms](features/forms.md#open-points), [Analytics](features/analytics.md#open-points) |

## 5. Smaller points, per feature

UI wording, missing filters, test gaps, stale comments and edge cases. They are on each page's Open points:

| Feature | Points | Feature | Points |
| --- | --- | --- | --- |
| [AI assistants](features/ai.md#open-points) | 10 | [Media](features/media.md#open-points) | 10 |
| [Analytics](features/analytics.md#open-points) | 8 | [Pages](features/pages.md#open-points) | 11 |
| [API tokens](features/api-tokens.md#open-points) | 6 | [Payments](features/payments.md#open-points) | 10 |
| [Appointments](features/appointments.md#open-points) | 12 | [Plugins](features/plugins.md#open-points) | 9 |
| [Audit log](features/audit.md#open-points) | 7 | [Publishing](features/publishing.md#open-points) | 8 |
| [Collections](features/collections.md#open-points) | 8 | [Redirects](features/redirects.md#open-points) | 8 |
| [Contact form](features/contact-form.md#open-points) | 10 | [Request protection](features/protection.md#open-points) | 11 |
| [Data sources](features/data-sources.md#open-points) | 11 | [Scheduling](features/scheduling.md#open-points) | 9 |
| [Drafts and history](features/versions.md#open-points) | 12 | [Shop](features/shop.md#open-points) | 14 |
| [Email](features/email.md#open-points) | 12 | [Signing in](features/sign-in.md#open-points) | 8 |
| [Field types](features/fields.md#open-points) | 10 | [Theme and settings](features/theme.md#open-points) | 10 |
| [Forms](features/forms.md#open-points) | 8 | [Users and roles](features/users.md#open-points) | 9 |
| [Header and footer](features/layout.md#open-points) | 9 | [Visitor accounts](features/visitors.md#open-points) | 9 |
| [Languages](features/languages.md#open-points) | 9 | [The website](features/website.md#open-points) | 11 |

## Fixed

Items keep their numbers when they are fixed, so references to them stay valid.

- API token prefix `vsl_`, now `shd_` (#74).
- 1.1 Refunds of one payment made at the same moment were under-recorded: payments and orders are now locked
  during a refund.
