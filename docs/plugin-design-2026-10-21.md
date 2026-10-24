# SHADE plugins: trust, capabilities, the worker container role and processes (Phase 2 design)

Status: agreed with Dimitri on 21 October 2026. The scaffold of section 7 landed (shade#330); the logic is built PR by PR in the order of 7.1, each reviewed by Dimitri.

Sources: code on `main` at `2d9e7ac7`; the accepted decision records 0001–0020 (`shadehq-dev/shade` main,
`docs/decisions/`, accepted 21 October 2026, and 0003, 0004, 0007, 0008, 0009, 0010 and 0019 amended the same day); the glossary (shade-docs `content/3.developers/0.glossary.md`); CLAUDE.md
"Glossary (21 October 2026)". Where they and an earlier draft of this design differed, the records win; the last
section lists what changed.

Words follow the glossary, and code names follow its *Code names* table (0004 point 18). This work lands on top of
naming PRs 2–4, so the kernel's paths are written `shade/kernel/`, with `manifest-parts.ts`, `manifest.ts`,
`ManifestPart` and `CORE_PARTS`. Where a rename comes in a later naming PR, today's name is given beside the new one:
`asPlugin` (the plugin's own actor) is today's `asPluginItself` until PR 12. Code that exists today and that no
settled name covers is named as it is today.

---

## 1. Summary

Plugins are trusted or untrusted, and SHADE decides which; a plugin never does.
- **Trusted** means a server package (format 2) signed by a key in `SHADE_TRUSTED_PLUGIN_KEYS`, or approved by an admin through a new flow. The operator switches that flow on per instance with `SHADE_PLUGIN_APPROVAL=true`. A trusted plugin runs inside the API's process.
- **Untrusted** means a sandbox package (format 1). It runs in the sandbox (`workerd`) behind the gate and the bridge, exactly as today.
- Trust is worked out from the package and the instance's state: the keys in the environment and the approvals table. Nothing in a manifest or package is read for it. A `trust` key in either is refused as unknown.

One `capabilities` declaration replaces three lists: the sandbox's `content:read`, `email:send` and `network:request`, the signed `abilities` kinds, and the manifest's `services` key, which goes away (0008 point 1, 0010 point 5). `uses` stays for core actions.
- The capabilities are `http`, `schedule`, `kv`, `queue`, `process`, `network`, `files`, `webhooks`, `live`, `notify`, `email`, `payments`, `users`, `content`, `rebuild` and `forms`, plus the entries whose names are settled when built (`blocks`, `adminPages`, `personalData`, `allowedSources`, `sharedCollections`, `adminPlaces`, `sideContainer`).
- Each capability has a definition in core. The definition says who may have it (untrusted, trusted or both), what its parameters are, what it shows on the consent screen, and what counts as asking for more.
- Install checks every capability against the plugin's trust. A required capability the trust doesn't allow refuses the install with one plain sentence ("readme-cards requires the process capability, which needs a trusted plugin"). An optional one is skipped and shown as skipped.
- At run time, using a capability the plugin doesn't have is a FORBIDDEN refusal. It is counted per plugin and written to the error log, so nothing fails silently.

Redis becomes part of every instance, behind five ports the kernel declares on the service context: leases, queue, messages, counters and cache (0003 point 3). `ioredis` is the only driver, used only in `apps/api/src/redis/`; plugins never get raw Redis. Postgres stays the store of record: kv data (Redis may only speed up its counters and expiring keys), dead letters, webhook delivery logs and process status.

A new `worker` value of `SHADE_API_ROLE` (the worker container role) runs schedules, queued jobs, processes and queue consumers, and serves only `/health`. There is no fallback to the `admin` container role: the deployment template always has a worker, `all` is for development, a small instance runs `admin`, `public` and `worker`, and the admin shows a clear error when no worker heartbeat comes in (0002 point 3, 0010 point 17).
- Each process runs in its own worker thread (`node:worker_threads`) with a V8 heap limit and a heartbeat.
- It restarts with exponential backoff (1 s doubling to 5 min, at most 10 restarts) and is marked `failed` after that.
- It stops through an `AbortSignal`, gets 10 s by default, and is then terminated.
- A singleton process holds a Redis lease (30 s TTL, renewed every 10 s), so it runs on one worker at a time and moves to another when the lease expires.
- Status (`starting|running|backoff|failed|stopped`, last error, restart count) is kept in Postgres and shown on the Plugins page.

The reference plugin is readme-cards. Its public SVG routes work in both kinds. Its Discord presence process is optional and trusted only, so the untrusted build installs with the `process` capability shown as skipped.

Untrusted plugins keep every limit they have today: the process per plugin, the gate, the bridge checks, https to public hosts only, 10 s per call, 1 MB per call, the heap cap, the watchdog, no environment, the untrusted-plugins switch off by default, and the typed consent. The new things they can have (cache headers, kv counters) are carried out by core on the API side of the bridge, each with its own limit. Schedules stay trusted only (0007 point 7, 0008 point 1). The existing sandbox tests keep their assertions; tests are only added (names change only with the naming pull requests).

---

## 2. Trust

### 2.1 Model

```ts
// shade/kernel/plugins/trust.ts (kernel; browser-safe types; worked out on the server only)
export type PluginTrustLevel = 'trusted' | 'untrusted'

export type PluginTrust =
  | { level: 'trusted', by: 'signature', key: string }                        // server package, a key the operator lists
  | { level: 'trusted', by: 'approval', approvalId: string, hash: string, approvedBy: string | null, approvedAt: string }
  | { level: 'trusted', by: 'development', folder: string }                   // SHADE_DEV_PLUGINS, never in production
  | { level: 'untrusted', by: 'sandbox', signedBy: string | null }            // sandbox package, always, whoever signed it
```

The rules:
1. The package's format sets the ceiling.
   - A sandbox package (format 1) is always untrusted, even when a trusted key signed it. This is unchanged: a signature says who made it.
   - A server package (format 2) is trusted or doesn't run, because its Node code can't be sandboxed (0007 point 1).
2. A server package is trusted when one of these holds, otherwise it is left out at start (reason `signature`, or the new `approval`):
   - it is signed: its signature checks out against `SHADE_TRUSTED_PLUGIN_KEYS`;
   - it is approved: `SHADE_PLUGIN_APPROVAL` is on and SHA-256 of the canonical JSON of the whole package matches an approval that hasn't been revoked.
3. Trust is worked out at install and at every start, by `trustOf({ format, file, trustedKeys, approvals, approvalsOn, devFolder })`. That function is pure and its only inputs are these. It is never cached in the manifest, never sent to the plugin, and never taken from `ctx`.
4. Nothing a plugin writes can raise its trust:
   - the manifest, the sandbox package and the server package schema stay strict, so `trust`, `trusted` or `approval` keys are unknown manifest parts and refused;
   - a capability's "allowed for" is checked against the computed trust, never against anything declared;
   - approval services need the action `plugins.manage` plus `assertSignedIn`. `plugins.*` is never grantable to a plugin actor (0008 point 4), so neither a plugin's actor nor a bridge call can reach them;
   - no SDK export sets or reads trust for writing. The plugin can read its own trust level only through `hasCapability`.

### 2.2 The two ways in

**Signed** works as today, with renamed wording:
- `checkedPackage` in `features/plugin-manager/server/packages.ts` keeps its checks: schema, signature, `shade` range and shared modules.
- The admin shows "Trusted · signed by rg-digital".

**Approved** is new and only exists when `SHADE_PLUGIN_APPROVAL=true` (0007 point 6):
- An admin uploads a server package that no trusted key signed.
  - With approvals off, that is refused with the current FORBIDDEN message plus "or ask the operator to switch on approvals".
  - With approvals on, the package goes into `plugin_package_pending` and nothing runs.
- The approval flow below moves it into `plugin_packages` with `trust = 'approval'` and `approval_id`.

### 2.3 The approval flow, step by step

1. **Upload.** `POST /api/plugins/approvals` (multipart or JSON body).
   - Same size limit and schema as server packages. `plugins.manage` and `assertSignedIn`.
   - Stored in `plugin_package_pending` (name, version, file, hash, uploaded by, uploaded at). One pending version per name; a new upload replaces it.
   - Audited as `plugins.approval-requested`.
2. **Checks.** `GET /api/plugins/approvals/:name` returns `ApprovalChecks`, worked out from the package alone. The source isn't on the instance. The checks are information, not a gate (0007 point 6).
   - **Imports** (`importedModules`): shared modules, and `node:` built-ins. Risky ones are flagged: `child_process`, `worker_threads`, `fs`, `net`, `http`, `https`, `dgram`, `vm`, `module`, `process`, `inspector`.
   - **Code doing more than declared**: `capabilitiesBeyond(derived, declared)`, the same check as today's `unlistedAbilities`, plus `unlistedAdminPlaces`.
   - **Known-vulnerable dependencies**: `pkg.bundled` (new; `shade-plugin build` writes `name@version` for each `node_modules` input in esbuild's metafile) compared with the advisory list shipped inside each SHADE release (0007 point 6, 0019). The screen says "as of <release date>". A package without `bundled` says "unknown". No outside call.
   - **Outbound hosts**: the hosts the `network` capability declares, plus host names found in `https?://…` literals in `plugin.mjs` that aren't declared.
   - **No testing entries**: `TEST_ENTRY_IMPORT` applied to `plugin.mjs`.
   - **Environment reads**: `process.env` and `process['env']` anywhere in `plugin.mjs`, dependencies included, so authors see them.
   - **Stylesheet scoped**: the admin CSS scope check of `tools/scope-css.ts`, run on `admin-dist`.
   - Refusals stay as with signing: invalid package, wrong `shade` range, unshared modules.
3. **Consent.** The capability consent, the same screen as an install, generated from the declaration. It says plainly: "Runs inside SHADE and can do anything SHADE's process can: it can read and change everything."
4. **Re-authenticate.** `POST /api/plugins/approvals/reauthenticate` (0007 point 6, as amended 21 October 2026: the password and two-factor or a passkey).
   - Accepts the password plus a TOTP or backup code, or the password plus a passkey assertion. The password alone is never enough.
   - An admin with neither two-factor nor a passkey gets FORBIDDEN, worded "Set up two-factor or a passkey on your account page before you approve a plugin", and the approval screen says so before it asks anything.
   - Success gives a ticket: 32 random bytes, kept in the Redis cache port as a SHA-256 hash, 5 minutes, single use, bound to the team member's id, the session id and the package hash.
   - Rate limit: 5 attempts per account per 15 minutes. Failures are audited as `plugins.approve-failed`.
5. **Confirm.** `POST /api/plugins/approvals/:name/approve` with `{ hash, ticket, typedName, accepted, acknowledged }`.
   - `accepted` is the capabilities agreed to, as at install. `acknowledged` lists every check finding (each must be ticked).
   - `typedName` must equal the plugin's name.
   - Under the `shade:plugin-packages` advisory lock, in one transaction:
     - insert into `plugin_approvals` (id, name, version, hash, checks JSON, approved by, approved at);
     - upsert into `plugin_packages` (trust `approval`, approval id), delete the pending row, record capability states;
     - audit `plugins.approve` with the hash, version, findings and capabilities.
6. **Alert.** The `plugins` rule in `features/errors/server/alerts.ts` also matches `plugins.approve`, so every admin is emailed (0007 point 6, 0019).
7. **Restart.** As with a signed package, it runs after the restart an admin asks for.
8. **A changed package.** A new version or any changed byte has a new hash and goes back to pending. The approved version keeps running until the new one is approved, because only approving replaces the `plugin_packages` row.
9. **Revoke.** `DELETE /api/plugins/approvals/:id` sets `revoked_at`, audited `plugins.revoke`. At the next start the package is left out (reason `approval`).

### 2.4 The operator's setting

- New in `apps/api/src/config.ts`: `SHADE_PLUGIN_APPROVAL: bool.default(false)`, exposed as `config.pluginApprovals`.
- It is read only from the environment. No database row and no admin switch: an attacker holding an admin session can't turn it on.
- When it is off:
  - the `/api/plugins/approvals` group isn't mounted, so those routes answer 404;
  - `pluginPackagesForStart` ignores approvals, so approved packages are left out with reason `approval` and the detail "approvals are switched off on this instance";
  - the instance indicator says so.

### 2.5 What changes in install, start and consent

| Step | Today | Proposed |
| --- | --- | --- |
| Install a server package | Trusted signature, or FORBIDDEN | Signed, installed; otherwise pending approval (setting on) or FORBIDDEN (setting off). Then the capabilities are checked against trust (§3.5) |
| Install a sandbox package | Untrusted-plugins switch plus typed consent | Unchanged, with the consent generated from capabilities. A required capability for trusted plugins only refuses the install with the sentence in §3.5 |
| Start | `pluginPackagesForStart(db, keys)` checks signatures | `pluginPackagesForStart(db, { keys, approvalsOn })` checks signatures or approved hashes. Left-out reasons gain `approval`, and `abilities` becomes `capabilities` |
| Start, code against list | `unlistedAbilities`, `unlistedAdminPlaces` | `unlistedCapabilities` (derived capabilities against the signed or approved declaration). `unlistedAdminPlaces` stays |
| Consent | Abilities lines, or the sandbox's three capabilities | One screen built from the capabilities, for both kinds. A trust line at the top. Optional capabilities have a switch each |
| Plugins page | "Uploaded" badge, `signedBy` | Trust badge per plugin, capabilities with active or skipped, process status |

### 2.6 How untrusted stays exactly as strong

These invariants become explicit rules for every PR:
- `apps/api/src/sandbox/host.test.ts`, `shade/features/plugin-manager/server/uploads.test.ts`, `shared/uploads.test.ts`, `plugin-blocks.test.ts` and `admin-parts.test.ts` keep every existing test's assertions. PRs only add tests; a test's name and file change only with the naming pull requests that rename the code it tests (0004 point 18).
- The sandbox keeps its gate, bridge, inbound secret, `sandboxEnv`, `SANDBOX_MEMORY_MB`, the watchdog, `CALL_TIMEOUT_MS` (10 s), the 1 MB bridge limit, 600 calls a minute, https to public names only, and egress capped at 10 s and 5 MB.
- New sandbox abilities are core-side only:
  - cache headers are set by the dispatcher from the declaration, and a plugin's own `Cache-Control` is dropped;
  - `kv.increment` is a bridge method checked like the other `kv.*` methods (the bridge's `storage.*` until naming PR 4).
- Each new bridge method calls `needCapability(plugin, name)` first, the same pattern as `need()` in `sandboxCall`.
- The Redis host is a single-label name (`redis`) or an internal address. The sandbox package's `Host` schema refuses both, so the gate can't reach it.
- A sandbox package can't declare a capability allowed for trusted plugins only: `schedule`, `queue`, `process`, `files`, `webhooks`, `live`, `notify`, `payments`, `users`, `rebuild`, `forms`, `sideContainer`, nor user routes, `uses`, `requires` or `shares` (0007 point 7, 0008 point 1, 0009 point 20). They are refused by "allowed for", and the loader's existing allowlist (`UPLOADED_KERNEL_PARTS` today) stays as a second wall.
- Old sandbox packages with `capabilities: ['content:read', …]` keep loading (§3.8).

### 2.7 Config flag or separate build

- **One image with a flag (recommended).**
  - Keeps 0002 point 5: one image for every client, updated in waves.
  - The approval code is small and dormant when off: no routes mounted, approvals ignored at start.
  - A client who leaves can switch it on without rebuilding.
  - Cost: the code ships to instances that never use it.
- **A separate build (a "locked" image without approvals).**
  - The code is absent, a slightly smaller attack surface.
  - But it means two images to test, release and pull. Waves and pinning double, and an operator who wants approvals must change image, which contradicts "no per-client config" (0002 point 5).

Recommendation: the flag. It is off by default, read only by `config.ts`, and turning it off revokes the effect of every approval at the next start. It is covered by a test: "ignores approvals and mounts no approval routes while SHADE_PLUGIN_APPROVAL is off".

---

## 3. Capabilities

### 3.1 The schema (TypeScript)

```ts
// shade/kernel/plugins/capabilities.ts (kernel)
export type CapabilityNeed = 'required' | 'optional'
export type CapabilityAllowedFor = 'untrusted' | 'trusted' | 'both'

/** What a data-storing capability keeps (0018: EU retention, privacy export and erase). */
export interface CapabilityData {
  /** What is kept and why: a key of the plugin's own texts (labels.*), shown on the consent and privacy screens. */
  purpose: string
  /**
   * - 'none': nothing about a person.
   * - 'user': rows tied to a user account through the capability's user scope
   *   (kv.forUser, files.forUser): core finds, exports and erases them with the account.
   * - 'person': other personal data; the plugin's `personalData` manifest part must name a source covering it.
   */
  personal: 'none' | 'user' | 'person'
  /**
   * A retention kind of the plugin's own `retention` part, by its short key (prefixed with the plugin's name when
   * registered). Required unless personal is 'none'. The purge deletes what is older than the kind's period.
   */
  retention?: string
}

interface Entry { need?: CapabilityNeed }            // default 'required'

export interface PluginCapabilities {
  // The capabilities settled on 21 October 2026 (0008 point 1)
  http?: Entry                                       // lines from server.routes: METHOD path, auth, rate limit, cache
  schedule?: Entry                                   // lines from `schedules`: name, interval or cron with time zone
  kv?: Entry & { maxKeys?: number, maxValueBytes?: number, data: CapabilityData }
  queue?: Entry & { queues: Record<string, { retries: number, backoffMs: number, concurrency: number }>, data: CapabilityData }
  process?: Entry & { processes: Record<string, ProcessParams> }
  network?: Entry & { hosts: string[], fromSettings?: string[] }
  files?: Entry & { maxBytes: number, data: CapabilityData }
  webhooks?: Entry & { hosts?: string[], fromSettings?: string[], data: CapabilityData }   // outgoing only
  live?: Entry & { streams: Record<string, { audience: 'team' | 'users' }> }
  notify?: Entry & { channels: string[] }
  email?: Entry                                      // untrusted: the instance's admins only
  payments?: Entry
  users?: Entry                                      // lines from the `users` part and user routes: roles, scopes, can, canGive, default, profile, tables, shared roles
  content?: Entry                                    // untrusted: reading only; trusted also read models and site data keys (lines from `read`)
  rebuild?: Entry
  forms?: Entry                                      // lines from `forms.onSubmission`
  // Entries whose names are settled when built (0008 point 1, second table)
  personalData?: Entry
  allowedSources?: Entry                             // was outsideSources (manifest part `contentSecurity` → `allowedSources`)
  sharedCollections?: Entry
  adminPlaces?: Entry                                // information only, asks nothing again
  sideContainer?: Entry & { containers: Record<string, { image: string, memoryMb: number, cpus: number, ports?: number[] }> }
  blocks?: Entry                                     // untrusted only: blocks built from existing blocks
  adminPages?: Entry                                 // untrusted only: admin pages described with fields
}

export interface ProcessParams {
  mode: 'singleton' | 'per-instance'
  memoryMb?: number        // 16..256, default 64 → resourceLimits.maxOldGenerationSizeMb
  stopTimeoutMs?: number   // 1000..30000, default 10000
  maxRestarts?: number     // 1..50, default 10
}

/** What `shade-plugin build` writes into a server package, and a sandbox package carries: covered by signature or hash. */
export type ResolvedCapabilities = Partial<Record<CapabilityName, {
  need: CapabilityNeed
  params: Record<string, unknown>   // the entry without `need`, normalised (sorted lists)
  lines: string[]                   // what the consent shows and what the start check compares
}>>

/** How SHADE knows a capability. Each feature registers its own (from its feature part, its `manifest.ts`). */
export interface CapabilityDefinition<P = unknown> {
  name: CapabilityName
  allowedFor: CapabilityAllowedFor
  /** Parameters, strict (unknown keys refused). */
  params: z.ZodType<P>
  /** Lines it shows, from params and from the manifest parts it covers (routes, schedules, feature parts). */
  lines: (plugin: ShadePlugin, params: P) => string[]
  /** Problems with params for this trust (http: user and token routes need trusted; content: untrusted reads only). */
  trustProblems?: (params: P, lines: readonly string[], trust: PluginTrustLevel) => string[]
  /** Whether it may be optional at all: derived kinds whose code always runs (personalData) may not. */
  canBeOptional: boolean
  /** Built in this SHADE? If not: required → refused "this SHADE does not offer X yet", optional → skipped 'unavailable'. */
  available: (env: { orchestrator: 'none' | 'compose' | 'coolify' }) => boolean
  /** What is wider in `next` than `prev`: a new host, more memory, a higher quota. Non-empty → asks again. */
  wider?: (prev: P, next: P) => string[]
  data?: (params: P) => CapabilityData | undefined
}
```

The plugin writes `capabilities` in its manifest, or in its sandbox package. `shade-plugin build` resolves it into `ResolvedCapabilities` in the server package, next to the signature. `abilities` stays only to read server packages built before (0008 *Consequences*).

### 3.2 Each capability

Allowed-for follows 0008 point 1; what each gives follows 0010.

| Capability | Allowed for | Parameters | What it gives | Optional? |
| --- | --- | --- | --- | --- |
| `http` | both (untrusted: public and session routes only) | none on the entry. Per route: `auth`, `rateLimit`, `cache: { maxAgeSeconds ≤ 86400, staleWhileRevalidateSeconds? ≤ 86400 }`, `crossOrigin` | Routes under `/api/v1/visitor/<name>/…` (public, and user routes with auth `'user' \| { user: ability }`, the user as `request.user`) and `/api/plugins/<name>/…` (session, token). User routes also need `users`; user and token routes are for trusted plugins only (trustProblems). `cache` only on public `GET` routes; user and session routes are always `no-store` (0010 point 22) | yes (the routes answer 404 while skipped) |
| `schedule` | trusted | per schedule: `intervalMs` or `cron` (5 fields) plus `timeZone` (IANA; default the site setting `timeZone`) | Schedules on the worker container role, as the plugin's own actor | yes |
| `kv` | both | `maxKeys` (default 10 000, max 100 000), `maxValueBytes` (default 256 KB, max 1 MB), `data` | `get/set/delete/list/increment`, with `forUser(id)` scoping; stored in Postgres (0003 point 4) | yes |
| `queue` | trusted | `queues: { name: { retries ≤ 20, backoffMs, concurrency ≤ 10 } }`, `data` | Enqueue from anywhere; consumers on the worker container role; dead letters in Postgres (0010 point 19) | yes |
| `process` | trusted | `processes: { name: ProcessParams }` | Processes on the worker container role (§4.4, 0010 point 16) | yes |
| `network` | both | `hosts` (public names, `*.example.com` allowed for trusted only); `fromSettings` (names of the plugin's url or secret settings whose host is allowed at call time; trusted only) | Untrusted: the gate, as today. Trusted: `pluginFetch` refuses other hosts and private addresses (via `internal-networks.ts`) (0008 point 3) | yes |
| `files` | trusted | `maxBytes`, `data` | Private files on the `files` port's drivers (local or S3) under `plugins/<name>/private/`, never served (0010 point 21) | yes |
| `webhooks` | trusted | `hosts`, `fromSettings`, `data` | Outgoing signed webhooks, retried, with a delivery log (0010 point 20) | yes |
| `live` | trusted | `streams: { name: { audience: 'team' \| 'users' } }` | Server-sent events per stream, fanned out through the messages port, checked like their route (0010 point 24) | yes |
| `notify` | trusted | `channels` (`email` first) | `notify(ctx, …)` (0010 point 25) | yes |
| `email` | both | none | `sendEmail` through the email provider; untrusted plugins only to the instance's admins (0010 point 7) | yes |
| `payments` | trusted | none | `createCheckout`, `refundPayment`, the `payments` part's `onStatus` (0010 point 6) | yes |
| `users` | trusted | none (lines from the `users` part: roles with `can`, `includes`, `scope`, `canGive`, `default`; `profile`; tables with a user reference; shared roles; each user route with its ability) | User roles and abilities, user routes, tables referring to user accounts, a profile table (0011) | no |
| `content` | both (untrusted: reading only) | none (lines from the `read` part's paths and site data keys) | Read published content and plugins' read models; for trusted plugins, serve read models under `/api/v1/content/<plugin>` | untrusted reading: yes; serving read models: no |
| `rebuild` | trusted | none | Take part in every rebuild (`requestRebuild`, which needs `rebuild.request` in `uses`) | no |
| `forms` | trusted | none | Receive the submissions of forms an admin connects (0008 point 9, 0010 point 10) | no |
| `personalData`, `sharedCollections` | trusted | none (lines from those manifest parts) | What those parts give today | no |
| `allowedSources` | trusted | none (lines `<site\|admin> <kind> <source>`) | Feeds the pages' content security policy | no |
| `adminPlaces` | trusted | none (lines from `admin`) | Information only | no |
| `sideContainer` | trusted | `containers: { name: { image@sha256, memoryMb, cpus, ports } }` | Run through the orchestrator adapter after operator approval (0002 point 9) | yes |
| `blocks`, `adminPages` | untrusted | none (lines from the sandbox package) | What the sandbox gives today | no |

`uses` stays its own core part with its consent words (`pluginUseText`). It isn't a capability (0008 point 4).

### 3.3 How it replaces abilities, the sandbox's three capabilities and `services`

- `pluginAbilities(plugin)` becomes `derivedCapabilities(plugin)` (lines per capability from the manifest), and `abilitiesBeyond` becomes `capabilitiesBeyond`.
- `PluginSlot.abilities` becomes `capability?: CapabilityDefinition` plus `capabilityLines?(plugin)` on the feature part's definition (`ManifestPart`, `PluginSlot` until naming PR 3). Each feature part registers its definition, so the list grows with the feature parts (0008 point 2).
- Mapping of the old kinds:

| Old | New |
| --- | --- |
| `publicRoutes` | `http` lines |
| `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups` | `users` lines (user routes also as `http` lines) |
| `jobs` | `schedule` lines (manifest part `schedules`) |
| `readRoutes`, `content:read` | `content` |
| `rebuilds` | `rebuild` |
| `formSubmissions` | `forms` |
| `outsideSources` | `allowedSources` |
| `email:send`, `services: ['email']` | `email` |
| `services: ['payments']` | `payments` |
| `services: ['visitor-accounts']` | `users` |
| `network:request` with `network.hosts` | `network.hosts` |
| other kinds (`personalData`, `sharedCollections`, `adminPlaces`) | same name |
| the sandbox's implicit storage | `kv` |

- `capabilitiesFromAbilities(abilities)` reads old server packages; `capabilitiesFromLegacyFile(file)` reads old sandbox packages (§3.8). The manifest's `services` key is removed from the schema in the capabilities and trust PR, so a manifest with it is refused at load with "declare the email, payments or users capability instead".

### 3.4 Consent and update rules

- **Install consent** lists every capability in English and Dutch (NL "mogelijkheid"): its lines, its parameters in words, and its data declaration ("Keeps: presence status; nothing about a person"). Required ones are listed; optional ones each have a switch, off by default.
- `accepted: { capability: { on: boolean } }` must cover every required capability and every capability the installed version didn't have. The installed version is read in the transaction under the existing lock.
- **An update asks again** for any of these (0008 point 2):
  - a new capability;
  - a new line (route, host, schedule, stream, queue, container, user role, ability, table);
  - an optional capability made required;
  - `definition.wider(prev, next)` not empty: more memory, a higher quota, a looser cron, `per-instance` replacing `singleton` (more copies), a longer retention, `personal: 'none'` becoming `'user'` or `'person'`.
- Taking something away asks nothing. New `adminPlaces` lines are marked and ask nothing.
- **At start**, a package whose derived capabilities go beyond its signed or approved declaration is left out (reason `capabilities`), as `abilities` is today.
- **Capability settings** (0010 points 2 and 4): a plugin is switched on only once the capabilities it needs are set up (email, payments, users), and a capability can't be switched off while a plugin that is on needs it. That check moves from `features/services` into the capability registry (0004 point 18, PR 13); this design only feeds it from the declaration.

### 3.5 Trust check, optional and skipped

`validateCapabilities(plugin, trust, env) → { refused: string[], skipped: { name, reason }[], active: CapabilityName[] }`:
- unknown capability or parameter: refused (strict schema);
- required, and `allowedFor` excludes the trust: refused, `"<plugin> requires the <capability> capability, which needs a trusted plugin"`. The untrusted variant reads `"… which only untrusted plugins have"`. Dutch: `"<plugin> vraagt de mogelijkheid <capability>, die alleen een vertrouwde plugin krijgt"`;
- required, and `trustProblems` not empty: refused with those problems;
- required, and not `available`: refused, `"<plugin> requires <capability>, which this SHADE does not offer yet"`, or for sideContainer with adapter `none`, `"… run its container by hand: <image>"`;
- optional, and any of the above: skipped with reason `trust`, `unavailable` or `invalid`;
- optional, and the admin left it off: skipped with reason `admin`.

States are stored in a new table `plugin_capabilities`:

| Column | Notes |
| --- | --- |
| plugin, capability | primary key |
| state | `active` or `skipped` |
| reason | `admin`, `trust`, `unavailable` or `invalid`, or null |
| params | jsonb, what was agreed to |
| agreed_by, agreed_at | who and when |

- Admins turn an optional capability on or off on the Plugins page: `PATCH /api/plugins/:name/capabilities/:capability`, `plugins.manage`, audited `plugins.capability`.
- Turning one on that widens nothing compared with what was agreed asks nothing more. If it would widen, the consent is shown again.
- **At run time**, every provider behind a capability starts with `assertCapability(ctx, name)`, or `needCapability(plugin, name)` on the bridge. The refusal:
  - is FORBIDDEN, worded "The readme-cards plugin does not have the process capability (skipped: needs a trusted plugin)";
  - is counted in `plugin_refusals` (0008 point 8);
  - is recorded once per hour in the error log as `plugin:<name>`.
- The SDK gives `hasCapability(ctx, name): boolean` so a plugin can branch on optional capabilities.

### 3.6 Data declarations (retention, privacy)

- `kv`, `files`, `queue` (its dead letters and outbox) and `webhooks` (its delivery log) must declare `data`. A missing declaration is a validation problem.
- `personal: 'user'`: rows carry `user_id` (a reference to the user account), and privacy's find, export and erase handle them through a privacy registry entry the provider registers. The plugin writes nothing for it.
- `personal: 'person'`: the plugin's `personalData` manifest part must name a source with the capability's name (`kv`, `files`), or validation fails.
- `retention` must name a kind in the plugin's own `retention` part (checked by the retention feature part). The provider registers a purge for it: kv rows by `updated_at`, files by creation, dead letters and delivery logs by time.
- `personal: 'none'` with no retention: kept until uninstall. Uninstall truncates them like plugin tables and backs them up first (`plugin_backups`, 0007 point 8).

### 3.7 Migrating the four official plugins' manifests

| Plugin | Today | `capabilities` |
| --- | --- | --- |
| analytics | public routes (one `crossOrigin`), `retention`, no personal data | `{ http: {} }` |
| appointments | `services: ['email']`, public and user routes, user roles (the manifest part `users`, was `visitorGroups`), `personalData`, `retention` | `{ http: {}, email: {}, users: {}, personalData: {} }` |
| commerce | `uses`, `payments`, the schedule `release-reservations` (60 s), public routes, `personalData`, `retention`, `services: ['payments','email']` | `{ http: {}, schedule: {}, payments: {}, email: {}, personalData: {} }` (the schedule keeps `intervalMs: 60_000`) |
| website | `uses`, `read`, `rebuild`, `paths`, `mcp`, session and token routes, `admin` with widgets and panels, `postWebhook` to the build hook's secret setting (`buildHookUrl`, `deployWebhookUrl` until naming PR 9) | `{ http: {}, content: {}, rebuild: {}, adminPlaces: {}, network: { hosts: [], fromSettings: ['buildHookUrl'] } }` |

- The manifest's `services` key goes (0008 point 1, 0010 point 5); `jobs` becomes `schedules`; `uses`, `requires`, `shares` and `retention` stay as they are.
- Each plugin's PR runs `shade-plugin build`. The build refuses a manifest whose parts need a capability that isn't declared, naming it ("server.routes has public routes: add capabilities.http").
- A new command, `shade-plugin capabilities`, prints the declaration the manifest needs.

### 3.8 Sandbox packages (format 1)

- `PluginFile.capabilities` becomes `z.union([z.array(SandboxCapability) /* legacy */, PluginCapabilitiesUntrusted])`.
- A legacy array maps `content:read` to `content` and `email:send` to `email`. `network:request` with `network.hosts` maps to `network.hosts`. `kv` is always added as required with today's limits (10 000 keys, 256 KB), so old packages keep their storage.
- `routes` gain `cache?`. Sandbox packages get no `schedules` (0007 point 7).

---

## 4. Runtime

### 4.1 The worker container role

- `config.ts`: `SHADE_API_ROLE: z.enum(['admin', 'public', 'worker', 'all'])`.
  - New flags: `runsBackground = role === 'worker' || role === 'all'`. `serveAdmin` and `servePublic` are false for `worker`.
  - New: `REDIS_URL` (required, `redis://` or `rediss://` with a password; refused at start when missing or unreachable, naming `docker compose up -d redis` in development; 0003 point 2). `SHADE_PROCESSES_MEMORY_MB` (default 192; the sum of processes' `memoryMb` a worker may start).
- `server.ts`:
  - The worker container role serves only `/health`, a route group of its own in `bootstrap/app.ts`, and joins the access table (`routes/access-table.ts`, 0019).
  - It runs `startBackground(runtime)` (new `apps/api/src/bootstrap/worker.ts`): the scheduler, the process supervisor, queue consumers and the relay of the queue outbox.
  - `/health` on the worker reports Redis and Postgres reachability and the supervisor's summary.
- **Schedules move, with no fallback** (0002 point 3, 0010 point 17). `runtime.startJobs()` (today's name) runs on `runsBackground`, no longer on `serveAdmin`. The `admin` container role stops running schedules and queued jobs.
  - The same PR adds the `worker` service to `deploy/compose.yml` (`stop_grace_period: 40s`, `mem_limit: 512m`), so the template always has a worker.
  - Each worker writes a heartbeat (`shade:worker:<id>`, 30 s TTL). When none has been seen for 2 minutes, the admin shows a clear error on every screen ("Background work is not running: no worker container answers"), and the error log gets an entry once an hour. The smoke test checks that error (0019).
  - `all` runs everything in one process, for development. A small instance runs `admin`, `public` and `worker` with Postgres and Redis (0002 point 11).
- **Scaling** (0002 point 13): several `admin`, `public` and `worker` containers may run behind a load balancer, with one Postgres primary and one Redis. Every container is stateless; one-at-a-time work holds a lease (§4.5). S3 is required for files (media and the `files` capability) once an instance runs more than one container. Multi-tenant instances and sharding are not supported.
- **Migrations**: only `admin` and `all`, unchanged (0002 point 6).

### 4.2 Redis ports (on the service context)

The kernel declares the ports as interfaces only; the providers that use them are in foundation; the driver is in `apps/api` (0003 point 3, 0004 point 5).

```ts
// shade/kernel/ports.ts (kernel; additions)
export interface Lease {
  readonly name: string
  /** Grows on every new holder (INCR): writes that must not race a takeover compare it. */
  readonly token: number
  readonly expiresAt: number
  /** Extends the lease; false when it was lost (expired and taken). */
  renew(ttlMs?: number): Promise<boolean>
  /** Gives it up, only if still held by this holder (compare-and-delete). */
  release(): Promise<void>
  /** Aborted when a renewal fails or the lease is released. */
  readonly lost: AbortSignal
}
export interface Leases {
  /** Takes the lease if nobody holds it (SET NX PX); null otherwise. */
  acquire(name: string, ttlMs: number, holder: string): Promise<Lease | null>
  /** Holds it, renewing every ttlMs/3, until `signal` aborts or the lease is lost. */
  hold(name: string, ttlMs: number, holder: string, signal: AbortSignal): Promise<Lease | null>
  holderOf(name: string): Promise<{ holder: string, expiresAt: number } | null>
}

export interface QueuedJob { id: string, queue: string, payload: unknown, attempt: number, enqueuedAt: number }
export interface WorkQueue {
  /** Adds to the queue now (Redis stream). Inside a transaction, use the outbox (features/queue) instead. */
  add(queue: string, payload: unknown, options?: { delayMs?: number, dedupeKey?: string }): Promise<string>
  /** Claims up to `max` jobs for `consumer`; unacked ones return after `visibilityMs` (XAUTOCLAIM). */
  claim(queue: string, consumer: string, options: { max: number, visibilityMs: number }): Promise<QueuedJob[]>
  ack(queue: string, id: string): Promise<void>
  /** Back in the queue after `delayMs` with attempt + 1. */
  retry(queue: string, job: QueuedJob, delayMs: number): Promise<void>
  depth(queue: string): Promise<{ ready: number, delayed: number, claimed: number }>
}

export type ShadeChannel = 'plugins' | 'roles' | 'site' | 'sandbox' | 'restart' | 'queue' | `live:${string}`
export interface Messages {
  /** Tells every process something changed; the message says "re-read", never the truth. */
  publish(channel: ShadeChannel, message: { kind: string, version?: string }): Promise<void>
  /** Returns an unsubscribe function. `onReconnect` runs after a lost connection (re-read everything). */
  subscribe(channel: ShadeChannel, handler: (message: { kind: string, version?: string }) => void, onReconnect?: () => void): Promise<() => Promise<void>>
}

export interface Counters {
  /** One attempt, counted atomically (Lua: INCR, then PEXPIRE on the first), in a fixed window. */
  hit(key: string, window: { limit: number, windowMs: number }): Promise<{ count: number, allowed: boolean, resetAt: number }>
  reset(key: string): Promise<void>
}

export interface Cache {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown, ttlMs: number): Promise<void>   // ttl required: nothing in Redis lives forever
  delete(key: string): Promise<void>
  /** Single use: returns the value and deletes it in one step (GETDEL), for approval tickets. */
  take<T>(key: string): Promise<T | null>
}

// shade/kernel/context.ts: ServiceContext gains
leases?: Leases; queue?: WorkQueue; messages?: Messages; counters?: Counters; cache?: Cache
```

- **Keys**: core uses `shade:<area>:…`. Plugins only reach Redis through the providers' SDK wrappers, which prefix `plugin:<name>:` (`pluginCache(ctx)`), keyed by `pluginOfContext`, never `ctx.plugin`. No raw Redis capability is offered (0003, *Rejected alternatives*).
- **Driver**: `apps/api/src/redis/driver.ts` builds all five ports from one `ioredis` client, plus a second connection for subscriptions. `apps/api/src/redis/scripts.ts` holds the Lua scripts: compare-and-delete release, compare-and-extend renew, counter hit.
- **Tests and core's unit tests**: `shade/kernel/coordination/memory.ts`, the same ports in memory with an injectable clock. One contract suite runs against both implementations.
- **Lint**: `no-restricted-imports` for `ioredis` everywhere except `apps/api/src/redis/**`; it is already absent from the plugin SDK.
- **Redis settings** (compose):
  - `--requirepass`, no published port, `--maxmemory 64mb`;
  - `--maxmemory-policy noeviction`: an evicted lease would let a schedule run twice, so writes fail loudly instead;
  - `--appendonly no --save ""`: everything is rebuildable (0003 point 5);
  - the small cache values have TTLs.

### 4.3 What uses which store

| Data | Store |
| --- | --- |
| kv values and counters, dead letters, the queue outbox, webhook delivery log, process status, approvals, capability states | Postgres |
| Leases, queue streams, pub/sub messages, rate-limit counters, cache, approval tickets, worker heartbeats; later, a speed-up of kv counters and expiring keys that can be rebuilt from Postgres | Redis |

### 4.4 The process supervisor

**Worker threads, not child processes, because:**
- Memory: a thread costs about 10–20 MB, a Node process 40–60 MB, in a 512 MB container.
- `resourceLimits` caps the V8 heap per thread, and `terminate()` stops even a busy loop.
- It starts fast, uses the same module hooks and shared modules as the API, and a `MessagePort` carries heartbeats and status.
- Trusted code needs no process boundary for security (0007 point 9): the boundary protects the worker from runaway memory and hangs, which threads cover.

**Limits, said plainly:**
- `resourceLimits` doesn't cap ArrayBuffers or native memory. The watchdog checks `process.memoryUsage().rss` against the sum of budgets plus a margin and stops the largest process first.
- A native crash in a worker thread takes the worker container down. The host's restart policy brings it back, and each process's status shows the crash.

```ts
// shade/kernel/processes/supervisor.ts (kernel)
export type ProcessStatus = 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'

export interface PluginProcess {               // manifest part `processes` (ShadePlugin)
  name: string
  /** Runs until `signal` aborts; resolving or throwing before that counts as a crash. SHADE measures its health (§4.9). */
  start: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
}

export interface ProcessThread {               // made by apps/api (node:worker_threads)
  readonly exited: Promise<{ code: number, error?: string }>
  onHeartbeat(listener: () => void): void
  /** Posts 'stop' (the worker thread aborts its signal). */
  stop(): void
  terminate(): Promise<void>
}
export type ThreadFactory = (spec: { plugin: string, process: string, memoryMb: number }) => ProcessThread

export interface SupervisorOptions {
  threads: ThreadFactory
  leases: Leases
  holder: string                               // this worker's id (hostname + pid + start time)
  clock?: { now(): number, setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }
  random?: () => number
  onStatus: (change: ProcessStatusChange) => Promise<void>   // the API writes plugin_process_status
  budgetMb: number
}
export class ProcessSupervisor {
  constructor(options: SupervisorOptions)
  /** Brings running processes in line with what should run (plugins on, capability active, trusted). */
  sync(wanted: readonly { plugin: string, process: string, params: Required<ProcessParams> }[]): Promise<void>
  restart(plugin: string, process: string): Promise<void>     // admin action; clears `failed`
  stopAll(): Promise<void>                                     // graceful shutdown
}
```

**State machine** (per plugin, process and holder):

```
stopped --sync wants it--> starting --heartbeat or 'ready'--> running
starting/running --exit, throw, resolve, heartbeat missed--> backoff (restarts += 1)
backoff --delay elapsed--> starting
backoff --restarts > maxRestarts--> failed            (no more starts until admin Restart, switch on, or update)
running --stable 10 min--> running (restarts reset to 0)
any --sync no longer wants it, or lease lost--> (stopping) --> stopped
singleton, lease held elsewhere: stays 'stopped' with note "standby on <holder>"; retries acquire every 10 s
```

**The numbers:**
- Backoff `min(1000 × 2^(restarts−1), 300000)` ms, plus 0–20 % jitter: 1, 2, 4, 8, 16, 32, 64, 128, 256 and 300 s.
- `maxRestarts` default 10.
- Stable after 600 000 ms of running.
- Heartbeat every 5 s; 3 missed (15 s) means terminate, and it counts as a crash ("stopped answering").
- Stop: post `stop`, abort the signal, wait `stopTimeoutMs` (default 10 000, max 30 000), then `terminate()`. The compose `stop_grace_period` is 40 s, above the maximum.
- Memory: `resourceLimits: { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: min(16, memoryMb / 4), stackSizeMb: 4 }`. A process whose `memoryMb` exceeds the remaining `SHADE_PROCESSES_MEMORY_MB` isn't started: status `failed`, last error "No memory left on this worker: needs 64 MB, 32 MB free". Never silent.

**Status table** `plugin_process_status` (0003 point 1, 0010 point 16):

| Column | Notes |
| --- | --- |
| plugin, process, holder | primary key |
| mode | `singleton` or `per-instance` |
| status | as above |
| restarts | count |
| last_error | scrubbed with errors' `scrub`, 500 characters |
| last_error_at, started_at, updated_at | times |

- Crashes are also recorded in the error log as `plugin:<name>`, scope `process:<process>`.
- A core schedule deletes rows of holders not seen for 24 hours.

**Lifecycle:**
- The supervisor's `sync` runs at worker start, on every `plugins` message (switch on or off, optional capability on or off), and on the 60 s safety re-read.
- An update or install takes effect after the restart request. The `restart` message makes the worker run `stopAll()` and exit, and the host starts it again.
- `onEnable` and `onDisable` keep running on the `admin` container role, as today.
- Processes never run outside the worker container role (0002 point 3).

**The thread entry** is `apps/api/src/process-thread.ts`, built next to `accessibility-worker.mjs`. It:
- receives `workerData` with config values (database URL, pool max 2, Redis URL, package folder); `config.ts` stays the only reader of the environment;
- registers the plugin module hooks, imports `plugin.mjs` and finds `processes[name]`;
- builds a context with `asPlugin` (the plugin's own actor; `asPluginItself` until naming PR 12), runs `start(ctx, signal)`, and posts heartbeats and status.

### 4.5 Leases

- `acquire`: `SET shade:lease:<name> <holder>:<token> NX PX ttl`, with the token from `INCR shade:lease:<name>:token`.
- `renew`: a Lua compare-and-extend. `release`: a Lua compare-and-delete.
- Schedules: lease `shade:lease:schedule:<schedule>`, 30 s TTL, held (renewed every 10 s) while the run goes on. A lost lease aborts the run's `signal`, the new optional second argument of `run(ctx, signal)`. This replaces `pg_try_advisory_xact_lock` (0003 point 3).
- Singleton processes: lease `shade:lease:process:<plugin>:<process>`, 30 s, renewed every 10 s. Lost renewal means an immediate graceful stop, so at most one TTL (30 s) of overlap.
- **Blue-green updates**: the old and new worker both run. The new one waits in standby until the old one releases on its graceful stop, or until the TTL lapses if the old one died.
- **Fencing**: `lease.token` is in the process's `ctx` (`ctx.leaseToken`) for plugins that write records which must not race. Optional.
- Switching plugins keeps its Postgres advisory lock (0003 point 6).

### 4.6 Queue

- `enqueue(ctx, queue, payload)` (SDK) writes a `queue_outbox` row in the caller's transaction (id, plugin, queue, payload, created_at, sent_at).
- A relay on the worker moves unsent rows to the stream after commit and marks them sent. A message on channel `queue` wakes the relay, which also re-reads every 5 s.
- Consumers (`queues: { name: { handle(ctx, payload, signal) } }`, the queue provider's feature part of the manifest) run on the worker through the kernel's `QueueConsumer` (`shade/kernel/queue/consumer.ts`), `concurrency` at once, `visibilityMs = 60 s`, as the plugin's own actor (0008 point 6).
- On failure: `retry` with `backoffMs × 2^attempt`. Past `retries`, the job goes to `queue_dead_letters` in Postgres. The admin can send it again or drop it (0010 point 19).
- Losing Redis loses nothing: unsent outbox rows are re-sent, and sent ones not yet acked are re-sent after an hour. Consumers must be idempotent, which the documentation says and which the outbox id makes possible (`job.id`).

### 4.7 Messages replacing polling

| Today | Proposed |
| --- | --- |
| `PLUGIN_SWITCH_REFRESH_MS` 5 s: switch, custom roles, untrusted plugins' version | `plugins`, `roles` and `sandbox` messages make each process call the existing `reloadUploadedPlugins` / `refreshPluginSwitch` / `loadCustomRoles` at once. Safety re-read every 60 s |
| `siteOrigin()` and `adminFrames()` re-read every 10 s | `site` message clears both caches. Safety re-read every 60 s |
| `instance_restarts` checked every 5 s (`server.ts`) | `restart` message checks `latestRestartRequest` at once. Safety re-read every 60 s. The row stays the truth |
| Rate limits in `rate_limits` (Postgres) | `Counters.hit`, same keys (IPv4 as is, IPv6 /64, mapped as IPv4, per account). `rate_limits` is dropped in the following PR; nothing is live, so no release keeps it for rollback (0002 point 6) |

A message carries only "re-read". A forged one can at most cause a re-read (0003 threat model).

### 4.8 Schedules

- The manifest part `jobs` becomes `schedules` (0004 point 18, PR 3). `schedules[].cron` plus `timeZone`. The cron is 5 fields (minute, hour, day of month, month, day of week) with `*`, lists, ranges and steps. No seconds, no `@yearly` aliases at first.
- `nextRun(cron, timeZone, after)` wraps the `croner` library, pinned to exactly 10.0.1: MIT, no dependencies of its own, time zones through Node's `Intl` (0010 point 17). It only computes the next run time; the `Scheduler` and its leases decide who runs. `croner` is added to `shade/package.json` with the cron schedules PR (§7.1), not before. `cron.test.ts` pins its clock-change behaviour in Europe/Amsterdam:
  - in the autumn clock change, a time that occurs twice runs once (the first);
  - in the spring clock change, a time that doesn't exist runs at the first valid minute after it.
- **The scheduler**, `Scheduler` in `shade/kernel/schedules/scheduler.ts` (0010 point 16), replaces `startPluginJobs`' timers but keeps its behaviour: a tick is skipped while the previous run goes on, plugins that are off skip, errors go to `onError`, and a plugin's schedule runs as the plugin's own actor (`asPlugin`; `asPluginItself` until naming PR 12).
  - Each due time takes `SET shade:schedule:<schedule>:<dueEpochMinute> NX PX 86400000`, so one run per due time across workers.
  - Then it holds the schedule's lease for the run.
  - Missed due times aren't caught up (logged once).
  - Core's schedules (retention purge, scheduled publish, alerts, email retries, media clean-up) move onto it unchanged (0012, 0018, 0019).
- **Trusted plugins only** (0007 point 7, 0008 point 1, 0010 point 14). They run in the worker process, as the plugin's own actor (unchanged). A sandbox package declaring `schedule` is refused. Schedules for untrusted plugins are left to a possible later record.

### 4.9 Other capabilities' runtime, in short

- **kv**: `features/kv` (foundation provider), table `plugin_kv` (plugin, key, user_id null, value jsonb, counter bigint null, expires_at null, updated_at; primary key plugin and key; index on user_id).
  - `increment` is one `INSERT … ON CONFLICT DO UPDATE SET counter = plugin_kv.counter + $by RETURNING counter`. Postgres is the record; a Redis speed-up for hot counters and expiring keys may come later, rebuildable from the table (0003 point 4).
  - Quotas are checked in the write's transaction, as `sandboxCall` does today.
  - The bridge gains `kv.get/set/delete/list/increment` behind `needCapability(plugin, 'kv')`.
  - Untrusted plugins' storage moves from `uploaded_plugin_data` into `plugin_kv` in one hand-written migration, without a two-release move: nothing is live (0002 point 6, 0004 point 18).
- **http cache**: the dispatcher (`apps/api/src/http/controllers/plugins.ts`, and the untrusted plugins' route in `uploads.ts`):
  - sets `Cache-Control: public, max-age=…, stale-while-revalidate=…` from the route's `cache` on 200 answers to public `GET` routes, and `no-store` otherwise;
  - drops the plugin's own `Cache-Control`;
  - for non-JSON answers (an SVG) also sets `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox` and `X-Content-Type-Options: nosniff`, because an SVG on the visitor origin could carry script.
- **network for trusted plugins**: `pluginFetch(ctx, url, init)` (SDK):
  - https only;
  - the host is in `hosts`, or is the host of a `fromSettings` setting's current value;
  - the host doesn't resolve to a private address (`kernel/internal-networks.ts`, as `postWebhook` checks);
  - 10 s timeout, redirects manual. A refusal is FORBIDDEN, counted per plugin.
- **health** (0010 point 23; not a capability): measured by SHADE, never reported by the plugin.
  - `pluginHealth(ctx, plugin)` in `features/plugin-manager/server/health.ts` (management, so it may read the foundation's records) builds it from what core observes: the processes' status and restarts (`plugin_process_status`), the schedules' last results, the plugin's jobs in `queue_dead_letters`, error rates on its routes and its sandbox errors (the error log, `plugin:<name>`), and failed outgoing webhooks. The same for trusted and untrusted plugins.
  - A plugin may add a `health` check to its manifest (`health: (ctx, signal) => Promise<{ ok: boolean, note?: string }>`, type `PluginHealthCheck`), for what only it knows, such as an expired provider key. The worker calls it every 5 minutes as the plugin's own actor, with a 10 s limit; no answer in time counts as unhealthy. The last answer is kept in `plugin_health_checks` (plugin, ok, note, checked_at). An untrusted plugin's check goes through the bridge under the same limit.
  - The Plugins page shows both, what SHADE measured and the plugin's own check. A new alert rule `plugin-health` fires when a plugin has been unhealthy for 10 minutes (0019's "to be built").
- **sideContainer**: a port `Orchestrator { describe(spec): string, start(spec): Promise<void>, status(name): Promise<…> }` in `kernel/ports.ts`.
  - The adapters live in `apps/api/src/orchestrators/{none,compose,coolify}.ts`, so core never names a host (0002 point 2).
  - `SHADE_ORCHESTRATOR` (default `none`).
  - Operator approval is stored per instance (`plugin_container_approvals`) and audited.

---

## 5. Admin UI changes (scaffold only)

All in `shade/features/plugin-manager/admin/`, Nuxt UI v4 like the existing page:

1. **Instance trust indicator.** `components/InstanceTrustCard.vue`, a `UPageCard` at the top of `pages/plugins.vue`:
   - trusted keys (names plus the first 8 characters of each key's SHA-256);
   - approvals on or off (`UBadge` `success` or `neutral`);
   - untrusted plugins allowed or not (today's "Allow uploaded plugins" switch, reworded);
   - counts of trusted and untrusted plugins.
   A compact `UBadge` in the `UDashboardNavbar` `#right` slot reads "Trust: signed only", "Trust: signed + approved" or "Development". The data comes from `GET /api/plugins/trust` (`plugins.read`).
2. **Per-plugin trust.** `components/PluginTrustBadge.vue` replaces the *Uploaded* badge:

   | Badge | Colour |
   | --- | --- |
   | "Trusted · signed by rg-digital" | `success` |
   | "Trusted · approved by Jane, 21 Oct" | `warning`, with a tooltip on the hash |
   | "Untrusted · sandbox" | `neutral` (plus "signed by …" when a key signed the sandbox package) |
   | "Development" | `info` |

3. **Capabilities.** `components/PluginCapabilitiesList.vue`, inside each plugin's card (a `UCollapsible`):
   - one row per capability, with its lines and parameters in words and the data declaration;
   - a state badge, active (`success`) or skipped (`neutral`) with the reason;
   - optional ones get a `USwitch` for `plugins.manage`.
   Data comes from `GET /api/plugins/:name/capabilities`.
4. **Health.** `components/PluginHealthCard.vue`: what SHADE measured and the plugin's own check, with when it last answered. Data from `GET /api/plugins/:name/health`.
5. **Process status.** `components/PluginProcessesTable.vue`, a `UTable` with process, mode, holder, status badge (`running` success, `starting` and `backoff` warning, `failed` error, `stopped` neutral), restarts, last error with time, and a "Restart" button for `failed` (`plugins.manage`). Data comes from `GET /api/plugins/processes`, refreshed every 10 s while the page is open.
6. **Approval.** `components/PluginApprovalPanel.vue` (upload and pending list) and `components/PluginApprovalModal.vue` (checks with acknowledge checkboxes, consent, re-authentication step with the password plus a two-factor code or a passkey, typed name; an admin with neither sees a link to set one up on their account page instead). Shown only when approvals are on.
7. **Consent.** `components/PluginConsentModal.vue` switches to the capabilities view model (`CapabilityConsent`) for both kinds. `PluginPackagesPanel.vue` uses it too.
8. **No worker.** The admin shell shows the "background work is not running" error (§4.1) from `GET /api/health/worker` (or the existing status endpoint), for every team member, with the details for admins.
9. **Texts.** Keys under `plugins.trust.*`, `plugins.capabilities.*`, `plugins.health.*`, `plugins.processes.*` and `plugins.approval.*` in `admin/locales/en.json` and `nl.json`, with the glossary's Dutch words (vertrouwde / niet-vertrouwde plugin, mogelijkheid, proces, planning, sandboxpakket, serverpakket, goedgekeurd, ondertekend). `apps/admin/scripts/locales.test.ts` checks them.

---

## 6. Layers and file locations

Layers per 0004 point 5: kernel, foundation (people: team, users; records; providers), content, publishing (with delivery), management, entry.

**Kernel (`shade/kernel/`):**
- `shade/kernel/plugins/capabilities.ts`: types, registry, validation, resolution, `capabilitiesBeyond`, `asksForMore`, refusal wording.
- `shade/kernel/plugins/trust.ts`: `PluginTrust`, `trustOf`, `TRUST_CLAIM_KEYS` (refused keys).
- `shade/kernel/plugins/define.ts`:
  - `capabilities?: PluginCapabilities` and `processes?: PluginProcess[]`;
  - `schedules[]` (was `jobs[]`) gains `cron?`, `timeZone?`, `run(ctx, signal?)`;
  - `services` removed;
  - `PluginRoute.cache?`;
  - the core parts (`CORE_PARTS`, `KERNEL_PARTS` until naming PR 3) gain `capabilities`, `processes` and the plugin's optional `health` check.
- `shade/kernel/plugins/manifest-parts.ts` (feature parts, `ManifestPart`): `capability?`, `capabilityLines?`. `abilities?` is removed in the same PR (nothing is released).
- `shade/kernel/plugins/loader.ts`: `RESERVED_NAMES` gains `trust`, `approvals` and `processes` (management areas under `/api/plugins`).
- `shade/kernel/ports.ts`: `Leases`, `Lease`, `WorkQueue`, `QueuedJob`, `Messages`, `ShadeChannel`, `Counters`, `Cache`, `Orchestrator`.
- `shade/kernel/context.ts`: the optional ports.
- `shade/kernel/coordination/memory.ts`: in-memory ports for tests.
- `shade/kernel/coordination/contract.ts`: the shared contract test suite (exported for both runs).
- `shade/kernel/schedules/cron.ts`: `parseCron`, `nextRun`, over `croner` 10.0.1.
- `shade/kernel/schedules/scheduler.ts`: `Scheduler`.
- `shade/kernel/processes/backoff.ts`: `backoffDelay`.
- `shade/kernel/processes/supervisor.ts`: `ProcessSupervisor`.
- `shade/kernel/queue/consumer.ts`: `QueueConsumer`, with the queue provider (§4.6).
- "Worker" stays out of these names, so they are not confused with the worker container role or worker threads (0010 point 16).

**Management:**
- `features/plugin-manager`:
  - `server/approvals.ts` and `approvals.sql.ts` (`plugin_approvals`, `plugin_package_pending`);
  - `server/approval-checks.ts` (pure);
  - `server/capabilities.ts` and `capabilities.sql.ts` (`plugin_capabilities`);
  - `server/process-status.ts` and `process-status.sql.ts` (`plugin_process_status`);
  - `server/health.ts` and `health.sql.ts` (`plugin_health_checks`);
  - `server/trust-info.ts`;
  - `server/network.ts` (`pluginFetch`);
  - `shared/capabilities.ts` (zod schemas of the declaration, resolved and consent view, browser-safe);
  - `shared/trust.ts` (`TrustInfo`, `PluginTrustView`);
  - `server/packages.ts` changes (`checkedPackage` trust, `unlistedCapabilities`);
  - `shared/packages.ts`: `capabilities` and `bundled` in `PluginPackageFile`, reasons `approval` and `capabilities`;
  - `shared/uploads.ts`: the union capabilities, `cache`.
- The definitions of capabilities without their own provider (`http`, `schedule`, `process`, `network`) register in `features/plugin-manager/server/manifest.ts`. The others stay with the feature parts that give them: `users` (the users feature, was `visitors`), `personalData` (privacy), `forms` (forms intake), `content` and `rebuild` (delivery), `email` and `payments` (their providers).

**Foundation (providers):**
- `features/kv` (new; uses `audit`, `privacy`, `retention`): `server/kv.ts`, `kv.sql.ts`, `manifest.ts` (registers the `kv` definition and the privacy entry), `server/index.ts`.
- `features/errors`: the `plugin-health` rule, fed by `pluginHealth`; the `plugins` rule also matches `plugins.approve`.
- Later, one provider each, built with its first user (0010 point 3): `features/queue`, `features/webhooks`, `features/live`, `features/notify`, `features/files`, `features/containers`. Each is added to `map.ts` with its layer in its own PR.

**Entry:**
- `shade/exports/manifest-parts.ts`: import `../features/kv/server/manifest`.
- `shade/exports/core.ts`: the new services.
- `shade/exports/tables.ts`: the new tables.

**API (`apps/api/src`):**
- `config.ts`: `REDIS_URL`, the `worker` container role, `SHADE_PLUGIN_APPROVAL`, `SHADE_PROCESSES_MEMORY_MB`, later `SHADE_ORCHESTRATOR`. (The addresses PR separately replaces `PUBLIC_URL` with `SHADE_API_URL` and `SHADE_ADMIN_URL`; nothing in this design needs a public address beyond them.)
- `redis/driver.ts`, `redis/scripts.ts` (the only place `ioredis` is imported).
- `bootstrap/worker.ts` (`startBackground`), `bootstrap/runtime.ts` (ports, messages, safety re-read at 60 s), `bootstrap/app.ts` (the worker container role serves `/health` only).
- `worker/threads.ts` (`ThreadFactory` on `node:worker_threads`), `process-thread.ts` (worker thread entry; `scripts/build.mjs` adds the entry).
- `sandbox/workers.ts` (`kv.*` in the `shade` module).
- `http/controllers/plugin-trust.ts`, `plugin-approvals.ts`, `plugin-processes.ts`, `plugin-capabilities.ts`, `plugin-health.ts`; groups in `routes/api.ts`; lines in `routes/access-table.ts`.
- `http/controllers/plugins.ts`: cache headers, SVG CSP, the capability check on `http`.

**Deployment:** `docker-compose.yml` gains `redis` and `redis-test`; `deploy/compose.yml` gains `redis` and `worker`; `.env.example` gains the new variables.

**SDK and `plugin-sdk/contract.json`.** Each new name gets `since` equal to `SHADE_VERSION` at merge, "0.1.0" while 0.1.0 is unreleased (`releases["0.1.0"].date` is null). Until 0.1.0 is released, renamed and removed names change directly in the contract with a release note, without deprecations (0009 point 6):

| Entry | Names |
| --- | --- |
| `manifest` (part) | added: `capabilities`, `processes`, `health`; renamed: `jobs` → `schedules`; removed: `services` |
| `@shadestack/plugin-sdk/server` (value) | `hasCapability`, `pluginKv`, `pluginFetch`, `pluginCache` (later, with their providers: `enqueue`, `publishLive`, `notify`, `pluginFiles`) |
| `@shadestack/plugin-sdk/server` (type) | `PluginCapabilities`, `CapabilityNeed`, `CapabilityData`, `ProcessParams`, `PluginProcess`, `PluginHealthCheck`, `PluginRouteCache`, `PluginKv` |
| `@shadestack/plugin-sdk/shared` (type) | `PluginTrustLevel` |
| `@shadestack/plugin-sdk/testing` (value) | `testCoordination` (memory ports for plugin tests), `runProcessOnce` |

Then `pnpm sdk:changelog` with a release note. `abilities` isn't an SDK name. `sandbox` (manifest part) stays.

---

## 7. Order of work, and what Phase 3 scaffolds

### 7.1 Pull requests, each leaving typecheck, lint, `pnpm test` and e2e green

This work lands on top of naming PRs 2–4 of 0004 point 18 (kernel; manifest parts with `jobs` → `schedules`; capabilities and trust with `services` gone). PR 2 below is the build of what naming PR 4 renames, and the two may be one PR.

1. **Scaffold** (Phase 3): types, schemas, stubs, test skeletons (`it.todo`), the contract names, locales keys, and empty admin components that aren't mounted yet. Nothing is wired into start-up, so behaviour is unchanged.
2. **Capabilities declaration.**
   - Definitions for the carried kinds plus `http`, `schedule`, `network`, `email`, `payments`, `users`, `content`, `rebuild` and `forms`.
   - Build writes `capabilities` and `bundled`, and the start check moves from `unlistedAbilities` to `unlistedCapabilities` (old packages read through `capabilitiesFromAbilities`).
   - The consent is generated from the declaration. The install validates against trust (signed and sandbox only).
   - `plugin_capabilities` and the optional switch; the `services` key removed and capability settings fed from the declaration.
   - Paired: the four plugins' manifests, and shade-docs.
3. **Trust visible.** `trustOf`, `TrustInfo`, the indicator and badges, the "trusted/untrusted" wording.
4. **Redis.** Dependency `ioredis` in `apps/api` (approved), the driver, the ports, the memory ports and their contract suite, `REDIS_URL` required, compose services, the lint rule, `/health` reporting Redis.
5. **Messages replace polling** for switch, roles, sandbox, site and restart, with the 60 s safety re-read.
6. **Worker container role and leases.** `SHADE_API_ROLE=worker`, `/health` only, the scheduler on leases (core's schedules unchanged), schedules move to the worker with no fallback, compose worker service, the worker heartbeat and the admin's no-worker error.
7. **Cron schedules** for trusted plugins, with `croner` 10.0.1 added to `shade/package.json` (asked for then, as CLAUDE.md asks for any dependency).
8. **kv** for both kinds, with privacy and retention wiring. Bridge `kv.*`; `uploaded_plugin_data` moved into `plugin_kv`.
9. **http cache headers and the SVG CSP**, for both kinds.
10. **Supervisor and the process capability.** Thread factory, worker thread entry, status table, admin status and Restart, lifecycle on messages, the budget check.
11. **Approval flow.** Setting, pending table, checks, re-authentication, approve and revoke, alert.
12. **`pluginFetch` enforcement** for trusted plugins.
13. **Rate-limit counters to Redis** (behaviour identical; `auth-limits.test.ts` keeps its assertions).
14. **Health per plugin**: measured from what core observes, then the optional `health` check on the worker, the Plugins page's health card and the `plugin-health` alert.
15. Later, each with its first user: queue (with `QueueConsumer`), webhooks, live, files, notify, sideContainer.

### 7.2 What Phase 3 scaffolds, and what each stub must do

Phase 3 writes types, interfaces, zod schemas, tables (`*.sql.ts`, with migrations generated, which only add), the contract entries, locales keys, empty Vue components and test files with `it.todo`. Each stub below has an exported signature and a body of `throw new Error('Not built yet: <name>')` with the TODO comment, and nothing calls it yet.

| File | Stub | TODO |
| --- | --- | --- |
| `kernel/plugins/trust.ts` | `trustOf(input): PluginTrust` | A sandbox package is always untrusted. A server package: trusted key signature, else an approved unrevoked hash when `approvalsOn`, else null (left out). Development only from `devFolder`. Never read the manifest |
| same | `trustClaimProblems(manifest): string[]` | Refuse `trust`, `trusted` and `approval` keys at the top level (belt-and-braces beside the strict schemas) |
| `kernel/plugins/capabilities.ts` | `registerCapability(def)`, `capabilityDefinitions()` | Registry as `manifest-parts.ts`; replace on re-register |
| same | `resolveCapabilities(plugin): ResolvedCapabilities` | Parse each entry with its definition's schema (strict); lines from `def.lines`; normalise |
| same | `derivedCapabilities(plugin): ResolvedCapabilities` | Lines the manifest's parts need (routes, schedules, feature parts), for build and start checks |
| same | `capabilitiesBeyond(derived, declared)` | Lines and capabilities in derived but not declared |
| same | `validateCapabilities(resolved, trust, env)` | §3.5 rules; return refused, skipped and active; wording through `capabilityRefusal` |
| same | `asksForMore(prev, next): string[]` | New capability, new line, optional to required, `def.wider` |
| same | `capabilityRefusal(plugin, capability, why, locale)` | English and Dutch sentences of §3.5 |
| same | `capabilitiesFromAbilities(abilities)`, `capabilitiesFromLegacyFile(file)` | §3.3 and §3.8 mappings |
| `kernel/schedules/cron.ts` | `parseCron(expr)`, `nextRun(cron, timeZone, after)` | 5 fields; next run through `croner` 10.0.1 in the schedule's time zone (PR 7); the clock-change rules of §4.8 |
| `kernel/processes/backoff.ts` | `backoffDelay(restarts, random)` | `min(1000·2^(n−1), 300000)` plus 0–20 % jitter |
| `kernel/schedules/scheduler.ts` | `class Scheduler` (`start(schedules)`, `stop()`) | Due-time dedupe, lease hold, skip while running, plugins off skip, `asPlugin` (today `asPluginItself`), `onError`, abort on lost lease |
| `kernel/processes/supervisor.ts` | `class ProcessSupervisor` (`sync`, `restart`, `stopAll`) | The §4.4 state machine, numbers, heartbeat, stop timeout, budget, lease standby and takeover, `onStatus` per change |
| `kernel/queue/consumer.ts` | `class QueueConsumer` (`start(queues)`, `stop()`) | Claim, run as the plugin's own actor, retry with backoff, dead letters past `retries` (§4.6); built with the queue's first user |
| `kernel/coordination/memory.ts` | `memoryCoordination(clock?)` returning the five ports | In-memory with an injectable clock; same semantics as Redis (NX, TTL, compare-and-delete, tokens) |
| `apps/api/src/redis/driver.ts` | `createRedisPorts(url): { ports, close }` | ioredis client plus a subscriber connection; prefixes; Lua scripts; reconnect calls `onReconnect` |
| `apps/api/src/redis/scripts.ts` | `RELEASE`, `RENEW`, `HIT` (strings) | Lua for compare-and-delete, compare-and-extend, counter with first PEXPIRE |
| `apps/api/src/bootstrap/worker.ts` | `startBackground(runtime): Promise<() => Promise<void>>` | `Scheduler`, `ProcessSupervisor`, relay, health checks, heartbeat key; subscribe to `plugins` and `restart` |
| `apps/api/src/worker/threads.ts` | `nodeThreadFactory(options): ThreadFactory` | `new Worker(process-thread, { workerData, resourceLimits })`; heartbeat via `MessagePort`; `stop`, `terminate` |
| `apps/api/src/process-thread.ts` | worker thread entry | Register module hooks, import the plugin, find the process, build the context (`asPlugin`, today `asPluginItself`; own pool max 2), run with signal, post heartbeat every 5 s |
| `features/plugin-manager/server/approval-checks.ts` | `approvalChecks(pkg, advisories): ApprovalChecks` | The seven checks of §2.3, information only |
| `features/plugin-manager/server/approvals.ts` | `submitForApproval`, `listPendingApprovals`, `reauthenticateForApproval`, `approvePluginPackage`, `revokePluginApproval` | §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock, transaction, audit |
| `features/plugin-manager/server/capabilities.ts` | `capabilityStates(ctx, plugin)`, `setOptionalCapability(ctx, plugin, capability, on)`, `assertCapability(ctx, capability)`, `needCapability(db, plugin, capability)` | States table; asks again if wider; FORBIDDEN with the reason, counted per plugin |
| `features/plugin-manager/server/process-status.ts` | `recordProcessStatus(db, change)`, `listProcessStatus(ctx)`, `requestProcessRestart(ctx, plugin, process)` | Upsert per holder; scrub errors; `plugins.read` and `plugins.manage`; restart via the `plugins` message |
| `features/plugin-manager/server/health.ts` | `pluginHealth(ctx, plugin)`, `runHealthChecks(runtime, signal)` | Build health from processes, schedules, dead letters, route and sandbox errors and failed webhooks; call each `health` check every 5 minutes with a 10 s limit, no answer counts as unhealthy |
| `features/plugin-manager/server/trust-info.ts` | `instanceTrust(ctx, config)` | Keys (names and fingerprints), approvals, untrusted plugins allowed, counts |
| `features/plugin-manager/server/network.ts` | `pluginFetch(ctx, url, init)` | §4.9 network rules |
| `features/kv/server/kv.ts` | `pluginKv(ctx)` returning `{ get, set, delete, list, increment, forUser }` | `pluginOfContext`; quotas in the transaction; atomic increment; capability check |
| `features/kv/server/manifest.ts` | the `kv` definition, the privacy entry, the retention purge | `data` rules of §3.6 |
| `apps/api/src/http/controllers/plugin-*.ts` | thin controllers | Parse, call the service, return |
| `features/plugin-manager/admin/components/*.vue` | `InstanceTrustCard`, `PluginTrustBadge`, `PluginCapabilitiesList`, `PluginHealthCard`, `PluginProcessesTable`, `PluginApprovalPanel`, `PluginApprovalModal` | Markup with Nuxt UI and translation keys; data via the routes above |

Phase 3 also adds:
- the tables `plugin_capabilities`, `plugin_process_status`, `plugin_health_checks`, `plugin_approvals`, `plugin_package_pending` and `plugin_kv`, with their generated migrations (only adding);
- core-part entries and `define.ts` types. The loader's validation of `capabilities` stays a `// TODO: validateCapabilities` call left out, so behaviour is unchanged;
- `config.ts` entries with defaults that change nothing: `REDIS_URL` optional until PR 4, then required; `SHADE_API_ROLE` accepts `worker` but `server.ts` refuses it with "not built yet" until PR 6.

---

## 8. Tests to scaffold (`it.todo` in Phase 3)

`shade/kernel/plugins/capabilities.test.ts` (unit):
- "refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin"
- "skips an optional capability its trust does not allow, and says why (trust)"
- matrix `it.each`, required/optional × untrusted/trusted × allowed for untrusted/trusted/both: "gives {need} {capability} to an {trust} plugin: {expected}"
- "refuses a capability or parameter this SHADE does not know"
- "refuses user or token routes in http for an untrusted plugin, and keeps public and session routes"
- "refuses schedule, process, queue, files, webhooks, live, notify, payments, users, rebuild and forms in a sandbox package"
- "lets an untrusted plugin read content and email the instance's admins, and nothing more of either"
- "skips an optional capability this SHADE does not offer yet, and refuses a required one"
- "asks again for a new capability, a new host, more memory, a higher quota, per-instance replacing singleton, and an optional one made required"
- "asks nothing when an update takes something away, or adds admin places"
- "needs a data declaration with a retention kind of the plugin's own for kv, files, queue and webhooks"
- "reads an old package's abilities and an old sandbox package's capabilities as the same capabilities"
- "refuses a manifest with services, naming the email, payments or users capability instead"

`shade/kernel/plugins/trust.test.ts` (unit):
- "never reads trust from the manifest: trust, trusted and approval keys are refused"
- "keeps a sandbox package untrusted, even when a trusted key signed it"
- "does not run a server package that no trusted key signed and nobody approved"
- "trusts an approved package only for its hash: one changed byte is untrusted again"
- "ignores approvals while SHADE_PLUGIN_APPROVAL is off"
- "trusts a development folder only outside production"

`shade/features/plugin-manager/server/approvals.test.ts` (db):
- "answers NOT_FOUND to every approval call while approvals are off"
- "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone"
- "refuses an admin with neither two-factor nor a passkey, and tells them to set one up"
- "uses a ticket once, for one session and one package hash"
- "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert"
- "keeps the approved version running until a new version is approved"
- "never lets a plugin's own actor approve, install or revoke (plugins.* is never grantable)"
- "leaves a revoked package out at the next start, with the reason"

`shade/features/plugin-manager/server/approval-checks.test.ts` (unit):
- "lists risky node imports, environment reads, test entry imports, undeclared hosts, unscoped styles and bundled dependencies on the advisory list"

`shade/features/plugin-manager/server/capabilities.test.ts` (db):
- "refuses what a skipped capability gives, with the reason, counted for the plugin"
- "switches an optional capability on without asking again when nothing widens"
- "installs readme-cards untrusted with its process capability skipped, and its routes working"

`apps/api/src/sandbox/host.test.ts` (added; existing assertions unchanged):
- "gives an untrusted plugin kv.increment only with the kv capability, atomically"

`shade/features/plugin-manager/server/health.test.ts` (db):
- "builds a plugin's health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins alike"
- "counts a health check that gives no answer within its time limit as unhealthy"
- "shows the plugin's own check beside what SHADE measured"

`shade/kernel/processes/backoff.test.ts`:
- "waits 1, 2, 4 … seconds, capped at five minutes, with at most 20 % jitter"

`shade/kernel/processes/supervisor.test.ts` (unit, fake threads and fake clock):
- "starts a process and records starting, then running at its first heartbeat"
- "restarts a crashed process with exponential backoff and records backoff between starts"
- "resets the restart count after ten minutes of running"
- "marks a process failed after its maximum restarts and starts it no more until an admin restarts it"
- "stops gracefully: aborts the signal, waits the stop timeout, then terminates"
- "terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash"
- "refuses to start a process beyond the worker's memory budget, with the reason as its status"
- "starts processes when their plugin is switched on and stops them when it is switched off or its capability is skipped"
- "records each status change in order"

`shade/kernel/coordination/leases.test.ts` (the contract suite run on the memory ports, and on Redis in the db project):
- "gives a lease to one holder at a time"
- "lets another holder take over after the lease expires"
- "renews and releases only for the holder"
- "raises the fencing token on every new holder"
- "aborts lost when a renewal fails"

Singleton cases in `supervisor.test.ts`:
- "runs a singleton process on one worker only"
- "starts it on another worker once the first one's lease expires"
- "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases"
- "stops a singleton at once when its lease is lost"

`shade/kernel/schedules/cron.test.ts`:
- "finds the next run in Europe/Amsterdam across both clock changes, once each"
- "refuses six fields, seconds and unknown names"

`shade/kernel/schedules/scheduler.test.ts`:
- "runs a schedule once per due time across workers"
- "skips a tick while the previous run goes on"
- "skips schedules of plugins that are off"
- "aborts a run whose lease is lost"

`apps/api/src/routes/access.test.ts` (added):
- "the worker container role serves only /health"
- "runs no schedules or queued jobs on the admin container role"

`apps/api/src/config.test.ts` (added):
- "refuses to start without REDIS_URL"
- "reads SHADE_PLUGIN_APPROVAL as off by default"

`apps/api/src/bootstrap/worker.test.ts`:
- "shows the admin a clear error when no worker heartbeat has come in for two minutes"

`shade/features/kv/server/kv.test.ts` (db):
- "counts atomically under concurrent increments"
- "keeps to its quota"
- "exports and erases a user's keys with the user account"
- "purges by the declared retention kind"
- "keeps one plugin from another's keys"

`apps/api/src/routes/plugin-routes.test.ts` (added):
- "sets the declared cache headers on public GET routes only, and no-store on user and session routes"
- "serves a plugin's SVG with a CSP that runs no script"

---

## 9. Open questions

None are open. The last nine were settled on 21 October 2026; each is listed under *Changed to match the accepted
records*.

### Critical files for implementation
- shade/kernel/plugins/define.ts
- shade/kernel/plugins/loader.ts
- shade/features/plugin-manager/server/packages.ts
- apps/api/src/bootstrap/runtime.ts
- apps/api/src/config.ts

Also central:
- shade/kernel/plugins/abilities.ts
- shade/kernel/plugins/manifest-parts.ts
- shade/kernel/ports.ts
- shade/kernel/context.ts
- shade/features/plugin-manager/shared/untrusted.ts
- shade/features/plugin-manager/server/untrusted.ts
- apps/api/src/sandbox/host.ts
- apps/api/src/server.ts
- shade/plugin-sdk/contract.json
- shade/plugin-sdk/tools/package.ts
- scripts/architecture/map.ts
- deploy/compose.yml

---

## Changed to match the accepted records

- **Names** (glossary, 0007–0011): trusted and untrusted plugins; sandbox package (format 1) and server package (format 2); manifest parts, core parts and feature parts (was slots and kernel parts); schedules and the manifest part `schedules` (was jobs; "job" now only a queued job); processes, the `process` capability and the manifest part `processes` (was supervised services, `service` and `supervised`); container roles in full; user routes, user roles, `request.user`, `forUser`, `personal: 'user'` and `user_id` (was visitor routes, groups, `forVisitor`, `'visitor'`, `visitor_id`); `live` audiences `team` and `users` (was editors and visitors); the advisory list (was advisory snapshot); management layer (was capabilities layer); kernel (was platform).
- **Capability names** (0008 point 1): `files` (was `storage`), `webhooks` (was `webhooksOut`), `notify` (was `notifications`), `email` (was `emailAdmins` and `services: ['email']`), `content` (was `contentRead` and `read`), `forms` (was `formSubmissions`), `users` (was `visitorTables`, `visitorGroups`, `sharedVisitorGroups`), `allowedSources` (was `contentSources`); new `payments`. Earlier open question 1 (capability names) and 2 (the manifest key for processes) are settled and removed.
- **The manifest's `services` key goes** (0008 point 1, 0010 point 5): earlier the design kept it; now email, payments and users are capabilities, and capability settings take over the services registry's check.
- **Schedules are trusted only** (0007 point 7, 0008 point 1, 0010 point 14): the design's untrusted schedules through `SandboxHost.schedule`, `onSchedule` and a sandbox host on the worker are removed, with their tests and the sandbox package's `schedules` field. Schedules for untrusted plugins are left to a possible later record; open question 7 is closed.
- **No worker fallback, and a clear admin error** (0002 point 3, 0010 point 17, 0019): the admin shows an error on screen without a worker heartbeat, not only a log warning; the `admin` container role stops running schedules; the template always has a worker; `all` is for development and a small instance runs `admin`, `public` and `worker`. The `process` capability no longer depends on a worker being present (`available` lost `workerRole`). Earlier open question 6 is settled and removed.
- **Scaling** (0002 point 13): several `admin`, `public` and `worker` containers behind a load balancer, one Postgres primary, S3 once there is more than one container; multi-tenant instances and sharding are not supported.
- **Redis** (0003): the kernel declares the ports, providers in foundation use them, `ioredis` only in `apps/api/src/redis/`, no raw Redis for plugins; kv stays in Postgres, Redis at most a rebuildable speed-up of counters and expiry.
- **Renames without a release in between** (0002 point 6, 0004 point 18, 0009 point 6): `uploaded_plugin_data` moves into `plugin_kv` in one hand-written migration (was a two-release move); `rate_limits` is dropped without a rollback release; SDK names (`jobs`, `services`) change directly in `contract.json` with a release note; `abilities?` on feature parts is removed rather than deprecated. Earlier open question 8 (`since`) is settled by 0009 and removed.
- **Vulnerability source** (0007 point 6, 0019): the advisory list shipped with each release, as recommended; earlier open question 5 is settled and removed.
- **Record numbers** now cite the accepted 0001–0020; "0003 point 4" for Redis being rebuildable became point 5, and the switching lock became 0003 point 6.
- **Approval needs two-factor or a passkey** (0007 point 6, amended 21 October 2026): the password plus a TOTP or backup code, or the password plus a passkey, never the password alone; an admin with neither is told to set one up first (§2.3, §5, §8). This replaces the earlier change that let an admin with neither approve with the password. Open question 5 is closed.
- **Cron through `croner`** (0010 point 17, 0003 point 3): `croner` pinned to 10.0.1 (MIT, no dependencies of its own, time zones through `Intl`) computes next run times only; the `Scheduler` and its leases decide who runs. `cron-parser` (pulls in luxon) and a parser of our own (summer-time nights) are rejected. It joins `shade/package.json` with the cron schedules PR, not now (§4.8, §6, §7). Open question 1 is closed.
- **Health measured by SHADE** (0010 point 23, 0008, 0019): built from processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted plugins; an optional `health` check the worker calls every few minutes with a time limit, no answer counting as unhealthy; both on the Plugins page. Health is not a capability: the `health` capability, `reportHealth`, `ProcessReport` and the self-reported `plugin_health` table are removed (§3.1, §3.2, §4.4, §4.9, §5, §6, §7, §8). Open question 3 is closed.
- **Kernel parts for background work** (0010 point 16, 0004 point 5): `Scheduler` (`shade/kernel/schedules/scheduler.ts`), `ProcessSupervisor` (`shade/kernel/processes/supervisor.ts`) and `QueueConsumer` (`shade/kernel/queue/consumer.ts`), beside the plugin loader; "worker" stays out of their names. `startScheduler` and the `background/` folder are gone. Open question 6 is closed.
- **Code names** (0004 point 18, the glossary's *Code names*): `shade/kernel/`, `CORE_PARTS`, `ManifestPart`, `manifest.ts`, `kernel/plugins/manifest-parts.ts`, `shade/exports/manifest-parts.ts`; `asPlugin` → `forPlugin` and `asPluginItself` → `asPlugin`, swapped in one PR; the bridge's `storage.*` → `kv.*` (naming PR 4). Paths throughout now use them; the critical files below keep today's paths. Open question 8 is closed.
- **`buildHookUrl`** (0004 point 18, PR 9): the website plugin's build hook setting (`deployWebhookUrl` until PR 9, 24 October 2026); §3.7 names it in `fromSettings`. Open question 9 is closed.
- **Carried capabilities are declared explicitly** (`personalData`, `content`, `users` and the rest): `shade-plugin build` refuses what is missing and names it, and `shade-plugin capabilities` prints what the manifest needs (§3.7). Open question 2 is closed.
- **kv's quotas and data declaration are parameters of the `kv` capability** (`maxKeys`, `maxValueBytes`, `data`; §3.1, §3.2), with today's sandbox limits as defaults. Open question 4 is closed.
