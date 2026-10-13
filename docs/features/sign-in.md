# Signing in (editors)

Admins and editors sign in to the admin with their email address and password, or with a passkey (fingerprint,
face or a security key). They can add a second step, a code from an authenticator app, on their Account page.
Sign-in runs on [Better Auth](../decisions/0016-better-auth.md), an open-source login library that runs inside the
admin app on the client's own server: nothing goes to an outside service. Better Auth answers "who is this";
SHADE's own roles, permissions and audit log decide what that person may do.

This page is about the people who edit the site. Visitor accounts on the website are a separate system with
their own tables and cookie: see [Visitors](visitors.md).

## What users can do

**Everyone with an admin account (admins and editors)**
- Sign in with email and password. The email is matched case-insensitively.
- Sign in with a passkey instead, when the browser supports it.
- When two-factor is on: after the password, enter the 6-digit code from the authenticator app, or one of the
  backup codes. Optionally tick *Trust this browser for 30 days* to skip the code on that browser.
- Stay signed in for 14 days without activity; using the admin keeps extending that.
- Sign out (*Sign out* in the user menu).
- On the *Account* page:
  - change their own password (needs the current one); their other sessions end, this browser stays signed in;
  - turn two-factor on (password, then QR code and backup codes, then a first code) or off (password);
  - add passkeys with a name, see them listed and remove them.

**Admins**
- Set another user's password (*Set password* on the Users page); all of that user's sessions end. This is also
  how a user created without a password gets one. See [Users](users.md).
- Reset another user's two-factor (*Reset two-factor*), for example after a lost phone; they then sign in with
  only their password and can set it up again.

**Not available**
- *Forgot your password?* needs email: without it nothing is sent (the page still answers the same), and a sole
  admin who lost their password needs server access (`pnpm create-admin`, see
  `apps/admin/scripts/create-admin.ts`), which also creates the first admin of a new instance.
- There is no sign-up: admins create accounts.
- AI users can never sign in to the admin; they connect over MCP with an [API token](api-tokens.md).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Sign in, sign out | none (anonymous / own session) | admin, editor; ai: never |
| Read own account (`/api/auth/me`) | signed in, no action permission | admin, editor |
| Change own password, two-factor, passkeys | signed in, plus the current password for password and two-factor | admin, editor |
| Set another user's password | `users.manage` | admin |
| Reset another user's two-factor | `users.manage` | admin |

Inactive users are refused like AI users. Deactivating a user ends their sessions.

## In the admin

**Login page** (`/login`, *Sign in to SHADE*). Any admin page opened without a session redirects here, with
`?redirect=<path>` so the editor lands back on that page afterwards (only a plain path on the same site is
accepted, never `//other-site`). A signed-in user opening `/login` is sent to the dashboard.

1. *Email* and *Password*, button *Sign in*. A wrong email, wrong password, inactive account, AI account or an
   account without a password all give the same message: *Invalid email or password*.
2. Below it, *or* / *Sign in with a passkey* (shown only when the browser supports passkeys). If it fails:
   *Signing in with a passkey did not work. Try again or use your password.*
3. For editors with two-factor, the form changes to a code step: *Code* ("Enter the 6-digit code from your
   authenticator app"), *Trust this browser for 30 days*, button *Verify*. The link *Use a backup code* switches
   the field to *Backup code* ("Each code works once"); *Use the app instead* switches back; *Back* returns to the
   password step. A wrong code shows *Invalid code*.

**Account page** (`/account`, via *Account* in the user menu):
- *Profile*: name, email and role (read-only).
- *Password*: *Current password*, *New password* ("At least 12 characters."), *Change password*. Success shows
  *Password changed* / "Your other sessions have been signed out."
- *Security* card:
  - *Two-factor authentication*, button *Turn on*: asks *Your password* → shows a QR code, the key as text
    ("No camera? Enter this key in the app:"), the *Backup codes* with *Copy codes*, and *Code from the app*;
    *Turn on* again confirms. When on, the card reads "On: signing in asks for a code from your app." and the
    button is *Turn off*, which asks for the password again.
  - *Passkeys* (only when the browser supports them): the list of passkeys by name, a name field
    (placeholder "Name, for example "Work laptop"", default name *Passkey*) and *Add passkey*; the browser then
    asks for Touch ID, Windows Hello or a security key. The bin icon removes one after a confirmation
    ("You can no longer sign in with it.").

**Users page** (admins): the row menu has *Set password* (not for AI users or yourself) and *Reset two-factor*
(only when that user has two-factor on, and not for yourself). The *Last login* column shows when each user last
opened a session. See [Users](users.md).

The admin is also available in Dutch; the labels above are the English ones.

## On the website

Nothing directly: editors sign in to the admin only. Visitors sign in on the site's `/account` page with a
separate Better Auth instance, see [Visitors](visitors.md).

## Rules and limits

- **One `users.login` per sign-in.** A password sign-in is recorded once two-factor has decided (a small Better
  Auth plugin after the two-factor one): when a code is still needed, the code step records it. Sessions re-issued
  for someone already signed in (changing the password, confirming two-factor) are not sign-ins. Before this, every
  two-factor sign-in was recorded twice.
- **Two-factor timing.** The code must follow the password within 10 minutes (the pending cookie); *Trust this
  browser* lasts 30 days; wrong codes count against the code step's rate limit (10 per IP in 15 minutes).
- **Passkeys** can be renamed on the Account page (pencil button; audited "Renamed a passkey").

**Other sites.** Sign-in and every other change sent from another website are refused (403, `sameOrigin`, see
[Request protection](protection.md)), so another site cannot sign a visitor's browser in to an account here (login
CSRF).

