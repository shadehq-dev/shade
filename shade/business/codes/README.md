# Codes and signed links

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

A part of the business layer (decision 0002 point 21.8, batch EB3): a secret bound to one owner (a plugin, or `core`),
one purpose and one subject, expiring, redeemed atomically under a use limit; signed links served by SHADE from the
owner's data. Experimental in the plugin SDK until a second, different plugin uses them. Always on.

## Code

- Table: `server/codes.sql.ts`, `codes`: `owner`, `purpose`, `subject`, `hash`, `contact_id` (the contact a link was
  sent to; cascade), `expires_at`, `max_uses`, `uses`, `last_used_at`.
- `server/codes.ts`: `issueToken` (256 random bits) and `issueCode` (the readable alphabet, 10 characters by default;
  or `text`, chosen by the owner: 4 to 32 letters and digits, kept in capitals, read back by case only, CONFLICT while
  the same text has not expired for that purpose),
  `peekToken`/`peekCode` (`{ subject, left }`, nothing used; null when wrong or expired) and `redeemToken`/`redeemCode`
  (one conditional update under the limit; null for anything that does not work, never why; a link that names a
  contact confirms it, decision 0002 point 24.3), and `releaseCode` (one use back to the subject that used it, for an
  order never paid). A typed secret is tried as chosen first, then in the readable alphabet. Only a keyed hash is kept (HMAC-SHA256): the key is derived once from
  APP_SECRET through the vault (purpose `shade:codes`) and sealed in `provider_settings` row `codes`, which
  `rotate-secrets` reseals with the providers' secrets, so codes outlive a rotation. Retention `codes` (30 days) deletes
  expired and used-up codes.
- `server/links.ts`: the owners' purposes (`registerLinkPurpose`; a plugin's through its manifest part `links`,
  `server/manifest.ts`), each a `view` and a `redeem` that answer a `LinkView` (`shared/codes.ts`: `status` open,
  closed or invalid, `language`, `title`, `text`, an `action` with one button after an optional choice); `issueLink`
  (`{ token, url }`, only for a declared purpose); `linkUrl` (the frontend's links page through `registerLinkLanding`,
  which content delivery's frontends register, else SHADE's own page on the account API); `viewLink` and `useLink` (the token
  checked, the owner's view or redeem with `use`, which uses the link in the owner's transaction; anything that does
  not work answers the same `invalid` view in the site's language).
- `server/landing.ts`: SHADE's own page for a `LinkView` (no script; one stylesheet on the site's theme variables, the
  plugin's `links.theme`, allowed by its hash in the page's policy; a form that POSTs the link back in hidden fields;
  no-store, noindex, no referrer).
- API (`apps/api/src/routes/account.ts`, `http/controllers/links.ts`): `GET /api/v1/account/links?owner=&purpose=&token=`
  (the page), `POST /api/v1/account/links` (its form), `POST /api/v1/account/links/peek` and `/redeem` (JSON, for a
  frontend's own page); rate limits `links.view` and `links.use`. The page keeps its own policy over the API's
  (`pagePolicy`).
- `@shadestack/client/links`: `linkFromAddress`, `peekLink`, `redeemLink` for a frontend's own page.
- SDK (`shade/plugin-sdk/server.ts`): `issueLink`, `issueCode`, `peekCode`, `redeemCode`, `releaseCode`, the manifest part `links`
  and its types; the testing entry's `openLink` and `followLink` show and use a link as its page would.

## Tests

- `shade/test/business/codes/server/codes.test.ts` (Postgres): a keyed hash only, owner and purpose bound, expiry and
  use limit, ten redeems at once never pass a limit of three, the contact confirmed, typed codes read forgivingly,
  chosen codes read by case only and one subject at a time until they expire, a use given back only to its subject, a
  rotation of APP_SECRET, retention.
- `shade/test/business/codes/server/links.test.ts`: declared purposes only, the landing (SHADE's page or a frontend's),
  the owner's view and redeem, one use, anything else alike.
- `shade/test/business/codes/server/landing.test.ts`, `shade/test/business/codes/shared/codes.test.ts` (unit).
- `apps/api/test/http/controllers/links.test.ts`: the page and its form, peek and redeem; the access sweep.
- shade-frontend's `packages/client/test/links.test.ts`; appointments' `test/server/service.test.ts` (its links, followed as a visitor).
