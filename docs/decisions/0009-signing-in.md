# 0009 — Signing in: the team, accounts and organisations

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, organisations (points 21 to 31) on 19 November 2026; the check that keeps organisations from drifting into tenants (point 22) is to be built. How it is built: `shade/modules/team/team/README.md`, `shade/modules/accounts/accounts/README.md` and `shade/kernel/protection/README.md`. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): point 22; the body changes with the batch that builds each. Changes: [history](history/0009.md).

## Context
A **visitor** is anyone on a client's frontend. A **account** is a visitor who signed in: a customer who books, the host
of one location, a manager. Accounts are never team members. The team runs SHADE in the admin, with roles and
permissions ([0010](0010-permissions.md)); accounts sign in on the client's frontend, with a separate auth instance,
cookie and tables, and must never reach the admin. A client's own office host can be team members with a custom role
when the admin is where they work; account roles are for people who work in the client's system on its frontend. The
words are the glossary's: **accounts**, **account roles**, **account routes** and the **account API**; "visitor" still
means anyone on the site, signed in or not.

Before this, a plugin's routes for visitors were public only: the official plugins worked around it (unguessable order
ids, an HMAC cancel link), a frontend wanting "my orders" would have needed its own sign-in, and every plugin needing
"host" or "manager" would have built its own role column, each a new place to get access control wrong that core could
not see. It is for internal tools of small and medium companies ([0001](0001-what-shade-is.md)), not multi-tenant
software. Yet a product built on one instance (a client portal, a B2B shop) has customers that are companies of several
people, and nothing grouped accounts: a scope was one plugin's table. Dimitri chose (17 November 2026) option (a), a
small core part, because [0002](0002-what-belongs-in-core.md) point 1 keeps scoping and erasure across plugins in core.

## What it decides
### Signing in
1. **Better Auth answers "who is this"; SHADE decides "what may they do".** Better Auth signs in **the team** and
   **accounts** as two separate instances, with their own tables, cookies, signing keys and paths; an account never
   reaches the admin. SHADE keeps its own roles, permissions (deny by default), custom roles, API tokens, the plugin
   and system actors and the audit log.
   - **One account per instance, kept by core.** Sign-in, its security, and privacy's export and erase are core's;
     plugins never keep accounts of their own. A plugin declares account roles and may keep a profile table keyed to
     the account.
   - **Actions and abilities never cross.** What team members may do are actions, checked by `can()` in the admin, the
     admin API, tokens and services; what accounts may do are abilities, checked on account routes and by `inScope`. An
     ability never passes `can()`, and an action never opens an account route.
