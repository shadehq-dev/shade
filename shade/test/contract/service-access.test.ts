import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { builtinCollections, clearCollections, registerCollections } from '../../modules/content/entries/shared/index.ts'
import type { Action } from '../../kernel/actions.ts'
import { moduleActor, programActor, systemActor, teamMemberIdOf, type Actor } from '../../kernel/actor.ts'
import { refusedAction } from '../../kernel/errors.ts'
import { assertInPerson, assertSignedIn, decide, registerActions, resetPermissions } from '../../kernel/permissions.ts'
import { registerCollectionActions } from '../../modules/content/entries/shared/permissions.ts'
import * as sdk from '../../module-sdk/server.ts'
import { wrappedBy } from '../../module-sdk/handle-first.ts'
import * as all from './all-services.ts'
import * as core from '../../exports/core.ts'
import * as testing from '../../exports/testing.ts'
import { registerCollectionTables, unregisterCollectionTables } from '../../modules/content/entries/server/model.ts'
import { collectionTables } from '../testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { probeCollections } from '../testing/fixtures/modules/entry-probe/shared/collections.ts'
import { widgetsEntity, widgetsTable } from '../testing/fixtures/entities.ts'
import { entityActionsOf } from '../../kernel/entities/index.ts'
import { moduleData } from '../../kernel/data/module-data.ts'
import { recordService, registerEntityService, unregisterEntityServices } from '../../modules/content/entries/server/entities.ts'
import { SERVICE_ACCESS } from './service-access.ts'
import { BEYOND_DECIDE, type PrincipalRule } from './service-principals.ts'

/*
 * Every service checks who calls it before it does anything (decision 0018; AGENTS.md: every service starts
 * with a permission check). The services are the functions `@shadestack/core/services` and the module SDK's server
 * entry export whose first parameter is a context or a database, found by the type checker (so a `{ db }`, a `Pick` of
 * the context, a generic `C extends ServiceContext` or a re-export under another name are found too), so a new one is
 * found without anyone listing it. `all-services.ts` adds what `/services` exported before it became a named list, so the
 * services nothing outside core imports are held to their lines too. Each is held to its line in `service-access.ts`.
 *
 * A service that should refuse is called with a context whose database, storage, rebuild trigger, hooks and vault
 * throw when touched: it must refuse first, with nothing read or written.
 */

const here = dirname(fileURLToPath(import.meta.url))
const ENTRIES = { core: resolve(here, '../../exports/core.ts'), sdk: resolve(here, '../../module-sdk/server.ts'), testing: resolve(here, '../../exports/testing.ts'), all: resolve(here, './all-services.ts') } as const
type Entry = keyof typeof ENTRIES
const MODULES: Record<Entry, Record<string, unknown>> = { core, sdk, testing, all }

interface Found {
  /** `service`: its first parameter carries an actor; `handle`: a database, or a context with one but no actor. */
  takes: 'service' | 'handle'
  /** Its declaration, to tell apart two entry points' exports of one name. */
  declaration: ts.Declaration
}

/** Every exported function of each entry point whose first parameter is a context or a database, by entry point. */
function discover(): Record<Entry, Map<string, Found>> {
  const config = ts.getParsedCommandLineOfConfigFile(resolve(here, '../../tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    }
  })
  if (!config) throw new Error('Could not read shade/tsconfig.json')
  const program = ts.createProgram(Object.values(ENTRIES), { ...config.options, noEmit: true })
  const checker = program.getTypeChecker()
  const has = (type: ts.Type, property: string) => !!checker.getPropertyOfType(type, property)
  /** A database or a transaction: every member of the union selects, inserts and starts transactions. */
  const isDatabase = (type: ts.Type): boolean =>
    type.isUnion() ? type.types.every(isDatabase) : has(type, 'select') && has(type, 'insert') && has(type, 'transaction')
  const result = {} as Record<Entry, Map<string, Found>>
  for (const [entry, file] of Object.entries(ENTRIES) as [Entry, string][]) {
    const found = new Map<string, Found>()
    const source = program.getSourceFile(file)
    const module = source && checker.getSymbolAtLocation(source)
    if (!module) throw new Error(`The type checker cannot read ${file}`)
    for (const exportedSymbol of checker.getExportsOfModule(module)) {
      const symbol = exportedSymbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exportedSymbol) : exportedSymbol
      const declaration = symbol.valueDeclaration
      if (!declaration || !(symbol.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable))) continue
      const first = checker.getTypeOfSymbolAtLocation(symbol, declaration).getCallSignatures()[0]?.parameters[0]
      if (!first) continue
      let type = checker.getTypeOfSymbolAtLocation(first, declaration)
      if (type.isTypeParameter()) type = checker.getBaseConstraintOfType(type) ?? type
      const db = checker.getPropertyOfType(type, 'db')
      const takes = has(type, 'actor')
        ? 'service'
        : isDatabase(type) || (db && isDatabase(checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(db, declaration))))
          ? 'handle'
          : null
      if (!takes) continue
      found.set(exportedSymbol.name, { takes, declaration })
    }
    result[entry] = found
  }
  return result
}

