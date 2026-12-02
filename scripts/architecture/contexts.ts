import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { fileReader, SHADE_ROOT, type Graph } from './graph.ts'

/*
 * No context is built by hand (decision 0010 point 16.2): a context that acts as the system, a plugin or a program comes
 * from the kernel (`systemContext`, `rootContext`, `forPlugin`, `asPlugin`), which is the one place that knows what such a
 * context carries and how it is recorded. This finds an object literal that sets `actor` to one of the actor makers
 * (`systemActor(…)`, `pluginActor(…)`, `programActor(…)`) and is a context: it also sets `via` or `db`, or spreads another
 * object. An audit entry (`actor` beside `action`, as in `recordAuditAlone`) and a plain object of `{ actor, tokenId }` are
 * data, not contexts. Tests are exempt; so is the one file that builds contexts.
 */

/** The actor makers (`kernel/actor.ts`) a context may not be given by hand. */
export const ACTOR_MAKERS: readonly string[] = ['systemActor', 'pluginActor', 'programActor']

/** The one file that builds contexts, relative to `shade/`. */
export const CONTEXT_BUILDER = 'kernel/context.ts'

const nameOf = (name: ts.PropertyName): string | null => ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null

/** The `file:line` of each context `text` builds by hand: an object literal making an actor with a maker and holding `via`, `db` or a spread, and no `action`. */
export function handBuiltContexts(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = new Set<string>()
      let made: ts.Node | undefined
      let spread = false
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) spread = true
        else if (property.name) {
          const name = nameOf(property.name)
          if (name) names.add(name)
          if (name === 'actor' && ts.isPropertyAssignment(property) && ts.isCallExpression(property.initializer)
            && ts.isIdentifier(property.initializer.expression) && ACTOR_MAKERS.includes(property.initializer.expression.text)) made = property
        }
      }
      if (made && !names.has('action') && (names.has('via') || names.has('db') || spread)) {
        found.push(`${file}:${source.getLineAndCharacterOfPosition(made.getStart(source)).line + 1}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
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

/** Every context built by hand in core (`shade/`) and in the API, outside `kernel/context.ts`. */
export function contextFindings(graph: Graph): string[] {
  const core = fileReader(SHADE_ROOT)
  const found = graph.files.filter(file => file !== CONTEXT_BUILDER).flatMap(file => handBuiltContexts(`shade/${file}`, core(file)))
  const base = join(SHADE_ROOT, '..')
  for (const file of apiSources()) found.push(...handBuiltContexts(file, readFileSync(join(base, file), 'utf8')))
  return found.sort()
}

/** Why a context may not be built by hand. */
export const NO_HAND_BUILT_CONTEXTS = 'Contexts are built by the kernel (decision 0010 point 16.2): use `systemContext(ctx, name)` from a context, `rootContext(db, name, ports)` where there is none, or `forPlugin` and `asPlugin` for a plugin; never an object with `actor: systemActor(…)` and the rest by hand.'
