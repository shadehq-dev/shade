import { advisoryLock } from '../../../../kernel/db/index.ts'
import { recordAudit, recordAuditAlone } from '../../../../kernel/events/index.ts'
import { changelogBetween } from '../shared/changelog.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { asc, eq, sql } from 'drizzle-orm'
import * as z from 'zod'
import { asModule, moduleReaderContext, systemContext, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import type { Counters } from '../../../../kernel/ports.ts'
import { db as moduleDb } from './data.ts'
import { forbidden, fromZodError, notFound, parseInput, refusedModule, refusedReason, validation } from '../../../../kernel/errors.ts'

import { assertCan } from '../../../../kernel/permissions.ts'
import { readCapped } from '../../../../kernel/read-capped.ts'
import { capabilityDefinition, capabilityNames, type ModuleCapabilities, type ResolvedCapabilities } from '../../../../kernel/modules/capabilities/index.ts'
import { REALTIME_TOPIC, type ModuleRequest, type ModuleRoute, type ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules, isUntrustedModule, validateModule } from '../../../../kernel/modules/loader.ts'
import { parseCron, shortestCronGapMinutes, timeZoneProblem } from '../../../../kernel/schedules/cron.ts'
import { openSealed } from '../../../../kernel/vault.ts'
import { sendEmail } from '../../../../modules/email/email/server/index.ts'
// The switched capability parts' bridges (RS9g): they register with this module at load, so it imports none of them.
import { kvBridge, notifyBridge, realtimeBridge, type BridgeKvValue } from './capability-bridges.ts'
import { recordPermissionRefusal } from '../../../../modules/errors/errors/server/index.ts'
import { moduleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { getPublicEntry, listPublicEntries } from '../../../../modules/content/entries/server/index.ts'
import { getCollection } from '../../../../modules/content/entries/shared/index.ts'
import type { ShadeEvent } from '../../../../kernel/events/shared/index.ts'
import { readModuleModel } from '../../../../modules/delivery/content-delivery/server/index.ts'
import { switchInstalledModule } from './modules.ts'
import { agreedOptional, capabilityActive, capabilityConsent, declaredCapabilities, forgetCapabilityStates, needCapability, optionalOn, recordCapabilityStates } from './capabilities.ts'
import { moduleCapabilities } from './capabilities.sql.ts'
import { moduleScheduleOf, sandboxCapabilitiesOf, undeclaredSandboxCapabilities, type SandboxManifest } from './sandbox-capabilities.ts'
import type { AcceptedCapabilities } from '../shared/capabilities.ts'
import { signatureOf } from './signatures.ts'
import {
  InstallModuleInput,
  MIN_SANDBOX_SCHEDULE_MINUTES,
  SandboxPackageFile,
  RemoveUntrustedModuleInput,
  SandboxCapability,
  UntrustedModuleSettings,
  type ModuleConsent,
  type ModuleSignatureStatus,
  type SandboxSchedule,
  type UntrustedModuleSettingsInfo
} from '../shared/untrusted.ts'
import { activeAdmins } from '../../../../modules/team/team/server/index.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { untrustedModuleSettings, untrustedModules } from './untrusted.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { modulePackagePending } from './approvals.sql.ts'

/*
 * Untrusted modules (decision 0011): checking a sandbox package, the admin's consent, installing and removing, and
 * what an untrusted module may call (the bridge). The sandbox itself (workerd, the bridge's HTTP side) is the API's
 * (apps/api/src/sandbox); this file holds the rules.
 */

type UntrustedRow = typeof untrustedModules.$inferSelect

// ── The sandbox, as core sees it ────────────────────────────────────────────────────────────────────────────

/** A request the API passes to an untrusted module's worker (one of its routes). */
export interface SandboxRouteRequest {
  method: string
  /** The path under the module's prefix, parameters filled in (`/items/42`). */
  path: string
  query: Record<string, string | string[]>
  headers: Record<string, string | undefined>
  body?: string
  /** Session routes: who is signed in. */
  actor: { id: string, role: string } | null
}

/** How core reaches the sandbox; the API provides it (apps/api/src/sandbox/host.ts). */
export interface SandboxCaller {
  route(plugin: string, request: SandboxRouteRequest): Promise<Response>
  /** An event it hears (decision 0014), in its ids view; throws unless the module took it. */
  event(plugin: string, name: string, payload: unknown): Promise<void>
  /** Its own health check's answer (decision 0013 point 19); throws when it gives none SHADE can read. */
  health(plugin: string, signal: AbortSignal): Promise<{ ok: boolean, note?: string }>
  /**
   * One run of its schedule (decision 0011 point 20): resolves when the module answered 2xx; throws when it answered
   * otherwise, took longer than the sandbox's 10 seconds, or `signal` aborted (the run was called off).
   */
  schedule(plugin: string, name: string, signal: AbortSignal): Promise<void>
}

/**
 * What is wrong with when an untrusted module's schedule runs (decision 0011 point 20.3): never more often than every
 * 15 minutes, by interval or by cron (`shortestCronGapMinutes`), a cron expression SHADE reads and a time zone it
 * knows. Checked at upload and again each time the module loads (`untrustedModuleOf`).
 */
export function sandboxScheduleProblems(schedule: SandboxSchedule): string[] {
  if ('intervalMinutes' in schedule) {
    return schedule.intervalMinutes >= MIN_SANDBOX_SCHEDULE_MINUTES ? [] : [`schedule ${schedule.name} runs more often than every ${MIN_SANDBOX_SCHEDULE_MINUTES} minutes`]
  }
  const problems: string[] = []
  try {
    if (shortestCronGapMinutes(parseCron(schedule.cron)) < MIN_SANDBOX_SCHEDULE_MINUTES) problems.push(`schedule ${schedule.name} can run more often than every ${MIN_SANDBOX_SCHEDULE_MINUTES} minutes`)
  } catch (error) {
    problems.push(`schedule ${schedule.name}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const zone = schedule.timeZone === undefined ? null : timeZoneProblem(schedule.timeZone)
  if (zone) problems.push(`schedule ${schedule.name}: ${zone}`)
  return problems
}

/**
 * Answers an untrusted module may send: data, and SVG images (decision 0013 point 18), never a page that would run on
 * SHADE's or the site's origin. An SVG gets SHADE's policy for SVG answers (`SVG_ANSWER_CSP`: no script, sandboxed) and
 * `nosniff` from the API, as a trusted module's does.
 */
const ANSWER_TYPES = ['application/json', 'text/plain', 'image/svg+xml']
/** The largest answer of a module route SHADE passes on. */
const MAX_ROUTE_ANSWER_BYTES = 5 * 1024 * 1024

/** Fills a route pattern's `:params` back in: the worker routes on the real path (`matchModuleRoute` refuses `.` and `..`). */
function pathOf(pattern: string, params: Record<string, string>): string {
  return pattern.split('/').map(part => (part.startsWith(':') ? encodeURIComponent(params[part.slice(1)] ?? '') : part)).join('/') || '/'
}

/** A sandbox route's realtime topic with its params filled in (decision 0011 point 21); null when a value doesn't make a topic. */
function realtimeTopicOf(template: string, params: Record<string, string>): string | null {
  const topic = template.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (_, name: string) => params[name] ?? '')
  return REALTIME_TOPIC.test(topic) ? topic : null
}

/** A read model's JSON answer; anything else (a file of its own) is no content an untrusted module reads. */
const jsonOnly = (answer: unknown) => {
  if (answer instanceof Response) throw notFound({ key: 'packages.errors.notContent' }, 'Not content')
  return answer
}

/** A read model's query from an untrusted module: at most 20 texts, by short names. */
const readQueryOf = (query: unknown): Record<string, string> => {
  if (query === undefined) return {}
  const entries = query && typeof query === 'object' && !Array.isArray(query) ? Object.entries(query) : null
  if (!entries || entries.length > 20 || entries.some(([key, value]) => key.length > 50 || typeof value !== 'string' || value.length > 500)) {
    throw validation({ key: 'packages.errors.queryTooLong' }, '"query" must hold at most 20 texts of at most 500 characters')
  }
  return Object.fromEntries(entries) as Record<string, string>
}

/** Only entries of collections with a public API, the same ones the `content` capability may read. */
const publicCollection = (collection: string | undefined) => !!collection && !!getCollection(collection)?.publicApi

/** A sandbox package's capabilities, or none when this SHADE cannot read its declaration (it gets nothing then). */
function readCapabilities(manifest: SandboxManifest): ResolvedCapabilities {
  try {
    return sandboxCapabilitiesOf(manifest)
  } catch {
    return {}
  }
}

/** The sandbox's names (`content:read`, `email:send`, `network:request`) of what a declaration has, sorted. */
function sandboxNames(resolved: ResolvedCapabilities): SandboxCapability[] {
  return capabilityNames().flatMap(name => (resolved[name] && capabilityDefinition(name)?.sandboxName ? [SandboxCapability.parse(capabilityDefinition(name)!.sandboxName)] : [])).sort()
}

/** The hosts a declaration's `network` names. */
const hostsOf = (resolved: ResolvedCapabilities): string[] => (Array.isArray(resolved.network?.params.hosts) ? resolved.network.params.hosts as string[] : [])

/** A resolved declaration written back as a manifest's `capabilities` (each entry's need and parameters). */
function declarationOf(resolved: ResolvedCapabilities): ModuleCapabilities {
  return Object.fromEntries(capabilityNames().filter(name => resolved[name]).map(name => [name, { ...(resolved[name]!.need === 'optional' ? { need: 'optional' } : {}), ...resolved[name]!.params }])) as ModuleCapabilities
}

/** The catalog entry for an untrusted module: its settings, its routes passed to the sandbox, its events, its capabilities. */
export function untrustedModuleOf(row: Pick<UntrustedRow, 'name' | 'version' | 'manifest' | 'createdAt'> & { stoppedReason?: string | null, signedBy?: string | null }, sandbox: SandboxCaller): ShadeModule {
  const { manifest } = row
  const routes: ModuleRoute[] = manifest.routes.map(route => ({
    method: route.method,
    path: route.path,
    auth: route.auth,
    rawBody: true,
    ...(route.rateLimit ? { rateLimit: { ...route.rateLimit, key: 'ip' as const } } : {}),
    // The API sets Cache-Control from it (public GET routes only, checked by the package's schema and again by the
    // loader); the module's own headers never reach the visitor.
    ...(route.cache ? { cache: route.cache } : {}),
    // A page asking for realtime updates listens for the topic instead of the answer (decision 0011 point 21).
    // A realtime route answers an object (decision 0011 point 21): the sandbox's JSON, passed on as it is (an answer that is a whole
    // Response is never parsed), with no fields a page may bind to.
    ...(route.realtime ? { realtime: (request: ModuleRequest) => realtimeTopicOf(route.realtime!, request.params), answer: z.object({}) } : {}),
    handler: async (ctx: ServiceContext, request: ModuleRequest) => {
      const answer = await sandbox.route(row.name, {
        method: route.method,
        path: pathOf(route.path, request.params),
        query: request.query,
        headers: { 'content-type': request.headers['content-type'], 'accept-language': request.headers['accept-language'] },
        ...(request.rawBody ? { body: request.rawBody } : {}),
        actor: route.auth === 'session' && ctx.actor ? { id: ctx.actor.id, role: ctx.actor.role } : null
      })
      const type = (answer.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
      if (!ANSWER_TYPES.includes(type)) return new Response(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'The module sent an answer SHADE does not pass on', key: 'packages.errors.answerNotPassed' } }), { status: 502, headers: { 'content-type': 'application/json' } })
      // Up to 5 MB, read as it comes: a module's endless stream must not fill the API's memory.
      const body = await readCapped(answer, MAX_ROUTE_ANSWER_BYTES)
      if (!body) return new Response(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'The module answered with more than 5 MB', key: 'packages.errors.answerTooLarge' } }), { status: 502, headers: { 'content-type': 'application/json' } })
      return new Response(body, {
        status: answer.status >= 200 && answer.status < 600 ? answer.status : 502,
        // The API's answers already carry a policy that loads and runs nothing, an SVG's one that runs no script, and
        // their Cache-Control from the route's `cache` (apps/api/src/http/module-answers.ts).
        headers: {
          'content-type': answer.headers.get('content-type') ?? 'application/json',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store'
        }
      })
    }
  }))
  // The events it hears: each delivered durably in its ids view (decision 0014), posted to the sandbox. An entry's only
  // for a collection with a public API.
  const on = Object.fromEntries((manifest.on ?? []).map(name => [name, async (_ctx: ServiceContext, event: ShadeEvent) => {
    if (name.startsWith('entries.') && !publicCollection(event.subject.type)) return
    await sandbox.event(row.name, name, event)
  }]))
  // Its schedules (decision 0011 point 20), checked again: a stored package that runs too often never loads. Each run
  // is a call into its sandbox; while an optional schedule capability is off, a due time does nothing.
  const scheduleProblems = (manifest.schedules ?? []).flatMap(sandboxScheduleProblems)
  if (scheduleProblems.length) throw new Error(`Untrusted plugin "${row.name}": ${scheduleProblems.join('; ')}`)
  const schedules = (manifest.schedules ?? []).map(schedule => moduleScheduleOf(schedule, async (ctx, signal) => {
    if (await capabilityActive(ctx, row.name, 'schedule')) await sandbox.schedule(row.name, schedule.name, signal)
  }))
  const resolved = readCapabilities(manifest)
  return {
    name: row.name,
    version: row.version,
    description: manifest.description,
    // Its declaration (decision 0011), which the loader checks again against untrusted trust (`setUntrustedModules`).
    capabilities: declarationOf(resolved),
    ...(manifest.settings?.fields.length ? { settings: { fields: manifest.settings.fields, secrets: manifest.settings.secrets } } : {}),
    ...(routes.length ? { server: { routes } } : {}),
    ...(Object.keys(on).length ? { on } : {}),
    ...(schedules.length ? { schedules } : {}),
    // What it hands other modules (decision 0012): checked by the loader, and by each receiver when read.
    ...(manifest.contributes ? { contributes: manifest.contributes } : {}),
    // Its own health check (decision 0013 point 19), asked through the sandbox when its package says it has one.
    ...(manifest.health ? { health: async (_ctx: ServiceContext, signal: AbortSignal) => sandbox.health(row.name, signal) } : {}),
    sandbox: { author: manifest.author ?? null, capabilities: sandboxNames(resolved), hosts: hostsOf(resolved), installedAt: row.createdAt.toISOString(), stoppedReason: row.stoppedReason ?? null, signedBy: row.signedBy ?? null }
  }
}

/**
 * Switches an untrusted module off because the sandbox's watchdog stopped it (decision 0011), and keeps the reason for
 * the Modules screen. Run by the system (the API process that saw it), not by an editor: no permission of its own.
 * Audit `packages.limit`, next to the switch's own `packages.disable`.
 */
export async function stopUntrustedModule(ctx: ServiceContext, name: string, reason: string): Promise<void> {
  const system = systemContext(ctx, 'sandbox')
  const t = untrustedModules
  const [row] = await moduleDb(ctx).select({ name: t.name }).from(t).where(eq(t.name, name))
  if (!row) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  await switchInstalledModule(system, name, false, { reason }, async (tx) => {
    await tx.update(t).set({ stoppedReason: reason, updatedAt: new Date() }).where(eq(t.name, name))
    await recordAudit(withDb(ctx, tx), system, { action: 'packages.limit', targetType: 'package', targetId: name, summary: `Stopped the untrusted module ${name}: ${reason}`, meta: { reason } })
  })
}

// ── Reading and checking ────────────────────────────────────────────────────────────────────────────────────

/** Every untrusted module with its code, for the sandbox and the catalog. No permission check: never sent out. */
export async function listUntrustedModuleRows(ctx: DataContext): Promise<UntrustedRow[]> {
  return moduleDb(ctx).select().from(untrustedModules).orderBy(asc(untrustedModules.name))
}

/**
 * What the untrusted modules' sandbox depends on, in one small query: each untrusted module with its version time and
 * its switch. Every container compares it every 5 seconds (the API's `UNTRUSTED_SWITCH_REREAD_MS`), so a stop or
 * switch reaches every sandbox within 5 seconds even when its message is lost (decision 0011); it reloads only when
 * this changed. No permission check: never sent out.
 */
export async function untrustedSwitchState(ctx: DataContext): Promise<string> {
  const rows = await moduleDb(ctx).select({ name: untrustedModules.name, at: sql<string>`${untrustedModules.updatedAt}::text`, on: modulesTable.enabled })
    .from(untrustedModules)
    .leftJoin(modulesTable, eq(modulesTable.name, untrustedModules.name))
    .orderBy(asc(untrustedModules.name))
  return rows.map(row => `${row.name}@${row.at}:${row.on ? 'on' : 'off'}`).join(',')
}

/** Changes whenever a module is installed, updated or removed: other processes compare it to reload. */
export async function untrustedModulesVersion(ctx: DataContext): Promise<string> {
  const [row] = await moduleDb(ctx).select({ count: sql<number>`count(*)::int`, last: sql<string | null>`max(${untrustedModules.updatedAt})::text` }).from(untrustedModules)
  return `${row?.count ?? 0}:${row?.last ?? ''}`
}

async function untrustedAllowed(db: DbOrTx): Promise<boolean> {
  const [row] = await db.select().from(untrustedModuleSettings).where(eq(untrustedModuleSettings.id, 1))
  return row?.allowed ?? false
}

/** Whether untrusted modules are allowed, and which signing keys this instance trusts. Permission: `packages.read`. */
export async function getUntrustedModuleSettings(ctx: ServiceContext): Promise<UntrustedModuleSettingsInfo> {
  assertCan(ctx.actor, 'packages.read')
  return { allowUntrusted: await untrustedAllowed(moduleDb(ctx)), trustedKeys: (ctx.trustedModuleKeys ?? []).map(key => key.name) }
}

/**
 * The file's signature, checked over the file exactly as it was uploaded (parsing fills in defaults, which would
 * change the signed bytes); then whether it may be installed: untrusted modules are allowed, or it is signed with a
 * trusted key — or with a release key of the image (decision 0019 point 6.1), which a sandbox package signed by the
 * project installs under even while untrusted modules are not allowed, as one signed by an operator key does.
 */
async function signatureAllowing(ctx: ServiceContext, file: unknown): Promise<ModuleSignatureStatus> {
  const signature = file && typeof file === 'object' && !Array.isArray(file)
    ? signatureOf(file as Record<string, unknown>, [...ctx.trustedModuleKeys ?? [], ...(ctx.releaseKeys ?? []).map(key => ({ name: key.id, publicKey: key.publicKey }))])
    : { status: 'unsigned' as const, key: null }
  if (signature.status !== 'trusted' && !await untrustedAllowed(moduleDb(ctx))) throw forbidden({ key: 'packages.errors.untrustedNotAllowed' }, 'Untrusted modules are not allowed on this instance')
  return signature
}

/** Allows or refuses untrusted modules (decision 0011: off by default). Permission: `packages.manage`. Audit `packages.untrusted`. */
export async function updateUntrustedModuleSettings(ctx: ServiceContext, input: z.input<typeof UntrustedModuleSettings>): Promise<UntrustedModuleSettings> {
  assertCan(ctx.actor, 'packages.manage')
  const { allowUntrusted } = parseInput(UntrustedModuleSettings, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = moduleDb(inTx)
    // The installs' lock: an install in flight checks the setting again under it, so none lands after it is unchecked.
    await advisoryLock(tx, 'packages')
    await tx.insert(untrustedModuleSettings).values({ id: 1, allowed: allowUntrusted, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: untrustedModuleSettings.id, set: { allowed: allowUntrusted, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.untrusted', targetType: 'package', summary: allowUntrusted ? 'Allowed untrusted modules' : 'Stopped allowing untrusted modules' })
  })
  return { allowUntrusted }
}

/** Parses a sandbox package; VALIDATION with every problem, including the catalog's own rules. */
function parseSandboxPackage(file: unknown): SandboxPackageFile {
  const parsed = SandboxPackageFile.safeParse(file)
  if (!parsed.success) throw fromZodError(parsed.error, 'This is not a valid SHADE sandbox package', { key: 'packages.errors.notSandboxPackage' })
  const plugin = parsed.data
  // Its capabilities (decision 0011): a declaration this SHADE reads, covering its routes and admin pages, and
  // nothing an untrusted module may not have (a required one is refused in one sentence; an optional one is skipped).
  let resolved: ResolvedCapabilities
  try {
    resolved = sandboxCapabilitiesOf(plugin)
  } catch (error) {
    throw validation({ key: 'packages.errors.notSandboxPackage' }, 'This is not a valid SHADE sandbox package', [{ path: 'capabilities', message: error instanceof Error ? error.message : String(error) }])
  }
  const undeclared = undeclaredSandboxCapabilities(plugin, resolved)
  if (undeclared.length) throw validation({ key: 'packages.errors.notSandboxPackage' }, 'This is not a valid SHADE sandbox package', undeclared.map(message => ({ path: 'capabilities', message })))
  const refused = capabilityConsent({ plugin: plugin.name, version: plugin.version, trust: 'untrusted', resolved, installed: null }).refused
  if (refused.length) throw validation(refused.join('; '), refused.map(message => ({ path: 'capabilities', message })))
  if (installedModules().some(other => other.name === plugin.name && !isUntrustedModule(other.name))) {
    throw validation({ key: 'packages.errors.trustedName', params: { plugin: plugin.name } }, `"${plugin.name}" is the name of a trusted module`, [{ path: 'name', message: 'Taken by a trusted module', key: 'packages.errors.takenByTrusted' }])
  }
  try {
    validateModule(untrustedModuleOf({ name: plugin.name, version: plugin.version, manifest: plugin, createdAt: new Date() }, { route: async () => new Response(), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }), 'untrusted')
  } catch (error) {
    throw validation({ key: 'packages.errors.notSandboxPackage' }, 'This is not a valid SHADE sandbox package', [{ path: 'name', message: error instanceof Error ? error.message : String(error) }])
  }
  return plugin
}

/**
 * VALIDATION when a server package of `name` is installed or waiting for approval, running or not (an install waits
 * for a restart): the two would share the module's switch, settings and capability states.
 */
async function assertNoServerPackageNamed(db: DbOrTx, name: string): Promise<void> {
  const [installed] = await db.select({ name: modulePackages.name }).from(modulePackages).where(eq(modulePackages.name, name))
  const [waiting] = installed ? [] : await db.select({ name: modulePackagePending.name }).from(modulePackagePending).where(eq(modulePackagePending.name, name))
  if (installed || waiting) {
    throw validation({ key: 'packages.errors.trustedName', params: { plugin: name } }, `"${name}" is the name of a trusted module`, [{ path: 'name', message: 'Taken by a trusted module', key: 'packages.errors.takenByTrusted' }])
  }
}

function consentOf(file: SandboxPackageFile, installed: UntrustedRow | undefined, signature: ModuleSignatureStatus, on: ReadonlySet<string> = new Set()): ModuleConsent {
  const resolved = sandboxCapabilitiesOf(file)
  const previous = installed ? readCapabilities(installed.manifest) : null
  const hosts = hostsOf(resolved)
  const before = installed && previous
    ? {
        version: installed.version,
        capabilities: sandboxNames(previous),
        hosts: hostsOf(previous),
        adminPages: (installed.manifest.adminPages ?? []).map(page => page.title.en)
      }
    : null
  // The consent generated from the declaration (decision 0011): each capability, with what is new marked.
  const capabilities = capabilityConsent({ plugin: file.name, version: file.version, trust: 'untrusted', resolved, installed: previous, on: on as ReadonlySet<never> })
  // A new route (a public one most of all) or event heard is more the module can do, so an update asks again.
  const routeKey = (route: { method: string, path: string, auth: string }) => `${route.method} ${route.path} ${route.auth}`
  const routesBefore = new Set((installed?.manifest.routes ?? []).map(routeKey))
  const heardBefore = new Set<string>(installed?.manifest.on ?? [])
  const newRoutesOrEvents = file.routes.some(route => !routesBefore.has(routeKey(route))) || file.on.some(event => !heardBefore.has(event))
  return {
    name: file.name,
    version: file.version,
    description: file.description,
    author: file.author ?? null,
    capabilities: sandboxNames(resolved),
    hosts,
    routes: file.routes.map(route => ({ method: route.method, path: route.path, auth: route.auth })),
    on: file.on,
    adminPages: file.adminPages.map(page => page.title.en),
    installed: before,
    asksForMore: !before || capabilities.asksForMore || newRoutesOrEvents,
    consent: capabilities,
    signature,
    losesSignature: !!installed?.signedBy && (signature.status !== 'trusted' || signature.key !== installed.signedBy),
    changelog: changelogBetween(file.changelog, installed?.version ?? null, file.version)
  }
}

/**
 * What a sandbox package asks for, for the consent screen, and who signed it. Nothing is stored.
 * - Permission: `packages.manage`. FORBIDDEN while untrusted modules are not allowed, unless it is signed with a trusted
 *   key.
 * - VALIDATION when the file is not a valid sandbox package (the issues say where), its declaration asks for what an
 *   untrusted module may not have (one sentence each, decision 0011), or a trusted key's signature does not match (the
 *   file changed after signing).
 */
export async function checkSandboxPackage(ctx: ServiceContext, file: unknown): Promise<ModuleConsent> {
  assertCan(ctx.actor, 'packages.manage')
  const plugin = parseSandboxPackage(file)
  const signature = await signatureAllowing(ctx, file)
  await assertNoServerPackageNamed(moduleDb(ctx), plugin.name)
  const [installed] = await moduleDb(ctx).select().from(untrustedModules).where(eq(untrustedModules.name, plugin.name))
  return consentOf(plugin, installed, signature, installed ? await optionalOn(moduleDb(ctx), plugin.name) : new Set())
}

/**
 * Installs a sandbox package, or updates the untrusted module of that name (decision 0011).
 * - Permission: `packages.manage`. FORBIDDEN while untrusted modules are not allowed, unless it is signed with a trusted key
 *   (decision 0011; the consent is asked all the same). Who signed it is kept with it.
 * - The consent: `confirm` must be the module's name (VALIDATION otherwise). Typing it agrees to its required
 *   capabilities; its optional ones are on only when `accepted` says so (an update keeps what was switched on), and the
 *   states are recorded (`module_capabilities`, decision 0011).
 * - A new module is installed switched off; an update keeps its switch and settings.
 * - Audit `packages.install` with the version, capabilities and hosts consented to.
 */
export async function installSandboxPackage(ctx: ServiceContext, input: z.input<typeof InstallModuleInput>): Promise<ModuleConsent> {
  assertCan(ctx.actor, 'packages.manage')
  const { file, confirm, accepted } = parseInput(InstallModuleInput, input)
  const plugin = parseSandboxPackage(file)
  const signature = await signatureAllowing(ctx, file)
  const signedBy = signature.status === 'trusted' ? signature.key : null
  if (confirm.trim() !== plugin.name) throw validation({ key: 'packages.errors.typeNameToConfirm' }, 'Type the module\'s name to confirm', [{ path: 'confirm', message: `Type "${plugin.name}"` }])
  const { code, ...manifest } = plugin
  const asked = await inTransaction(ctx, async (inTx) => {
    const tx = moduleDb(inTx)
    // Server packages are stored under `module-packages`, then `modules`: the same order here, so one of this name
    // can't be stored at the same time.
    await advisoryLock(tx, 'module-packages')
    await advisoryLock(tx, 'packages')
    // Checked again under the lock: untrusted modules may have stopped being allowed since the check above.
    if (!signedBy && !await untrustedAllowed(tx)) throw forbidden({ key: 'packages.errors.untrustedNotAllowed' }, 'Untrusted modules are not allowed on this instance')
    await assertNoServerPackageNamed(tx, plugin.name)
    const [installed] = await tx.select().from(untrustedModules).where(eq(untrustedModules.name, plugin.name))
    const consent = consentOf(plugin, installed, signature, installed ? await optionalOn(tx, plugin.name) : new Set())
    // The typed name agrees to every required capability; optional ones as the admin switched them, else as they were
    // (off for a new one).
    const agreed: AcceptedCapabilities = { ...Object.fromEntries(consent.consent.capabilities.map(item => [item.name, { on: item.need === 'required' || item.on }])), ...accepted }
    const on = agreedOptional(consent.consent, agreed)
    await tx.insert(untrustedModules).values({ name: plugin.name, version: plugin.version, manifest, code, signedBy, installedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: untrustedModules.name, set: { version: plugin.version, manifest, code, signedBy, installedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    await recordCapabilityStates(tx, teamMemberIdOf(ctx), plugin.name, consent.consent, sandboxCapabilitiesOf(plugin), on)
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.install',
      targetType: 'package',
      targetId: plugin.name,
      summary: installed ? `Updated the untrusted ${plugin.name} module to ${plugin.version}` : `Installed the untrusted ${plugin.name} module ${plugin.version}`,
      meta: {
        version: plugin.version,
        previous: installed?.version ?? null,
        capabilities: consent.capabilities,
        hosts: consent.hosts,
        declared: consent.consent.capabilities.map(item => ({ name: item.name, need: item.need, on: item.need === 'required' || on.has(item.name), lines: item.lines })),
        signedBy
      }
    })
    return consent
  })
  // Every container reloads its sandbox with the new code (decision 0007 point 3; decision 0011).
  forgetCapabilityStates(ctx)
  announce(ctx, 'sandbox', 'installed')
  return asked
}

/**
 * Removes an untrusted module: its code, its settings and what core keeps for it (its kv, planned notifications…).
 * - Permission: `packages.manage`. NOT_FOUND for names that are not untrusted modules.
 * - `confirm` must be the module's name (VALIDATION). Audit `packages.remove`.
 */
export async function removeUntrustedModule(ctx: ServiceContext, name: string, input: z.input<typeof RemoveUntrustedModuleInput>): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const { confirm } = parseInput(RemoveUntrustedModuleInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = moduleDb(inTx)
    await advisoryLock(tx, 'packages')
    const [row] = await tx.select().from(untrustedModules).where(eq(untrustedModules.name, name))
    if (!row) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
    if (confirm.trim() !== name) throw validation({ key: 'packages.errors.typeNameToConfirm' }, 'Type the module\'s name to confirm', [{ path: 'confirm', message: `Type "${name}"` }])
    // What core keeps for it goes with it, as an uninstall's does (`registerModuleOwnedData`): its kv
    // (`exportUntrustedModuleData` saves that first, when the admin wants it), its planned notifications, its jobs…
    // Installed again under this name, a module starts with none of it.
    const forgotten: Record<string, number> = {}
    for (const owned of moduleOwnedData()) Object.assign(forgotten, await owned.forget(tx, name))
    await tx.delete(untrustedModules).where(eq(untrustedModules.name, name))
    await tx.delete(modulesTable).where(eq(modulesTable.name, name))
    await tx.delete(moduleCapabilities).where(eq(moduleCapabilities.module, name))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.remove', targetType: 'package', targetId: name, summary: `Removed the untrusted ${name} module`, meta: { version: row.version, ...forgotten } })
  })
  // Stopped in every container's sandbox at once (decision 0007 point 3; decision 0011).
  forgetCapabilityStates(ctx)
  announce(ctx, 'sandbox', 'removed')
}

/** An untrusted module's kv, to save before removing it. Permission: `packages.manage`. Audit `packages.export`. */
export async function exportUntrustedModuleData(ctx: ServiceContext, name: string): Promise<{ plugin: string, version: string, data: Record<string, unknown> }> {
  assertCan(ctx.actor, 'packages.manage')
  const [row] = await moduleDb(ctx).select().from(untrustedModules).where(eq(untrustedModules.name, name))
  if (!row) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  const kv = kvBridge()
  if (!kv) throw new Error('The kv part is not loaded, so no module kv can be read')
  const items = await kv.rowsOf(ctx, name)
  await recordAuditAlone(ctx, ctx, { action: 'packages.export', targetType: 'package', targetId: name, summary: `Exported the stored data of the untrusted ${name} module`, meta: { items: items.length } })
  return { plugin: name, version: row.version, data: Object.fromEntries(items.map(item => [item.key, item.counter ?? item.value])) }
}

// ── The bridge: what an untrusted module may call ───────────────────────────────────────────────────────────

/**
 * What the bridge needs from the API: no actor (it acts as the module), the database, the vault, and the
 * counters its call limit counts on (decision 0007 point 3). The service ports (rebuilds, files, mail) are not
 * fields of the context (RS10f): the bridge's calls read them from the kernel's registry, like any caller.
 */
export type BridgeContext = Pick<ServiceContext, 'db' | 'vault' | 'apiUrl' | 'counters' | 'messages'>

/** Whether the untrusted module is installed, and switched on in Postgres (not what this container last read). */
async function untrustedState(db: DbOrTx, plugin: string): Promise<'missing' | 'off' | 'on'> {
  const [row] = await db.select({ enabled: modulesTable.enabled }).from(untrustedModules)
    .leftJoin(modulesTable, eq(modulesTable.name, untrustedModules.name))
    .where(eq(untrustedModules.name, plugin))
  return !row ? 'missing' : row.enabled ? 'on' : 'off'
}

/**
 * That the untrusted module is installed (NOT_FOUND) and on (FORBIDDEN, counted for the module), before anything else
 * is looked at: off means unreachable (decision 0011), also while its sandbox has not stopped it yet.
 */
async function assertUntrusted(ctx: DataContext & { counters?: Counters }, plugin: string): Promise<void> {
  const state = await untrustedState(moduleDb(ctx), plugin)
  if (state === 'missing') throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  if (state === 'off') {
    await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: 'package.off', reason: 'switched-off' })
    throw forbidden(`The ${plugin} module is switched off`)
  }
}

/**
 * The hosts an untrusted module may call: those its `network` capability names, while it has it and is on (decision
 * 0011). None otherwise.
 */
export async function allowedHostsOf(ctx: DataContext, plugin: string): Promise<string[]> {
  const db = moduleDb(ctx)
  if (await untrustedState(db, plugin) !== 'on') return []
  const declared = await declaredCapabilities(ctx, plugin)
  if (declared?.trust !== 'untrusted' || !declared.resolved.network || !await capabilityActive(ctx, plugin, 'network')) return []
  return hostsOf(declared.resolved)
}

/**
 * One `kv.*` call of an untrusted module, answered by kv's own service as the module itself (`moduleKv`), so both kinds
 * of module get the same checks and quotas. Its capability check refuses here as everywhere; the bridge answers the
 * sandbox, not the API's error handler, so a refusal is counted for the module here (as `needCapability` does).
 */
async function kvCall(ctx: BridgeContext, plugin: string, method: string, params: Record<string, unknown>): Promise<unknown> {
  const bridge = kvBridge()
  if (!bridge) throw new Error('The kv part is not loaded, so no sandbox kv call can be answered')
  const kv = bridge.moduleKv(asModule(ctx as ServiceContext, plugin))
  const key = params.key as string
  try {
    switch (method) {
      case 'kv.get':
        return await kv.get(key)
      case 'kv.set': {
        const ttlMs = params.ttlMs === undefined || params.ttlMs === null ? undefined : params.ttlMs as number
        await kv.set(key, params.value as BridgeKvValue, { ...(ttlMs === undefined ? {} : { ttlMs }), ...('ifUnchanged' in params ? { ifUnchanged: params.ifUnchanged as BridgeKvValue } : {}) })
        return null
      }
      case 'kv.delete':
        await kv.delete(key)
        return null
      case 'kv.list': {
        // As a trusted module's: a page of keys starting with `prefix`, after `cursor`, and the cursor of the next one.
        return await kv.list({
          prefix: typeof params.prefix === 'string' ? params.prefix : '',
          ...(params.limit === undefined || params.limit === null ? {} : { limit: params.limit as number }),
          ...(params.cursor === undefined || params.cursor === null ? {} : { cursor: params.cursor as string })
        })
      }
      default:
        return await kv.increment(key, params.by === undefined ? 1 : params.by as number)
    }
  } catch (error) {
    if (refusedModule(error) === plugin) await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: 'capability.kv', reason: refusedReason(error) })
    throw error
  }
}

/** The module's own settings, secrets opened, from its manifest (the catalog need not be loaded). */
async function settingsOf(ctx: BridgeContext, plugin: string): Promise<Record<string, unknown>> {
  const [untrusted] = await moduleDb(ctx).select({ manifest: untrustedModules.manifest }).from(untrustedModules).where(eq(untrustedModules.name, plugin))
  if (!untrusted) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  const [row] = await moduleDb(ctx).select().from(modulesTable).where(eq(modulesTable.name, plugin))
  const values: Record<string, unknown> = { ...row?.settings }
  for (const key of untrusted.manifest.settings?.secrets ?? []) {
    values[key] = openSealed(ctx.vault, row?.secrets[key])
  }
  return values
}

const textOf = (params: Record<string, unknown>, name: string, max: number) => {
  const value = params[name]
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw validation(`"${name}" must be a text of at most ${max} characters`)
  return value.trim()
}

/**
 * One call of an untrusted module, checked against what the admin consented to (decision 0011): each method first
 * checks the capability behind it (`needCapability`: declared, allowed for untrusted modules and, when optional,
 * switched on). The module acts as itself: content is read by its own reader (`moduleReader`: reading only), and only
 * what is public.
 * - `kv.get|set|delete|list|increment` (`kv`): its own kv, through the same service as a trusted module's (`moduleKv`,
 *   as the module itself): the quotas it declared (by default 10,000 keys of at most 256 KB), keys of its own only,
 *   `ttlMs` and `ifUnchanged` on `kv.set`, atomic counters.
 * - `settings.get`: its own settings, secrets included.
 * - `content.read|entries|entry` (`content`): a module's read model as the read API serves it, by its path under
 *   `/api/v1/content` (`/<module>/…`, JSON only), and published entries of collections with a public API.
 * - `email.admins` (`email`): a notification to the instance's admins, never to other addresses.
 * - `realtime.send` (`realtime`, decision 0011 point 21): tells the pages reading its realtime routes that `topic` changed.
 * - `notify.admins` and `notify.cancel` (`notify`, decision 0011 point 21): a message to each of the instance's admins, now or at
 *   `at` under `key` (each admin's copy under `<key>:<admin id>`), and calling a planned one off. Never to other
 *   addresses.
 * Each call counts against the bridge's rate limit per module (`sandbox.calls`).
 * NOT_FOUND for an unknown module or method, FORBIDDEN for a capability it does not have (counted for the module),
 * VALIDATION for bad parameters.
 */
export async function sandboxCall(ctx: BridgeContext, plugin: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  await assertUntrusted(ctx, plugin)
  const need = (capability: 'kv' | 'content' | 'email' | 'realtime' | 'notify') => needCapability(ctx, plugin, capability)
  // The module's own reader (as its read models read): the module's actor, reading only, recorded as its context.
  const reader = moduleReaderContext(ctx as ServiceContext, plugin, 'api')

  switch (method) {
    case 'kv.get':
    case 'kv.set':
    case 'kv.delete':
    case 'kv.list':
    case 'kv.increment':
      return kvCall(ctx, plugin, method, params)
    case 'settings.get':
      return settingsOf(ctx, plugin)
    // A module's read models (decision 0012), under its prefix, as the read API answers them: the site's pages are one
    // module's. Core names no module's paths: the caller does.
    case 'content.read':
      await need('content')
      // Published content only: a preview token it passes opens no draft (the `content` capability reads what is published).
      return jsonOnly(await readModuleModel(reader, textOf(params, 'path', 500), readQueryOf(params.query), { publishedOnly: true }))
    case 'content.entries':
      await need('content')
      return listPublicEntries(reader, textOf(params, 'collection', 100), (params.query ?? {}) as never)
    case 'content.entry':
      await need('content')
      return getPublicEntry(reader, textOf(params, 'collection', 100), textOf(params, 'id', 200), typeof params.locale === 'string' ? { locale: params.locale } : {})
    case 'email.admins': {
      await need('email')
      const subject = textOf(params, 'subject', 200)
      const text = textOf(params, 'text', 20_000)
      const admins = await activeAdmins(ctx)
      if (!admins.length) return null
      const result = await sendEmail(reader, { to: admins.map(admin => admin.email).slice(0, 50), subject: `[${plugin}] ${subject}`, text })
      // How many got it and how many were blocked (decision 0013 point 22), never the admins' addresses.
      return { sent: result.sent.length, suppressed: result.suppressed.length, limited: result.limited }
    }
    case 'realtime.send': {
      await need('realtime')
      const realtime = realtimeBridge()
      if (!realtime) throw new Error('The realtime part is not loaded, so no realtime update can be sent')
      await realtime.sendUpdate(asModule(ctx as ServiceContext, plugin), textOf(params, 'topic', 200))
      return null
    }
    case 'notify.admins': {
      await need('notify')
      const subject = textOf(params, 'subject', 200)
      const text = textOf(params, 'text', 20_000)
      const at = params.at === undefined || params.at === null ? undefined : new Date(textOf(params, 'at', 40))
      if (at && Number.isNaN(at.getTime())) throw validation({ key: 'packages.errors.atNotDate' }, '"at" must be a date and time (ISO 8601)')
      const key = at ? textOf(params, 'key', 150) : undefined
      const notify = notifyBridge()
      if (!notify) throw new Error('The notify part is not loaded, so no notification can be sent')
      const own = asModule(ctx as ServiceContext, plugin)
      const admins = await activeAdmins(ctx, 50)
      for (const admin of admins) {
        await notify.notify(own, { to: { email: admin.email }, subject: `[${plugin}] ${subject}`, text }, at ? { at, key: `${key}:${admin.id}` } : {})
      }
      return null
    }
    case 'notify.cancel': {
      await need('notify')
      const bridge = notifyBridge()
      if (!bridge) throw new Error('The notify part is not loaded, so no notification can be cancelled')
      return bridge.cancelUnder(asModule(ctx as ServiceContext, plugin), textOf(params, 'key', 150))
    }
    default:
      throw notFound(`Unknown call "${method}"`)
  }
}