**Passwords**
- 12 to 256 characters, no composition rules (following NIST 800-63B). On the login form any non-empty password
  up to 256 characters is accepted for checking.
- Stored as scrypt hashes, the format SHADE used before Better Auth, so older hashes still verify:
  `scrypt$N=131072,r=8,p=1$<salt base64>$<hash base64>` (16-byte random salt, 32-byte key, constant-time
  comparison). The parameters are read from the stored string, so they can be raised later; values above safe
  bounds (for example N > 2^20) are refused rather than computed.
- The hash lives in `auth_accounts` (the `credential` account), never in `users`, and is never returned by the API.
- Unknown emails still cost a full password check, so response time does not reveal which emails have accounts.
- Changing your own password ends all other sessions and issues a fresh one for this browser. An admin setting
  someone else's password ends all of that user's sessions.

**Sessions**
- Cookie `shade.session_token` (Better Auth prefixes it with `__Secure-` over https), httpOnly, SameSite=Lax,
  Secure when `PUBLIC_URL` is https. The token in it is signed with `APP_SECRET`.
- Lifetime 14 days; a session used more than a day after its last renewal is extended to a full 14 days again
  (sliding expiry) and the browser gets a renewed cookie.
- The session stores the IP address and user agent. Every check also re-reads the user: an inactive or AI user's
  session never counts.
- Signing out is safe to repeat; only a real sign-out is audited.

**Two-factor**
- Time-based codes (TOTP), issuer *SHADE*, shown as an `otpauth://` QR code generated in the browser. At least 8
  backup codes; each works once. The secret is stored encrypted with `APP_SECRET`.
- Turning it on needs the password and then a valid first code; turning it off needs the password.
- After the password step there is no session yet, only a short-lived cookie that remembers the password step.
- Repeated wrong codes lock the code step for a while (Better Auth; the table has `failed_verification_count` and
  `locked_until`).

**Passkeys**
- Bound to the host name of `PUBLIC_URL` (the WebAuthn "relying party"). `PUBLIC_URL` must be the address editors
  actually use; a passkey made on one host name does not work on another.
- Better Auth's own endpoints are reachable only for passkeys (`/api/auth/passkey/*`), because the passkey
  exchange runs in the browser. On those, Better Auth refuses POST requests that carry cookies from an origin
  other than `PUBLIC_URL`.

**Who is refused**
- AI users and inactive users never get a session, whatever the method (password, code, passkey): the check runs
  when any session is created. Turning a user into an AI user removes their password and ends their sessions.
- Users without a password cannot sign in until an admin sets one (or they add a passkey, which needs a session
  first).

**Forgot your password** (known issue 3.5)
- The sign-in page links to *Forgot your password?* (`/forgot-password`): the editor enters their address and
  always sees the same answer ("If an account has this address, a link … is on its way"), so the page never tells
  whether an account exists. Active editors and admins (not AI users, not inactive ones) get an email, in their
  admin language, with a link to `/reset-password?token=…` that works once, for an hour.
- On `/reset-password` they choose a new password (twice, at least 12 characters). Saving ends every session of
  the account and removes all its links; a used, expired or made-up link shows "This link is invalid or has
  expired".
- The token is random; only its SHA-256 is stored, in `auth_verifications` under `shade-password:`.
- Both routes (`POST /api/auth/forgot-password`, `POST /api/auth/reset-password`) have the sign-in rate limit.
  Audit: `users.password` "Asked for a password reset link" and "Set own password with an emailed link".

**Rate limits**
- Password sign-in, the code step and passkey sign-in each allow 10 attempts per IP address per 15 minutes
  (separate budgets; a passkey sign-in counts once for its options step and once for its check).
  Over the limit the API answers 429 *Too many requests. Try again later.* with `Retry-After`. Malformed requests
  are refused before they count. See [Request protection](protection.md).

**Audit entries** (see [Audit log](audit.md))

