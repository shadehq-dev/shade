# Programs

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Programs](https://docs.shadehq.dev/guide/modules/programs) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the programs module’s actions
  `programs.read` and `programs.manage` (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- `shade/modules/programs/programs/shared/programs.ts`: `ProgramDeclaration`, the schema of `program.json`, mirroring
  shade-programs' `src/declaration.ts` (keep both in step): `ProgramName`, `PinnedImage`, `limits`, `ports`,
  `capabilities` (`network.hosts`, `uses`, `personalData`). Also `ProgramStatus` (`pending`, `approved`, `revoked`),
  `ProgramView`, `RegisterProgramInput`, `ApproveProgramInput` (the typed name, the password, and a code or a passkey
  assertion, exactly one) and `ApprovedProgram` (the view, and the raw token only without a host), `ProgramLogsQuery` (`lines`, 1 to 1000,
  200 by default), `ProgramMetricsQuery` (`since`, an ISO time), `ProgramLogs` and `ProgramMetrics`.
- `shade/modules/programs/programs/server/programs.ts` (module `programs`, `shade/exports/modules.ts`):
  - `listPrograms` (`programs.read`).
  - `registerProgram` (`programs.manage`): VALIDATION for a declaration that doesn't parse (one issue per problem), a
    port listed twice (`programs.errors.portTwice`) or a use a module may never hold (`mayHold('package', …)`,
    `programs.errors.useForbidden`) or SHADE doesn't know (`programs.errors.useUnknown`); CONFLICT for an approved
    program (`programs.errors.approvedAlready`). A pending or revoked one is replaced and waits. Audited
    `programs.register`.
  - `programApprovalFactors` and `programPasskeyOptions` (`programs.manage`, a signed-in team member): the admin's
    second factors, and a passkey challenge (`passkeyConfirmationOptions`).
  - `approveProgram(ctx, { auth, headers }, name, input)` (`programs.manage`, a signed-in team member): the typed
    name, then the admin's second factors (FORBIDDEN, `NEEDS_SECOND_FACTOR_FOR_PROGRAM`, without one), five tries per
    quarter hour on the counters port (`PROGRAM_APPROVAL_ATTEMPTS`), then `confirmIdentity` (the team's: password and
    a TOTP, backup code or passkey). Then, under the `programs` lock in one transaction: the token
    (`issueProgramToken`), the row approved, audited `programs.approve` with the image, its digest, the uses and the
    token's prefix. A refusal is audited `programs.approve-failed`. CONFLICT when it is not pending, or a new
    declaration came in since it was read.
  - `revokeProgram` (`programs.manage`): deletes the token (`deleteProgramToken`), the row revoked, audited
    `programs.revoke`; then, with a host, `ctx.programHost.remove`. When the host cannot take it off, the revocation stands
    and the error is the host's (`hostRefusal`); revoking a revoked program still on the host takes it off.
  - `approveProgram` registers the declaration with the host after the commit (`registerOnHost`, trusted); a failure
    is the answer's `hostError`, never a rollback. With a host the answer has no `token` (step H6): every start
    issues one. `registerProgram` also refuses `personalData` without a port
    (`programs.errors.personalDataPort`).
- `shade/modules/programs/programs/server/host.ts` (step H5): `programHostState` (`programs.read`: `{ configured: false }`,
  `{ configured, reachable: false, error }` or the host's programs by name), `startProgram` and `stopProgram`
  (`programs.manage`, approved only; a start registers first when the host answers NOT_FOUND; audited
  `programs.start`, `programs.stop`). `startProgram` (step H6) issues a new token under the `programs` lock
  (`lockPrograms`; owned by the approving admin, CONFLICT `programs.errors.tokenStopped` when they are gone or
  inactive), sends it with `ctx.programHost.start(name, token)` outside any transaction, then in a second transaction makes
  it the program's (`tokenId`), deletes the old one and audits `programs.start` with its prefix; a refused start
  deletes the new token, and a program revoked meanwhile (or revoked and approved again: `approvedAt` differs) keeps
  none of this start's, is stopped, and the answer is CONFLICT `programs.errors.notApproved`. `programLogs` and
  `programMetrics` (`programs.read`, any program SHADE knows, through `ctx.programHost.logs` and `.metrics`, the host's
  errors by `hostRefusal`), `hostRefusal` (the host's error as SHADE's, by key: UNREACHABLE →
  UNAVAILABLE `programs.errors.hostUnreachable`, NOT_FOUND → CONFLICT `notOnHost`, CONFLICT and VALIDATION →
  `hostRefused` with the host's words, TIMEOUT and BAD_GATEWAY → UNAVAILABLE `programTimeout`, `programFailed`),
  `hostOf` (CONFLICT `programs.errors.noHost` without one), `approvedProgram`.
- `shade/modules/programs/programs/server/calls.ts`: `callProgram(ctx, name, request)` for core and trusted modules (the
  module SDK's server entry). A module's context (`moduleOfContext`) needs the `programs` capability
  (`requireCapability`) naming the program, else `permissionRefused('capability.programs', …)`, counted for the
  module. `ProgramRequest` (`shared/programs.ts`): `method` (GET by default), `path`, `port`, `headers` (lower-cased,
  `PROGRAM_CALL_HEADERS` only), `body` (string or bytes, 1 MB, `programs.errors.bodyTooLarge`), `timeoutMs` (100 to
  60 000, 10 000 by default). Answers a `Response` (no body for 204, 205, 304 and HEAD).
- `shade/modules/programs/programs/server/manifest.ts`: the `programs` capability (`ProgramsParamsSchema`, `{ names }`,
  trusted only, a line per name, optional allowed), listed in `shade/exports/manifest-parts.ts`; `ModuleCapabilities`
  and `CAPABILITY_NAMES` in `kernel/modules/capabilities/types.ts`.
- `shade/modules/programs/programs/server/kept-data.ts`: the personal data source `programs` (label
  `privacy.kinds.programs`): every approved program with `personalData`, asked through `ctx.programHost.personalData` with
  `{ email }` (`kept: person`) or `{ accountIds }` (`kept: user`, the ids privacy passes as the sources' third argument);
  the host asks the program at `POST /.well-known/shade/personal-data/find` (`{ records }`) and `…/erase`
  (`{ deleted }`), called only by the host;
  a program that cannot answer fails the lookup or the erase (`programs.errors.personalDataNoHost` without a host).
  It is `outsideDatabase` (`features/privacy`): `erasePersonalData` erases such sources first, outside any
  transaction, then what is kept by account id, then the other sources, so a failing program stops the erase before
  SHADE deletes anything.
  The account data source `programs-accounts` finds nothing and, when an account is deleted, enqueues
  `programs.erase-accounts` in the same transaction (`programAccountErasures`: 8 tries, a minute's backoff, the error
  log when it gives up, and planned again a day later, until it works).
- `shade/modules/programs/programs/server/memory-host.ts`: `memoryProgramHost()`, a host in memory for tests (with the
  tokens starts brought, log lines and samples). The module SDK's testing entry builds `fakeProgramHost(db, answers)`
  on it: each named program approved in the test database and running, answering what the test's function returns.
- What shade-programs (the host, its own repository) does for these, as decided in 0006 point 2:
  - A declaration pins its image by digest, `<image>@sha256:…`; the host pulls that digest, checks Docker holds exactly
    it, scans it with Trivy and runs it. SHADE registers every approved program's declaration with the host; every
    program runs in a plain container as a non-root user, with its limits and confinement, never under gVisor
    (decision 0019 point 7).
  - SHADE's sanctioned call is the host's `POST /v1/programs/:name/call` (`callProgram` above), only to a running
    program, a declared port and a path only.
  - The host keeps the token a start brought in its state file (mode 0600, in a folder of mode 0700) and passes it to
    the container; logs, metrics and each egress decision and call are kept for `SHADE_PROGRAMS_KEEP_DAYS` (14 days by
    default).
- The port, in the kernel (`kernel/ports.ts`): `ProgramHost` (`list`, `register`, `start(name, token)`, `stop`,
  `remove`, `logs`, `metrics`, `call`, `personalData`), `HostedProgram`, `ProgramMetricSample`, `ProgramHostCall`, `ProgramHostAnswer`, `PersonalDataSubject`, `ProgramHostError`
  with its codes; `ctx.programHost` (`kernel/context.ts`).
- The adapter `host`: `apps/api/src/orchestrators/host.ts` (`createHostAdapter({ url, token })`): shade-programs' API
  with `Authorization: Bearer <SHADE_PROGRAMS_TOKEN>` (the program's token in the start's body `{ token }`, never the
  address; `GET …/logs?lines=N` and `…/metrics?since=…`), 15 seconds per request beyond a call's own time; no answer, a
  refused token or an answer without JSON is UNREACHABLE, the host's own refusals keep their code and message. Made once
  in `bootstrap/runtime.ts` (`runtime.programHost`) and put on every context (`http/context.ts`). Its settings,
  `SHADE_PROGRAMS_URL` (http or https) and `SHADE_PROGRAMS_TOKEN` (at least 32 characters), both or neither, are read
  only in `apps/api/src/config.ts` (`config.programHost`); `.env.example` and `deploy/compose.yml` pass them to every
  container role. The host gives a started container the program's token as `SHADE_TOKEN` and SHADE's API address as
  `SHADE_API_URL`, as environment variables passed to `docker run` by name only, never on a command line.
- `shade/modules/programs/programs/server/alerts.ts`: the security alert rule `programs` (`programs.approve`,
  `programs.revoke`).
- `shade/modules/programs/programs/server/programs.sql.ts`: `programs` (name pk, description, declaration jsonb,
  image_digest, status `program_status`, approved_by → team member set null, approved_at, token_id → `api_tokens` set
  null, created_at, updated_at)), with the token kind `program` and
  `api_tokens.actions`.
- The token, in `modules/team/team`: `ApiTokenKind` gains `program` (never accepted by `CreateApiTokenInput`);
  `issueProgramToken` and `deleteProgramToken` (`team/server/index.ts`). `resolveApiToken` accepts a program token
  on the `content` and `data` surfaces (its preset), never `mcp`, and returns `programActor(name, actions)`, while its owner
  (the approving admin) is active. `revokeApiToken` refuses one (FORBIDDEN): it goes with its program.
- The actor, in the kernel: `Role` gains `program`; `programActor` (`kernel/actor.ts`, id `SYSTEM_ACTOR_ID`, name
  `program:<name>`, with `program` and `uses`); `can()` gives it exactly its `uses`, registered and never
  above `CEILINGS.program`; `assertSignedIn` refuses it. `programs.read` and `programs.manage` are core actions
  in the `admin` and `in-person` classes, so no module, program, token or AI holds them. A person's name
  may not start with `program:`. The API does not count a program's refusals as an account's.
- The admin screen: `shade/modules/programs/programs/admin/pages/programs.vue` and
  `components/ProgramApprovalModal.vue` (the passkey through `usePasskeyAssertion`), texts under `programs.*`; its
  sidebar entry `app.nav.programs`. The API tokens screen shows a program's token as acting as the program, with a
  link to Programs instead of **Revoke**.
- API (`apps/api/src/http/controllers/programs.ts`, mounted at `/api/programs`, with the session):
  - `GET /api/programs`, `POST /api/programs` (`{ declaration }`)
  - `GET /api/programs/approve/factors`, `POST /api/programs/approve/options`
  - `POST /api/programs/:name/approve` (201, `{ program, token, hostError? }`), `POST /api/programs/:name/revoke`
  - `GET /api/programs/host`, `POST /api/programs/:name/start` (202), `POST /api/programs/:name/stop`
  - `GET /api/programs/:name/logs?lines=N`, `GET /api/programs/:name/metrics?since=…`
- The admin screen gains the **On the host** column, **Start** and **Stop**, the notices for no host or one that
  doesn't answer (texts `programs.host.*`), and reads the host again every 3 seconds while a program gets or scans its
  image. While a start or a stop runs, its button shows it is working: the host answers a stop once the container
  stopped. **Logs** opens `components/ProgramLogsModal.vue` (texts `programs.logs.*`) for any program the host has.

## Tests

- `shade/test/modules/programs/server/programs.test.ts` (Postgres): the actions stay with admins (refused for an editor,
  a custom role, an AI account, a module's, the system's and a program's own actor; never assignable, never a
  module's, never MCP's); a declaration's shape, ports and uses checked, each problem by itself; registering as
  pending, audited, no token; approving only with the name typed and the password with a second factor, five tries;
  the token on the content and data APIs (not MCP) as `programActor` with exactly its uses, its work audited as
  `program:model`, the `programs` alert raised, listed with the tokens but not revoked there; revoking with the token,
  and a new declaration waiting again; the token ending with its owner's account; the declaration handed to the host
  as trusted when approved (without a token in the answer) and taken off when revoked, and an approval that stands
  when the host is down.
- `shade/test/modules/programs/server/host.test.ts` (Postgres, the memory host): without a host, approved but never run or
  called; started (registered first) and stopped, audited, admins only, a host that doesn't answer a state on the
  screen and UNAVAILABLE for a change; revoked and taken off later when the host was down; personal data without a
  port refused; calls through the host as a `Response`, with the rules on path, headers, body and time and the host's
  errors in SHADE's words, only to approved programs, and a module only to the programs its capability names; a
  program's personal data found, exported and erased by address and by the accounts' ids (read before the account
  goes), a lookup failing rather than leaving a program out, and an account's deletion erasing through the job. Step
  H6: a new token at every start, handed to the host, the old one refused, a refused start keeping the program's
  token, revoking ending it, audited by prefix only; a start refused when the approving admin is gone, and no token
  kept for a program revoked while it starts; logs and metrics for admins, with the host's errors; an erase asking
  the program first, stopping before SHADE deletes anything when it fails, and finishing when asked again.
- `shade/module-sdk/test/testing.programs.test.ts`: `fakeProgramHost` answering a module's calls as the test chose, its
  capability still in charge, and an echo by default.
- `apps/api/test/orchestrators/host.test.ts`: the adapter's requests with the token (the program's token in the
  start's body only), logs and metrics, and its errors.
- `apps/api/test/config.test.ts`: `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN`, both or neither.
- `apps/api/test/sweep/access-table.ts`: the eleven routes, admins only.
- `shade/test/contract/service-access.ts`: each program checks its permission first.
- `shade/test/modules/errors/errors/server/alerts.test.ts`: the `programs` rule, throttled like the others.
- `shade/test/kernel/modules/loader.test.ts`: `programs.*` is never a module's.
- `e2e/tests/programs.spec.ts`: a declaration that is not JSON and one with a forbidden use refused with the reason;
  a pasted declaration waiting; the dialog asking for a passkey first; approved with the password, a passkey and the
  name; no token shown, since the instance has a host; on the host (a stand-in, `e2e/fake-host.ts`, which every
  browser test's API is pointed at) stopped, started (the stand-in keeps the token the start brought and its log says
  the content API answered it 200), its log and use read, and stopped again; revoked, and the program off the host.
