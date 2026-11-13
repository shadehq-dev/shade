# @shadestack/nuxt

The Nuxt adapter has a version line of its own (decision 0009 point 7): a release says which SHADE versions it supports
(its peer range on `@shadestack/client`, `@shadestack/render` and `@shadestack/interactions`) and which Nuxt
versions. `pnpm release:packages` refuses to publish a version without a section here.

## 0.1.0

Not released yet.

- The first release: SHADE's tree renderer and read client for Nuxt (decision 0017), for SHADE `^0.1.0`.
- The preview route: the module gives `/preview` its headers and policy; `readPreview` and `shadePreviewHeaders` for
  its server route. The rebuild route for SHADE's build hook (`POST /shade-rebuild`, `SHADE_REBUILD_TOKEN`) clears
  Nitro's cached pages.
