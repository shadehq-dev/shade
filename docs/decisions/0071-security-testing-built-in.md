# 0071 — Security testing built into SHADE and its releases

**Status: Proposed** (October 2026). Recorded with Dimitri on 19 October 2026. The tools it names are new to SHADE's
pipeline and are added only once Dimitri approves them (CLAUDE.md: ask before adding a dependency); none of them goes
into the image clients run.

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
| A risk | What catches it |
| --- | --- |
| A new or changed route that forgets its permission check | The access-control test: every route against every actor, a route without an expected answer fails |
| A known vulnerability in a dependency or the image's system packages | `pnpm audit` and OSV-Scanner on every change; Trivy on every build and weekly on the released image |
| A secret committed to a repository | gitleaks on every change |
| An unsafe code pattern (a query or redirect built from input) | Semgrep on every change; the threat-model tests for the parts they cover |
| An instance run with weaker settings than intended (a database port open, root, a writable filesystem) | The deployment template and its test; the release smoke test with the template's settings; the hardening checklist |
| Input that crashes an endpoint or slips past validation | Schemathesis from the OpenAPI document, weekly on staging |
| Header, cookie, CSP or CORS mistakes behind the real proxy | ZAP on staging; the manual checklist |
| A hole nobody knew to test for | The yearly external test; `security.txt` and `SECURITY.md` for outside reports |
| An attack nobody notices | Sessions on staging check that SHADE's alerts reach an admin (0054) |

## Revisit when
- CI is back on GitHub Actions: points 4 and 5 move from local runs to every pull request.
- 0046's runner exists: points 5–7 move into it.
- A tool proves too noisy to act on, or a better one replaces it.
