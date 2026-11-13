# 0043 — Bounces and complaints for SHADE's email

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026). Builds on [0010](0010-services-shade-gives-plugins.md) (point 7: email with
SMTP and Brevo; point 25: notify), [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 (email's retries),
[0018](0018-privacy-and-the-european-market.md) (personal data and retention), [0019](0019-errors-alerts-and-security-testing.md)
(alerts) and [0008](0008-one-capabilities-declaration.md) (capabilities). It amends 0010 point 7 and adds a row to
0018 point 4's retention table, in the pull request that builds it.

## Context
SHADE sends plain-text email through one driver at a time (`shade/features/email/server/drivers/`): SMTP with
nodemailer (`smtp.ts`, the default) or Brevo's transactional API (`brevo.ts`). Both implement `EmailDriver.send(message)`
from `shade/kernel/ports.ts`, which returns nothing. Brevo's answer, with its message id, is thrown away.

What exists today, and what does not:

- `email_log` (`email.sql.ts`) holds who, subject, source, status (`sent`, `failed`, `retrying`), error and attempts.
  It has no provider message id, so nothing can be matched to an entry later.
- Every failed send is retried the same way: five more tries on the `email.send` queue, then `failed`. A mail server
  that says "550 no such user" at once is tried six times, as a time-out is. Mail with a link (`link: true`: password
  reset, invitation, email change, user-account mails) is never kept, so it fails at once.
- **Nothing hears a bounce or a complaint.** There is no webhook for email, no bounce mailbox, no suppression list.
  `grep -ri bounce` finds only debounced searches. A bounce that comes later lands in the sender's mailbox, outside SHADE.
- Who receives SHADE's mail: team members (alerts, `features/errors/server/alerts.ts`; plugin turn-off notices,
  `plugin-manager/server/turn-off.ts`; password links, `team/server/password-links.ts`), the business's addresses of a
  form (`forms/server/forms.ts`, `sendEmailInLanguages`), users (`users/server/users.ts`, with a link), and whoever a
  trusted plugin mails through the `email` capability or `notify` (`notify/server/notify.ts`; the appointments
  plugin's reminders are the first user). Untrusted plugins reach only the instance's admins (0010 point 7).
- The one incoming provider webhook is the payment one (`POST /api/v1/user/payments/webhook`, `apps/api/src/routes/user.ts`,
  rate limit `paymentsWebhook`). It trusts nothing in the request: it only names a payment, which SHADE fetches again
  from Mollie (`handlePaymentWebhook`, `features/payments/server/payments.ts`).
- The docs (`docs/content/3.guide/5.services/1.email.md`) explain SMTP and Brevo setup and verifying the sender
  domain in Brevo. They say nothing about bounces.

Mail that keeps going to dead or unwilling addresses hurts the sender's reputation, and then the business's own mail
lands in spam too. Brevo keeps a list of blocked contacts, with hard bounces and spam complaints among its reasons
(`GET /v3/smtp/blockedContacts`, reasons `hardBounce` and `contactFlaggedAsSpam`); its docs imply, without saying,
that it stops sending to them. SMTP hosts vary.

## Decision
1. **How SHADE learns of it, per driver.** The email driver interface gains what the payment provider has:
   `send` returns `{ messageId? }`, and an optional `parseEvent(request)` and `confirmEvent(event)`.
   - **Brevo: a webhook as a hint, confirmed with Brevo.** `POST /api/v1/user/email/events/<token>`, with its own
     rate limit. The token is random, made when Brevo is chosen, sealed with the vault, shown once on the Email screen
     with the address to paste into Brevo. Brevo does not sign its webhooks (it offers a secret in the address, basic
     auth, a bearer token or fixed headers), hence the token and the confirmation. SHADE reads only the event
     (`hard_bounce`, `soft_bounce`, `spam`), the address (`email`) and the message id (`message-id`) from the body,
     then asks Brevo's API with the stored key whether it happened, as payments ask Mollie. What Brevo does not
     confirm is dropped. The calls are chosen by Brevo's rate limits (developers.brevo.com/docs/api-limits):
     - a hard bounce or a complaint is confirmed at once with the blocked list (`GET /v3/smtp/blockedContacts`,
       reasons `hardBounce` and `contactFlaggedAsSpam`, filtered to the last hours), whose limit is the one sending has
       (3.6 million requests an hour on every plan);
     - soft bounces are confirmed together, once an hour, with one query of the events endpoint
       (`GET /v3/smtp/statistics/events`, `event=softBounces`, the last two hours), never one call per webhook: that
       endpoint allows 300 requests an hour on the general plans;
     - the same hourly schedule reads the blocked list as a backstop for missed webhooks.

     So a busy instance makes about two calls an hour plus one per hard bounce or complaint. A `429` is honoured: the
     call waits for `x-sib-ratelimit-reset` and tries again, as a queued job. `POST /v3/smtp/email` already answers
     with the `messageId`; the driver stops throwing it away.
   - **SMTP: the server's own answer.** A 5xx reply to a recipient while sending (nodemailer's `EENVELOPE` with a
     `responseCode` of 500–599) is a hard bounce: not retried, the address suppressed. A 4xx stays a retry, as now.
     Bounces that arrive later go to the sender's mailbox; SHADE does not read it. The docs say so, and an admin adds
     such an address by hand (point 5).
2. **A suppression list per address**, table `email_suppressions`: the address (lower case, unique), the reason
   (`hard`, `soft`, `complaint`, `manual`), where it came from (`brevo`, `smtp`, `admin`), first and last time, and a
   soft-bounce count. No message text, no provider diagnostic beyond a short scrubbed code.
   - Hard bounce, complaint, manual: suppressed until an admin lifts it or a link mail to it succeeds (point 3).
   - Soft bounce: three within seven days suppress the address for seven days; then it is tried again.
3. **What stops and what still goes.**
   - **Mail with a link always goes** (`link: true`). The person asked for it just now; a mailbox fixed since should
     work. If it is delivered, a `hard` or `soft` entry for that address is removed; a `complaint` stays.
   - **Everything else skips a suppressed address**: notify (planned and at once), a plugin's `sendEmail`, form
     notifications, alerts and turn-off notices. A message to several recipients goes to the others; one with none
     left is not sent.
   - A suppressed address that belongs to a team member, or is on a form's list, raises the alert rule
     `email-suppressed` (0019 point 7: listed, emailed to the other admins, once an hour). The business must hear that
     its own inbox is not getting form submissions; the submissions are still on the Forms screen.
4. **The email log.** New column `provider_message_id`. New statuses: `suppressed` (not sent, with which addresses
   were skipped), `bounced` and `complained` (an entry that was `sent`, moved by a confirmed event). The status filter
   on the Email screen gains them.
5. **The admin.** The Email screen gets a **Blocked addresses** card (`settings.update`): address, reason, since,
   until, with **Unblock** and **Block an address**. Both are audited (`email.suppressions.update`) with the entry's id,
   never the address. The Brevo card shows the webhook address and whether an event arrived in the last 30 days.
6. **What plugins see.** No new capability (0008). `sendEmail` resolves to `{ sent: string[], suppressed: string[] }`
   instead of nothing, so a plugin knows a mail did not go; it never throws for a suppressed address. `notify` marks a
   planned message to a suppressed address `skipped` with the error `suppressed`, the status it already has. Plugins
   do not get bounce events, nor the list itself; an untrusted plugin, which mails only admins, sees the same result.
7. **Personal data (0018).** The list is registered with `registerPersonalData` (key `email-suppressions`): found and
   exported with the address, and erased with it. Erasing it means mail may reach that address again; the Personal data
   screen says so before erasing. New retention kind `email-suppressions`: 365 days by default, minimum 30, counted
   from the last event. The webhook's body is never stored.
8. **No `List-Unsubscribe` for now.** Everything SHADE sends today is transactional: a reset, a form submission, a
   booking reminder that goes with the booking (Dimitri's choice in the notify amendment of 0010). Bulk mail rules
   for one-click unsubscribe (RFC 8058) apply to marketing mail. The roadmap's newsletter (item 8) adds the headers and
   its own unsubscribe list when it is built; it can add `unsubscribed` as a fifth reason here.

## Rejected alternatives
- **A bounce mailbox read over IMAP.** It needs a second set of credentials, a Return-Path SHADE controls (many SMTP
  relays rewrite it), and parsing bounce reports that differ per host. Much code for SMTP users who mostly send little.
- **Trusting the webhook's body.** Anyone who finds the address could block a customer's mail. Confirming with the
  provider, as payments do, makes a forged event do nothing.
- **Polling Brevo only, no webhook.** Simpler and nothing public, but a reminder could still go out within the hour.
  The schedule stays as the backstop.
- **Keeping a hash of erased addresses.** It keeps suppressions after an erase, but it is pseudonymous personal data,
  and 0018 chose plain deletion.
- **Throwing for a suppressed address.** Every caller wraps `sendEmail` in `try/catch` and goes on; a thrown error
  would look like an outage. A result says what happened.
- **Suppressing link mail too.** A person locked out because their mailbox was full once is worse than one more bounce.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A forged bounce webhook blocks someone's mail | The body is only a hint; SHADE asks Brevo with its own key and drops what Brevo does not confirm | `shade/test/features/email/server/events.test.ts` |
| The webhook address guessed or replayed in bulk | A random token per instance, sealed; its own rate limit; a wrong token answers 404 | `shade/test/features/email/server/events.test.ts`, the access sweep, `e2e/tests/email-bounces.spec.ts` |
| A plugin learns who bounced | Plugins see only their own send result; no events, no list | `shade/test/features/email/server/suppressions.test.ts` (the result); nothing else is exported to plugins |
| Personal data in the webhook body or the provider's diagnostic kept | Only kind, address and message id read; only a short code kept; body never stored | `shade/test/features/email/server/events.test.ts`, `suppressions.test.ts` |
| A suppressed address kept forever | Retention kind `email-suppressions`; found, exported and erased with the address | `shade/test/features/email/server/suppressions.test.ts` |
| A team member locked out by a stale suppression | Link mails always go and lift `hard` and `soft`; admins can unblock | `shade/test/features/email/server/suppressions.test.ts` |
| The business silently misses form submissions | Alert `email-suppressed` for team and form addresses; submissions stay on the Forms screen | `shade/test/features/errors/server/alerts.test.ts`, `suppressions.test.ts` |
| A mail server's 5xx misread as a hard bounce on a time-out | Only `EENVELOPE` with a 5xx `responseCode` counts; connection errors stay retries | `shade/test/features/email/server/drivers/smtp.test.ts` |

## Consequences
- One migration: `email_suppressions`, `email_log.provider_message_id` and three statuses.
- `EmailDriver.send` changes its return type, and `sendEmail` resolves to a result: the SDK's types change, the
  plugins that call it need no change.
- An SMTP user gets fewer pointless retries but still reads late bounces in their own mailbox.
- A Brevo user pastes one more address into Brevo. The docs' email page gets a section on bounces for both drivers.
- Another mail API (0010 point 7) brings its own `parseEvent` and `confirmEvent`.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026. Question 6 was checked against Brevo's rate limits: hard bounces and complaints are confirmed through the blocked list, soft bounces in one query an hour (point 1), so the hourly check stays far inside every plan's limits.

1. **Link mails to a suppressed address**: always send, and lift `hard`/`soft` on success? [Yes; a `complaint` stays.]
2. **Soft bounces**: three in seven days suppress for seven days? [Yes.]
3. **Team and form addresses**: suppress them like any other, with the `email-suppressed` alert? [Yes; the alert is
   what makes it safe.]
4. **Erasing a suppressed address**: plain deletion, so mail may resume? [Yes, per 0018; warn on the screen.]
5. **Retention**: 365 days by default, 30 minimum? [Yes.]
6. **Brevo's webhook**: build it with the hourly backstop, or the hourly sync alone first? [Both; the webhook is small.]

### Delayed or declined, and why
- Delayed: `List-Unsubscribe` headers. Everything SHADE sends today is transactional; the newsletter on the roadmap adds them.
- Declined: reading a bounce mailbox for SMTP. It needs the mailbox's credentials and parsing free-form bounce mail; admins block such addresses by hand.
- Changed by Brevo's rate limits: soft bounces are confirmed in one query an hour, not one call per webhook (point 1).
- Kept: a delivered mail never lifts a complaint; only an admin does.

## As built (11 November 2026)

Every point, in one pull request, with migration `0043_email_suppressions`. Where the code is: `shade/features/email/README.md`.

1. **The driver interface** (`kernel/ports.ts`): `send` returns `{ messageId?, rejected? }` (or nothing, so test drivers stay as
   they are), with optional `parseEvent`, `confirmEvent` and `recentEvents`; `EmailRejectedError` and `EmailRateLimitedError`.
   - **Brevo** (`drivers/brevo.ts`): the message id is kept on the log entry. The webhook (`POST /api/v1/user/email/events/<token>`,
     rate limit `email.events`, 300 a minute per address) reads `event`, `email` and `message-id` only, and answers at once. A
     hard bounce or complaint becomes a queued job (`email.events`) that asks the blocked list for the last six hours; a `429`
     queues the same confirmation again for Brevo's reset time, five times at most. The token is made when Brevo is saved,
     sealed as a provider secret, and its address is in that answer only; **New webhook address** replaces it. The webhook
     also marks, in the cache, that an event arrived (30 days), for the screen.
   - **The hourly run** (`email.events`, a core schedule): soft bounces from the events endpoint and the blocked list, since the
     last run (kept in the cache; two hours back when it is not known), so a soft bounce is counted once.
   - **SMTP** (`drivers/smtp.ts`): `EENVELOPE` with a 5xx `responseCode` for every recipient throws `EmailRejectedError`; for some
     of them, `rejectedErrors` names them in `rejected` and the others get the mail.
2. **The list**: `email_suppressions` (`server/suppressions.ts`). A complaint is the strongest reason and is never weakened; an
   admin's block next; then a hard bounce; a soft bounce on an address blocked for another reason only moves `last_at`.
   Only a code of up to 20 letters, digits and `.-_` is kept, never the provider's whole answer.
3. **What stops**: `sendEmail` skips blocked addresses unless `link: true`, logs the skipped ones as `suppressed`, and a
   delivered link mail lifts `hard` and `soft`. The test email to a blocked address is refused with a message that says so.
   The `email-suppressed` alert (errors) asks the email part which recently blocked addresses someone relies on: the team
   and forms register an *address watcher* each (`registerAddressWatcher`), which names "the team member Ann" or "the form
   Contact", never the address. Forms are read with the entries' list (working data), all pages.
4. **The log**: `provider_message_id` with an index; the statuses are text, so `suppressed`, `bounced` and `complained`
   needed no column change. A permanent SMTP refusal is logged `bounced` at once.
5. **The admin**: the Email screen's **Blocked addresses** card (block, unblock, paged) and the webhook on the Brevo card.
   Audit `email.suppressions.update` with the entry's id and `meta.change` (`block`, `unblock`), never the address.
6. **Plugins**: `SendEmailResult` in the SDK (contract note). An untrusted plugin's `email.toAdmins` resolves to counts only
   (`{ sent, suppressed }` as numbers), so a sandbox never learns the admins' addresses.
7. **Personal data and retention**: as decided; the Personal data screen's label for the kind says that erasing it lets mail
   reach the address again.
8. **No `List-Unsubscribe`**: unchanged.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: built.
