import { createHash } from 'node:crypto'
import { propertyName } from '../../shared/naming.ts'
import type { EntityPlan, TablePlan } from '../../shared/plan.ts'
import { newUsed, quote, renderTable, section, tablesOf } from './render.ts'

/*
 * The entity renderer (RS5a): renders entity plans as the Drizzle schema module
 * `<module>/server/entities.generated.sql.ts`. A generated file is only ever written by the generator: its header
 * says so and carries a sha256 of everything below it, so a hand edit is detectable (the architecture test checks
 * both). Collections keep their own renderer and file (render.ts), byte-identical as ever.
 */

const camel = propertyName

/** Core's tables a module's entity file may reference, from the SDK's `collectionReferences` (decision 0012). */
const MODULE_CORE_TABLES: ReadonlySet<string> = new Set(['media'])

const LOOKUP_COMMENT = `/**
 * Tables per entity name. \`children\` is keyed by field path (\`items\`, \`items.children\`). Used by the
 * generated entity service to build queries generically.
 */`

export interface RenderEntityOptions {
  /** The module whose declarations are rendered; only its own tables are named. */
  module: string
  /** The command that regenerates the file, named in the header: `pnpm db:entities` (core) or `shade-module entities`. */
  command: string
  /** `core`'s own file, or a module's (`shade-module entities`). */
  for?: 'core' | 'module'
  /**
   * Core tables the file may reference, with the import path of each as seen from the generated file (core's own
   * file). A module's file takes core's tables from the SDK's `collectionReferences` (media only): a declaration
   * names only its own module's tables and the kernel/core ones the SDK offers.
   */
  coreTablePaths?: Record<string, string>
  /** Where core's own file imports the shared column helpers (`auditColumns`, `entryId`, …) from. */
  helpersPath?: string
  /** Where the file imports SHADE's own JSON types (`RichTextValue`) from; a module's file takes them from the SDK. */
  tsTypePath?: string
}

/**
 * Renders entity plans as the Drizzle schema module `<module>/server/entities.generated.sql.ts`, with the
 * GENERATED header and a sha256 of the body in it. Deterministic: the same plans always produce byte-identical
 * output.
 */
export function renderEntityTables(plans: readonly EntityPlan[], options: RenderEntityOptions): string {
  const isModule = options.for === 'module'
  const coreTablePaths = isModule ? Object.fromEntries([...MODULE_CORE_TABLES].map(name => [name, ''])) : (options.coreTablePaths ?? {})
  // A reference must point at a table this file generates (the declaration's own module) or at a core table.
  // Only data columns are checked: system columns (created_by, parent_id, …) reference through the helpers.
  const generated = new Set<string>()
  for (const plan of plans) for (const table of tablesOf(plan)) generated.add(table.name)
  for (const plan of plans) {
    for (const table of tablesOf(plan)) {
      for (const column of table.columns.filter(column => column.fieldPath.length > 0)) {
        const target = column.references?.table
        if (target && !generated.has(target) && !(target in coreTablePaths)) {
          throw new Error(`Entity "${plan.name}": column "${column.name}" references "${target}", which is neither a table of module "${options.module}" nor a core table`)
        }
      }
    }
  }

  const used = newUsed(coreTablePaths)
  const body: string[] = []

  for (const plan of plans) {
    body.push(section(plan.name), '')
    for (const table of tablesOf(plan)) body.push(renderTable(plan, table, used), '')
  }

  body.push(section('lookup for the generated entity service'), '', LOOKUP_COMMENT, renderLookup(plans), '', 'export type EntityTables = typeof entityTables', '')

  const imports: string[] = []
  const typesByPath = new Map<string, string[]>()
  const tsTypes = isModule ? '@shadestack/module-sdk/shared' : (options.tsTypePath ?? '../../../fields')
  for (const name of [...used.tsTypes.keys()].sort()) typesByPath.set(tsTypes, [...typesByPath.get(tsTypes) ?? [], name])
  for (const [path, names] of [...typesByPath].sort()) imports.push(`import type { ${names.join(', ')} } from '${path}'`)
  if (used.sql) imports.push(`import { sql } from 'drizzle-orm'`)
  if (plans.length) imports.push(`import { ${[...used.pgCore].sort().join(', ')}, type AnyPgColumn } from 'drizzle-orm/pg-core'`)
  if (isModule) {
    const names = [...used.helpers, ...(used.coreTables.size ? ['collectionReferences'] : [])].sort()
    if (names.length) imports.push(`import {\n${names.map(name => `  ${name}`).join(',\n')}\n} from '@shadestack/module-sdk/server'`)
    if (used.coreTables.size) imports.push('', `const { ${[...used.coreTables].sort().join(', ')} } = collectionReferences`)
  } else {
    if (used.helpers.size) imports.push(`import {\n${[...used.helpers].sort().map(name => `  ${name}`).join(',\n')}\n} from '${options.helpersPath ?? './collection-columns.sql.ts'}'`)
    for (const name of [...used.coreTables].sort()) imports.push(`import { ${name} } from '${coreTablePaths[name]}'`)
  }

  const bodyText = [...imports, '', ...body].join('\n')
  const hash = createHash('sha256').update(bodyText).digest('hex')
  const header = [
    '/*',
    ` * GENERATED by \`${options.command}\` from module "${options.module}"'s entity declarations.`,
    ' * Do not edit by hand: change the entity declarations and regenerate, then `pnpm db:generate`.',
    ` * hash: sha256:${hash} (of everything below this header)`,
    ' */'
  ].join('\n')
  return `${header}\n${bodyText}`
}

/** `entityTables`: per entity name, its main table and its child tables by field path. */
function renderLookup(plans: readonly EntityPlan[]): string {
  const identifier = (value: string) => /^[A-Za-z_$][\w$]*$/.test(value)
  const key = (value: string) => (identifier(value) ? value : quote(value))
  const object = (entries: readonly [string, string][]) => {
    if (!entries.length) return '{}'
    const quoted = entries.some(([name]) => !identifier(name))
    return `{ ${entries.map(([name, value]) => `${quoted ? quote(name) : name}: ${value}`).join(', ')} }`
  }
  const childMap = (root: TablePlan) => {
    const entries: [string, string][] = []
    const visit = (table: TablePlan) => {
      for (const child of table.children) {
        entries.push([child.fieldPath.join('.'), camel(child.name)])
        visit(child)
      }
    }
    visit(root)
    return object(entries)
  }
  const quoteAll = plans.some(plan => !identifier(plan.name))
  const blocks = plans.map(plan => [
    `  ${quoteAll ? quote(plan.name) : key(plan.name)}: {`,
    `    main: ${camel(plan.main.name)},`,
    `    children: ${childMap(plan.main)}`,
    '  }'
  ].join('\n'))
  return `export const entityTables = {\n${blocks.join(',\n')}\n} as const`
}