2. **The team** signs in on Better Auth's own tables; who a member is and may be (role, active, last sign-in) stays in
   SHADE's, and so do SHADE's one-time values (invitation, password and email-change links, the leave to add a
   passkey), never in Better Auth's. Ids are uuids; Better Auth's telemetry is off.
   - Sign-up is off; admins create team members and invite them with a link that works for a week. Inactive and AI
     accounts get no session, refused like a wrong password. Invitation and password links stop working once their
     address no longer belongs to the member, or an admin sets the member's password.
   - **The owner's account on the first visit** is the one opening in that: while an instance has no team member at
     all, its admin's own address shows "Create the owner account" instead of signing in, and the first admin is made
     there with a name, an address and a password. An open registration is a security choice, so it is guarded:
     - Only while no team member exists, only on the `admin` and `all` container roles (the public role has no such
       route), and only for requests addressed to the admin's own address (never the API's when the admin has one of
       its own). That address is read from the `Host` header the client sends, so it is a filter that keeps the page off
       the other addresses, not a guard: the code is the guard. Once anyone exists, made here or by `create-admin`, the
       page leads to sign-in and its route answers 404. It opens again only if no team member exists again (rows
       removed outside the services, which never remove the last admin), and then only with a code the next start
       prints.
     - A one-time code proves the visitor runs the server: each admin container that starts with no team member prints
       one in its own log, and nowhere else (not over OTLP, not in the database, the audit or the error log). Redis
       keeps only its hash, for an hour, and it is taken when used. The code is printed as a block of its own and again every five
       minutes until an owner exists, the same code while it works and a new one (with its own expiry time) when under ten
       minutes remain. A restart prints a new one and leaves the earlier
       ones to their hour, since with several admin containers each prints its own and cancelling on start would
       cancel a sibling's. Someone who can read the server's logs already holds the instance, so the code adds no new
       way in.
     - Attempts are limited per IP as signing in is, and a wrong, used or expired code is audited as a failed sign-in
       (method `owner-code`), which the failed sign-ins' alert counts. The code is looked at before the password is
       hashed, so guesses cost the server little.
     - Making the owner takes a lock, then checks under it that no team member exists: two submits at once, with one
       code or two, make one owner. Every other way of making a team member (`create-admin`, the Team screen) takes the
       same lock, so none is made unseen while the owner is. The owner is signed in and led to set up two-factor or a passkey, which signing in
       again for approvals, backups and exports needs.
     - Its limits: whoever reads the log first, and reaches the admin's address within the hour, becomes the owner, so
       an instance is set up soon after it starts or restarted for a fresh code; a proxy that rewrites the `Host` header
       hides the admin's address and leaves `create-admin` as the way in. `create-admin` stays for scripts and Desk.
   - The API's own routes call the team part's sign-in functions, add audit entries and forward the session cookie,
     signed with `APP_SECRET`. Only Better Auth's passkey endpoints are served, because the WebAuthn ceremonies run in
     the browser. The team signs in remembered.
   - **Two-factor** (TOTP with backup codes) and **passkeys**, set up on the account page; admins reset someone's
     two-factor, never their own. Passkeys are bound to the admin's address, which must be the one the team uses.
     Adding one needs the password first, as turning two-factor on does, since a passkey then signs in alone (a stolen
     cookie must not add one): it gives the session five minutes, starting to add a passkey without them is refused,
     and they are used up by the passkey they added.
   - Carried from the first hand-written sign-in and the reverted Go attempt ([0003](0003-the-code-and-the-api.md)):
     every bad sign-in fails the same way and in the same time; the last active admin is never removed, demoted or
     deleted, under row locks, also when two are demoted at once; changing one's own password ends one's other
     sessions and keeps the current one.
   - Every new session is audited as `team.login`; each failed sign-in (a password, a two-factor or backup code) as
     `team.login-failed`, with the address tried and the IP as a keyed hash; two-factor and passkey changes as
     `team.security`.
   - **Signing in again** for one step: the team member, in person (never a token), gives their password and a second
     factor they set up, never the password alone. It makes or changes no session (a backup code is used up; a passkey
     is verified by Better Auth and stopped before a session, and only that member's own passkey counts). Its attempts
     are limited and audited. It guards approving
     a plugin ([0011](0011-trusted-and-untrusted-plugins.md) point 6) or a client's service
     ([0006](0006-programs-and-shade-desk.md) point 2), downloading a backup ([0007](0007-postgres-and-redis.md) point
     10), exporting the instance ([0007](0007-postgres-and-redis.md) point 11) and exporting the audit log
     ([0018](0018-errors-alerts-and-security-testing.md) point 12).
3. **Accounts** sign in on a second Better Auth instance, separate in every way: its own tables, cookie and signing key
   (derived from `APP_SECRET`). It is never served over HTTP: the public role answers SHADE's own account API on a fixed
   list, in the OpenAPI document, with SHADE's errors; no frontend speaks Better Auth's protocol. An account's session never
   verifies as a team member's, also with the cookie renamed, and the other way round.
   - The cookie belongs to the account API address's host; only the operator may set it for that address's own domain (so a
     static host's island route on a subdomain gets it, [0016](0016-frontends-and-the-rendering-core.md)); never a
     domain Better Auth guesses, and never the static host's.
   - Off until an admin switches accounts on (switching on needs email); while off, the endpoints answer 404.
   - Sign-up is open while accounts are on; signing in needs a confirmed address (point 8). Accounts reset a password by
     email and delete their own account (a stale session needs the password). Admins list accounts, correct a name, resend
     the confirmation, sign an account out, send a link to choose a password and delete an account on request; the audit
     entry keeps no name or address.
   - Emails go through the email service in the language of the page the account came from, else the site's default, and
     lead back to that page (`/account` otherwise). A failed send is logged, never shown to the visitor.
   - The account pages are the site's own, built from the website plugin's starters and edited like any page. Their
     interactive parts reach the account only through the account action ([0015](0015-pages-are-typed-data.md)),
     whose fixed steps call the account API and nothing else. An email link's token is read once, taken off the address
     bar and given only to its step, so no binding, state or page holds it; other frameworks get the same.
   - CORS sends cookies for the Site URL's origin only, on the account routes and the plugins' account routes;
     every sign-in route refuses a request from another site, as the confirm route does.
4. **Only reviewed parts of Better Auth**: its core (email and password, sessions, email confirmation, password reset),
   two-factor and passkeys. The team loads `two-factor`, `passkey` (from `@better-auth/passkey`, its
   `authentication.afterVerification` option for signing in again, point 2), `generic-oauth` (for point 10, loaded
   with no provider when none is set) and `shade-sign-in` (SHADE's own, auditing a sign-in once two-factor has
   decided); accounts load none. `shade/test/modules/team/team/server/auth.test.ts` lists both exactly.
   - `oidc-provider`, `mcp` and `device-authorization` are never loaded nor imported (the same test). Should SHADE be
     an identity provider for a client's own apps, it uses Better Auth's OAuth 2.1 provider plugin, after its own
     decision and review; so does any other plugin (organisations, for one, would need
     `requireEmailVerificationOnInvitation: true`, GHSA-fmh4-wcc4-5jm3, which upgrading alone does not fix).
   - The core options the advisory check relied on are held by the same test, so switching one on is a reviewed change:
     no `socialProviders`, `session.cookieCache` or `secondaryStorage` (also now that every instance has Redis); no
     `account.accountLinking` for accounts, and for the team only a provider's account linked by an address SHADE proved
     (point 10: no provider trusted by name, never another address, no provider tokens kept,
     `updateAccountOnSignIn: false`); no `user.changeEmail`; `rateLimit.storage` never the database.
   - Passkeys check the admin's own `origin`, never the request's, without promising user verification
     (`userVerification` not `required`), one `passkey()` per team instance; the team has `disableSignUp`. Accounts have
     `requireEmailVerification`, `/verify-email` off with `beforeEmailVerification` refusing it,
     `autoSignInAfterVerification: false`, `onPasswordReset`, `revokeSessionsOnPasswordReset`, Better Auth's limiter
     off and the reset redirect `GET /reset-password/:token` refused by `hooks.before`.
5. **Better Auth never decides permissions, and only these files import it**; its admin, organisation, API key and
   access-control plugins are not used for permissions:
   - `shade/modules/team/team/server/auth.ts`: `better-auth`, `better-auth/adapters/drizzle`, `better-auth/api`,
     `better-auth/plugins`, `better-auth/plugins/generic-oauth`, `@better-auth/passkey` and `better-auth/crypto` (to
     seal two-factor secrets again when `APP_SECRET` is rotated, [0007](0007-postgres-and-redis.md) point 12);
   - `shade/modules/accounts/accounts/server/auth.ts`: `better-auth`, `better-auth/adapters/drizzle`, `better-auth/api` and
     `better-auth/crypto` (to read a confirmation link's token);
   - `shade/modules/team/team/admin/composables/usePasskeys.ts`: `better-auth/client` and `@better-auth/passkey/client`;
   - `shade/modules/team/team/admin/utils/auth-storage.ts`: `better-auth/client`'s `kBroadcastChannel` only, to replace
     Better Auth's cross-tab channel with one whose `post` writes nothing, so no session data lands in localStorage
     ([0010](0010-permissions.md) point 14: session only, never a token);
   - `shade/test/modules/team/team/server/secrets-rotation.test.ts`: `better-auth/crypto`, writing values as Better Auth
     did before versioned secrets;
   - `shade/test/modules/team/team/admin/utils/auth-storage.test.ts`: `better-auth/client`, driving the real broadcast
     channel to prove the replacement swallows the write.

   The test holds each import by module and name, fails on any other anywhere in SHADE's code, and checks that this
   record names every file and module. Everything else asks those files through an opaque handle per part; no Better
   Auth type reaches another file or a published declaration, and errors that are not its own refusals go to the error
   log ([0018](0018-errors-alerts-and-security-testing.md)). **Its tables stay behind one module per part**, besides
   Better Auth itself (the same test), so replacing Better Auth touches those files and one migration.
6. **Pinned and watched.** `better-auth` and `@better-auth/passkey` are pinned to exactly 1.7.26, the other Better Auth
   packages with them. The test checks every manifest, the lockfile, and that the pin is the version of the latest
   advisory check, so changing it fails until the check is done again. A version younger than the lockfile's week of
   waiting is taken only with Dimitri's approval, for that version only, after checking it was published from Better
   Auth's own release workflow (npm provenance); the exception goes once the week is over.
   - Before each release ([0005](0005-releases-docs-and-the-native-flake.md)) Better Auth's GitHub security advisories
     are checked against the installed versions and the plugins in use, on both lists (the repository's and the GitHub
     Advisory Database's). A script reads both and fails on any that covers a version in the lockfile and the check
     does not name; one that names no package counts as covering `better-auth`. CI runs it weekly and by hand.
   - Reviewing each advisory stays a person's work. Each check is recorded in the team README (*The advisory check*),
     newest last, and in the release notes: the date, the version, each advisory that covers it and why it does or
     does not touch SHADE. One that touches SHADE's parts holds the release until an upgrade or its workaround.
7. **SHADE's own limits stay in front.** SHADE's rate limits on signing in and signing up run before Better Auth sees
   the request, so a bypass in Better Auth's limiter doesn't open sign-in. Better Auth's limiter is off for accounts and
   stays behind SHADE's for the team (in memory, on the passkey endpoints only, never in secondary storage).
   - Counted per address: IPv4 as it is, IPv6 by its /64, an IPv4-mapped IPv6 address as its IPv4 in either spelling,
     so one client never has two budgets. The endpoint is read as a router matches it (repeated slashes as one, any
     case), so another spelling never gets a budget of its own.
   - **Behind a static host** the address is the visitor's, not the host's, or every visitor would share one budget.
     The host's proxy names the visitor in a header, trusted only with the operator's proxy secret (at least 32
     characters, compared in constant time); without it, or with a wrong one, the headers are ignored. The forwarding
     code reads the secret from the host's environment at runtime, sends it to the account API only and drops both headers
     when a visitor sends them; plugins never see it.
   - Each attempt is counted in one atomic step on Redis, so a burst never passes the limit (the flaw of
     GHSA-44jh-23m7-hpcf in Better Auth's database-backed limiter).
   - And per account, however many addresses ask, because a /48 holds 65,536 /64s: 20 sign-ins per 15 minutes. Reset
     links have a budget of their own (3 an hour), apart from sign-up and confirmation emails (3 an hour together), so
     what anyone can request for any address never keeps the owner from choosing a password. For accounts SHADE's limiter
     is the only one, so such a request without an email address is refused before Better Auth sees it.
   - Accepted: anyone can use up one account's budget and keep its owner from signing in for a quarter hour, or from a
     reset link for up to an hour. It only delays: the attacker must keep asking, never gets the link, each refusal is
     audited, and an admin can still send the owner a link to choose a password, which no account budget limits.
   - The counters live in Redis on the counters port ([0007](0007-postgres-and-redis.md) point 3), shared by every
     container; a restart resets them, and the per-account limits and the audit still hold. Sign-in fails closed: while
     Redis does not answer, every limited sign-in step is refused with 503 and recorded in the error log. Nobody signs
     in while Redis is down; that is the price of a limit nobody can switch off by taking Redis down.
8. **An account's address is confirmed by its owner, not by a link.** Sign-up is open, so someone could sign up first with
   another person's address and a password of their own (pre-account hijacking) and, once it was confirmed, download
   everything kept for it (submissions, orders, bookings, also from before the account). A GET of a link proves
   nothing: a mail scanner opens it without the owner. So:
   - confirming takes the link's token **and** the account's password: the token proves the mailbox, the password that
     this is the account its owner made. The token rides in the account page's fragment, which a browser never sends,
     so it stays out of logs and analytics. The route checks the site's origin, is limited (10 per address a minute, 10
     per link a quarter hour), audited, and signs in. A link carries the account it was sent to, checked before the
     password, so a link for an earlier account with the same address is refused as a link that no longer works, not
     as a wrong password; a change-of-address link is refused too;
   - Better Auth's `GET /verify-email` is off, and refuses any request that reaches it anyway; confirming never signs
     in by itself;
   - a password reset proves the mailbox, so it confirms the address and ends every session of the account;
   - every reset email's link is the account page with the token in the fragment, posted with the new password and
     read from the body only; Better Auth's `GET /reset-password/:token`, which would put it in the query string, is
     never served, and the account page takes a `?token=` off the address bar on load;
   - signing up with an address that has an account gets the same answer as a new one and sends the address a link to
     choose a password;
   - an admin never confirms an address by hand, which would confirm whatever password the account has: the Accounts
     screen sends a link to choose a password instead, and an admin's edit takes only the name and refuses the
     confirmed flag.

   The data export asks only for a confirmed address, so only the owner gets one; account roles go only to confirmed
   accounts.
9. **Password hashing has a limit.** The team and accounts share the process's places (2 by default; a hash takes about
   128 MiB) but wait in lines of their own, and a freed place goes to the team's line first, so a flood of account sign-ins
   never keeps a team member out for longer than one hash. Each line holds at most 50 and none waits longer than 10
   seconds; past either the request fails with 503 (in the error log), never as a wrong password. Hashes are SHADE's
   own scrypt format, plugged into Better Auth.
10. **Team sign-in through the client's identity provider** (OpenID Connect; Dimitri, 14 November 2026, widened to three
    providers on 18–19 November 2026). An instance may let its team sign in with the client's own Microsoft Entra ID,
    Google Workspace or Keycloak, through Better Auth's `generic-oauth` plugin on the team's instance only; accounts keep
    their own sign-in (point 3). `@better-auth/sso` is not used: one client per instance means one tenant and a
    provider or two, so SAML, providers per organisation and routing by domain bring nothing.
    - 10.1. **The operator sets it in the environment**: a provider is on when its client id is set (Microsoft with the
      tenant's id, Keycloak with the realm's issuer), at most one of each, any of them together, and the team's email
      domains are required with any; a partial or malformed setting refuses to start. The Team screen shows them to
      admins, read-only: an admin who could change the tenant or the domains could leave a way in that outlives their
      removal (as with the limits, [0004](0004-an-instance.md) point 15).
    - 10.2. **The ID token is always verified** against the keys the provider publishes (signature, issuer, audience,
      expiry and nonce, with PKCE and state, all Better Auth's); while its keys can't be read, its sign-in fails. Only
      `openid email profile` is asked for, and the provider's tokens are not kept. Microsoft is pinned to the client's
      tenant by its issuer and tenant id, and only its ID token's claims are read, never Graph.
    - 10.3. **Nobody is created this way.** The provider's address (its `email` claim, never a display name or UPN) must
      be in an allowed domain, proved by SHADE's rule (Microsoft's tenant; Google's `email_verified` with a hosted
      domain equal to the address's; Keycloak's `email_verified`), and be the current address of an active team member
      who isn't an AI account, on the first link and every sign-in after, so a refused sign-in writes nothing. Later
      sign-ins go by the link; changing the address or making them AI removes it. A member who was invited and has no
      password yet may sign in this way, which accepts the invitation.
    - 10.4. **Refused like a wrong password**: back to the sign-in page with one message, audited as `team.login-failed`
      with the provider; a sign-in is `team.login` with the method. The start and the provider's answer each count
      against the team's sign-in budget (point 7).
    - 10.5. **The provider's two-factor counts.** SHADE asks no code after a provider's sign-in; requiring MFA at the
      provider is the operator's job, and the docs say so. SHADE's two-factor stays for password sign-in.
    - 10.6. **Only SHADE's start route and the provider's answer are reachable.** Better Auth's social sign-in is not
      served, nor signing in with an ID token the browser sends; sign-ins the provider starts are refused, and signing
      out of SHADE does not sign the person out of the provider.
    - 10.7. **When the operator requires it**, team members other than admins sign in through a provider only: their
      password, code and passkey sign-ins are refused (a right password is told to use the provider), they get no reset
      links and need no invitation. Admins keep a password and a second factor, for an outage at the provider and for
      signing in again (point 2).
    - 10.8. **Turning someone off at the provider doesn't end their SHADE sessions** (they last up to 14 days).
      Deactivate them in SHADE as well; the docs say so.

### Accounts
11. **One account per instance, kept by core**: Better Auth's second instance (point 3), reached only through SHADE's
    own sign-in routes on the public role. An account's session never verifies as a team member's. Sign-in, its
    security, and privacy's find, export and erase are core's for every plugin; no plugin keeps accounts of its own.
    Accounts sign in with email and password. How Better Auth is kept within bounds is [0010](0010-permissions.md).
12. **Off until an admin switches them on** on the Accounts screen; switching on needs email, and while off the
    endpoints answer 404. Accounts confirm their address with the link's token and their password before they can sign
    in (point 8 of this record); they reset a password by email, export their data (confirmed address only) and
    delete their own account. Admins list accounts and delete one on request; the audit entry keeps no name or address.
13. **Emails** (confirmation, reset, existing account) go out in the language of the page the account came from, else
    the site's default, through the email service ([0013](0013-capabilities-shade-gives-plugins.md)); a failed send is
    logged, never shown to the account.

### Account routes
14. **The auth kind `'account'`** is served only on the account API, under the plugin's name, which accepts public and
    account routes; the admin's mount answers 404 for it, so an account's session never reaches the admin. Accounts
    must be on and the address confirmed, otherwise 401. The handler gets the account (id, address, roles); an account
    is no actor and holds no permissions: the actor is the plugin's own, with what its `uses` lists
    ([0011](0011-trusted-and-untrusted-plugins.md)). Answers are `no-store`; account GET routes must not change
    anything. Routes are calls or sockets (0014 point 15), a socket checked as a call before the upgrade is accepted.
    A plugin with roles pays one indexed query per account route.
15. **Data that belongs to an account.** The SDK has a column referring to an account (on delete cascade; a team
    member's is its own kind) and `ownedBy(column, account)`, the where-clause for "only this account's rows": by the
    request's account, or by address for a personal data source's find and erase; without either it throws instead of
    matching every row. A plugin table with a foreign key to accounts must be in an erasing personal data source, or
    the plugin does not load; an account's id in a plain column is the plugin's own fault, and the plugins guide says
    so.
    - A person met before or beside an account is a contact (on delete restrict), linked to an account only by a
      confirmed address ([0002](0002-what-belongs-in-core.md) point 24), under the same loader rule; rows an
      organisation owns refer to it under that rule too (points 26 and 27).
    - Not a sandbox: a trusted plugin that queries without `ownedBy` or `inScope`, or writes roles with its own SQL, can
      do what it likes. Core makes the safe path the easy one and checks the route; the consent lists what the manifest
      declares, not everything trusted code could do.
16. **A profile table, keyed to the account** (built 18 November 2026; commerce's delivery address is its first
    account). A plugin may keep one table of what it knows about an account (a delivery address, a member number), one
    row per account, in one of the plugin's own tables, keyed by one unique, required column referring to the account
    and referring to accounts through no other column; the loader refuses
    anything else. Core finds, exports and erases the row with the account, so the plugin lists it in no personal data
    source of its own. It holds the plugin's own fields only, never sign-in data, read and written with `ownedBy`. What
    a plugin keeps about a person without an account refers to their contact ([0002](0002-what-belongs-in-core.md)
    point 24), and what an organisation owns to the organisation (point 26), never a profile.
17. **Rate limits.** What a route may count by is fixed per auth kind: a public route per IP only; an account route per
    IP or account; session and token routes per IP or token. A limit is a whole number of at least 1 in a window of at
    least a second; the loader refuses anything else, and a plugin with a public route without a limit does not load.
    - Account routes get 60 a minute per account unless they declare one, counted after the session is read.
    - Every account route is also limited to 300 a minute per IP before the session is read, so requests without a
      session, or with a new forged cookie each time, cannot make the API read sessions endlessly. Any other limit is
      counted before the session is read too.
    - Public routes of trusted plugins must declare a limit, as untrusted plugins' already must.
    - The counters are in Redis, memberships in Postgres; while Redis is down every limited request gets 503, never let
      through uncounted ([0007](0007-postgres-and-redis.md)).
18. **Cookies and CSRF.**
    - The Site URL's origin ([0016](0016-frontends-and-the-rendering-core.md)) is the only one trusted with an
      account's session: credentialed CORS on the accounts' endpoints and the plugins' account routes, for that origin
      only; other frontends may call public routes, never with the cookie. Plugins' public routes take credentialed
      calls from it too, for the starter components ([0015](0015-pages-are-typed-data.md)), and never read the cookie.
      Preflights are matched against the route the browser asks to call.
    - Any method but GET and HEAD needs the site's `Origin` header (403 otherwise, also without one).
    - `Sec-Fetch-Site: cross-site` is refused on every method (403): the SameSite=Lax cookie rides along on another
      site's link or redirect. Same-site requests and callers that send no such header (servers) pass.
    - Both checks run before the session is read.
    - An idempotent account route keeps its keys per account.
    - Frontends reach the account API on their own domain through path routing (any reverse proxy, host-neutral,
      [0004](0004-an-instance.md)), which keeps the cookie first-party. A frontend on a domain that is neither the
      site's nor a subdomain of it goes through that routing.
19. **The client and the OpenAPI document.** The client's call to an account route sends credentials, throws SHADE's
    API error for a refusal, and refuses a path that could leave the plugin's routes once a browser resolves it (`..`,
    an encoded dot or backslash, `?` or `#`). The public and account routes of enabled trusted plugins loaded at start
    are in the OpenAPI document (untrusted plugins' stay out), a tag per plugin. The document is kept until a plugin
    switches and served once start-up is done (a plugin load that fails stops start-up); in maintenance mode it
    describes core's routes ([0004](0004-an-instance.md) point 14).
20. **Personal content renders on the server**: a frontend shows an account's own data through account routes and
    server islands ([0016](0016-frontends-and-the-rendering-core.md)), never built into a static page. Account sessions
    live on the frontend's server and the account routes, never on the team's side.

### Organisations
21. **An organisation is a group of accounts, kept by core's accounts part.** It has a name and members. It is a
    customer company of the instance's business, not a business of its own (the glossary's word; Dutch *organisatie*).
22. **Never tenancy.** One instance is one business, one database and one admin. Organisations get no admin, no
    settings, no content, no plugins, no domain and no data of their own outside plugins' tables. The team sees every
    organisation. A product that needs separate businesses runs an instance each (0004).
23. **Membership: three places.** A member is `owner`, `manager` or `member`, in that rank.
    1. An **owner** may do everything: invite, remove and change anyone's place, rename the organisation and delete it.
    2. A **manager** invites and removes members, and nothing above that: never an owner or another manager, never a
       change of place to manager or owner, never deleting the organisation.
    3. A **member** belongs.
    4. An organisation always has an owner. The last owner can't leave or be removed; they make someone else owner
       first.
    5. When the last owner's account is deleted or erased, the next in rank becomes owner in the same step: the
       longest-standing manager, else the longest-standing member. Only when no one is left is the organisation deleted
       with what it owns (point 27).
    6. An account may belong to several organisations. Memberships are personal data of the account: found, exported
       and erased with it, as account role memberships are (0010 point 21).
24. **Invites by email.** An invite is a membership waiting for an accepted address: an owner or a manager (or the team)
    names an email and a place (a manager invites members only); core sends the link through notify; it lasts 7 days and
    can be withdrawn. Accepting needs an account with that address, confirmed, or signing up with it. The answer to an
    invite never says whether the address has an account. Invites are rate limited per organisation and per inviter.
25. **One scope kind of core's own: `organisation`**: see [0010](0010-permissions.md) point 9. `inScope` matches it as
    any scope, and default roles and profiles never assume a scope is a plugin's table. The rules of 0010 stay: one
    ability, one scope kind, no nesting, no roles across plugins. Places give no plugin's abilities: they govern
    membership only. A plugin's role per organisation is given there by its owners, or owners and managers, only where
    the plugin says so, to the organisation's members, never to themselves; the team gives it too, to a member.
    `accounts.roles.give` stays the way a role's own members give lower roles.
26. **Data owned by an organisation.** The SDK gets a column referring to an organisation (on delete cascade) and
    `ownedBy`'s twin: the rows of the organisations the account belongs to where its role there gives the ability (by
    address, those of every organisation of that address, for a person's export). It is its own function, not the
    team's `entries` condition of 0010: the two sides stay apart. A row the law keeps (an order) keeps itself: the
    column becomes null when the organisation is deleted, and the row copies what it must still say (the name).
27. **Erasure.** A plugin table with a cascading reference to organisations must be in a personal data source's tables,
    or the plugin does not load, as for accounts (point 15): the source finds the rows for a person and says they are
    the organisation's, or erases them. Deleting an organisation first says what goes (its members, invitations and
    each plugin's rows), then every member leaves (ending their roles there), and its rows go with it on delete cascade.
    Erasing a person erases their memberships and what they own themselves, never what their organisation owns.
28. **The admin.** The Accounts screen gets Organisations: members, invites and what each plugin keeps for an
    organisation, as panels ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 27). The team's actions are
    `accounts.organisations.read` and `accounts.organisations.manage`, with classes as 0010 gives them.
29. **Organisations and contacts.** A contact is a person before or beside an account
    ([0002](0002-what-belongs-in-core.md) point 24); an organisation groups accounts and holds no contacts. An invite
    names an email address; once accepted, it is the account that is a member.
30. **Accounts and the team never cross.** Organisations are to accounts what team groups are to team members, and they
    stay apart: an account can't hold a team action, a team member is no organisation member (0009).
31. **Built with its accounts.** First a fixture following a client portal's flow, then a second, official plugin. It
    stays experimental until that second account adopts it.

## Rejected alternatives
- **Plugins building their own sign-in or role columns**: each is a new place to get access control wrong, unseen by
  core.
- **Per-plugin account tables**: one person would have two sign-ins, and privacy and sign-in security would be built
  again per plugin.
- **Team members for frontend host**: the admin is where SHADE is run, not where a client's system is used.
- **An account's session reaching the admin**: refused by separate instances, cookies and mounts.
- **Roles kept in the session cookie**: taking a role away would not count until the session ended.
- **`scoped: true` with the table named elsewhere**: `scope: '<table>'` says both in one key.
- **Moving a membership over when an update changes its scope**: the old scope may mean nothing in the new table.
- **`inScope` taking a table**: roles per different tables simply may not share an ability.
- **`inScope` counting roles without a scope** (an "every location" role): deny by default; the plugin checks such a
  role itself.
- **An SDK call to list who has a role**: plugins don't read the table; none was needed.
- **Unguessable ids and HMAC links as the way to an account's data**: workarounds; moving commerce and appointments off
  them is those plugins' own work.
- **A route call per message**, **a hosted real-time service** and **WebSockets for everything** (0014 point 15): too
  slow for chat; SHADE runs with no outside services ([0001](0001-what-shade-is.md)); Server-Sent Events are simpler
  for live updates and already work.
- **`@better-auth/sso`**: one tenant per instance; SAML and routing by domain bring nothing (point 10).
- **(b) An official plugin** for organisations: scoping and erasure across plugins would depend on a plugin being on
  (0002 point 1).
- **(c) Not now**: it rules out the B2B products the MVP names, for a part that stays small.
- **Multi-tenancy** (an admin, settings or content per organisation): a second product inside one instance, against
  0004's one business per instance.
- **Nested organisations, departments or custom places**: plugins' own scope tables cover groups within a company.
- **The team choosing a new owner when the last one goes**: the organisation would wait on the team with nobody able to
  manage it (point 23.5).
- **`admin` for the place below owner**: the word is the team's role (0010); `manager` says what the place does.
- **Organisations of contacts**: a company known only by addresses is a CRM, a plugin of its own.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Someone else reaching a fresh instance first and making themselves its owner | The owner's page needs the one-time code from the admin container's log; open only while no team member exists, on the admin's address (point 2) | `shade/test/modules/team/team/server/owner-setup.test.ts`: "refuses a wrong code and an expired one, each audited as a failed sign-in without the code"; `apps/api/test/http/controllers/auth.owner-setup.test.ts`: "answers 404 at the API's address, on the public container role, and refuses another site's form" |
| The owner's page used again once the instance has a team (point 2) | 404 once any team member exists, before the input is read | `owner-setup.test.ts`: "is refused once a team member exists, with a code that is still good, and prints no code then"; `auth.owner-setup.test.ts`: "is open on the admin's address until the owner is made, who is then signed in; afterwards the route is gone" |
| Two submits at once making two owners, or `create-admin` making a second first admin meanwhile (point 2) | A lock, then the check that no team member exists, under it, in one transaction; every way of making a team member takes the same lock | `owner-setup.test.ts`: "makes one owner when two submit at once, each with a good code", "makes create-admin wait while the owner is being made, so it never adds a second first admin unseen" |
| The address check taken for the guard (point 2) | It reads the client's `Host`, so it only keeps the page off other addresses; a spoofed `Host` still needs the code | `auth.owner-setup.test.ts`: "takes a spoofed Host past the address filter, where the code is still the guard" |
| The owner's code guessed, or read where it was never meant to be (point 2) | Sixty random bits, limited per IP like signing in; printed only in the container's own log; kept only as a hash in Redis, for an hour, taken once | `auth.owner-setup.test.ts`: "refuses a wrong code with 401, and is limited per address like signing in", "prints the code once in the startup log, never over OTLP, in an answer or in another log line"; `owner-setup.test.ts`: "keeps the code nowhere but its hash in the cache: not in any table, not as a cache key" |
| Calling an account route without a session, with a forged cookie, or an unconfirmed address | 401 | `apps/api/test/http/controllers/modules.account-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; confirming needs the token and the password (point 8) | `plugins.account-routes.test.ts`: "answers 401 …"; `apps/api/test/flows/account-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| Another site posting with the account's cookie (CSRF) | `Origin` must be the site's on every change, before the session is read | `plugins.account-routes.test.ts`: "refuses a change from another site …"; e2e `e2e/tests/account-routes.spec.ts` |
| Another site linking to an account GET route that changes something | `Sec-Fetch-Site: cross-site` refused on every method | `plugins.account-routes.test.ts`: "refuses a request another site made, whatever its method …" |
| Another site reading an account's answers | Credentialed CORS for the Site URL's origin only | `plugins.account-routes.test.ts`: "sends the session cookie cross-origin …" |
| An account reading or deleting another account's rows | `ownedBy` | `plugins.account-routes.test.ts`: "keeps each account to their own rows, …" |
| An account's session reaching the admin, or a team route on the account mount | Each mount serves only its own auth kinds (404) | `plugins.account-routes.test.ts`: "never answers an account route on the admin mount, …"; e2e `account-routes.spec.ts` |
| Replaying another account's idempotent answer | Keys kept per account | `plugins.account-routes.test.ts`: "keeps idempotency keys apart per account, …" |
| Flooding an account route as an account | 60 a minute per account by default | `plugins.account-routes.test.ts`: "limits account routes per account: …" |
| Flooding an account route without a session, or a new forged cookie each time | 300 a minute per IP before the session is read | `plugins.account-routes.test.ts`: "limits account routes per IP before the session is read, …" |
| Escaping a public route's limit with a new token each time, or a limit of 0, `Infinity` or 1 ms | Public routes per IP only; limits at least 1 per second | `shade/test/kernel/modules/loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping accounts' data privacy tools can't find or erase | An account column must be covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to accounts …" |
| A package gaining account identity or data without the admin knowing | On the consent; installing needs consent to what is new | `shade/test/modules/packages/packages/server/packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `e2e/tests/modules-packages.spec.ts` |
| A package whose list hides what its code does | The signature covers the list; a manifest that does more is left out | `shade/module-sdk/test/tools/package.test.ts`: "writes what the plugin can do …"; `apps/api/test/installed/module-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, …" |
| A package listing a kind this SHADE can't show | Strict schema | `packages.test.ts`: "installs only what a trusted key signed …" |
| An untrusted plugin asking for account identity | Only public and session routes | `loader.test.ts`: "refuses account routes in an uploaded plugin: …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `%5c`) | The client refuses such paths; the route matcher refuses `..` | `packages/client/test/account.test.ts` |
| Making the OpenAPI document rebuild on every request | Kept until a plugin switches; in maintenance mode core's routes only | `apps/api/test/http/openapi.test.ts`: "is built once and kept until a plugin is switched, or other plugins are loaded"; `apps/api/test/http/middleware/maintenance.test.ts`: "always serves the health checks, security.txt and the OpenAPI document, …" |
| An account calling a host route without the role | 403 before the handler; 401 first without a session | `apps/api/test/http/controllers/modules.account-roles.test.ts`: "answers 403 before the handler to an account without the role, and lets a member in"; e2e `e2e/tests/account-roles.spec.ts`; appointments `e2e/site/host.spec.ts`: "without signing in, or without a role, …" |
| Host of location A reading location B | `inScope` with the memberships' scopes | `plugins.account-roles.test.ts`: "keeps a helper of one place to that place's rows (inScope) …"; `shade/test/modules/accounts/accounts/server/roles.test.ts`: "narrows rows to the scopes …"; appointments `test/server/service.test.ts`: "shows host the appointments of their own location only, …", `host.spec.ts`: "a host member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving host elsewhere, or another plugin's role | The role-giving checks; `accounts.roles.give` kept below by the loader | `plugins.account-roles.test.ts`: "lets a keeper give the helper role in their own place only, never their own level, another plugin's role or to themselves"; `roles.test.ts`: "lets a keeper give and take …"; `shade/test/modules/accounts/accounts/server/manifest.test.ts`: "refuses canGive of a role at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the host role in their own location only, …" |
| A plugin without `accounts.roles.give` giving roles, or another way | The SDK's only write path; the table is outside the SDK | `plugins.account-roles.test.ts`: "refuses a plugin without accounts.roles.give giving roles, its own or another plugin's"; `roles.test.ts`: "refuses giving roles through the SDK for a plugin without canGive, …" |
| A plugin giving roles in a schedule, on a public or session route, or with a `by` from the body | Only as the request's own account | `roles.test.ts`: "gives roles only as the account of the request: never …"; `plugins.account-roles.test.ts`: "gives roles only as the account who called the route: …" |
| Another plugin's hook giving roles as the request's account | The request's account answers only for the route's plugin | `roles.test.ts`: "never lets another plugin's hook, run inside a plugin's account request, give roles as that request's account" |
| Shipped code making an account route's context with the SDK's testing entry | The build refuses the import; the API's module hooks refuse loading it | `shade/module-sdk/test/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK's testing entry; …"; `apps/api/test/installed/package-imports.test.ts`: "never loads the SDK's testing entries for a package, however it names them …" |
| A manager giving host while an admin takes their manager role | The giver's memberships read `FOR SHARE` | `roles.test.ts`: "makes a giver's role taken away while they give count: …" |
| An update changing a scope so members count everywhere or in the wrong rows | A membership counts only while it fits the role as declared now | `roles.test.ts`: "counts a membership only while it fits its role's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `manifest.test.ts`: "refuses roles per different tables that include each other or give one ability, …" |
| A route with an unreadable ability letting every account in | 403; the loader refuses it first | `plugins.account-roles.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's roles | Only its own, or shared roles of a required plugin | `roles.test.ts`: "shows each plugin its own roles and the shared roles of the plugins it requires, never any other"; `plugins.account-roles.test.ts`: "shows a plugin another plugin's roles only when …"; `manifest.test.ts`: "refuses a route needing an ability no role gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships read on every request | `plugins.account-roles.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `account-roles.spec.ts` |
| An update quietly adding a powerful role or ability | A line each on the consent; a new line asks again | `packages.test.ts`: "asks again when an update adds an account role, an ability of one, or widens what a role can …"; `manifest.test.ts`: "lists the roles on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists | Short names, own entries, unknown keys refused, limits | `manifest.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown role, of itself, and includes in a cycle" |
| Giving a role that gives roles without the admins knowing | Audited; an alert | `roles.test.ts`: "raises a security alert when a role that can give others is …"; `shade/test/modules/errors/errors/server/alerts.test.ts`: "raises the account-roles rule …" |
| A team member with the `editor` role, a custom role or a plugin giving roles in the admin | `accounts.roles` is the admin's alone | `roles.test.ts`: "lets admins only give and take roles: a permission no custom role and no plugin can hold" |
| Squatting an address to inherit a role given to it | Roles go to confirmed accounts | `roles.test.ts`: "gives a scoped role only for a row of its scope table, …, to a confirmed account, once" |
| An account's roles kept after they asked to be forgotten | Registered personal data | `roles.test.ts`: "is personal data: found, exported to the account, erased, and gone with the account" |
| An untrusted plugin asking for account roles | Not one of its parts | `manifest.test.ts`: "is no part of an uploaded plugin, …" |
| An ability passing for a team action, or a team action for an ability | Abilities are checked only on account routes, sockets and by `inScope`; `can()` knows only registered actions; a route needing an ability no role gives is refused at load | `roles.test.ts`: "keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0009)"; the access table (`apps/api/test/sweep/access.test.ts` to `access-4.test.ts`, from `access-sweep.ts`: "answers every route as the table says, for every actor") |
| A default role letting every account give roles, or widening a scoped role to everywhere | A default role has no scope, gives no roles, includes no scoped or giving role, and no role gives it | `manifest.test.ts`: "refuses a default role with a scope, giving roles, including a scoped or giving role, or given by another role" |
| An unconfirmed account holding a default role | Read from the account on every request | `roles.test.ts`: "gives a default role to every confirmed account without a membership, never to an unconfirmed one, and nobody gives it (decision 0010 point 20)" |
| A profile row outliving its account or its person's erasure, or a profile table holding other accounts' data | Erased and exported by core with the account; one unique, required column referring to accounts | `roles.test.ts`: "finds, exports and erases a plugin's profile row with the account, …"; `manifest.test.ts`: "refuses a profile that is no table of the plugin's, …" |
| A burst of requests passing an account route's limit after Redis restarts | Per-account and per-IP limits stay; while Redis is down every limited request gets 503 ([0007](0007-postgres-and-redis.md)) | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)" |
| Another site opening a socket with a visitor's cookie (0014 point 15.2) | Origin checked before upgrading; `Sec-Fetch-Site`; SameSite | `apps/api/test/http/sockets.test.ts`: "refuses an upgrade like a call, as ordinary HTTP, before anything opens (point 12)" |
| A visitor flooding a container through sockets (0014 point 15.3) | 64 KB per message, 20 a second, 10 connections per address, 50 waiting, a schema per message type | `sockets.test.ts`: "closes on a message that is not valid: …", "limits what one connection and one address may do (point 13)", "keeps ten connections per address, whatever the socket says" |
| A socket message reaching people it shouldn't (0014 point 15.4) | Topics are the plugin's; the handler runs with the visitor's abilities as they are now | `sockets.test.ts`: "passes a visitor's message to the plugin as the visitor, and sends to every connection of the topic only (points 13 and 14)" |
| An untrusted plugin passing data to visitors through a socket (0014 point 15.1) | Sockets refused at load and install for an untrusted plugin | `shade/test/modules/realtime/realtime/server/sockets.test.ts`: "refuses an untrusted plugin that has sockets"; a sandbox package's strict manifest schema has no `sockets` key |
| A socket outliving a sign-out or a lost ability (0014 point 15.5) | Checked every 15 seconds; closed on sign-out, on losing the ability, after 30 minutes, when the plugin or realtime is switched off | `sockets.test.ts`: "closes when the visitor signs out or loses the ability (point 15)", "closes after the connection's time is up, …", "closes when the plugin or the live feature is switched off (point 15), …" |
| A member of one organisation reading another's data | The organisation twin of `ownedBy` and role scopes filter by the account's memberships; without an account they throw | `shade/test/modules/accounts/accounts/server/organisation-roles.test.ts` (a forged scope matches nothing) |
| An invite taking over an account or revealing who has one | Accepting needs a confirmed address; the same answer either way; invites expire and are rate limited | `shade/test/modules/accounts/accounts/server/organisations.test.ts` (links with and without a confirmed account, limits) |
| An owner widening their own rights | Owners give only roles a plugin lets them give, in their own organisation, never above their own | `organisation-roles.test.ts` (never their own, a manager not the owners' roles) |
| A manager removing an owner or another manager, or making themselves owner | A manager acts on members only (point 23.2) | `organisations.test.ts` (each place's rights) |
| An organisation left without an owner while it has members | The next in rank becomes owner in the same transaction; with no one left it is deleted (point 23.5) | `organisations.test.ts` (the next in rank, deleted with its last member) |
| An organisation's data outliving its deletion | Tables referring to organisations must be in an erasing source or the plugin does not load | `organisation-roles.test.ts` (refused without a source; deleted with it) |
| Erasing one person removing their company's records | A person's erasure reaches their memberships and own rows only | `organisation-roles.test.ts` (the documents stay, kept for the organisation) |
| An organisation drifting into a tenant | Point 22: no admin, settings, content or plugins per organisation, checked in each review | To be built |

## Revisit when
- A client needs SSO for its host, or separate organisations with their own data in one install: that is a second
  instance, or a new record.
- A system needs more than one scope dimension, or roles across plugins that `shares` doesn't cover; or owner, manager
  and member are not enough for a second account (plugins' roles scoped to the organisation come first).
- Membership queries show up in response times or the error log.
- One container's connections are not enough for a client: then a container role for sockets and a cap on connections
  per container, not just per address (0014 point 15).
- A frontend framework can't hold a WebSocket where it renders islands (0014 point 15.6), or a plugin needs a required
  plugin's abilities on a socket, or a renewed session cookie passed on in the upgrade's answer (0014 point 15).
