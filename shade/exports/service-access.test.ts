import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { builtinCollections, clearCollections, registerCollections } from '../features/entries/shared'
import { registerCollectionActions, resetPermissions } from '../platform/permissions'
import * as sdk from '../plugin-sdk/server'
import * as core from './core'
import { SERVICE_ACCESS } from './service-access'

/*
 * Every service checks who calls it before it does anything (decision 0071, point 1; CLAUDE.md: every service starts
 * with a permission check). The services are what `@shadestack/core/services` and the plugin SDK's server entry
 * export with a `ServiceContext` as their first parameter, found by reading those files (and the files they export
 * from), so a new service is found without anyone listing it. Each is held to its line in `service-access.ts`.
 *
 * A service that should refuse is called with a context whose database, storage, deploy trigger, hooks and vault
 * throw when touched: it must refuse first, with nothing read or written.
 */

const here = dirname(fileURLToPath(import.meta.url))
const ENTRIES = [resolve(here, 'core.ts'), resolve(here, '../plugin-sdk/server.ts')]

/** The module a relative specifier names, or null for a package. */
function moduleFile(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const base = resolve(dirname(from), specifier)
  return [`${base}.ts`, `${base}/index.ts`].find(existsSync) ?? null
}

const isExported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)
const takesContext = (parameters: ts.NodeArray<ts.ParameterDeclaration>, source: ts.SourceFile) =>
  !!parameters[0]?.type && /\bServiceContext\b/.test(parameters[0].type.getText(source))

interface Found {
  /** The name it is exported as. */
  name: string
  /** Its own code, for the `readsFirst` services. */
  body: string
}

/**
 * The functions `file` exports whose first parameter is a `ServiceContext`, following `export *` and
 * `export { … } from`. `wanted` maps the names asked for in this file to the names they are exported as (null: all).
 */
function servicesOf(file: string, wanted: Map<string, string> | null = null, depth = 0): Found[] {
  if (depth > 20) throw new Error(`Exports nest too deep at ${file}`)
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: Found[] = []
  const take = (local: string, node: ts.Node) => {
    if (wanted && !wanted.has(local)) return
    found.push({ name: wanted?.get(local) ?? local, body: node.getText(source) })
  }
  // What this file imports, by local name, for `export { name }` of an imported function.
  const imported = new Map<string, { file: string, name: string }>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const target = moduleFile(file, statement.moduleSpecifier.text)
    const bindings = statement.importClause?.namedBindings
    if (!target || !bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) imported.set(element.name.text, { file: target, name: (element.propertyName ?? element.name).text })
  }
  // Functions declared here and exported by a separate `export { name }`.
  const declared = new Map<string, ts.FunctionDeclaration>()
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && takesContext(statement.parameters, source)) declared.set(statement.name.text, statement)
  }
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && !statement.isTypeOnly && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        const exportedAs = element.name.text
        if (element.isTypeOnly || (wanted && !wanted.has(exportedAs))) continue
        const local = (element.propertyName ?? element.name).text
        const as = wanted?.get(exportedAs) ?? exportedAs
        const from = imported.get(local)
        if (from) found.push(...servicesOf(from.file, new Map([[from.name, as]]), depth + 1))
        else if (declared.has(local)) found.push({ name: as, body: declared.get(local)!.getText(source) })
      }
      continue
    }
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const target = moduleFile(file, statement.moduleSpecifier.text)
      if (!target) continue
      if (!statement.exportClause) {
        found.push(...servicesOf(target, wanted, depth + 1))
      } else if (ts.isNamedExports(statement.exportClause)) {
        const picked = new Map<string, string>()
        for (const element of statement.exportClause.elements) {
          if (element.isTypeOnly) continue
          const exportedAs = element.name.text
          if (wanted && !wanted.has(exportedAs)) continue
          picked.set((element.propertyName ?? element.name).text, wanted?.get(exportedAs) ?? exportedAs)
        }
        if (picked.size) found.push(...servicesOf(target, picked, depth + 1))
      }
      continue
    }
    if (ts.isFunctionDeclaration(statement) && statement.name && isExported(statement) && takesContext(statement.parameters, source)) {
      take(statement.name.text, statement)
    }
    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const value = declaration.initializer
        if (ts.isIdentifier(declaration.name) && value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) && takesContext(value.parameters, source)) {
          take(declaration.name.text, statement)
        }
      }
    }
  }
  return found
}

const services = new Map(ENTRIES.flatMap(entry => servicesOf(entry)).map(service => [service.name, service]))
const exported: Record<string, unknown> = { ...sdk, ...core }

/** A context part that must not be touched before the check: touching it throws `TOUCHED`. */
const untouchable = (part: string): object => new Proxy({}, {
  get: (_target, key) => {
    // Awaiting a value looks for `then`; that is not using it.
    if (key === 'then') return undefined
    throw Object.assign(new Error(`It used ctx.${part}.${String(key)} before refusing`), { code: 'TOUCHED' })
  }
})

function context(actor: unknown): object {
  return { db: untouchable('db'), storage: untouchable('storage'), deploy: untouchable('deploy'), hooks: untouchable('hooks'), vault: untouchable('vault'), actor, via: 'admin' }
}

/** An editor whose custom role is unknown: their role grants nothing at all. */
const NO_RIGHTS = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Nobody', customRole: 'grants-nothing' }

async function outcome(name: string, actor: unknown, args: readonly unknown[]): Promise<string> {
  try {
    await (exported[name] as (...values: unknown[]) => unknown)(context(actor), ...args)
    return 'went ahead'
  } catch (error) {
    const { code, message } = error as { code?: string, message?: string }
    return code ?? `threw "${message}"`
  }
}

describe('every service checks who calls it (decision 0071)', () => {
  beforeAll(() => {
    // The built-in collections (forms), so the collection services know the slug they are given.
    clearCollections()
    resetPermissions()
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })

  it('finds the services by reading the entry points', () => {
    // A guard against the reader finding nothing (and so passing everything).
    expect(services.size).toBeGreaterThan(150)
    for (const name of ['createUser', 'listAudit', 'getEntry', 'signIn', 'refundPayment', 'assertPluginAdmin']) expect(services.has(name)).toBe(true)
  })

  it('has a line in the table for every service, and none for a service that is gone', () => {
    const missing = [...services.keys()].filter(name => !SERVICE_ACCESS[name]).sort()
    const gone = Object.keys(SERVICE_ACCESS).filter(name => !services.has(name)).sort()
    expect(missing, 'services with no line in shade/exports/service-access.ts').toEqual([])
    expect(gone, 'lines in shade/exports/service-access.ts for services that are no longer exported').toEqual([])
  })

  it('reaches each service the table names as an exported function', () => {
    const notFunctions = Object.keys(SERVICE_ACCESS).filter(name => typeof exported[name] !== 'function')
    expect(notFunctions).toEqual([])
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
