import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { fileReader, SHADE_ROOT, type Graph } from './graph.ts'
import { HAND_BUILT_CONTEXTS } from './map.ts'

/*
 * No context is built by hand (decision 0010 point 16.2): a context that acts as the system, a plugin, a plugin's reader
 * or a program comes from the kernel (`systemContext`, `rootContext`, `forPlugin`, `asPlugin`, `pluginReaderContext`),
 * the one place that knows what such a context carries and how it is recorded. This finds, in code that is not a test:
 * - an object literal with `actor` set to an actor maker's answer (`systemActor(…)`, `pluginActor(…)`, `programActor(…)`,
 *   `pluginReader(…)`), directly, as a descriptor (`{ actor: { value: … } }` for `Object.create` or `defineProperties`) or
 *   through a local variable the maker filled, shorthand included, whatever else the literal holds (`Object.assign`'s too);
 * - an assignment `x.actor = <maker>(…)`.
 * Makers are found through aliased imports (`import { systemActor as sa }`) and namespace calls (`k.systemActor(…)`). An
 * audit entry (`actor` beside `action`) and `{ actor, tokenId }` are data, not contexts; a hand-written actor object
 * (`{ id, role, name }`) is out of scope. `kernel/context.ts` is exempt; the API's places on `HAND_BUILT_CONTEXTS`
 * (`map.ts`) are counted, and that list only shrinks.
 */

/** The actor makers (`kernel/actor.ts`) a context may not be given by hand. */
export const ACTOR_MAKERS: readonly string[] = ['systemActor', 'pluginActor', 'programActor', 'pluginReader']

/** The one file that builds contexts, relative to `shade/`. */
export const CONTEXT_BUILDER = 'kernel/context.ts'

const nameOf = (name: ts.PropertyName): string | null => ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null

