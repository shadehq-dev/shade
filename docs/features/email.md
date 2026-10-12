# Email

Email is how the site sends mail: form notifications, messages to visitors (account confirmation, password reset),
appointment confirmations and order mails. It is a foundation service (decision
[0012](../decisions/0012-foundation-services.md)): one shared service in the core that features and plugins use,
instead of each solving email on its own. An admin chooses how mail goes out (an SMTP server or the Brevo mail
API, decision [0020](../decisions/0020-email-icons-search.md)) and enters the settings on the Email screen. Every
attempt is logged, without the message text.

## What users can do

Admins:

- Choose the driver under **Send with**: **SMTP server** or **Brevo**.
- Set the sender shown to recipients: **Sender name** and **Sender address**.
- For SMTP: enter the **Server**, **Port**, **TLS from the start**, **Username** and **Password**.
- For Brevo: enter the **API key**.
- Replace or keep a stored secret (password, API key). Stored secrets are never shown again.
- See at a glance whether email is **Ready** or **Not set up**.
- Send a test email to any address (**Send test**) to check the settings.
- Read the **Sent email** log: when, subject, recipients, what sent it, and whether it was sent or failed.

Everyone else does not use this screen, but depends on it: visitors receive account, appointment and order mails,
and the site's people receive notifications (see [Who sends email](#who-sends-email)).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the settings and the log | `settings.read` | admin |
| Save the settings | `settings.update` | admin |
| Send a test email | `settings.update` | admin |
| Send email from a feature or plugin (`sendEmail`) | none of its own: the calling service checks its own permission | — |

Editors and `ai` users have neither `settings.read` nor `settings.update` (`shade/platform/permissions.ts`), so they
cannot open the screen or call its API. The sidebar entry **Email** is shown only with `settings.update`.

## In the admin

Sidebar entry **Email** (icon `i-lucide-mail`), route `/email`. The screen (`shade/features/email/admin/pages/email.vue`)
has, top to bottom:

- **Header**: a badge **Ready** (green) or **Not set up** (orange), and **Save**.
- An intro line on what the site sends email for.
- **Sender** card: **Send with** (SMTP server / Brevo), **Sender name**, **Sender address** (both required).
- **SMTP server** card (when SMTP is chosen): **Server** (host name, e.g. `smtp.example.org`), **Port** (default
  587), **TLS from the start** (on for port 465; off means STARTTLS, port 587), **Username**, **Password**. The help
  text says connections are always encrypted.
