# Preview

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The signed, short-lived tokens that let a frontend show a draft: the plugin that owns the record asks for one, a
frontend's preview route hands it back, and only that plugin reads it
([0013](../../../docs/decisions/0013-website-editing-is-an-official-plugin.md) point on preview tokens per plugin;
[0021](../../../docs/decisions/0021-editing-over-the-real-frontend.md): the canvas). The links and the page read models
are the website plugin's (`server/preview.ts`, `server/read.ts`); core keeps only the tokens.

## Code

- Token: `server/preview.ts`.
  - Format: `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(key, first part))`; payload
    `{ plugin, subject, versionId, locale?, exp }` (`shared/preview.ts`, `PreviewTokenPayload`). `exp` is seconds,
    10 minutes after signing (`PREVIEW_TOKEN_TTL_SECONDS`). The secret is the instance's `APP_SECRET`, passed in
    (`createPreviewTokens(secret, previous)`, the API makes the port at start: `ctx.previews`), at least 32 characters.
    The key is derived from it for this purpose only (HKDF, `shade:preview-tokens`, as `kernel/vault.ts` derives its
    own). `previous` is `APP_SECRET_PREVIOUS` (decision 0003 point 12): tokens signed with one of them are still read
    while `APP_SECRET` is rotated; new ones are signed with `APP_SECRET` only.
  - `verifyPreviewToken` never throws: malformed, a bad signature (compared in constant time), a payload that fails the
    schema or an expired `exp` give `null`.
- Issuer rule: `createPreviewToken(ctx, claims)` needs `content.read` and signs for the plugin the context was made
  for (`pluginOfContext`; only the context SHADE gave that plugin's code can name it). `readPreviewToken(ctx, token)`
  gives the claims back only to that plugin, so a token one plugin signed never opens another's preview.
- `PUBLISHED_ONLY`: a reader marked with it (an untrusted plugin's `content` capability) gets `null` from
  `readPreviewToken` whatever it passes, so no token opens a draft for it.
- `shared/preview.ts` also has `PreviewLink` (`{ token, url, expiresAt }`, `<previewUrl>/preview?token=…`).
- Front door: `server/index.ts`. Nothing is stored: no table, hook or route of its own.

## Tests

- `shade/test/features/preview/server/preview.test.ts`: a token round-trips until it expires; tampered, foreign and
  malformed tokens are refused without throwing; a token goes back only to the plugin that issued it and only to code
  SHADE called as that plugin; a published-only reader gets no draft even with a valid token of the issuer.
- `e2e/tests/render-preview.spec.ts`: a frontend's preview route with a token.