const discovered = discover()
/** Each service once, by name, with the entry point it is called through; a name both export is checked to be one function. */
const services = new Map<string, Found & { entry: Entry }>()
for (const entry of Object.keys(ENTRIES) as Entry[]) {
  for (const [name, found] of discovered[entry]) if (!services.has(name)) services.set(name, { ...found, entry })
}
const exportedFrom = (name: string, entry = services.get(name)?.entry): unknown => entry ? MODULES[entry][name] : undefined

/** A context part that must not be touched before the check: touching it throws `TOUCHED`. */
const untouchable = (part: string): object => new Proxy({}, {
  get: (_target, key) => {
    // Awaiting a value looks for `then`; that is not using it.
    if (key === 'then') return undefined
    throw Object.assign(new Error(`It used ctx.${part}.${String(key)} before refusing`), { code: 'TOUCHED' })
  }
})

function context(actor: unknown): object {
  return { db: untouchable('db'), files: untouchable('files'), rebuild: untouchable('rebuild'), vault: untouchable('vault'), actor, via: 'admin' }
}

/** An editor whose custom role is unknown: their role grants nothing at all. */
const NO_RIGHTS = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Nobody', customRole: 'grants-nothing' }

async function outcome(name: string, actor: unknown, args: readonly unknown[]): Promise<string> {
  try {
    await (exportedFrom(name) as (...values: unknown[]) => unknown)(context(actor), ...args)
    return 'went ahead'
  } catch (error) {
    const { code, message } = error as { code?: string, message?: string }
    return code ?? `threw "${message}"`
  }
}

