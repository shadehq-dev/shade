# 0071 — Security testing built into SHADE and its releases

**Status: Proposed** (October 2026). Recorded with Dimitri on 19 October 2026. The tools it names are new to SHADE's
pipeline and are added only once Dimitri approves them (CLAUDE.md: ask before adding a dependency); none of them goes
into the image clients run.

**Being built** (20 October 2026), the parts in SHADE's code; Proposed until they are reviewed:
- Point 1: `apps/api/src/routes/access.test.ts` calls every route the app serves (both roles, core's fixture plugins,
  one of the test's own with a signed webhook, and an uploaded plugin through the sandbox's wrapper) as nobody, a
  visitor, an editor, an editor with a custom role, read and build tokens, data tokens (write, read only, and one whose
  owner may only read), an MCP token and one whose owner is no longer an ai user, and an admin, against
  `apps/api/src/routes/access-table.ts`. Collection routes are called again on a collection the custom role and the
  data tokens were not given; review requests, schedules and visitor notes also on real rows (another visitor's note
  too); MCP with a real `tools/list`. The OpenAPI document's routes are all among them, the public role serves none
  of the admin role's, an uploaded plugin hears its caller on session routes only, and a route for every method fails
  unless it is known middleware. Next to it, `shade/exports/service-access.test.ts` holds every function that
  `@shadestack/core/services` and the plugin SDK export whose first parameter is a context or a database (found by the
  type checker; a context in a later parameter and the `run` of an exported job object are left to the route sweep)
  to `shade/exports/service-access.ts`: it refuses nobody (and an editor whose role grants nothing) before it reads or
  writes anything, or says why it needs no actor, or, taking a database and no actor, why its callers check first.
  Each call sends input that passes the route's schema (the controllers parse first), so the permission check is what
  answers.
- Point 2: `deploy/compose.yml`, held by `scripts/deploy-template.test.ts` (through `docker compose config`), and
  `pnpm deploy:smoke`, which starts a built image with exactly those settings and checks both roles, `security.txt`,
  `create-admin`, signing in and an upload. In CI's `image` job (and locally) until the release pipeline exists.
