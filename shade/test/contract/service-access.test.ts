import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { builtinCollections, clearCollections, registerCollections } from '../../features/entries/shared/index.ts'
import { registerCollectionActions, resetPermissions } from '../../kernel/permissions.ts'
import * as sdk from '../../plugin-sdk/server.ts'
import * as core from '../../exports/core.ts'
import { registerCollectionTables, unregisterCollectionTables } from '../../features/entries/server/model.ts'
import { collectionTables } from '../testing/fixtures/plugins/entry-probe/server/collections.generated.sql.ts'
import { probeCollections } from '../testing/fixtures/plugins/entry-probe/shared/collections.ts'
import { SERVICE_ACCESS } from './service-access.ts'

/*
 * Every service checks who calls it before it does anything (decision 0019; AGENTS.md: every service starts
 * with a permission check). The services are the functions `@shadestack/core/services` and the plugin SDK's server
 * entry export whose first parameter is a context or a database, found by the type checker (so a `{ db }`, a `Pick` of
 * the context, a generic `C extends ServiceContext` or a re-export under another name are found too), so a new one is
 * found without anyone listing it. Each is held to its line in `service-access.ts`.
 *
 * A service that should refuse is called with a context whose database, storage, rebuild trigger, hooks and vault
 * throw when touched: it must refuse first, with nothing read or written.
 */

const here = dirname(fileURLToPath(import.meta.url))
const ENTRIES = { core: resolve(here, '../../exports/core.ts'), sdk: resolve(here, '../../plugin-sdk/server.ts') } as const
type Entry = keyof typeof ENTRIES
const MODULES: Record<Entry, Record<string, unknown>> = { core, sdk }

interface Found {
  /** `service`: its first parameter carries an actor; `handle`: a database, or a context with one but no actor. */
  takes: 'service' | 'handle'
  /** Its declaration, to tell apart two entry points' exports of one name. */
  declaration: ts.Declaration
  /** Its own code, for the `readsFirst` services. */
  body: string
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
      const node = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration
      found.set(exportedSymbol.name, { takes, declaration, body: node.getText() })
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

describe('every service checks who calls it (decision 0019)', () => {
  beforeAll(() => {
    // The entry-probe fixture's collections, so the collection services know the slug they are given.
    clearCollections()
    resetPermissions()
    registerCollections([...builtinCollections, ...probeCollections])
    registerCollectionActions([...builtinCollections, ...probeCollections])
    registerCollectionTables(collectionTables)
  })
  afterAll(() => {
    unregisterCollectionTables(Object.keys(collectionTables))
    clearCollections()
    resetPermissions()
  })

  it('finds the services by reading the entry points', () => {
    // A guard against the reader finding nothing (and so passing everything).
    expect(services.size).toBeGreaterThan(150)
    for (const name of ['createTeamMember', 'listAudit', 'getEntry', 'signIn', 'refundPayment', 'assertPluginAdmin']) expect(services.has(name)).toBe(true)
    // Found by type, not by the annotation's text: a context with only a database, a part of the context, a generic one.
    expect(services.get('readPluginSettings')?.takes).toBe('handle')
    expect(services.get('sandboxCall')?.takes).toBe('handle')
    expect(services.get('actAsPlugin')?.takes).toBe('service')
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
    const both = [...discovered.core.keys()].filter(name => discovered.sdk.has(name))
    expect(both.length, 'names both entry points export').toBeGreaterThan(10)
    const different = both.filter(name =>
      discovered.core.get(name)!.declaration !== discovered.sdk.get(name)!.declaration || exportedFrom(name, 'core') !== exportedFrom(name, 'sdk'))
    expect(different, 'names the two entry points export as different functions').toEqual([])
  })

  it('marks only what takes a database without an actor as internal, and that as internal unless it refuses', () => {
    // Taking a database instead of a context is how a permission check gets left out: each one is decided on purpose.
    const wrong = [...services].flatMap(([name, { takes }]) => {
      const kind = SERVICE_ACCESS[name]?.kind
      // With no actor there is nothing to be open to: it either refuses (tested below) or is internal.
      if (!kind || (takes === 'handle' ? kind !== 'open' && kind !== 'readsFirst' : kind !== 'internal')) return []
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

  const readingFirst = Object.entries(SERVICE_ACCESS).flatMap(([name, access]) => access.kind === 'readsFirst' ? [name] : [])
  it.each(readingFirst)('%s refuses nobody before it reads its target, and checks a permission in its own code', async (name) => {
    expect(await outcome(name, null, []), `${name} called by nobody`).toBe('UNAUTHORIZED')
    expect(services.get(name)?.body).toMatch(/\b(assertCan|can)\(/)
  })

  it('says why each service that needs no actor needs none', () => {
    for (const [name, access] of Object.entries(SERVICE_ACCESS)) {
      if (access.kind !== 'refuses') expect(access.why.length, name).toBeGreaterThan(10)
    }
  })
})