- **Brevo** card (when Brevo is chosen): **API key**, with a hint to create it in Brevo under "SMTP & API".
- **Test email** card: an address field (**Send a test to**) and **Send test**. The button is disabled until the
  settings are complete and saved and an address is typed. The result shows as a toast: "Test email sent to …" or
  "The test email could not be sent" with the reason (for example the SMTP server's error).
- **Sent email** log: columns **When**, **Subject**, **To**, **From** (the source, see below) and **Status**
  (**Sent** / **Failed**). The error text of a failed mail appears as the badge's tooltip. The screen shows the 20
  newest entries.

Secrets: the password and API key fields are always empty. When one is stored, the field shows dots and the help
text "Saved. Type a new value to replace it." Leaving the field empty keeps the stored value. Users without
`settings.update` would see the form read-only (fields disabled, no Save, no test card).

The screen is in English and Dutch, like the rest of the admin.

## Who sends email

Every caller passes a `source`, shown in the log's **From** column. Verified in code:

| Source | Sent by | To | When | Language |
| --- | --- | --- | --- | --- |
| `test` | Email screen | the typed address | **Send test** | English |
| `password-reset`, `invitation` | [Signing in](sign-in.md), [Users](users.md) (`shade/features/users/server/password-links.ts`) | the editor | *Forgot your password*; *Send invitation* | the editor's admin language, else the site's default |
| `visitor-accounts` | [Visitor accounts](visitors.md) (`sendVisitorMail`) | the visitor | sign-up confirmation, password reset | site's default language: Dutch if it starts with `nl`, otherwise English |
| `forms` | [Forms](forms.md) (`submitForm`) | the form's notification addresses | a visitor submits a form | each recipient's language: an editor's admin language, else the site's default (Dutch or English); reply-to is the first filled-in email field |
| `appointments` | Appointments plugin | the visitor; and the business's recipients | booked; canceled (visitor only) | visitor: their booking language, else the site default (Dutch or English); business: each recipient's language (as for forms) |
| `commerce` | Commerce plugin | the customer; and the shop's notification addresses | an order is paid | customer: order language, else site default (Dutch or English); shop: each recipient's language (as for forms) |

**Language of emails to the business.** Form, appointment and order notifications go out once per
language: an address that belongs to an editor who chose an admin language gets that language (`users.locale`,
saved when they switch, or when they first open the admin); any other address gets the site's default language
(`languageGroups` in `shade/features/email/server/email.ts`).

Callers that have no recipients skip the mail (forms, the business side of appointments and orders).

## On the website

Nothing directly. Visitors only see the effect: mails arrive, and visitor accounts can only be switched on once
email is set up. A failed mail never fails what the visitor did: every caller stores the submission, booking or
order first and only logs a mail failure to the server console (see below).

## Rules and limits

**When email counts as set up.** Settings must be saved and complete for the chosen driver: for SMTP a server
name; for Brevo a stored API key. An SMTP password is not required (servers without login are allowed).

**When it is not set up:**

- `sendEmail` refuses with CONFLICT ("Email is not set up"); nothing is logged.
- Visitor accounts cannot be switched on ("Set up email first: visitors confirm their address by email"); the
  switch on the Visitors screen is disabled with an explanation.
- Plugins that declare `services: ['email']` (appointments, commerce) show "Needs setup" with
  "Set up first:" on the Plugins page and cannot be switched on.

**Settings validation** (`shade/features/email/shared/email.ts`):

- Sender name 1–100 characters; sender address a valid email, max 254.
- SMTP server: a host name (letters, digits, dots, hyphens), max 253, or empty. Port 1–65535.
- Secrets max 500 characters; they are trimmed before storing.

**Messages** (`EmailMessage`):

- Plain text only. There are no templates and no HTML: no user input can end up as HTML in a mail. Texts are
  written in code by each caller.
- 1–50 recipients, each a valid address. Subject 1–200 characters. Body up to 100,000 characters. Optional
  reply-to.
- Callers strip line breaks from values that go into headers (subject, reply-to, names).

**Encryption.** SMTP is always encrypted: TLS from the start, or STARTTLS is required (never plain text). Brevo is
called over HTTPS (`https://api.brevo.com/v3/smtp/email`).

**Timeouts, failures and retries.** SMTP: 10 s to connect, 10 s for the greeting, 20 s socket timeout. Brevo: 15 s.
A failed delivery is not lost (known issue 3.8): it is logged as **Retrying** with the error (cut to 500
characters) and the message, and the `email.retry` job (every minute, on the admin role, at most 20 per run) tries
again after 1 and 5 minutes, half an hour, and 2 and 12 hours. A success marks it **Sent**; after the sixth attempt
it is **Failed**. Either way the message (which holds personal data) is cleared once it stops waiting. The caller
isn't told and carries on. The test email is never retried: it fails at once with "Sending failed: …", so a wrong
setting shows straight away. Columns: `message`, `attempts`, `next_attempt_at` (migration `0023_email_retries.sql`).

**Secrets.** The SMTP password and Brevo key are sealed with the vault (derived from `APP_SECRET`) in the shared
`service_settings` table, like plugin secrets (decision [0011](../decisions/0011-switchable-plugins.md)). They are never
returned to the browser; the API only says whether one is stored. The audit entry for a save names which secrets
changed, never their values. If `APP_SECRET` changes, stored secrets can no longer be opened and must be entered
again.

**Personal data in the log.** The log keeps recipients, subject, source, status and error, but never the body,
since bodies hold personal data (messages, names, order lines). Subjects can still contain personal data, for
example the visitor's name ("New message from Ann via …") or an order number.

**Rate and size limits.** The email service has none of its own beyond the message limits above. Rate limits on
public forms, if any, belong to those features.

**Retention.** Log entries older than 90 days are deleted automatically (at least 7; admins can change it). See [Data retention](retention.md).
- **The log screen** pages by 20 and filters by status (*Sent*, *Retrying*, *Failed*). Each row shows what went
  wrong as text under the status, a waiting mail its next try, and the source by name (*Form*, *Shop*,
  *Invitation*, *Test email*…; a plugin's own source shows as it is called).
- **Refusals are logged too.** A mail refused before sending, because email is not set up or the message is invalid,
  gets a *Failed* entry with the reason before the error is thrown.
- **Subjects** are at most 200 characters; every caller caps them (the shop's order mails too).
- **Ready means it can send.** The stored secret the driver needs is opened to check it: after a change of the
  server's `APP_SECRET` the screen says *Enter the secret again* instead of *Ready*. (`isEmailConfigured`, used by
  plugins and services without the vault, only checks that a secret is stored.)
- **Email cannot be switched off while it is needed** (decision 6): a change that leaves email unusable while visitor
  accounts or a plugin that sends email is on is refused, naming them ("Email is still needed by visitor accounts:
  switch them off first").
- **Retries** run with the other core jobs on the API's admin role; a `public`-only process queues mails but does not
  retry them (the documented deployment always runs the admin role).
- **The test email** is written in the admin language of whoever sends it.
- Another mail API is another driver, written when a client needs one (decision
  [0020](../decisions/0020-email-icons-search.md)).

## For developers

- `shade/features/email/shared/email.ts`: schemas `EmailSettings`, `UpdateEmailSettingsInput`, `EmailMessage`,
  `SendTestEmailInput`, `EmailLogEntry`, `EmailLogQuery`; type `EmailSettingsView`.
- `shade/features/email/server/email.ts`: `getEmailSettings`, `updateEmailSettings`, `sendEmail`, `sendTestEmail`,
  `listEmailLog`, and `isEmailConfigured(db)` (used by visitors and the plugin catalog).
- `shade/features/email/server/drivers/`: `types.ts` (`EmailDriver.send(message)`), `smtp.ts` (nodemailer),
  `brevo.ts` (fetch).
- `shade/features/email/server/email.sql.ts`: table `email_log` (id, to, subject, source, status, error,
  created_at; index on created_at). Migration `shade/platform/db/migrations/0010_email.sql`.
- `shade/features/services/server/`: table `service_settings` (one row per service: settings, sealed secrets,
  updated_by) and `readServiceSettings`, `readServiceSecrets`, `writeServiceSettings`, shared with payments.
- API (`apps/admin/server/app/routes/admin/email.ts`, mounted at `/api/email`):
  - `GET /api/email/settings`, `PUT /api/email/settings`
  - `POST /api/email/test`
  - `GET /api/email/log?page=&perPage=`
- Audit: `settings.update` on target `service`/`email` when settings are saved.
- `ServiceContext.mail` (`shade/platform/context.ts`) replaces the configured driver; only the tests set it today.

**Sending from a plugin.** Declare the service in `plugin.ts` (`services: ['email']`), so the plugin cannot be
switched on before email is set up, then call:

```ts
await sendEmail(ctx, { to: ['info@example.org'], subject: 'New message', text: 'Plain text', replyTo: visitorEmail }, '<plugin-name>')
```

Wrap it in `try/catch` when the visitor's action must succeed regardless (as every current caller does). See
[../plugins.md](../plugins.md#services).

## Tests

- `shade/features/email/server/email.test.ts`:
  - Brevo driver (no database): the request URL, `api-key` header and JSON body, and the readable error on a
    refusal ("Brevo answered 401: Key not found").
  - Postgres integration: settings stored with the secret sealed (not in the row in the clear); configured state for
    SMTP and Brevo (Brevo needs its key); editors refused (FORBIDDEN); an invalid sender refused (VALIDATION);
    `sendEmail` refused before setup (CONFLICT); mail sent with the configured sender and reply-to; a failed test
    email returns "Sending failed: …"; the log lists both attempts newest first, without the body.
- `e2e/tests/email.spec.ts` (Playwright): fills the SMTP settings and saves, the badge turns to **Ready**, the
  password field is empty again; a test to a non-existent server shows the failure toast and a **Failed** row in
  the log.
- Callers have their own tests (visitors, forms, the plugins).
- `email.test.ts` also: refusals logged and the log filtered by status, with the next try; switching email off
  refused while visitor accounts need it; a secret that cannot be opened; the test email in Dutch.
- `e2e/tests/email.spec.ts` also: the error as text, the named source, and the status filter.

## Open points

None known.
