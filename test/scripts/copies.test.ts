import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * SHADE keeps some code in more than one repository, each a copy because the repositories stand alone: the network
 * ranges in shade-programs, the version ranges, the release script's helpers, four scripts and the rule for which
 * inline scripts the Content-Security-Policy hashes, in the frontend kit. Here each copy is held to the other's file
 * while both are checked out side by side (the SHADE workspace does that); otherwise the test skips and says so. The
 * frontend's `test/scripts/copies.test.ts` holds the same copies from its side.
 */

const root = resolve(import.meta.dirname, '../..')

/** The first of `candidates` (folders, from SHADE's root) that exists, or null. */
function checkout(...candidates: string[]): string | null {
  return candidates.map(candidate => resolve(root, candidate)).find(existsSync) ?? null
}

const lf = (text: string) => text.replace(/\r\n?/g, '\n')
const read = (path: string) => lf(readFileSync(path, 'utf8'))

/** Each top-level function and constant of a file, as its code prints without comments, by name. */
function declarations(path: string): Map<string, string> {
  const kind = /\.[cm]?js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  const file = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, kind)
  const printer = ts.createPrinter({ removeComments: true })
  const found = new Map<string, string>()
  for (const statement of file.statements) {
    const name = ts.isFunctionDeclaration(statement) ? statement.name?.text : ts.isVariableStatement(statement) ? statement.declarationList.declarations[0]?.name.getText(file) : undefined
    if (name) found.set(name, printer.printNode(ts.EmitHint.Unspecified, statement, file))
  }
  return found
}

/** What is wrong with `names` between two files: one missing from either, or written differently. */
function differences(ours: string, theirs: string, names: readonly string[]): string[] {
  const [mine, other] = [declarations(ours), declarations(theirs)]
  return names.flatMap((name) => {
    if (!mine.has(name)) return [`${name} is missing here`]
    if (!other.has(name)) return [`${name} is missing in the other copy`]
    return mine.get(name) === other.get(name) ? [] : [`${name} differs`]
  })
}

describe('the network ranges kept in shade-programs', () => {
  const NAMES = ['NON_PUBLIC_V4', 'NON_PUBLIC_V6', 'v4Number', 'v6Words', 'inV4', 'inV6', 'isInternalAddress']

  it('are the same in both: the ranges a plugin and a program may not call, and the functions that read them', ({ skip }) => {
    const programs = checkout('../shade-programs', '../../shade-programs')
    if (!programs) return skip('shade-programs is not checked out next to the SHADE workspace')
    expect(differences(resolve(root, 'shade/kernel/internal-networks.ts'), resolve(programs, 'src/networks.ts'), NAMES)).toEqual([])
  })
})

describe('the version ranges kept in the frontend kit', () => {
  const NAMES = ['VERSION', 'COMPARATOR', 'parse', 'compare', 'comparePrerelease', 'ceiling', 'matches', 'sets', 'isVersionRange', 'compareVersions', 'satisfiesVersion']

  it('are read the same by kernel/plugins/compat.ts and the frontend\'s scripts/version-range.ts', ({ skip }) => {
    const frontend = checkout('../frontend')
    if (!frontend) return skip('the frontend kit is not checked out next to SHADE')
    expect(differences(resolve(root, 'shade/kernel/plugins/compat.ts'), resolve(frontend, 'scripts/version-range.ts'), NAMES)).toEqual([])
  })
})

describe('the release script\'s helpers kept in the frontend kit', () => {
  // What is the same in both release scripts today: the helpers that read, stage and check a package. What differs on
  // purpose (which packages, the versions, the contract and adapter checks) is not listed.
  const SHARED = [
    'root', 'NPM_REGISTRY', 'readJson', 'posix', 'LICENCE', 'isApacheLicence', 'NOTICE_TITLE', 'allPackageFolders', 'licenceProblems',
    'workspacePackages', 'ownersOf', 'publishedOwner', 'codeOf', 'importedModules', 'referencesOf', 'EXTENSIONS', 'resolveRelative',
    'filesIn', 'isBuiltin', 'isFrameworkModule', 'packageName', 'closureOf', 'entryTargets', 'targetsOf', 'exportEntries', 'exportedAs',
    'exportTarget', 'INTERNAL_EXPORT', 'relativeSpecifier', 'stagePlans', 'stagedProblems', 'tarballPaths', 'tarballEntries', 'pnpm',
    'run', 'escape', 'rewritten', 'isTypeScript', 'builtPath', 'declarationPath', 'builtExports', 'builtBin', 'tsconfigFor',
    'linkModules', 'unlink', 'buildStaged', 'sourcePaths', 'bundlerOnly', 'nodeLoadProblems', 'tarballLicence', 'tarballProblems'
  ]

  it('are written the same in both scripts', ({ skip }) => {
    const frontend = checkout('../frontend')
    if (!frontend) return skip('the frontend kit is not checked out next to SHADE')
    expect(differences(resolve(root, 'scripts/release-packages.mjs'), resolve(frontend, 'scripts/release-packages.mjs'), SHARED)).toEqual([])
  })
})

describe('the release gates\' runner and licence rules kept in the frontend kit', () => {
  // The gates themselves and the report's title differ on purpose; the runner, the licence rules and the list of
  // allowed licences are the same.
  const SHARED = ['root', 'readJson', 'LICENCE_REVIEW', 'ALLOWED_LICENCES', 'escape', 'licenceAllowed', 'judgeLicences', 'installRoot', 'passed',
    'verdict', 'notRun', 'exited', 'node', 'chooseGates', 'runGates']

  it('are written the same in both scripts', ({ skip }) => {
    const frontend = checkout('../frontend')
    if (!frontend) return skip('the frontend kit is not checked out next to SHADE')
    expect(differences(resolve(root, 'scripts/release-gates.mjs'), resolve(frontend, 'scripts/release-gates.mjs'), SHARED)).toEqual([])
  })
})

describe('the scripts kept byte for byte in the frontend kit', () => {
  const FILES = ['e2e-lock.mjs', 'e2e-lock.d.mts', 'import-extensions.mjs', 'locked.mjs', 'locked.d.mts', 'test-workers.mjs', 'test-workers.d.mts', 'pnpm.mjs', 'pnpm.d.mts']

  for (const file of FILES) {
    it(`scripts/${file} is the same in both`, ({ skip }) => {
      const frontend = checkout('../frontend')
      if (!frontend) return skip('the frontend kit is not checked out next to SHADE')
      expect(read(resolve(root, 'scripts', file))).toBe(read(resolve(frontend, 'scripts', file)))
    })
  }
})

describe('the inline scripts the Content-Security-Policy hashes, as the frontend kit decides them', () => {
  /** The pattern that finds inline scripts and the pattern that leaves out data blocks, from the function that hashes them. */
  function rule(path: string, name: string) {
    const all = declarations(path)
    const skipped = /if \((\/.*\/i)\.test\(attributes\)\)\s*continue/.exec(all.get(name) ?? '')
    return { find: all.get('INLINE_SCRIPT'), skipped: skipped?.[1] }
  }

  it('are found and skipped by the same patterns as in the API\'s admin policy', ({ skip }) => {
    const frontend = checkout('../frontend')
    if (!frontend) return skip('the frontend kit is not checked out next to SHADE')
    const ours = rule(resolve(root, 'apps/api/src/http/csp.ts'), 'inlineScriptHashes')
    const theirs = rule(resolve(frontend, 'packages/client/src/content-security.ts'), 'scriptHashes')
    expect(ours.find).toBeDefined()
    expect(ours.skipped).toBeDefined()
    expect(ours).toEqual(theirs)
  })
})
