# Preview

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The signed, short-lived tokens that let a frontend show a draft: the module that owns the record asks for one, a
frontend's preview route hands it back, and only that module reads it
([0012](../../../../docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point on preview tokens per module;
[website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md): the canvas). The links and the page read models
are the website module's (`server/preview.ts`, `server/read.ts`); core keeps only the tokens.

## Code

- Token: `server/preview.ts`.
  - Format: `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(key, first part))`; payload
    `{ plugin, subject, versionId, locale?, exp }` (`shared/preview.ts`, `PreviewTokenPayload`). `exp` is seconds,
    10 minutes after signing (`PREVIEW_TOKEN_TTL_SECONDS`). The secret is the instance's `APP_SECRET`, passed in
    (`createPreviewTokens(secret, previous)`, the API makes the port at start: `ctx.previews`), at least 32 characters.
    The key is derived from it for this purpose only (HKDF, `shade:preview-tokens`, as `kernel/vault.ts` derives its
    own). `previous` is `APP_SECRET_PREVIOUS` (decision 0007 point 12): tokens signed with one of them are still read
    while `APP_SECRET` is rotated; new ones are signed with `APP_SECRET` only.
  - `verifyPreviewToken` never throws: malformed, a bad signature (compared in constant time), a payload that fails the
    schema or an expired `exp` give `null`.
- Issuer rule: `createPreviewToken(ctx, claims)` needs `content.read` and signs for the module the context was made
  for (`moduleOfContext`; only the context SHADE gave that module's code can name it). `readPreviewToken(ctx, token)`
  gives the claims back only to that module, so a token one module signed never opens another's preview.
- `PUBLISHED_ONLY`: a reader marked with it (an untrusted module's `content` capability) gets `null` from
  `readPreviewToken` whatever it passes, so no token opens a draft for it.
- `shared/preview.ts` also has `PreviewLink` (`{ token, url, expiresAt }`, `<previewUrl>/preview?token=…`).
- Core's own tokens (C14): `signCorePreviewToken` and `verifyCorePreviewToken` (`CorePreviewPayload` in
  `shared/preview.ts`: an entry's version or a release, the frontend, the language, the maker, a share's id), signed
  with a key of their own (`shade:preview-tokens:core`), up to 7 days; the port's `signCore` and `verifyCore`. Only
  content delivery's preview service uses them (`content-delivery/server/previews.ts`).
- Front door: `server/index.ts`. Nothing is stored: no table, hook or route of its own.

## Tests

- `shade/test/modules/content/preview/server/preview.test.ts`: a token round-trips until it expires; tampered, foreign and
  malformed tokens are refused without throwing; a token goes back only to the module that issued it and only to code
  SHADE called as that module; a published-only reader gets no draft even with a valid token of the issuer.
- `e2e/tests/render-preview.spec.ts`: a frontend's preview route with a token.
- The same file's `core preview tokens (C14)`: core's tokens round-trip until they expire, up to 7 days, are read with
  a previous secret, and never cross with modules' tokens.
