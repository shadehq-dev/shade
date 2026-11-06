# Email

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Email](https://docs.shadehq.dev/guide/services/email) in the docs is made of in the code, and its tests.

## Code

- `shade/features/email/shared/email.ts`: schemas `EmailSettings`, `UpdateEmailSettingsInput`, `EmailMessage` (with
  `attachments`: at most 5 and 10 MB together, PDF, calendar, CSV, PNG or JPEG, each in base64), `EmailAttachment`,
  `SendTestEmailInput`, `EmailLogEntry`, `EmailLogQuery`; `attachmentContent(bytes)`; type `EmailSettingsView`.
- `shade/features/email/server/email.ts`: `getEmailSettings`, `updateEmailSettings`, `sendEmail`, `sendTestEmail`,
  `listEmailLog` (`private.read`), and `isEmailConfigured(db)` (used by visitors and the plugin catalog).
  `sendEmail(ctx, message, { source, retry, link })`: core names its label in `source`; with a plugin's context the
  label is the plugin's name, and a `source` is refused (FORBIDDEN). `{ link: true }` for a message with a sign-in or
  reset link: never stored for a retry
  (`email.test.ts`: "never keeps an email with a sign-in or reset link"). A subject is kept to one line of at most
  200 characters by the message's schema (`EmailSubject`), so callers pass it as they build it.
  `sendEmailInLanguages(ctx, recipients, language => message)` sends one email per language (`languageGroups`): the
  business's side of a form, an order or a booking.
- `shade/features/email/server/drivers/`: `types.ts` (`EmailDriver.send(message)`), `smtp.ts` (nodemailer),
  `brevo.ts` (fetch).
- `shade/features/email/server/email.sql.ts`: table `email_log` (id, to, subject, source, status, error,
  created_at; index on created_at).
- `shade/features/capabilities/server/`: table `capability_settings` (one row per capability: settings, sealed
  secrets, updated_by) and `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`, shared with
  payments.
- API (`apps/api/src/http/controllers/email.ts`, mounted at `/api/email`):
  - `GET /api/email/settings`, `PUT /api/email/settings`
  - `POST /api/email/test`
  - `GET /api/email/log?page=&perPage=`
- Audit: `settings.update` on target `service`/`email` when settings are saved.
- `ServiceContext.mail` (`shade/kernel/context.ts`) replaces the configured driver; only the tests set it today.

**Sending from a plugin.** Declare the capability in `plugin.ts` (`capabilities: { email: {} }`, decision 0008), so
the plugin cannot be switched on before email is set up (`sendEmail` refuses a plugin's context without it), then
call it with the context SHADE gave the plugin's code; the Email screen shows the plugin's name as the source:

```ts
await sendEmail(ctx, { to: ['info@example.org'], subject: 'New message', text: 'Plain text', replyTo: visitorEmail })
```

Wrap it in `try/catch` when the visitor's action must succeed regardless (as every current caller does). See
[Writing a plugin](https://docs.shadehq.dev/developers/plugins/background-and-services#services).

## Tests

- `shade/features/email/server/email.test.ts`:
  - Brevo driver (no database): the request URL, `api-key` header and JSON body, and the readable error on a
    refusal ("Brevo answered 401: Key not found").
  - Postgres integration: settings stored with the secret sealed (not in the row in the clear); configured state for
    SMTP and Brevo (Brevo needs its key); editors refused (FORBIDDEN); an invalid sender refused (VALIDATION);
    `sendEmail` refused before setup (CONFLICT); mail sent with the configured sender and reply-to; a failed test
    email returns "Sending failed: …"; the log lists both attempts newest first, without the body; attachments sent,
    kept while a message waits to be tried again, and odd ones refused.
- `e2e/tests/email.spec.ts` (Playwright): fills the SMTP settings and saves, the badge turns to **Ready**, the
  password field is empty again; a test to a non-existent server shows the failure toast and a **Failed** row in
  the log.
- Callers have their own tests (visitors, forms, the plugins).
- `email.test.ts` also: refusals logged and the log filtered by status, with the next try; switching email off
  refused while user accounts need it; a secret that cannot be opened; the test email in Dutch.
- `e2e/tests/email.spec.ts` also: the error as text, the named source, and the status filter.
