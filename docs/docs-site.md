# Docs site

These pages are the Markdown in the repository's `docs/` folder, published as a website at
`https://shade-docs.rg-digital.dev`. The site is `apps/docs`: [Docus](https://docus.dev) (Nuxt, Nuxt UI and Nuxt
Content), built as static files by Cloudflare Pages after every merge to `main`, behind Cloudflare Access.

## Writing

- Every page is a Markdown file in `docs/`. A folder becomes a section in the sidebar; its `index.md` is the
  section's first page (`docs/decisions/index.md` is `/decisions`).
- Start a page with `# Title`. On the site that heading becomes the page title (shown once, above the content).
- Link to other pages with relative links to the `.md` file, as on GitHub: `[0017](0017-one-image-every-client.md)`.
  The site turns them into its own paths (`apps/docs/markdown.ts`).
- `docs/index.md` is the site's home page and uses Nuxt UI components; keep the other pages plain Markdown.
- `docs/archive/` is not published.
- A change that changes what users can do updates its page in the same pull request.

## Running it locally

```sh
pnpm --filter @shadecms/docs dev        # http://localhost:3100, follows edits in docs/
pnpm --filter @shadecms/docs generate   # the static site in apps/docs/.output/public
```

Parsed pages are cached by their content (`apps/docs/.data`). After changing `apps/docs/markdown.ts`, delete that
folder so every page is parsed again.

## Cloudflare Pages (once)

1. **Workers & Pages → Create → Pages → Connect to Git.** Choose the `shadecms/shade` repository (the Cloudflare
   GitHub app needs access to it).
2. **Build settings**
   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | `pnpm --filter @shadecms/docs generate` |
   | Build output directory | `apps/docs/.output/public` |
   | Root directory | *(empty: the repository root, so the workspace and `docs/` are there)* |
3. **Environment variables** (Production): `NODE_VERSION` = `22`, `PNPM_VERSION` = `10.33.0` (the repository's
   `packageManager`).
4. **Settings → Builds → Build watch paths:** include `docs/*`, `apps/docs/*`, `pnpm-lock.yaml`, so a change to
   the CMS alone does not rebuild the docs.
5. **Settings → Builds → Preview deployments:** None. Other branches then get no public preview URL.
6. **Custom domains → Set up a custom domain:** `shade-docs.rg-digital.dev`. Cloudflare adds the DNS record,
   because the zone is on Cloudflare.

## Cloudflare Access (once)

Without this the site is public. The project's `*.pages.dev` address must be protected too, or it is a way around.

1. **Zero Trust → Settings → Authentication → Login methods:** add **One-time PIN** (a code by email).
2. **Zero Trust → Access → Applications → Add an application → Self-hosted**, named "SHADE docs", with three
   public hostnames:
   - `shade-docs.rg-digital.dev`
   - `<project>.pages.dev`
   - `*.<project>.pages.dev`
3. **Policy:** action *Allow*, include *Emails*: the addresses that may read the docs.
4. Check it in a private window: every address asks for the code first.

## When a build fails

The build log is under the project's **Deployments** in Cloudflare. The same build runs locally with
`pnpm --filter @shadecms/docs generate`. CI does not build the docs; Cloudflare's build is the check.