| Action | When | Summary |
| --- | --- | --- |
| `users.login` | every new session: password, two-factor or passkey (meta: a hash of the IP and `method`) | Signed in |
| `users.logout` | a session was ended by signing out | Signed out |
| `users.password` | own password changed / admin set someone's | Changed own password / Set password of … |
| `users.security` | two-factor on, off or reset; passkey added or removed | Turned on two-factor, Turned off two-factor, Reset two-factor of …, Added a passkey, Removed a passkey |

A password change re-issues the session but is not recorded as a sign-in.

## For developers

- Better Auth setup: `shade/features/users/server/auth.ts` (`createEditorAuth`, `SESSION_TTL_SECONDS`,
  `SESSION_UPDATE_AGE_SECONDS`, `PUBLIC_AUTH_PATHS`). It holds the AI/inactive refusal (session `create.before`
  hook), the `users.login` audit and `last_login_at` update (`create.after`), and the passkey audit entries.
  Created lazily in `apps/admin/server/app/runtime.ts` from `APP_SECRET` and `PUBLIC_URL`.
- Hashing: `shade/features/users/server/crypto.ts` (`hashPassword`, `verifyPassword`; also API token helpers).
- Services in `shade/features/users/server/users.ts`: `signIn`, `verifyTwoFactor`, `startTwoFactor`,
  `confirmTwoFactor`, `disableTwoFactor`, `resetTwoFactor`, `signOut`, `resolveSession`, `getCurrentUser`,
  `changePassword`. They call `auth.api` and map Better Auth errors to `ShadeError`.
- Schemas: `shade/features/users/shared/auth.ts` (`LoginInput`, `LoginResponse`, `TwoFactorCodeInput`,
  `PasswordConfirmInput`, `TwoFactorSetup`, `ChangePasswordInput`, `Password`).
- HTTP: `apps/admin/server/app/routes/admin/auth.ts` and `apps/admin/server/app/http/auth.ts`
  (`contextFromSession`, `forwardAuthHeaders`, `withSession`). Routes (admin role only):
  - `POST /api/auth/login`, `POST /api/auth/two-factor` (rate limited), `POST /api/auth/logout`, `GET /api/auth/me`
  - `GET|POST /api/auth/passkey/*` (Better Auth's handler; `generate-authenticate-options` and
    `verify-authentication` rate limited first)
  - `POST /api/account/password`, `POST /api/account/two-factor/start|confirm|disable`
  - `POST /api/users/:id/reset-two-factor` (`apps/admin/server/app/routes/admin/users.ts`)
- Tables (`shade/features/users/server/users.sql.ts`): `users` (`two_factor_enabled`, `last_login_at`),
  `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_passkeys`.
- Admin: `shade/features/users/admin/pages/login.vue`, `pages/account.vue`, `components/AccountSecurity.vue`
  (QR code rendered with `uqr`), `composables/useSession.ts`, `composables/usePasskeys.ts` (Better Auth's browser
  client with the passkey plugin); route guard `apps/admin/app/middleware/auth.global.ts`; *Log out* in
  `apps/admin/app/components/UserMenu.vue`.
- Rate limiting: `apps/admin/server/app/http/protection.ts` (`applyRateLimit`).

## Tests

- `shade/features/users/server/users.test.ts` (Postgres): case-insensitive sign-in with session and `users.login`
  audit; identical failures for wrong password, unknown, inactive, AI and password-less accounts, with a timing
  check; sliding expiry and renewal; bad cookies; idempotent sign-out audited once; deactivation and becoming an
  AI user end sessions; own password change ends other sessions; admins setting passwords.
- `shade/features/users/server/two-factor.test.ts` (Postgres): setup with password and first code, the code step
  at sign-in with no session before it, single-use backup codes, turning off with the password, admin reset and
  its permission check; exactly one `users.login` per sign-in (turning two-factor on is none; a password plus code
  is one, method `two-factor`).
- `apps/admin/server/app/routes/admin/auth.test.ts`: ten password attempts per IP in fifteen minutes, then 429
  without trying the password; the code step's own budget, backup codes included; passkey sign-in's budget.
- `shade/features/users/server/crypto.test.ts`: hash round trip, fresh salts, parameters read from the stored
  hash and refusal of malformed or oversized ones.
- `apps/admin/server/app/app.test.ts`: malformed JSON (422) and oversized bodies (413) on `/api/auth/login`.
- `e2e/tests/login.spec.ts`: redirect to the login page when signed out; wrong password message.
  `e2e/tests/users.spec.ts`: an admin sets an editor's password and the editor signs in with it.
- `e2e/tests/security.spec.ts`: turning on two-factor with the QR code and signing in with a code (wrong code
  refused); adding a passkey and signing in with it (Chromium virtual authenticator).

## Open points

None known.
