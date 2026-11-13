# Services

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Services](https://docs.shadehq.dev/guide/plugins/services) in the docs is made of in the code, and its tests.

## Code

- `shade/features/services/shared/services.ts`: `ServiceDeclaration`, the schema of `service.json`, mirroring
  shade-services' `src/declaration.ts` (keep both in step): `ServiceName`, `PinnedImage`, `limits`, `ports`,
  `capabilities` (`network.hosts`, `uses`, `personalData`). Also `ServiceStatus` (`pending`, `approved`, `revoked`),
  `ServiceView`, `RegisterServiceInput`, `ApproveServiceInput` (the typed name, the password, and a code or a passkey
  assertion, exactly one) and `ApprovedService` (the view, and the raw token only without a host), `ServiceLogsQuery` (`lines`, 1 to 1000,
  200 by default), `ServiceMetricsQuery` (`since`, an ISO time), `ServiceLogs` and `ServiceMetrics`.
- `shade/features/services/server/services.ts` (management layer, `scripts/architecture/map.ts`):
  - `listServices` (`services.read`).
  - `registerService` (`services.manage`): VALIDATION for a declaration that doesn't parse (one issue per problem), a
    port listed twice (`services.errors.portTwice`) or a use a plugin may never hold (`isForbiddenToPlugins`,
    `services.errors.useForbidden`) or SHADE doesn't know (`services.errors.useUnknown`); CONFLICT for an approved
    service (`services.errors.approvedAlready`). A pending or revoked one is replaced and waits. Audited
    `services.register`.
  - `serviceApprovalFactors` and `servicePasskeyOptions` (`services.manage`, a signed-in team member): the admin's
    second factors, and a passkey challenge (`passkeyConfirmationOptions`).
  - `approveService(ctx, { auth, headers }, name, input)` (`services.manage`, a signed-in team member): the typed
    name, then the admin's second factors (FORBIDDEN, `NEEDS_SECOND_FACTOR_FOR_SERVICE`, without one), five tries per
    quarter hour on the counters port (`SERVICE_APPROVAL_ATTEMPTS`), then `confirmIdentity` (the team's: password and
    a TOTP, backup code or passkey). Then, under the `services` lock in one transaction: the token
    (`issueServiceToken`), the row approved, audited `services.approve` with the image, its digest, the uses and the
    token's prefix. A refusal is audited `services.approve-failed`. CONFLICT when it is not pending, or a new
    declaration came in since it was read.
  - `revokeService` (`services.manage`): deletes the token (`deleteServiceToken`), the row revoked, audited
    `services.revoke`; then, with a host, `ctx.serviceHost.remove`. When the host cannot take it off, the revocation stands
    and the error is the host's (`hostRefusal`); revoking a revoked service still on the host takes it off.
  - `approveService` registers the declaration with the host after the commit (`registerOnHost`, trusted); a failure
    is the answer's `hostError`, never a rollback. With a host the answer has no `token` (step H6): every start
    issues one. `registerService` also refuses `personalData` without a port
    (`services.errors.personalDataPort`).
- `shade/features/services/server/host.ts` (step H5): `serviceHostState` (`services.read`: `{ configured: false }`,
  `{ configured, reachable: false, error }` or the host's services by name), `startService` and `stopService`
  (`services.manage`, approved only; a start registers first when the host answers NOT_FOUND; audited
  `services.start`, `services.stop`). `startService` (step H6) issues a new token under the `services` lock
  (`lockServices`; owned by the approving admin, CONFLICT `services.errors.tokenStopped` when they are gone or
  inactive), sends it with `ctx.serviceHost.start(name, token)` outside any transaction, then in a second transaction makes
  it the service's (`tokenId`), deletes the old one and audits `services.start` with its prefix; a refused start
  deletes the new token, and a service revoked meanwhile (or revoked and approved again: `approvedAt` differs) keeps
  none of this start's, is stopped, and the answer is CONFLICT `services.errors.notApproved`. `serviceLogs` and
  `serviceMetrics` (`services.read`, any service SHADE knows, through `ctx.serviceHost.logs` and `.metrics`, the host's
  errors by `hostRefusal`), `hostRefusal` (the host's error as SHADE's, by key: UNREACHABLE →
  UNAVAILABLE `services.errors.hostUnreachable`, NOT_FOUND → CONFLICT `notOnHost`, CONFLICT and VALIDATION →
  `hostRefused` with the host's words, TIMEOUT and BAD_GATEWAY → UNAVAILABLE `serviceTimeout`, `serviceFailed`),
  `hostOf` (CONFLICT `services.errors.noHost` without one), `approvedService`.
- `shade/features/services/server/calls.ts`: `callService(ctx, name, request)` for core and trusted plugins (the
  plugin SDK's server entry). A plugin's context (`pluginOfContext`) needs the `services` capability
  (`requireCapability`) naming the service, else `permissionRefused('capability.services', …)`, counted for the
  plugin. `ServiceRequest` (`shared/services.ts`): `method` (GET by default), `path`, `port`, `headers` (lower-cased,
  `SERVICE_CALL_HEADERS` only), `body` (string or bytes, 1 MB, `services.errors.bodyTooLarge`), `timeoutMs` (100 to
  60 000, 10 000 by default). Answers a `Response` (no body for 204, 205, 304 and HEAD).
- `shade/features/services/server/manifest.ts`: the `services` capability (`ServicesParamsSchema`, `{ names }`,
  trusted only, a line per name, optional allowed), listed in `shade/exports/manifest-parts.ts`; `PluginCapabilities`
  and `CAPABILITY_NAMES` in `kernel/plugins/capabilities/types.ts`.
- `shade/features/services/server/kept-data.ts`: the personal data source `services` (label
  `privacy.kinds.services`): every approved service with `personalData`, asked through `ctx.serviceHost.personalData` with
  `{ email }` (`kept: person`) or `{ userIds }` (`kept: user`, the ids privacy passes as the sources' third argument);
  a service that cannot answer fails the lookup or the erase (`services.errors.personalDataNoHost` without a host).
  It is `outsideDatabase` (`features/privacy`): `erasePersonalData` erases such sources first, outside any
  transaction, then what is kept by account id, then the other sources, so a failing service stops the erase before
  SHADE deletes anything.
  The account data source `services-accounts` finds nothing and, when an account is deleted, enqueues
  `services.erase-accounts` in the same transaction (`serviceAccountErasures`: 8 tries, a minute's backoff, the error
  log when it gives up).
- `shade/features/services/server/memory-host.ts`: `memoryServiceHost()`, a host in memory for tests (with the
  tokens starts brought, log lines and samples). The plugin SDK's testing entry builds `fakeServiceHost(db, answers)`
  on it: each named service approved in the test database and running, answering what the test's function returns.
- The port, in the kernel (`kernel/ports.ts`): `ServiceHost` (`list`, `register`, `start(name, token)`, `stop`,
  `remove`, `logs`, `metrics`, `call`, `personalData`), `HostedService`, `ServiceMetricSample`, `ServiceHostCall`, `ServiceHostAnswer`, `PersonalDataSubject`, `ServiceHostError`
  with its codes; `ctx.serviceHost` (`kernel/context.ts`).
- The adapter `host`: `apps/api/src/orchestrators/host.ts` (`createHostAdapter({ url, token })`): shade-services' API
  with `Authorization: Bearer <SHADE_SERVICES_TOKEN>` (the service's token in the start's body `{ token }`, never the
  address; `GET …/logs?lines=N` and `…/metrics?since=…`), 15 seconds per request beyond a call's own time; no answer, a
  refused token or an answer without JSON is UNREACHABLE, the host's own refusals keep their code and message. Made once
  in `bootstrap/runtime.ts` (`runtime.serviceHost`) and put on every context (`http/context.ts`). Its settings,
  `SHADE_SERVICES_URL` (http or https) and `SHADE_SERVICES_TOKEN` (at least 32 characters), both or neither, are read
  only in `apps/api/src/config.ts` (`config.serviceHost`); `.env.example` and `deploy/compose.yml` pass them to every
  container role.
- `shade/features/services/server/alerts.ts`: the security alert rule `services` (`services.approve`,
  `services.revoke`).
- `shade/features/services/server/services.sql.ts`: `services` (name pk, description, declaration jsonb,
  image_digest, status `service_status`, approved_by → team member set null, approved_at, token_id → `api_tokens` set
  null, created_at, updated_at); migration `0028_services`, which also adds the token kind `service` and
  `api_tokens.actions`.
- The token, in `features/team`: `ApiTokenKind` gains `service` (never accepted by `CreateApiTokenInput`);
  `issueServiceToken` and `deleteServiceToken` (`team/server/index.ts`). `resolveApiToken` accepts a service token
  where a read or data token is required, never for MCP, and returns `serviceActor(name, actions)`, while its owner
  (the approving admin) is active. `revokeApiToken` refuses one (FORBIDDEN): it goes with its service.
- The actor, in the kernel: `Role` gains `service`; `serviceActor` (`kernel/actor.ts`, id `SYSTEM_ACTOR_ID`, name
  `service:<name>`, with `service` and `uses`); `can()` gives it exactly its `uses`, registered and never
  `isForbiddenToPlugins`; `assertSignedIn` refuses it. `services.read` and `services.manage` are core actions,
  in `PLUGIN_FORBIDDEN_PREFIXES` (`services.`), the kernel's `ADMIN_ONLY_PREFIXES` and `MCP_FORBIDDEN_ACTIONS`. A person's name
  may not start with `service:`. The API does not count a service's refusals as an account's.
- The admin screen: `shade/features/services/admin/pages/services.vue` and
  `components/ServiceApprovalModal.vue` (the passkey through `usePasskeyAssertion`), texts under `services.*`; its
  sidebar entry `app.nav.services`. The API tokens screen shows a service's token as acting as the service, with a
  link to Services instead of **Revoke**.
- API (`apps/api/src/http/controllers/services.ts`, mounted at `/api/services`, with the session):
  - `GET /api/services`, `POST /api/services` (`{ declaration }`)
  - `GET /api/services/approve/factors`, `POST /api/services/approve/options`
  - `POST /api/services/:name/approve` (201, `{ service, token, hostError? }`), `POST /api/services/:name/revoke`
  - `GET /api/services/host`, `POST /api/services/:name/start` (202), `POST /api/services/:name/stop`
  - `GET /api/services/:name/logs?lines=N`, `GET /api/services/:name/metrics?since=…`
- The admin screen gains the **On the host** column, **Start** and **Stop**, the notices for no host or one that
  doesn't answer (texts `services.host.*`), and reads the host again every 3 seconds while a service gets or scans its
  image. **Logs** opens `components/ServiceLogsModal.vue` (texts `services.logs.*`) for any service the host has.

## Tests

- `shade/test/features/services/server/services.test.ts` (Postgres): the actions stay with admins (refused for an editor,
  a custom role, an AI account, a plugin's, the system's and a service's own actor; never assignable, never a
  plugin's, never MCP's); a declaration's shape, ports and uses checked, each problem by itself; registering as
  pending, audited, no token; approving only with the name typed and the password with a second factor, five tries;
  the token on the content and data APIs (not MCP) as `serviceActor` with exactly its uses, its work audited as
  `service:model`, the `services` alert raised, listed with the tokens but not revoked there; revoking with the token,
  and a new declaration waiting again; the token ending with its owner's account; the declaration handed to the host
  as trusted when approved (without a token in the answer) and taken off when revoked, and an approval that stands
  when the host is down.
- `shade/test/features/services/server/host.test.ts` (Postgres, the memory host): without a host, approved but never run or
  called; started (registered first) and stopped, audited, admins only, a host that doesn't answer a state on the
  screen and UNAVAILABLE for a change; revoked and taken off later when the host was down; personal data without a
  port refused; calls through the host as a `Response`, with the rules on path, headers, body and time and the host's
  errors in SHADE's words, only to approved services, and a plugin only to the services its capability names; a
  service's personal data found, exported and erased by address and by the accounts' ids (read before the account
  goes), a lookup failing rather than leaving a service out, and an account's deletion erasing through the job. Step
  H6: a new token at every start, handed to the host, the old one refused, a refused start keeping the service's
  token, revoking ending it, audited by prefix only; a start refused when the approving admin is gone, and no token
  kept for a service revoked while it starts; logs and metrics for admins, with the host's errors; an erase asking
  the service first, stopping before SHADE deletes anything when it fails, and finishing when asked again.
- `shade/plugin-sdk/test/testing.services.test.ts`: `fakeServiceHost` answering a plugin's calls as the test chose, its
  capability still in charge, and an echo by default.
- `apps/api/test/orchestrators/host.test.ts`: the adapter's requests with the token (the service's token in the
  start's body only), logs and metrics, and its errors.
- `apps/api/test/config.test.ts`: `SHADE_SERVICES_URL` and `SHADE_SERVICES_TOKEN`, both or neither.
- `apps/api/test/sweep/access-table.ts`: the eleven routes, admins only.
- `shade/test/contract/service-access.ts`: each service checks its permission first.
- `shade/test/features/errors/server/alerts.test.ts`: the `services` rule, throttled like the others.
- `shade/test/kernel/plugins/loader.test.ts`: `services.*` is never a plugin's.
- `e2e/tests/services.spec.ts`: a declaration that is not JSON and one with a forbidden use refused with the reason;
  a pasted declaration waiting; the dialog asking for a passkey first; approved with the password, a passkey and the
  name; no token shown, since the instance has a host; on the host (a stand-in, `e2e/fake-host.ts`, which every
  browser test's API is pointed at) stopped, started (the stand-in keeps the token the start brought and its log says
  the content API answered it 200), its log and use read, and stopped again; revoked, and the service off the host.
