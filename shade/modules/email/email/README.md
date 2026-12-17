# Email

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Email](https://docs.shadehq.dev/guide/services/email) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the email module’s action `email.send`,
  held by admins and the system (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- `shade/modules/email/email/shared/email.ts`: schemas `EmailSettings`, `UpdateEmailSettingsInput`, `EmailMessage` (with
  `attachments`: at most 5 and 10 MB together, PDF, calendar, CSV, PNG or JPEG, each in base64), `EmailAttachment`,
  `SendTestEmailInput`, `EmailLogEntry`, `EmailLogQuery`; `attachmentContent(bytes)`; type `EmailSettingsView`.
- A retry settles its log entry through `shade/kernel/deliveries.ts` (`settleDelivery(db, table, key, set, { status?, attempts? })`: a try settles its delivery only while the row is still in the claim it made, `sending` and its `attempts`; true or false) while it is still `retrying`, so a try that finishes late changes nothing.
- `shade/modules/email/email/server/email.ts`: `getEmailSettings`, `updateEmailSettings`, `sendEmail`, `sendTestEmail`,
  `listEmailLog` (`private.read`), and `isEmailConfigured(db)` (used by visitors and the module catalog).
  `sendEmail(ctx, message, { source, retry, link })`: core names its label in `source`; with a module's context the
  label is the module's name, and a `source` or `link` is refused (FORBIDDEN). `{ link: true }` for core's own
  message with a sign-in or reset link: never stored for a retry
  (`email.test.ts`: "never keeps an email with a sign-in or reset link"). A subject is kept to one line of at most
  200 characters by the message's schema (`EmailSubject`), so callers pass it as they build it.
  `sendEmailInLanguages(ctx, recipients, language => message)` sends one email per language (`languageGroups`, a tag
  each): the business's side of a form, an order or a booking.
- `shade/modules/email/email/server/drivers/`: `types.ts` (`EmailDriver.send(message)`), `smtp.ts` (nodemailer, always
  encrypted: TLS, or STARTTLS required; the Email screen preselects SMTP), `brevo.ts` (fetch). Both send through the circuit breaker of decision 0018 point 13 (`shade/kernel/breaker.ts`, `throughBreaker`), owner `email`: Brevo's host, or the SMTP
  server's `host:port` (`judgeSmtp`: no connection, a time-out or a 421 is a failure; a refused recipient or a wrong
  password is the server up; a host the rules refused is neither). Before each SMTP send the host is resolved once and
  checked with `checkedAddress` (`shade/kernel/outbound.ts`, security review S7): an address inside the server's own
  network is refused unless `ctx.internalSmtp` (`SHADE_SMTP_ALLOW_INTERNAL`, read in apps/api's config), and the
  connection goes to the checked address with the host's name for TLS. While it is open a first send fails at once and is queued as before; the queue's job
  (`email.send`) throws the open failure without counting the try on its log entry, and the consumer waits.
- `shade/modules/email/email/server/email.sql.ts`: table `email_log` (id, to, subject, source, status, error,
  created_at; index on created_at).
- `shade/kernel/providers/`: table `provider_settings` (one row per provider: settings, sealed
  secrets, updated_by) and `readProviderSettings`, `readProviderSecrets`, `writeProviderSettings`, shared with
  payments.
- API (`apps/api/src/http/controllers/email.ts`, mounted at `/api/email`):
  - `GET /api/email/settings`, `PUT /api/email/settings`
  - `POST /api/email/test`
  - `GET /api/email/log?page=&perPage=`
- Audit: `settings.update` on target `service`/`email` when settings are saved.
- Console: `apps/api/src/console/settings.ts`, `settings email smtp --host … --port … --from-name … --from-address …
  [--password-stdin]`, saves the SMTP settings through `updateEmailSettings` as the console, the password from stdin
  only and sealed with the API's vault (APP_SECRET). Tested in `apps/api/test/console/settings.test.ts`.
- `ServiceContext.mail` (`shade/kernel/context.ts`) replaces the configured driver; only the tests set it today.
- The wording of core's emails (decision 0013 point 23):
  - `shade/modules/email/email/shared/templates.ts`: `EMAIL_TEMPLATES` (each email's group and placeholders, with the
    required ones: every link, and what a security notice is about, `{newEmail}`, `{who}`, `{plugin}`), `EmailTemplateId`,
    `placeholdersIn`, `fillEmailText` / `fillEmail` (plain text, once; a line holding only an empty placeholder goes),
    `oneLineSubject`, `sampleValues`, `emailTextIssues` (a required placeholder missing from the body, or an unknown
    one), `UpdateEmailTemplateInput`, `ResetEmailTemplateInput`, `SendEmailTemplateTestInput`, `EmailTemplateView`
    (`order`: the languages it is kept in; `languages`, `placeholders[].sample` and a module's `title` and
    `description` by language tag).
  - The defaults are texts in core's locale files (batch ES2), `shade/locales/<language>.json` (`en.json`, `nl.json`;
    read by `coreCatalogue()` in `kernel/messages.ts`): `emails.<id>.subject`, `emails.<id>.body` (lines joined with
    `\n`) and `emails.<id>.samples.<placeholder>`, and the settings' test email (`testEmail.subject`,
    `testEmail.body`). A third language is one more file, no code. An email is kept in the site's languages (the
    default first, then the others in order) and then those its files add, each once; a language without a file gets
    the site default's text, else English's, as its default (`messagesFrom`). Editing, resetting and testing refuse
    (NOT_FOUND) a language the email is not kept in.
  - `shade/modules/email/email/server/templates.ts`: `composeEmail(db, id, language, values)` (in the one of the email's
    languages that fits `language` (`fittingLanguage`), else the site's default; the edited version, else the
    default; one that no longer fits its placeholders is passed over and logged), which every core sender calls:
    `team/server/password-links.ts`, `accounts/server/accounts.ts` (`sendAccountMail`),
    `errors/server/alerts.ts`, `backups/server/download.ts`, `instance-export/server/export.ts`,
    `team/server/audit-export.ts` and `packages/server/turn-off.ts`; `listEmailTemplates`, `updateEmailTemplate`,
    `resetEmailTemplate` (`settings.update`, `assertUnchangedSince`, audit `email.templates.update`, target
    `email-template`) and `sendEmailTemplateTest` (the text being edited with sample values, to the actor's own address
    only: `EditorLanguages.addressOf`, registered by the team in `team/server/kept-data.ts`); `exportedEmailTemplates(db)`
    for the instance export's `settings.json` (`emailTemplates`, `instance-export/server/layout.ts`).
  - `server/email.ts`: `sendSettingsTest(ctx, to, message)` (`settings.update`), shared by the test email and the test
    of a wording.
  - `server/email.sql.ts`: table `email_templates` (`template`, `language`, `subject`, `body`, `updated_at`; key on
    template and language; migration `0055_email_templates`). A text equal to the default stores nothing.
  - Core's emails: team `team.invite`, `team.password-reset`, `team.email-change` (to the new address) and
    `team.email-change-notice` (to the old one); users `users.confirm`, `users.account-exists` and
    `users.password-reset`; alerts `alerts.security` (every alert rule; the alert's title and lines stay SHADE's),
    `alerts.backup-downloaded`, `alerts.instance-exported`, `alerts.audit-exported` and `alerts.package-switched-off`.
    The audit entry `email.templates.update` has `meta.change` `edit` or `reset` and `meta.language`; the screen is
    Settings › Email › Messages (`/email/messages`).
  - API: `GET /api/email/templates`, `POST /api/email/templates/:id/test`, and with the session only
    `PUT /api/email/templates/:id/:language` and `DELETE /api/email/templates/:id/:language?baseUpdatedAt=`.
  - Admin: `admin/components/EmailTabs.vue` (Settings and Messages), `admin/pages/email/messages/index.vue` (the list,
    grouped) and `admin/pages/email/messages/[id].vue` (a tab per language of the email, named by `Intl.DisplayNames` in
    the admin's language (`useLanguages().nameOf`), editing one at a time, the placeholders inserted at the cursor, the
    preview, Save, Reset to default, Send test to me).