/** The `file:line` of each context `text` builds by hand (see above). */
export function handBuiltContexts(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  // Local names of the makers: imported under another name, or the name itself.
  const local = new Map<string, string>()
  for (const statement of source.statements) {
    const bindings = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text
        if (ACTOR_MAKERS.includes(imported)) local.set(element.name.text, imported)
      }
    }
  }
  const isMakerCall = (node: ts.Node | undefined): boolean => {
    if (!node || !ts.isCallExpression(node)) return false
    const callee = node.expression
    if (ts.isIdentifier(callee)) return local.has(callee.text) || ACTOR_MAKERS.includes(callee.text)
    return ts.isPropertyAccessExpression(callee) && ACTOR_MAKERS.includes(callee.name.text)
  }
  const found: string[] = []
  const flagged = new Set<number>()
  const flag = (node: ts.Node) => {
    if (flagged.has(node.getStart(source))) return
    flagged.add(node.getStart(source))
    found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`)
  }
  const isActorKey = (expression: ts.Expression | undefined): boolean => !!expression && (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) && expression.text === 'actor'
  const isObjectCall = (node: ts.CallExpression, method: string): boolean =>
    ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'Object' && node.expression.name.text === method

  const visit = (node: ts.Node, made: ReadonlySet<string>): void => {
    // Variables a maker filled, in the function (or file) they are in.
    let scope = made
    if (ts.isFunctionLike(node) || ts.isSourceFile(node)) {
      const names = new Set(made)
      const collect = (child: ts.Node): void => {
        if (ts.isVariableDeclaration(child) && ts.isIdentifier(child.name) && isMakerCall(child.initializer)) names.add(child.name.text)
        if (!(ts.isFunctionLike(child) && child !== node)) ts.forEachChild(child, collect)
      }
      ts.forEachChild(node, collect)
      scope = names
    }
    const isMade = (expression: ts.Expression | undefined): boolean => !!expression && (isMakerCall(expression) || (ts.isIdentifier(expression) && scope.has(expression.text)))

    if (ts.isObjectLiteralExpression(node)) {
      const names = new Set<string>()
      let made: ts.Node | undefined
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property) || !property.name) continue
        const name = nameOf(property.name)
        if (!name) continue
        names.add(name)
        if (name !== 'actor') continue
        if (ts.isShorthandPropertyAssignment(property) && scope.has(property.name.text)) made = property
        else if (ts.isPropertyAssignment(property)) {
          const value = property.initializer
          const descriptor = ts.isObjectLiteralExpression(value)
            ? value.properties.find((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) && !!entry.name && nameOf(entry.name) === 'value')?.initializer
            : undefined
          if (isMade(value) || isMade(descriptor)) made = property
        }
      }
      // Data, not a context: an audit entry (`actor` beside `action`, with its summary), or exactly `{ actor, tokenId }`.
      const data = (names.has('action') && names.has('summary') && !names.has('db')) || (names.size === 2 && names.has('tokenId'))
      if (made && !data) flag(made)
    } else if (ts.isCallExpression(node) && (isObjectCall(node, 'create') || isObjectCall(node, 'defineProperties')) && node.arguments[1]) {
      // A descriptor for `actor`, whatever its value.
      const find = (child: ts.Node): void => {
        if (ts.isPropertyAssignment(child) || ts.isShorthandPropertyAssignment(child)) {
          if (child.name && nameOf(child.name) === 'actor') flag(child)
        }
        ts.forEachChild(child, find)
      }
      find(node.arguments[1])
    } else if (ts.isCallExpression(node) && isObjectCall(node, 'defineProperty') && isActorKey(node.arguments[1])) {
      flag(node)
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isElementAccessExpression(node.left) && isActorKey(node.left.argumentExpression) && isMade(node.right)) {
      flag(node)
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'actor' && isMade(node.right)) {
      flag(node)
    }
    ts.forEachChild(node, child => visit(child, scope))
  }
  visit(source, new Set())
  return found
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist' && name !== 'test') walk(path, out)
    } else if (name.endsWith('.ts') && !/\.(test|spec)\.ts$|\.d\.ts$/.test(name)) out.push(path)
  }
}

/** The API's source (`apps/api/src`), outside the import graph, relative to the folder holding `shade/`, with forward slashes. */
export function apiSources(): string[] {
  const base = join(SHADE_ROOT, '..')
  const files: string[] = []
  walk(join(base, 'apps', 'api', 'src'), files)
  return files.map(file => relative(base, file).split(sep).join('/'))
}

/**
 * Every context built by hand in core (`shade/`) and in the API, outside `kernel/context.ts` and the API's listed places
 * (`HAND_BUILT_CONTEXTS`); a listed file with a different number of places is a finding too (the list only shrinks).
 */
export function contextFindings(graph: Graph, allowed: Readonly<Record<string, { count: number }>> = HAND_BUILT_CONTEXTS): string[] {
  const core = fileReader(SHADE_ROOT)
  const base = join(SHADE_ROOT, '..')
  const byFile = new Map<string, string[]>()
  for (const file of graph.files) {
    if (file !== CONTEXT_BUILDER && file.endsWith('.ts')) byFile.set(`shade/${file}`, handBuiltContexts(`shade/${file}`, core(file)))
  }
  for (const file of apiSources()) byFile.set(file, handBuiltContexts(file, readFileSync(join(base, file), 'utf8')))
  const found: string[] = []
  for (const [file, places] of byFile) {
    const listed = allowed[file]?.count ?? 0
    if (places.length > listed) found.push(...places)
    else if (places.length < listed) found.push(`${file}: lists ${listed} places and has ${places.length}; lower its count in HAND_BUILT_CONTEXTS`)
  }
  for (const file of Object.keys(allowed)) if (!byFile.has(file)) found.push(`${file}: listed in HAND_BUILT_CONTEXTS and not found`)
  return found.sort()
}

/** Why a context may not be built by hand. */
export const NO_HAND_BUILT_CONTEXTS = 'Contexts are built by the kernel (decision 0010 point 16.2): use `systemContext(ctx, name)` from a context, `rootContext(db, name, ports)` where there is none, `forPlugin`, `asPlugin` or `pluginReaderContext` for a plugin; never an object or an assignment giving `actor` a `systemActor(…)`, `pluginActor(…)`, `programActor(…)` or `pluginReader(…)` by hand.'