describe('every service checks who calls it (decision 0018)', () => {
  beforeAll(() => {
    // The entry-probe fixture's collections, so the collection services know the slug they are given.
    clearCollections()
    resetPermissions()
    registerCollections([...builtinCollections, ...probeCollections])
    registerCollectionActions([...builtinCollections, ...probeCollections])
    registerCollectionTables(collectionTables)
    registerActions('test-entities', entityActionsOf([widgetsEntity]) as never)
    // The test record entity (RS5b), so the generated service's dispatchers get as far as their permission check.
    registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))
  })
  afterAll(() => {
    unregisterEntityServices()
    unregisterCollectionTables(Object.keys(collectionTables))
    clearCollections()
    resetPermissions()
  })

  it('finds the services by reading the entry points', () => {
    // A guard against the reader finding nothing (and so passing everything).
    expect(services.size).toBeGreaterThan(150)
    for (const name of ['createTeamMember', 'listAudit', 'getEntry', 'signIn', 'moduleFetch', 'assertModuleAdmin']) expect(services.has(name)).toBe(true)
    // Found by type, not by the annotation's text: a context with only a database, a part of the context, a generic one.
    expect(services.get('readModuleSettings')?.takes).toBe('handle')
    expect(services.get('sandboxCall')?.takes).toBe('handle')
    expect(services.get('actAsModule')?.takes).toBe('service')
  })

  it('has a line in the table for every service, and none for a service that is gone', () => {
    const missing = [...services.keys()].filter(name => !SERVICE_ACCESS[name]).sort()
    const gone = Object.keys(SERVICE_ACCESS).filter(name => !services.has(name)).sort()
    expect(missing, 'services with no line in shade/exports/service-access.ts').toEqual([])
    expect(gone, 'lines in shade/exports/service-access.ts for services that are no longer exported').toEqual([])
  })

  it('reaches each service the table names as an exported function', () => {
    const notFunctions = Object.keys(SERVICE_ACCESS).filter(name => typeof exportedFrom(name) !== 'function')
    expect(notFunctions).toEqual([])
  })

  it('holds a name both entry points export to one function, so one line covers both', () => {
    const both = [...discovered.all.keys()].filter(name => discovered.sdk.has(name))
    expect(both.length, 'names both entry points export').toBeGreaterThan(10)
    // The module SDK keeps a database first where core's front door now takes the context (`handleFirst` in
    // `module-sdk/handle-first.ts`): there the SDK's export wraps core's very function, so one line still covers both.
    const exported = (from: Record<string, unknown>, name: string) => from[name]
    const sdkWrapper = (name: string) => wrappedBy(exported(sdk, name)) !== undefined
    expect(both.filter(sdkWrapper).length, 'names the SDK wraps handle first').toBeGreaterThan(5)
    const otherWrapped = both.filter(name => sdkWrapper(name) && wrappedBy(exported(sdk, name)) !== exported(all, name))
    expect(otherWrapped, 'names whose SDK wrapper hands on to another function than the core one').toEqual([])
    const different = both.filter(name => !sdkWrapper(name) && (
      discovered.all.get(name)!.declaration !== discovered.sdk.get(name)!.declaration || exportedFrom(name, 'all') !== exportedFrom(name, 'sdk')))
    expect(different, 'names the two entry points export as different functions').toEqual([])
  })

  it('marks only what takes a database without an actor as internal, and that as internal unless it refuses', () => {
    // Taking a database instead of a context is how a permission check gets left out: each one is decided on purpose.
    const wrong = [...services].flatMap(([name, { takes }]) => {
      const kind = SERVICE_ACCESS[name]?.kind
      // With no actor there is nothing to be open to: it either refuses (tested below) or is internal.
      if (!kind || (takes === 'handle' ? kind !== 'open' : kind !== 'internal')) return []
      return [`${name} takes ${takes === 'handle' ? 'a database and no actor' : 'an actor'} but is '${kind}'`]
    })
    expect(wrong).toEqual([])
  })

  const refusing = Object.entries(SERVICE_ACCESS).flatMap(([name, access]) => access.kind === 'refuses' ? [[name, access] as const] : [])
  it.each(refusing)('%s refuses before it reads or writes anything', async (name, access) => {
    const args = access.args ?? []
    expect(await outcome(name, null, args), `${name} called by nobody`).toBe(access.anonymous)
    if (access.noRights) expect(await outcome(name, NO_RIGHTS, args), `${name} called by an editor whose role grants nothing`).toBe(access.noRights)
  })

  it('says why each service that needs no actor needs none', () => {
    for (const [name, access] of Object.entries(SERVICE_ACCESS)) {
      if (access.kind !== 'refuses') expect(access.why.length, name).toBeGreaterThan(10)
    }
  })
})

/** A team member's actor of `role`, with a token or a custom role when given. */
const member = (role: 'admin' | 'editor' | 'ai', extra: Partial<Actor> = {}): Actor => ({ id: '00000000-0000-4000-8000-0000000000b3', role, name: role, ...extra })

/** Every kind of principal (decision 0010 point 1), with each token kind on the members that may have one (point 5). */
const PRINCIPALS: readonly (readonly [string, Actor])[] = [
  ['an admin', member('admin')],
  ['an editor', member('editor')],
  ['an editor whose role grants nothing', { ...NO_RIGHTS, role: 'editor' }],
  ['an AI team member', member('ai')],
  ...(['read', 'build', 'data', 'automation'] as const).flatMap(kind => (['admin', 'editor'] as const).map(role => [`an ${role}'s ${kind} token`, member(role, { token: { kind, actions: [] } })] as const)),
  ['an AI team member\'s MCP token', member('ai', { token: { kind: 'mcp', actions: [] } })],
  ['a plugin acting as itself', moduleActor('sweep-probe')],
  ['a program', programActor('sweep-probe', [])],
  ['core\'s own work', systemActor('sweep')]
]

const throws = (check: () => void): boolean => {
  try {
    check()
    return false
  } catch {
    return true
  }
}

/** Whether a rule of `service-principals.ts` refuses `actor`, as the kernel's own checks read it. */
function ruleRefuses(rule: PrincipalRule, actor: Actor): boolean {
  if (typeof rule === 'object') return !decide(actor, rule.step).allowed
  switch (rule) {
    case 'signed-in': return throws(() => assertSignedIn(actor))
    case 'in-person': return throws(() => assertInPerson(actor))
    case 'team-member': return teamMemberIdOf({ actor }) === null
    case 'no-token': return !!actor.token
    case 'system': return actor.role !== 'system'
    case 'mcp-token': return actor.role !== 'ai' || actor.token?.kind !== 'mcp'
    // The sweep's contexts are no module's, carry no account and come from the admin: these refuse every principal.
    case 'own-plugin':
    case 'account':
    case 'console': return true
  }
}