- Point 3: `/.well-known/security.txt` on every role (`apps/api/src/http/security-txt.ts`; `SHADE_SECURITY_CONTACT`,
  RG Digital's `info@rg-digital.dev` by default; it expires a year after the day it is asked for, and names the
  admin's address as canonical); `SECURITY.md` in each repository.
- Point 4: `pnpm security:audit` (`scripts/dependency-audit.mjs`, reasons in `dependency-audit.json`; the workspace
  runs it on its lockfile for the site and the plugins) and gitleaks (`pnpm security:scan secrets`) locally and in every
  repository's CI. OSV-Scanner and Semgrep are not added: they wait for Dimitri's approval.
- Point 5: Trivy on the image and the Dockerfile (`pnpm security:scan image <image>`, `… config`; CI's `image` job).
  hadolint waits for approval. gitleaks and Trivy run as their official images pinned by digest, never installed.
- Points 6 to 8 need the staging instance, the release pipeline (0046) or people: not built yet.

## Context
SHADE's security is tested in its code: since 0053 every decision has a threat model whose rows name the tests that
prove them, architecture tests hold rules such as the layers (0048) and Better Auth's bounds (0069), and the API has
rate limits, origin checks, webhook signatures and a strict Content Security Policy for the admin. What nothing checks
yet:

- **Access control as a whole.** Each route's own tests check the roles that route was written for. Nothing checks
  every route against every kind of actor SHADE has (anonymous, visitor, editor, custom role, read, data, API and MCP
  tokens, the plugin actor, admin), so a new route that forgets its check, or an old one changed, passes unless its
  author thought of it. Broken access control is the most common serious hole in web applications.
- **What SHADE is built from:** known vulnerabilities in the npm tree beyond Better Auth, in the image's operating
  system packages, and secrets committed by mistake.
- **A running instance**: the deployment's settings, the proxy, the server, and attacks across many requests.
- **The deployment itself**: the image runs as a non-root user from a pinned base, but how a client's containers are
  run (read-only filesystem, dropped capabilities, no database port) is set by hand per instance, and nothing in the
  repository says what it must be.

The practice around this (where to test, how often, manual sessions with Kali Linux, hardening a server) is in
shade-docs, section *Security*. This decision is what SHADE's repository and release pipeline get.

## Decision
1. **An access-control test for every route.** In `apps/api`, a test builds the real app, lists every route it serves
   (the OpenAPI document of 0039 plus the routes it leaves out, such as Better Auth's and the plugins' dispatchers),
   and calls each as every kind of actor against a table of expected answers (200, 401, 403, 404). A route missing
   from the table fails the test, so every new route is decided on purpose. The table is data next to the test, so a
   review sees each route's access at a glance. Plugin routes are covered through the fixture plugins, with grants.
   No new dependency.
2. **A deployment template in the repository.** `deploy/` holds the production setup an instance starts from (a
   compose file Coolify can use): no published database port, a read-only filesystem for the API with writable
   volumes only for uploads and plugin packages and a `tmpfs` for `/tmp`, all capabilities dropped,
   `no-new-privileges`, memory and CPU limits, the `admin` and `public` roles as separate containers. A test reads the
   template and fails when one of these settings goes; the release pipeline starts the built image with exactly these
   settings and runs a smoke test against it, so a change that makes SHADE write outside its volumes fails before
   release.
3. **`/.well-known/security.txt`** (RFC 9116), served by the API with the contact an instance sets (default RG
   Digital's), an expiry date and the preferred languages (Dutch, English), so whoever finds a hole knows where to
   report it. Each of SHADE's repositories gets a `SECURITY.md` saying the same.
4. **Checks on every change** (locally until CI is back, then in CI on every pull request, for SHADE, the site and
   the official plugins):
   - `pnpm audit --prod` and **OSV-Scanner** on the lockfiles, failing on a known high or critical vulnerability
     that has no recorded reason;
   - **gitleaks** for committed secrets;
   - **Semgrep** with its TypeScript and Node rules, failing on new findings (existing ones reviewed once and
     recorded in a baseline that only shrinks, as the architecture baseline does).
5. **Checks on every build of the image:** **Trivy** (operating system and Node packages, misconfiguration) and
   **hadolint** (the Dockerfile). A high or critical finding with a fix available fails the build.
6. **Weekly against a staging instance** (the Coolify test instance of *Before launch*, with made-up data), from the
   release pipeline: **OWASP ZAP**'s baseline scan and its API scan from the OpenAPI document, signed in as a test
   admin and a test visitor; **Schemathesis** against the same document; **nuclei**'s safe templates; Trivy on the
   released image. Findings open issues; they don't block a release by themselves until each has been looked at once.
7. **Release gates** (0046's pipeline, and the manual release steps until it exists): no unreviewed Better Auth
   advisory (0069), Trivy clean of fixable high findings on the release image, the access-control test and the
   threat-model tests green, the deployment template's smoke test passed.
8. **An external penetration test** before the first client launches and then yearly, given the threat models and
   the access-control table as its starting point. Its report is kept with the release it tested; each finding is
   fixed with a test, as any security fix in SHADE is.

## Earlier decisions and what changes
Once this is accepted:
- **0046** (release infrastructure, proposed): its pipeline runs points 5–7.
- **0017** (one image for every client): the one image is scanned on every build and started with the template's
  settings before release.
- **0039** (the OpenAPI document): it drives the access-control test, ZAP's API scan and Schemathesis, so a route
  missing from it is either listed in the test's own list or fails.
- **0054** (the error log and alerts): sessions against staging check that alerts fire, so detection is tested too.
- **0044** (installed plugins): the official plugins' repositories get the checks of point 4.
- **0069**: unchanged; its advisory check becomes one of the release gates.

## Consequences
- Every new route needs a line in the access table; that is the point.
- The pipeline needs the tools as pinned binaries or containers (Trivy, gitleaks, OSV-Scanner, Semgrep, hadolint,
  ZAP, Schemathesis, nuclei). They run in CI and on RG Digital's runner, never in a client's image.
- A staging instance is needed for point 6; it is the Coolify test instance already on the *Before launch* list.
- Some findings will be noise; the baselines and the first-look rule in point 6 keep that from blocking work.

## Threat model
| A risk | What catches it | Proven by |
| --- | --- | --- |
| A new or changed route that forgets its permission check | The access-control test: every route against every actor, a route without an expected answer fails | `apps/api/src/routes/access.test.ts` with `access-table.ts` (every actor, a second collection, real rows, uploaded plugins, MCP calls); `shade/exports/service-access.test.ts` (every exported function taking a context or a database: refuses before it reads, or says why not) |
| A known vulnerability in a dependency or the image's system packages | `pnpm audit` and OSV-Scanner on every change; Trivy on every build and weekly on the released image | `pnpm security:audit` (`scripts/dependency-audit.test.ts`); Trivy in CI's `image` job and `pnpm security:scan image`. Not yet: OSV-Scanner, the weekly scan |
| A secret committed to a repository | gitleaks on every change | gitleaks in every repository's CI (no token left in its checkout; `scripts/ci-security.test.ts`) and `pnpm security:scan secrets` |
| An unsafe code pattern (a query or redirect built from input) | Semgrep on every change; the threat-model tests for the parts they cover | The threat-model tests. Not yet: Semgrep |
| An instance run with weaker settings than intended (a database port open, root, a writable filesystem) | The deployment template and its test; the release smoke test with the template's settings; the hardening checklist | `scripts/deploy-template.test.ts`; `pnpm deploy:smoke` (CI's `image` job, run even when a scan before it fails: `scripts/ci-security.test.ts`) |
| Input that crashes an endpoint or slips past validation | Schemathesis from the OpenAPI document, weekly on staging | Not yet (staging) |
| Header, cookie, CSP or CORS mistakes behind the real proxy | ZAP on staging; the manual checklist | Not yet (staging); the manual checklist in shade-docs |
| A hole nobody knew to test for | The yearly external test; `security.txt` and `SECURITY.md` for outside reports | `apps/api/src/http/security-txt.test.ts`; `SECURITY.md` in every repository. The external test is a person's |
| An attack nobody notices | Sessions on staging check that SHADE's alerts reach an admin (0054) | Not yet (staging) |

## Revisit when
- CI is back on GitHub Actions: points 4 and 5 move from local runs to every pull request.
- 0046's runner exists: points 5–7 move into it.
- A tool proves too noisy to act on, or a better one replaces it.
