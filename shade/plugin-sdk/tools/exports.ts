import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import * as z from 'zod'

/*
 * What each of the SDK's entry points exports, values and types, as TypeScript sees it: the names `sdk.test.ts` holds
 * against the contract (decision 0009). Types count: a plugin's code names them as much as functions. For tests and
 * the contract's tools only, never at runtime (it needs TypeScript).
 */

const sdkDir = join(dirname(fileURLToPath(import.meta.url)), '..')

/** What is read of the SDK's package.json. */
const SdkPackage = z.object({ name: z.string(), exports: z.record(z.string(), z.string()) })

/**
 * The SDK's entry points that are TypeScript files, by the name a plugin imports them under: from its package.json's
 * `exports`, what plugins can import, so an entry point dropped there is gone from what the contract is held to.
 */
export function sdkEntryFiles(packageJson: { name: string, exports: Record<string, string> } = SdkPackage.parse(JSON.parse(readFileSync(join(sdkDir, 'package.json'), 'utf8')))): Record<string, string> {
  return Object.fromEntries(Object.entries(packageJson.exports).filter(([, file]) => file.endsWith('.ts'))
    .map(([path, file]) => [`${packageJson.name}${path.replace(/^\./, '')}`, file.replace(/^\.\//, '')]))
}

export interface ExportedName {
  /** `value`: the plugin's code gets something at runtime (maybe also a type); `type`: a type only. */
  kind: 'value' | 'type'
  /** Its declaration carries a `@deprecated` tag, so editors and type checks flag its use. */
  deprecated: boolean
}

/** Each entry point's exported names, A–Z. */
export function sdkExports(): Record<string, Record<string, ExportedName>> {
  const files = Object.fromEntries(Object.entries(sdkEntryFiles()).map(([entry, file]) => [entry, join(sdkDir, file)]))
  const program = ts.createProgram(Object.values(files), {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    resolveJsonModule: true,
    allowJs: true,
    noEmit: true,
    skipLibCheck: true,
    types: ['node']
  })
  const checker = program.getTypeChecker()
  const result: Record<string, Record<string, ExportedName>> = {}
  for (const [entry, file] of Object.entries(files)) {
    const source = program.getSourceFile(file)
    const module = source && checker.getSymbolAtLocation(source)
    if (!module) throw new Error(`TypeScript cannot read ${file}`)
    const names = checker.getExportsOfModule(module).map(symbol => [symbol.getName(), describe(checker, symbol)] as const)
    result[entry] = Object.fromEntries(names.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }
  return result
}

/**
 * An alias is followed to what it names; one TypeScript cannot follow (an Astro component) is a value; `export type`
 * is a type whatever it names.
 */
function describe(checker: ts.TypeChecker, symbol: ts.Symbol): ExportedName {
  let target = symbol
  let kind: ExportedName['kind'] | undefined
  if (symbol.flags & ts.SymbolFlags.Alias) {
    if (symbol.declarations?.some(declaration => ts.isTypeOnlyImportOrExportDeclaration(declaration))) kind = 'type'
    target = checker.getAliasedSymbol(symbol)
    if (!kind && (target.flags & ts.SymbolFlags.Alias || !target.declarations?.length)) kind = 'value'
  }
  kind ??= target.flags & ts.SymbolFlags.Value ? 'value' : 'type'
  const deprecated = [symbol, target].some(each => each.getJsDocTags(checker).some(tag => tag.name === 'deprecated'))
  return { kind, deprecated }
}