/**
 * A context whose first touch of a part ends the call (TOUCHED: past its checks) and whose later touches lead nowhere,
 * so work a service started beside it (`Promise.all`) never rejects with no one listening.
 */
function sweepContext(actor: Actor): object {
  let touched = false
  const nowhere: object = new Proxy(() => {}, { get: (_target, key) => (key === 'then' ? undefined : nowhere), apply: () => nowhere })
  const part = (name: string) => new Proxy({}, {
    get: (_target, key) => {
      if (key === 'then') return undefined
      if (touched) return nowhere
      touched = true
      throw Object.assign(new Error(`It used ctx.${name}.${String(key)}`), { code: 'TOUCHED' })
    }
  })
  return { db: part('db'), files: part('files'), rebuild: part('rebuild'), vault: part('vault'), actor, via: 'admin' }
}

/** How a service answered `actor`: it went past its checks, refused by `decide()` (with the action), or refused otherwise. */
async function answer(name: string, actor: Actor, args: readonly unknown[]): Promise<{ passed: true } | { passed: false, action: string | null }> {
  try {
    await (exportedFrom(name) as (...values: unknown[]) => unknown)(sweepContext(actor), ...args)
  } catch (error) {
    const { code } = error as { code?: string }
    if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED') return { passed: false, action: refusedAction(error) }
  }
  // Past its checks: it touched the context (TOUCHED), refused its input, or went ahead.
  return { passed: true }
}

describe('every service against every principal and token kind, by the one permission model (decision 0010 point 7)', () => {
  beforeAll(() => {
    clearCollections()
    resetPermissions()
    registerCollections([...builtinCollections, ...probeCollections])
    registerCollectionActions([...builtinCollections, ...probeCollections])
    registerCollectionTables(collectionTables)
    registerActions('test-entities', entityActionsOf([widgetsEntity]) as never)
    // The test record entity (RS5b), so the generated service's dispatchers get as far as their permission check.
    registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))
  })
  afterAll(() => {
    unregisterEntityServices()
    unregisterCollectionTables(Object.keys(collectionTables))
    clearCollections()
    resetPermissions()
  })

  it('names only services that refuse, and a reason for each', () => {
    for (const [name, line] of Object.entries(BEYOND_DECIDE)) {
      expect(SERVICE_ACCESS[name]?.kind, name).toBe('refuses')
      expect(line.rules.length, name).toBeGreaterThan(0)
      expect(line.why.length, name).toBeGreaterThan(10)
    }
  })

  const refusing = Object.entries(SERVICE_ACCESS).flatMap(([name, access]) => access.kind === 'refuses' ? [[name, access] as const] : [])
  it.each(refusing)('%s lets in exactly whom decide() and its own rules let in', async (name, access) => {
    const args = access.args ?? []
    // The action it checks first, from its refusal of an editor whose role grants nothing; none for a signed-in service.
    const first = await answer(name, NO_RIGHTS as Actor, args)
    const action = first.passed ? null : first.action
    const rules = BEYOND_DECIDE[name]?.rules ?? []
    const used = new Set<PrincipalRule>()
    for (const [who, actor] of PRINCIPALS) {
      const got = await answer(name, actor, args)
      const byRules = rules.filter(rule => ruleRefuses(rule, actor))
      if (got.passed) {
        expect(action === null || decide(actor, action as Action).allowed, `${name} let in ${who}, whom decide() refuses ${action}`).toBe(true)
        expect(byRules, `${name} let in ${who}, whom its rules refuse`).toEqual([])
      } else if (got.action) {
        expect(decide(actor, got.action as Action).allowed, `${name} refused ${who} ${got.action}, which decide() allows`).toBe(false)
      } else {
        expect(byRules.length, `${name} refused ${who} by a check that is neither decide()'s nor a rule its line names (service-principals.ts)`).toBeGreaterThan(0)
        for (const rule of byRules) used.add(rule)
      }
    }
    // A rule that refuses nobody decide() lets through is stale.
    expect(rules.filter(rule => !used.has(rule)), `${name}: rules in service-principals.ts that refused nobody`).toEqual([])
  })
})
