# Mailing lists

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Modules' bulk mail lists (decision 0013 point 24, batch C4), a part of the business layer keyed to contacts (decision
0002 point 21.12): double opt-in with the proof of consent, one-click unsubscribe and suppression per list. Experimental
in the module SDK until a second, different module uses them. The email module sends the mail, keeps the blocked
addresses and erased people's objections; the lists plug into it through email's `registerBulkLists`.

## Code

- Keyed to contacts since migration `0012_mailing_lists`. Tokens are 256 random bits: the confirmation token works for
  seven days and only its SHA-256 is stored; the unsubscribe token belongs to one subscription. A sign-up's statuses
  for the module: `cooldown` (one confirmation an hour per subscription), `limited` (200 an hour per module) and
  `blocked` (a standing block, no mail). An import takes at most 1000 a call and answers the counts `imported`,
  `already`, `left`, `blocked` and `objected`.

- Table: `server/mailing-lists.sql.ts`, `mailing_list_subscriptions`: one row per module, list and contact
  (`contact_id`, on delete restrict), the status (`pending`, `confirmed`, `unsubscribed`, `bounced`, `complained`), the
  consent text, source and times as the proof, the confirmation token's SHA-256 and the unsubscribe token.
- `shared/mailing-lists.ts`: the inputs and results (`RequestBulkSubscriptionInput`, `UnsubscribeBulkInput`,
  `SendBulkEmailInput`, `ImportBulkSubscribersInput`, `BulkSubscriptionRef` with the person's `contactId`…) and the
  Lists screen's views; links are https (http on localhost), a list key is lower case letters, digits and hyphens.
- `server/subscriptions.ts`: `requestBulkSubscription` (the address's contact found or added, a `pending` row, a
  confirmation mail, a cooldown of an hour a subscription and 200 an hour a module), `confirmBulkSubscription` (also
  confirms the contact: the person proved the address), `unsubscribeBulk` (`one-click` or `link`), `sendBulkEmail` (one
  confirmed subscriber, `List-Unsubscribe` and `List-Unsubscribe-Post`, a footer in the language asked for, from core's visitor texts, a cap of
  `BULK_PER_DAY`, 5000 in 24 hours, a module) and `importBulkSubscribers` (people who agreed elsewhere, `confirmed` with the module's proof,
  their contacts added unconfirmed; never a blocked address, an objection or anyone who left). Modules' only, with the
  `email` capability. A module names people by address; the lists keep their contact.
- `server/state.ts`: what email asks (`confirmedAmong` before a retry, `endSubscriptions` after a hard bounce or a
  complaint), registered with email's `registerBulkLists`.
- `server/lists.ts`: the Lists screen's reads (`listBulkLists`, `listBulkSubscribers`; `private.read`), decision 0013
  point 24.8; each subscriber links to their contact on the People screen.
- `server/kept-data.ts`: personal data `mailing-lists` (found and erased by the person's contacts, before the contacts;
  a person who had left keeps an objection, reported without its hash as kept) and retention `mailing-lists-pending`
  (30 days).
- Admin: `admin/pages/email/lists/index.vue` and `admin/pages/email/lists/[plugin]/[list].vue`, on the Email screen's
  Lists tab (email's `EmailTabs`); texts under `mailingLists.*`.
- API: `GET /api/email/lists` and `GET /api/email/lists/:plugin/:list` (`apps/api/src/http/controllers/email.ts`).
- SDK (`shade/module-sdk/server.ts`, experimental): the five functions and their types; the fixture `newsletter-probe`
  (`shade/test/testing/fixtures/modules/newsletter-probe`) is the first user.

## Tests

- `shade/test/business/mailing-lists/server/subscriptions.test.ts` (the rules; a sign-up's contact, confirmed by the
  link), `lists.test.ts` (the screen's reads), `newsletter-probe.test.ts` (the fixture's whole flow).
- `shade/test/modules/email/email/server/objections.test.ts` (erasure removes the subscriptions and then the contact, import,
  rotation).
- The e2e spec `e2e/tests/email-lists.spec.ts`.
