# Visitor accounts and personal pages

Visitor accounts let people create an account on the client's website, for example customers or members. They
sign up, confirm their email address and sign in on the site's `/account` page. Parts of a page can then differ per
visitor ("personal blocks"), while the rest of the site stays static files. Visitor accounts are a foundation
service (decision [0012](../decisions/0012-foundation-services.md)): off until an admin switches them on. They
follow decisions [0014](../decisions/0014-personal-pages-astro.md) (personal pages) and
[0016](../decisions/0016-better-auth.md) (Better Auth).

Visitors are not editors. Editor accounts (users of the admin) are a separate system with their own tables, cookie
and signing key; they get their own page. A visitor can never reach the admin.

## What users can do

Admins:

- Switch visitor accounts on or off on the Visitors screen. Switching on needs email to be set up first.
- See all visitors, newest first, 25 per page, with name, email, whether the address is confirmed, and since when.
- Search visitors by name or email.
- Help a visitor: send the confirmation email again, confirm their address by hand, correct their name, or sign
  them out on every device (see how many devices they are signed in on).
- Delete a visitor's account with its sessions, for example when someone asks for their data to be erased.

Editors:

- Add the **Account** block to any page and set its texts (see [On the website](#on-the-website)).

Visitors, on the site's `/account` page:

- Create an account with name, email and password; they get an email with a link to confirm the address.
- Sign in after confirming. Following the confirmation link also signs them in.
- Ask for a password reset link by email and choose a new password.
- See who they are signed in as, and sign out.
- Delete their own account, confirmed with their password.
- See a personal greeting on pages with the Account block, or an invitation to sign in.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the Visitors screen, the setting and the list | `settings.read` | admin |
| Switch visitor accounts on or off | `settings.update` | admin |
| Delete a visitor's account | `settings.update` | admin |
| Add and edit the Account block in a page | `pages.update` | admin, editor, ai (drafts only) |
| Sign up, sign in, reset password, delete own account | none (the visitor's own session) | visitors, while accounts are on |

Editors and AI users do not see the Visitors entry in the sidebar (it requires `settings.read`).

## In the admin

**Visitors** (sidebar entry "Visitors", route `/visitors`, `shade/features/visitors/admin/pages/visitors.vue`):

- A card **Visitor accounts** with a short explanation and the switch **Visitor accounts on**.
  - When email is not set up, the switch cannot be turned on and the card says "Visitors confirm their address by
    email, so email has to be set up first." with a link **Set up email** to the Email screen (`/email`).
  - Switching shows "Visitor accounts are on" / "Visitor accounts are off", or "Could not switch visitor accounts"
    with the reason.
- A search field ("Search name or email…") and a table with the columns **Name**, **Email**, **Email address**
  (badge **Confirmed** or **Not confirmed**), **Signed in** ("Not signed in", "On 2 devices": sessions that have
  not expired) and **Since** (relative time). Pagination appears above 25 visitors.
  With none: "No visitors yet."
- An actions menu per row ("Actions for {name}"), only for those with `settings.update` (`PATCH /api/visitors/:id`,
  `POST /api/visitors/:id/resend-confirmation`, `POST /api/visitors/:id/sign-out`; all audited without the name or
  address: `visitors.update`, `visitors.confirmation`, `visitors.sign-out`):
  - **Send confirmation email again** and **Confirm address by hand** (unconfirmed visitors only; the email is
    Better Auth's own, leading back to the site's `/account`; a confirmed address answers CONFLICT);
  - **Change name** (a dialog; 1–120 characters);
  - **Sign out everywhere** (when signed in somewhere): ends every session;
  - **Delete the account of {name}**, which asks "Delete the account of {name}?" ("The account and its sessions are removed for good, for example when someone asks for their data to be
  erased.") with the button **Delete account**.

The screen is also in Dutch (`admin/locales/nl.json`).

## On the website

**The `/account` page** (`apps/site/src/pages/account.astro`) is a static page. Its script calls the visitor auth
endpoints with the visitor's cookie, so nothing personal is ever built into the page.

- Views: loading, signed out (sign-in form and sign-up form side by side), forgot password, reset password (when
  opened with `?token=` from a reset link) and signed in (name, email, **Sign out**, **Download my data** (a
  `my-data.json` with everything the site keeps about their address, see [Personal data](privacy.md)), and a
  folded **Delete account** section asking for the password).
- When accounts are off, the API answers 404 and the page says "Accounts are not available on this site."
- Messages for common cases: address not confirmed yet, wrong email or password, an account with that address
  already exists, password too short, too many attempts (HTTP 429), and an expired link (`?error=` in the URL).
- "Forgot your password?" always answers "If there is an account with this address, a link is in your inbox", so
  it does not reveal whether an address has an account.
- The page exists in every visible language (`/account`, `/en/account`); its words are Dutch on Dutch pages,
  otherwise English. It is marked `noindex`.
- It finds the API through the `<meta name="shade-visitor-api">` tag that `apps/site/src/layouts/Base.astro`
  writes (`SHADE_VISITOR_URL`, falling back to `SHADE_API_URL`).

**The Account block** (`shade/blocks/definitions/account.ts`, `shade/blocks/astro/blocks/Account.astro`):

- A signed-in visitor sees the "Text for signed-in visitors" (`{name}` is replaced with their name) and a link to
  `/account` ("Link to the account"). Anyone else sees the "Text for everyone else" and a "Link to sign in", also to
  `/account`. Defaults: "Welcome back, {name}.", "Have an account? Sign in to see your details.", "My account",
  "Sign in".
- Variants **Bar** (default) and **Card**. Styled with theme variables only.

**Personal blocks via server islands** (decision 0014):

- A block definition with `personal: true` (today only Account) is rendered by `BlockRenderer.astro` through
  `PersonalBlock.astro` with Astro's `server:defer`. The static page holds an empty placeholder
  (`.shade-personal-loading`); when the page loads, the browser asks `/_server-islands/*`, and the site's Node
  server renders the block for this visitor.
- `PersonalBlock.astro` detects a signed-in visitor by looking for a `shade_visitor.` cookie in the request. If there
  is one, it calls `${SHADE_API_URL}/api/visitor/auth/get-session` with the cookie and passes `{ name, email }` as
  `context.visitor` to the block; otherwise `context.visitor` is `null`. If the API is unreachable, the block renders
  as signed out.
- The island's response is `cache-control: private, no-store`; Caddy sets the same on `/_server-islands/*`.
- In the editor's preview a personal block renders directly, as for a visitor who is not signed in.
- `ASTRO_KEY` encrypts the props Astro passes to server islands. It must be the same for every static build and for
  the Node server, because the static site is rebuilt on publish while the server keeps running (see
  [../deployment.md](../deployment.md), `.env.example`, `apps/site/Dockerfile`).
- Without the Node server, personal blocks keep their empty placeholder.

**One domain for visitors.** The site's Caddy (`apps/site/Caddyfile`) proxies `/_server-islands/*` to the Node
server (`SITE_SERVER_URL`) and `/api/visitor/*` to the API's public role (`VISITOR_API_URL`), so the visitor cookie
belongs to the site's own domain and reaches the island renderer.

## Rules and limits

- **Off by default.** While off, every `/api/visitor/auth/*` request answers 404. Switching off keeps the accounts;
  nobody can sign in meanwhile.
- **Email is required.** Switching on without email configured is refused (CONFLICT, "Set up email first").
- **Confirmed email before sign-in.** An unconfirmed visitor's sign-in is refused (403, `EMAIL_NOT_VERIFIED`).
- **Passwords**: 10 to 256 characters, hashed with the same function as editors' passwords
  (`shade/features/users/server/crypto.ts`).
- **Email addresses** are unique and stored lowercase.
- **Sessions** last 30 days and are extended once a day of use. Cookie prefix `shade_visitor`; `Secure` cookies when
  `SHADE_VISITOR_URL` (else `PUBLIC_URL`) is https.
- **Separate from editors**: its own Better Auth instance, own tables (`visitors`, `visitor_sessions`,
  `visitor_accounts`, `visitor_verifications`), own cookie, and its own signing key derived from `APP_SECRET`
  (`sha256("shade:visitor-auth:" + APP_SECRET)`). A visitor's session never verifies as an editor's, also not with the
  cookie renamed.
- **Only on the public role.** The endpoints are mounted only when the API serves the `public` role (or `all`); the
  admin role answers 404. CORS allows only the site's origin (`SITE_URL`), with credentials, `GET`/`POST`, on these
  endpoints only; other visitor routes never get credentials. Better Auth also trusts only that origin.
- **Rate limits**: Better Auth's built-in limiter is on (30 requests per 60 seconds per client, with Better Auth's
  stricter default rules for sign-in and sign-up).
- **Emails** (confirmation, password reset) go through the email service, tagged `visitor-accounts`, in the language of
  the page the visitor came from (the `callbackURL` in the link, `linkLanguage`; Dutch or English), with the site
  name in that language. A failed send is logged
  on the server and never shown to the visitor. The reset email says the link works for an hour.
- **Deleting an account** (by an admin or by the visitor) removes the visitor row; sessions and sign-in records go
  with it (`on delete cascade`). The admin's delete is audited as `visitors.delete` on target type `visitor` with
  only the id: the summary "Deleted a visitor account" holds no name or address.
- **Reserved slugs**: `account`, `preview`, `pagefind`, `_astro` and `_server-islands` cannot be page slugs
  (`shade/features/pages/server/pages.ts`). Analytics does not count `/account` (`analytics.ts`).
- **Languages**: the account page is built per visible language, and emails use the language of the page the
  visitor came from (known issue 3.7).
- **Export and deletion per person** go by email address on the admin's *Personal data* screen (account, form
  submissions, emails, and the plugins' data); see [Personal data](privacy.md). Visitors delete their own account
  on the site (*Delete account*); that needs a sign-in younger than an hour or the password (`freshAge`), and is
  audited like an admin's delete, without the address.
- **No plugin uses visitor accounts yet** (order history, "my bookings"): decision 0014 keeps them, and on-demand
  routes, for when one needs them. Core's Account block is the personal block today; it is offered and rendered
  only while accounts are on (decision 22).
- **Personal blocks get no media or links** (`PersonalBlock.astro` renders with empty maps). Fine for the Account
  block; a personal block with images or internal links would need them.
- **The visitor URL.** Visitor emails link to `SHADE_VISITOR_URL` (else `PUBLIC_URL`), and the sign-in cookie is
  set there, so it must be on the site's host. The CMS warns at start when it is not.

## For developers

- **Feature folder** `shade/features/visitors/`:
  - `shared/visitors.ts`: `Visitor`, `VisitorAccountSettings` (`{ enabled }`), `VisitorAccountSettingsView`
    (`+ emailReady`), `VisitorListQuery` (page, perPage, search).
  - `server/visitors.ts`: `isVisitorAccountsOn(db)`, `getVisitorAccountSettings`, `updateVisitorAccountSettings`,
    `listVisitors`, `deleteVisitor`, `sendVisitorMail`. The on/off setting is stored as service settings under
    `visitor-accounts` (`features/services/server/settings`).
  - `server/auth.ts`: `createVisitorAuth(options)` (Better Auth config), `VISITOR_AUTH_PATH = '/api/visitor/auth'`,
    `VISITOR_SESSION_TTL_SECONDS`.
  - `server/visitors.sql.ts`: the four tables; migration `shade/platform/db/migrations/0015_visitor_accounts.sql`.
  - `admin/pages/visitors.vue`, `admin/locales/{en,nl}.json`.
- **Runtime**: `apps/admin/server/app/runtime.ts` creates the visitor auth lazily with `APP_SECRET`,
  `SHADE_VISITOR_URL` (else `PUBLIC_URL`) as base URL, the site origin and `sendVisitorMail`.
- **API routes** (`apps/admin/server/app/app.ts`):
  - Public role: `GET|POST /api/visitor/auth/*` → Better Auth's handler (the account page uses `get-session`,
    `sign-up/email`, `sign-in/email`, `sign-out`, `request-password-reset`, `reset-password`, `delete-user`; email
    links use `verify-email` and the reset callback).
  - Admin role, editor session (`apps/admin/server/app/routes/admin/visitors.ts`): `GET /api/visitors/settings`,
    `PUT /api/visitors/settings`, `GET /api/visitors` (search, page, perPage), `DELETE /api/visitors/:id` (204).
  - `apps/admin/server/middleware/role.ts`: the public role serves only `/health` and `/api/visitor/*`.
- **Site**: `apps/site/src/pages/account.astro`; `shade/blocks/astro/PersonalBlock.astro`,
  `shade/blocks/astro/BlockRenderer.astro` (the `personal` switch), `shade/blocks/definitions/account.ts`,
  `shade/blocks/astro/blocks/Account.astro`; `apps/site/astro.config.mjs` (`SHADE_VISITOR_URL`);
  `apps/site/Caddyfile`.
- **Plugins**: no plugin uses visitor accounts today. Commerce and appointments take orders and bookings from
  anonymous visitors; nothing in `shade/plugins` reads the visitor session or refers to the `visitors` table. A
  plugin block becomes personal by setting `personal: true` in its definition. See [../plugins.md](../plugins.md).

## Tests

- `shade/features/visitors/server/visitors.test.ts` (Postgres integration):
  - sign-up sends a confirmation email; an unconfirmed visitor cannot sign in; the link confirms, signs in and
    redirects to `/account`; the cookie is `shade_visitor.session_token`;
  - password reset by email, after which only the new password works;
  - a visitor session does not verify as an editor's, also with the cookie renamed to `shade.session_token`;
  - switching on is refused without email (CONFLICT) and for editors (FORBIDDEN); listing with search; deleting,
    and NOT_FOUND on a second delete.
- `e2e/tests/visitors.spec.ts` (Playwright, admin): switches accounts on, a visitor signs up through the API, the
  admin finds them ("Not confirmed", "Not signed in"), sends the confirmation again, confirms by hand, changes the
  name and deletes the account.
- `visitors.test.ts` also: an admin resends the confirmation (refused once confirmed), confirms by hand, corrects the
  name and signs the visitor out everywhere; audited without the address; editors are refused.
- `e2e/site-tests/site.spec.ts` (Playwright, site): sign-up asks to confirm, a wrong password is refused, sign-in
  survives a reload, the Account block on a static page greets the visitor while the page's HTML does not contain
  their name, and sign-out. `e2e/site-server.ts` seeds accounts on and one confirmed visitor.
- `e2e/site-tests/a11y.spec.ts`: `/account` meets WCAG 2.1 AA.
- `apps/admin/server/app/app.test.ts`: the admin role does not serve visitor routes; CORS preflight for visitor
  routes only from the site origin.
- `visitors.test.ts` also: a visitor deletes their own account (with the password once the sign-in is older than an
  hour), audited without the address.
- `apps/admin/server/app/app.test.ts`: the start-up warning when visitor links would not go to the site.

**Planned** ([roadmap](../roadmap.md), deployment): the Coolify routing for `/api/visitor/*`. The full path (link →
site's Caddy → API → cookie on the site) has been rehearsed locally in Docker, not yet on a real Coolify server.

## Open points

None known.
