# Module manager

A map of the code and tests for installing, switching, trusting and updating modules. Keep it true in the same pull
request as the code it describes.

The module manager installs signed server packages and sandboxed (untrusted) packages, turns modules on and off,
keeps their settings, secrets and consent, and shows their health and outbound calls. Trusted modules run in the API
process; untrusted ones run in a sandbox with only the capabilities they declare. The guides are
[Managing modules](https://docs.shadehq.dev/guide/modules/managing) and
[Untrusted modules](https://docs.shadehq.dev/guide/modules/untrusted); the developer pages are
[Modules](https://docs.shadehq.dev/developers/modules), [Trust](https://docs.shadehq.dev/developers/trust),
[Capabilities](https://docs.shadehq.dev/developers/capabilities) and
[Processes](https://docs.shadehq.dev/developers/processes).

## Code (`shade/modules/packages/packages/`)

| Folder or file | What it holds |
| --- | --- |
| `feature.ts` | The feature's registration. |
| `shared/` | Types and inputs shared with the admin: `modules.ts`, `packages.ts`, `untrusted.ts`, `capabilities.ts`, `catalogue.ts`, `install.ts`, `changelog.ts`, `health.ts`, `processes.ts`, `oauth.ts`, `outbound.ts`, `trust.ts`, `secrets-rotation.ts`, plus `permissions.ts` (`packages.read`, `packages.manage`). |
| `server/modules.ts`, `modules.sql.ts` | Installed modules: list, switch on and off, settings (encrypted secrets), the `getModuleSettings` read. |
| `server/turn-off.ts`, `export-data.ts`, `kept-data.ts` | Impact of a turn-off, turn-off choices, uninstall with a backup, a module's data export. |
| `server/packages.ts`, `package-versions.ts`, `signatures.ts` | Server packages: install, signature checks, staged updates and the kept version. |
| `server/approvals.ts`, `approval-checks.ts`, `trust-info.ts` | Approval of packages (`SHADE_PACKAGE_APPROVAL`, `SHADE_TRUSTED_MODULE_KEYS`) and what the admin shows about trust. |
| `server/untrusted.ts`, `untrusted.sql.ts`, `module-pages.ts` | Sandbox packages and their admin pages. The sandbox itself is in `apps/api/src/sandbox/`. |
| `server/capabilities.ts`, `capability-definitions.ts`, `sandbox-capabilities.ts` | Declared and optional capabilities, their consent and switches. |
| `server/network.ts`, `outbound-limits.ts`, `connections.ts`, `module-socket.ts`, `oauth.ts` | Outbound hosts and limits, long-lived connections, module sockets, the OAuth2 client. |
| `server/process-status.ts`, `health.ts`, `alerts.ts` | Process state, health measured by SHADE, alerts. |
| `server/secrets-rotation.ts` | Sealing every stored secret again after `APP_SECRET` changes. |
| `server/catalogue.ts`, `build-hooks.ts`, `advisories.ts`, `admin-parts.ts`, `manifest.ts` | The module catalogue and first-run step, build hooks, advisories, admin places, the manifest read. |
| `admin/` | `pages/modules.vue`, `pages/setup.vue`, `pages/module-settings/[name].vue`, `pages/module-pages/[name]/[slug].vue`, and the install, turn-off, uninstall, approval, health, processes and outbound-calls components. |

Related code elsewhere:

- `shade/kernel/modules/`: the manifest type (`define.ts`), loader, switches, `requires`, contributions, signing and the
  fault boundary.
- `shade/module-sdk/`: the SDK, its `contract.json` and the changelog written from it.
- `apps/api/src/bootstrap/runtime.ts`: loads server packages at start and reloads untrusted ones after a change.
- `apps/api/src/http/controllers/module-catalog.ts`, `untrusted-modules.ts`: the routes under `/api/packages/*`.
- `apps/admin/modules/shade-installed-modules.ts`: mounts every module's admin pages and locales.
- `shade/test/testing/fixtures/modules/`: core's fixture modules. SHADE ships no module of its own.

## Tests

- Server and shared tests are in `shade/test/modules/packages/packages/`, mirroring the source paths. Each source file above
  has a test of the same name where it has logic, for example `server/package-versions.test.ts`,
  `server/secrets-rotation.test.ts`, `server/untrusted.test.ts` and `server/health.test.ts`.
- Kernel pieces: `shade/test/kernel/modules/` (compatibility, requires, contributions) and
  `shade/test/kernel/vault.test.ts`.
- SDK contract and changelog: `shade/module-sdk/test/sdk.test.ts`.
- Routes and access: `apps/api/test/sweep/access.test.ts`; the rotation command: `apps/api/test/console/rotate-secrets.test.ts`.
- Browser tests: `e2e/` specs for the Modules page (processes, health, secrets rotation warning).

## Decision records

- [0011 Trusted and untrusted plugins](../../../../docs/decisions/0011-trusted-and-untrusted-plugins.md): trust, approval, capabilities, the sandbox.
- [0012 The plugin SDK and how plugins connect](../../../../docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md): the manifest, the SDK contract, `requires`, contributions.
- [0013 Capabilities SHADE gives plugins](../../../../docs/decisions/0013-capabilities-shade-gives-plugins.md): processes, schedules, kv, files, health.
- [0010 Permissions](../../../../docs/decisions/0010-permissions.md): module actions and roles.
- [0007 Postgres and Redis](../../../../docs/decisions/0007-postgres-and-redis.md): secrets, export and `APP_SECRET` rotation.
- [0004 An instance](../../../../docs/decisions/0004-an-instance.md): updates and usage limits.
