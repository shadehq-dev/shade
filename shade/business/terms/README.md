# Terms acceptance

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's terms acceptance (decision 0002 point 21.11, batch EB7): which version of which terms a person
accepted and when, and the EU's 14-day right of withdrawal with its exceptions. What the module SDK's `acceptTerms` in
the docs' [background and services](https://docs.shadehq.dev/developers/modules/background-and-services) page is made
of.

## Code

- Browser-safe (`shared/terms.ts`): `acceptedText(offered, given)` (only a text the business offers, in any of its
  languages), `WITHDRAWAL_KINDS` (`goods`, `services`, `digital-content`, `dated-leisure`, `none`), `withdrawalRight`
  (14 days from receipt or from the contract, lost when a digital supply starts; none for dated leisure, article
  16(l), or what is no sale at a distance) and `withdrawalUntil(kind, from)` (the last day, 14 days after `from`).
- Table (`server/terms.sql.ts`): `terms_acceptances`: the owner module, which terms, the version (the text's SHA-256,
  16 hex), the text, the contact (on delete restrict), what it was for (`subject_type`, `subject_id`), the kind of sale
  and when. Written once. Kept here rather than in consent's receipts (0002 point 21.11 said "on consent's receipt
  store"): an acceptance is tied to a contact and a subject, which a consent receipt isn't.
- Service (`server/terms.ts`): `acceptTerms(ctx, { terms, text, contactId, subject, withdrawal, at? })` for the
  context SHADE made for a module, in the caller's transaction; `termsVersion(text)`. Privacy: the source
  `terms-acceptances` finds by contact and keeps them (proof of a contract or consent). Retention:
  `terms-acceptances`, seven years by default, at least two.
- SDK (experimental): the shared names in `@shadestack/module-sdk/shared`, `acceptTerms` and `termsVersion` in `/server`.
- First accounts: commerce's checkout (`checkout`, goods) and appointments' booking consent (`booking`, none).

## Tests

- `shade/test/business/terms/shared/terms.test.ts`: the offered text only; the right per kind; the last day across a
  month and a year.
- `shade/test/business/terms/server/terms.test.ts` (Postgres): kept with its version, subject and kind; counted as
  kept on erasure with its contact; a made-up context and malformed input refused.
- Commerce's and appointments' `test/server/service.test.ts`: the checkout's terms and the booking's consent kept.
