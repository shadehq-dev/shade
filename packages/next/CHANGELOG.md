# @shadestack/next

The Next.js adapter has a version line of its own (decision 0009 point 7): a release says which SHADE versions it supports
(its peer range on `@shadestack/client`, `@shadestack/render` and `@shadestack/interactions`) and which Next.js
versions. `pnpm release:packages` refuses to publish a version without a section here.

## 0.1.0

Not released yet.

- The first release: SHADE's tree renderer and read client for Next.js (decision 0017), for SHADE `^0.1.0`.
- The preview route (`shadePreviewProxy`, `shadePreviewNonce`, `readPreview`) and the revalidate route for SHADE's
  build hook (`revalidateRoute`, `SHADE_REBUILD_TOKEN`).
- The consent banner (decision 0018 point 6): `ConsentBanner` and `ConsentSettingsLink`, thin wrappers of
  `@shadestack/client/consent` held to its conformance fixture; import `@shadestack/client/consent.css` once.
