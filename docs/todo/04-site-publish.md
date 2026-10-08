# Phase 04 — Astro site and publishing: todo

Implemented already: public API schemas, the SDK (`createShadeClient`, `ShadeApiError`, tests),
`themeToCss`, `resolveLink`/`resolveImage`, `BlockRenderer.astro`, every public/preview/deploy route,
`runMigrations` + the migrate-on-start plugin, site routes (`[...slug]`, 404, preview, sitemap.xml,
robots.txt), Dockerfiles and `docs/deployment.md`.

## 1. Theme → CSS — `packages/blocks/src/theme.ts`
- [ ] `themeToCssVariables` (every variable listed in its JSDoc) + `theme.test.ts`

## 2. Public read models — `packages/core/src/services/public.ts`
- [ ] Private helper: resolve a content tree into `media` + `links` + `PublicSeo`
- [ ] `getPublicSite`
- [ ] `listPublicPages`
- [ ] `getPublicPage`
- [ ] `getPublicMedia`

## 3. Preview — `packages/core/src/preview.ts`, `services/public.ts`
- [ ] `signPreviewToken`, `verifyPreviewToken` + `preview.test.ts` (expiry, tampering, wrong secret)
- [ ] `createPreviewLink`
- [ ] `getPreviewPage`
- [ ] `apps/cms/app/pages/pages/[id].vue` — `preview()`

## 4. Deploys — `packages/core/src/deploy.ts`, `services/deploys.ts`
- [ ] `createDeployTrigger` — debounce, one call per burst, never concurrent, deploys log
      (test with fake timers and an injected fetch)
- [ ] `listDeploys`, `requestDeploy`
- [ ] `apps/cms/app/components/DeployStatus.vue` — fetch, poll, "Deploy now"

## 5. Block rendering — `packages/blocks/src/astro/`
- [ ] `Image.astro` — `<picture>`, srcset per format, focal point
- [ ] `parts/RichTextContent.astro` — whitelisted TipTap JSON renderer
- [ ] `parts/Button.astro` — states
- [ ] `blocks/Hero.astro`, `RichText.astro`, `Cta.astro`, `Features.astro`, `Faq.astro` — variant layouts,
      FAQ JSON-LD, feature icons
- [ ] Theme page live preview (`apps/cms/app/pages/theme.vue`) using `themeToCssVariables`

## 6. Site — `apps/site/src`
- [ ] `components/Header.astro` — full navigation (dropdowns, mobile, CTA, aria-current)
- [ ] `components/Footer.astro` — columns and social links
- [ ] `styles/base.css` — typography details
- [ ] `pages/404.astro` — editable content (optional)

## 7. Deployment
- [ ] Commit the first migration (`pnpm db:generate`) — the CMS image copies `packages/db/migrations`.
- [ ] Try `docker build` for both Dockerfiles, then follow `docs/deployment.md` on a test Coolify server.
- [ ] Decide how to run `create-admin` in production (see docs/todo/01-auth.md).