**Sending from a module.** Declare the capability in `module.ts` (`capabilities: { email: {} }`, decision 0011), so
the module cannot be switched on before email is set up (`sendEmail` refuses a module's context without it), then
call it with the context SHADE gave the module's code; the Email screen shows the module's name as the source:

```ts
await sendEmail(ctx, { to: ['info@example.org'], subject: 'New message', text: 'Plain text', replyTo: visitorEmail })
```

Wrap it in `try/catch` when the visitor's action must succeed regardless (as every current caller does). See
[Writing a module](https://docs.shadehq.dev/developers/modules/background-and-services#services).
- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts today's mail (site time zone; sent, retrying, bounced, complained; `SENT_STATUSES` and `startOfSiteDay` in `server/today.ts`, whose `emailsToday` gives the System status page its sent and bounced counts, list mail too). Over the day's limit a mail is logged `limited` and not sent, `SendEmailResult.limited` is true and a planned notify ends `skipped`; mail with a link and core's sources in `LIMIT_EXEMPT` always go. The Email log filters on `limited`.

## Tests

- `shade/test/modules/email/email/server/drivers/chosen.test.ts` (Postgres): the stored settings (none when they no longer
  check out), when email is set up, the context's driver in tests, Brevo refused without its key.
- `shade/test/modules/email/email/server/events.test.ts`: also the hourly run, tried again next hour when Brevo asks to
  wait.
- Decision 0018 point 13: `shade/test/modules/email/email/server/email.test.ts` (a queued email waits, its try not counted, while
  the provider's breaker is open), `shade/test/modules/email/email/server/drivers/smtp.test.ts` (`judgeSmtp`).

- `shade/test/modules/email/email/server/email.test.ts`:
  - Brevo driver (no database): the request URL, `api-key` header and JSON body, and the readable error on a
    refusal ("Brevo answered 401: Key not found").
  - Postgres integration: settings stored with the secret sealed (not in the row in the clear); configured state for
    SMTP and Brevo (Brevo needs its key); editors refused (FORBIDDEN); an invalid sender refused (VALIDATION);
    `sendEmail` refused before setup (CONFLICT); mail sent with the configured sender and reply-to; a failed test
    email returns "Could not connect to the mail server" (the reason only in the log); the log lists both attempts newest first, without the body; attachments sent,
    kept while a message waits to be tried again, and odd ones refused.
  - A try that failed late, after another try sent the email, does not overwrite the sent entry.
- `e2e/tests/email.spec.ts` (Playwright): fills the SMTP settings and saves, the badge turns to **Ready**, the
  password field is empty again; a test to a non-existent server shows the failure toast and a **Failed** row in
  the log.
- Callers have their own tests (visitors, the modules).
- `email.test.ts` also: refusals logged and the log filtered by status, with the next try; switching email off
  refused while accounts need it; a secret that cannot be opened; the test email in Dutch (core's locale files).
- `e2e/tests/email.spec.ts` also: the error as text, the named source, and the status filter.
- `shade/test/modules/email/email/server/templates.test.ts`: every default in core's locale files declares its placeholders
  and has its samples; the required ones of each email; filling is plain text
  and once; the edited text in its language, else the default; required and unknown placeholders refused; the subject
  on one line and plain text only; reset (and saving the default stores nothing), audited; admins only; the
  changed-meanwhile check; the test to the admin's own address; the site's languages first, another refused; a `de`
  site language without a file gets the site default's text and can be edited, with a `de.json` its text and samples;
  an edit that no longer fits passed over.
- Each sender's own test sends the edited wording in the recipient's language and the default otherwise:
  `team/server/password-links.test.ts`, `accounts/server/accounts.test.ts` ("user emails"),
  `errors/server/alerts.test.ts`, `backups/server/download.test.ts`, `instance-export/server/export.test.ts`,
  `team/server/audit-export.test.ts`, `packages/server/turn-off.test.ts`.
- `shade/test/features/instance-export/server/export.test.ts`: the edited wording in `settings.json`.
- `e2e/tests/email-messages.spec.ts` (Playwright): the Messages tab, editing, a missing link refused, inserting a
  placeholder, the preview, saving, a test to oneself (logged), reset to default, audited.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Email sources (`source`, shown in the log's From column): `test` (Email screen, `sendTestEmail`), `password-reset`
  and `invitation` (`shade/modules/team/team/server/password-links.ts`), `accounts` (`sendAccountMail` in
  features/accounts), `appointments` (appointments module), `commerce` (commerce module). The
  source is only a label: no source changes how an email is sent.
- Language per recipient, a tag: `languageGroups` in `shade/modules/email/email/server/email.ts` takes a team member's
  admin language from `team.locale` (saved when they switch, or when they first open the admin; `EditorLanguages`,
  registered by the team), else the language a contact with that address last used (`setContactLanguages`, registered
  by `modules/contacts/contacts`), else the site's default language. User-account mails use the language of the page the user
  came from (`linkLanguage`). Either way the email's language that fits it, else the site's default, in the wording an
  admin edited for it (decision 0013 point 23), else the default from the locale files. The admin's own texts in an
  alert (its title and lines, `errors/server/alerts.ts`, `packages/server/turn-off.ts`) stay English or Dutch
  (decision 0017), Dutch when the tag fits `nl`.
- Timeouts: SMTP 10 s to connect, 10 s for the greeting, 20 s socket timeout; Brevo 15 s. Brevo is called at
  `https://api.brevo.com/v3/smtp/email`.
- Retries (decision 0007 point 8): a failed delivery is logged `Retrying` with its error (cut to 500 characters) and the
  message waits as a job of the `email.send` queue on the worker container role: five more tries, 1 minute apart and
  doubling, to an hour; after the sixth attempt `Failed`. The message (personal data) is only in the job, cleared once
  it is finished; an entry erased meanwhile is not sent. Column `email_log.attempts`. The test email is sent with
  `sendEmail(…, { retry: false })` and fails at once with "Could not connect to the mail server" (CONFLICT,
  `email.errors.mailServerUnreachable`); the reason is logged and kept in the email log, never sent to the browser.
- `shade/test/modules/email/email/server/drivers/smtp.test.ts`: an SMTP host inside the network refused before connecting,
  an internal one allowed with `internal` and connected to at its checked address, a refusal not counted by the breaker.
- `sendEmail` refuses with CONFLICT ("Email is not set up") when email is not configured, after logging the mail as
  Failed with that reason; a mail refused as invalid is logged Failed before the error is thrown.
- The Email screen's Ready badge opens the stored secret the driver needs to check it (after a change of `APP_SECRET`
  it shows "Enter the secret again"); `isEmailConfigured`, used by modules and services without the vault, only checks
  that a secret is stored. Secrets are trimmed before storing (max 500).
- Settings validation lives in `shade/modules/email/email/shared/email.ts` (sender name 1-100, sender address max 254, SMTP
  host name max 253 or empty, port 1-65535); `EmailMessage`: 1-50 recipients, subject 1-200, body max 100,000, optional
  reply-to; callers strip line breaks from header values (subject, reply-to, names). Admin screen:
  `shade/modules/email/email/admin/pages/email.vue`, sidebar entry `/email` (icon `i-lucide-mail`), shown with
  `settings.update`.

## Bounces and complaints (decision 0013 point 22)

- Migration `0043_email_suppressions`. `email_suppressions` keeps the address (lower case, unique), the reason (`hard`,
  `soft`, `complaint`, `manual`), where it came from (`brevo`, `smtp`, `admin`), first and last time and a soft-bounce
  count; of the provider's diagnostic only a code of up to 20 letters, digits and `.-_`. `email_log` has
  `provider_message_id`, with an index. The audit entry `email.suppressions.update` has `meta.change` `block` or
  `unblock`.
- Brevo's webhook: the token is random, made when Brevo is saved, sealed as a provider secret, its address shown in
  that answer only; **New webhook address** replaces it. Rate limit `email.events`: 300 a minute per address. The
  webhook marks in the cache that an event arrived (30 days), which the Brevo card shows. Brevo's limits: the blocked
  list (`GET /v3/smtp/blockedContacts`, reasons `hardBounce` and `contactFlaggedAsSpam`) shares sending's limit (3.6
  million requests an hour on every plan); the events endpoint (`GET /v3/smtp/statistics/events`, `event=softBounces`)
  allows 300 an hour on the general plans, so soft bounces are read once an hour; the hourly run reads both since its
  last run (kept in the cache; two hours back when it is not known), so a soft bounce counts once. A `429` queues the
  confirmation again for `x-sib-ratelimit-reset`. A busy instance makes about two calls an hour plus one per hard
  bounce or complaint.
- The Personal data screen's label for `email-suppressions` says that erasing it means mail may reach that address
  again.

- `shade/kernel/ports.ts`: `EmailDriver.send` returns `SentEmail` (`messageId`, `rejected`) or nothing; the optional
  `parseEvent`, `confirmEvent` and `recentEvents`; `EmailEvent`, `EmailRejectedError` (a permanent refusal of every
  recipient) and `EmailRateLimitedError` (Brevo's `429`, with its reset time).
- `server/drivers/chosen.ts`: the stored settings (`stored`, `isConfigured`) and the driver they choose (`driverFor`),
  shared by `email.ts` and `events.ts`, not exported beyond the part.
- `server/drivers/brevo.ts`: keeps `messageId`; `parseEvent` reads `event`, `email` and `message-id` only;
  `confirmEvent` looks in the blocked list (`/v3/smtp/blockedContacts`, hard bounces and complaints, last six hours);
  `recentEvents` reads soft bounces (`/v3/smtp/statistics/events`) and the blocked list since the last hourly run.
- `server/drivers/smtp.ts`: `permanentRefusal` (an `EENVELOPE` with a 5xx `responseCode`); a partly refused send names
  the refused recipients in `rejected`.
- `server/suppressions.ts`: table `email_suppressions` (`email.sql.ts`); `suppressedAmong`, `recordSuppression` (the
  reasons' order: complaint, manual, hard, soft; three soft bounces in seven days block for seven days),
  `liftAfterLinkDelivery`, `markLogEntry`, `listEmailSuppressions`, `blockEmailAddress`, `unblockEmailAddress`
  (`settings.update`, audit `email.suppressions.update` with the entry's id), the address watchers
  (`registerAddressWatcher`: the team's in `team/server/alerts.ts`;
  `watchedSuppressionsSince` for the `email-suppressed` alert in `errors/server/alerts.ts`), personal data
  `email-suppressions` and retention `email-suppressions` (365 days, at least 30).
- `server/events.ts`: `handleEmailWebhook` (the token compared in constant time, NOT_FOUND when wrong), the queue
  `email.events` (confirms one hard bounce or complaint; a `429` queues it again for the reset time, five times at most),
  `checkEmailEvents` and the hourly core schedule `email.events`.
- `server/email.ts`: `sendEmail` and `sendEmailInLanguages` resolve to `SendEmailResult`; blocked addresses are skipped
  unless `link: true` and logged `suppressed`, and a retry skips an address blocked while it waited (`suppressed` when
  nobody is left); `EmailRejectedError` (only a 5xx to `RCPT TO` naming its recipients; a 5xx to `MAIL FROM` or
  `DATA` is a failed send, tried again) blocks and logs `bounced`, never retried; the
  provider's message id on the entry; `renewEmailWebhook` (locks the email row before it reads, so a settings save
  made meanwhile is kept), and the webhook token (looked for under the providers' lock, so two saves choosing Brevo at
  once make one) (`brevoWebhookToken`, sealed) made when
  Brevo is saved, its address only in that answer.
- API: `GET/POST /api/email/suppressions`, `DELETE /api/email/suppressions/:id`, `POST /api/email/webhook/renew`
  (`apps/api/src/http/controllers/email.ts`), and `POST /api/v1/account/email/events/:token` (`routes/account.ts`, rate
  limit `email.events`).
- Admin: `admin/components/EmailSuppressions.vue` (Blocked addresses), the webhook on the Brevo card and the new
  statuses in `admin/pages/email.vue`.
- Tests: `shade/test/modules/email/email/server/suppressions.test.ts`, `events.test.ts`, `shade/test/modules/email/email/server/drivers/smtp.test.ts`;
  `shade/test/modules/notify/notify/server/notify.test.ts` (a planned message to a blocked address is `skipped`);
  `shade/test/modules/errors/errors/server/alerts.test.ts` (`email-suppressed`); the access sweep; `e2e/tests/email-bounces.spec.ts`.

## Bulk mail (decision 0013 point 24; experimental)

The lists themselves are the business layer's mailing lists (`shade/modules/business/mailing-lists`, decision 0002 point 21.1),
keyed to contacts; email sends their mail, blocks addresses and keeps erased people's objections.

- `server/email.ts`: `deliverEmail` is `sendEmail`'s body with a `BulkDelivery` (headers, module, list) that only the
  lists' `sendBulkEmail` passes; the log's `kind` is `bulk` for it, and `limit-counts.ts` leaves `bulk` out of
  emails-per-day. The queue's retry asks the lists again who is still confirmed.
- `server/bulk-lists.ts`: the registry the lists plug into (`registerBulkLists`: `confirmedAmong` for the queue's retry,
  `endSubscriptions` for a hard bounce or a complaint, called by `recordSuppression`), `addressBlockedNow` (a block that
  stands now, as SQL, for one list's subscriber page), `blockedAddressesNow` (the addresses blocked now, a subquery the
  Lists screen's counts join once) and `bulkSentPerModule` (the last 24 hours' bulk mail, for the cap).
- `server/objections.ts`: an erased person's objection to list mail (GDPR Art. 21(3), decision 0013 point 24.6). Erasing
  someone who unsubscribed or complained keeps an HMAC-SHA256 of the normalised address in `email_objections`, nothing else.
  The key is derived once from APP_SECRET (the vault's HKDF hash key, purpose `shade:email-objections`) and kept sealed in
  `provider_settings` (row `email-objections`), which `rotate-secrets` seals again with the providers' secrets: the hashes
  survive a rotation. `sendBulkEmail`, the queue's retry and the import check it; a confirmed new sign-up lifts it.
- Table `email_objections` (`email.sql.ts`); the lists' personal data source reports a kept objection, without its hash
  (`privacy.kinds.emailObjectionKept`). An instance export carries no secrets, so no key either; a key no secret of the
  instance opens stops a bulk send and an import with an error.
- The email log's `kind` column (`transactional` or `bulk`; migration `0004_email_bulk_subscriptions`). Bulk mail has
  `Precedence: bulk` beside the one-click headers, and the drivers pass `headers` on (SMTP, Brevo).
- Tests: `shade/test/modules/email/email/server/objections.test.ts` (erasure, import, rotation); the lists' own tests are in
  `shade/test/business/mailing-lists`.

## Modules' editable emails and address watchers (decision 0013 point 25; experimental)

- `server/manifest.ts`: the manifest part `emailTemplates` (`ModuleEmailTemplate`: `{ placeholders: [{ name, required? }] }`, `moduleEmailTemplates()`): checked at load (key, placeholders, nothing else, the `email` capability, no clash with core's ids). Its texts are in the module's `locales/<language>.json` (batch ES2): `emails.<key>.title`, `.description`, `.subject`, `.body` and `.samples.<name>`; `validateFolder` (`folderProblems`, so `shade-module build` and `loadModules`) asks for each in `en.json`, and refuses a file whose subject or body does not fit the placeholders.
- `server/templates.ts`: an email is resolved by id, core's (`EMAIL_TEMPLATES`) or a module's (`<plugin>.<key>`, only while the module is on); listing, editing, resetting and testing work for both; `composeModuleEmail(ctx, key, language, values)` is the module's door (its own declaration only, every placeholder needs a value).
- The Messages screen has a group `modules`; a module's email is named by the module (`EmailTemplateView.plugin`, by the languages of its files; the admin shows its own language, else English).
- Address watchers are the event `team.member.email-changed` (`modules/team/team/server/events.ts`, emitted in `updateTeamMember` and `confirmEmailChange`).
- Tests: `shade/test/modules/email/email/server/module-templates.test.ts`, `shade/test/modules/team/team/server/password-links.test.ts`; the modules' own tests for commerce's and appointments' confirmations.
