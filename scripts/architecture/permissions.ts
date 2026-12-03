import ts from 'typescript'
import { manifestNeeds, parseModules, MODULE_LIST } from './features.ts'
import { partOf, pathInPart, type Graph } from './graph.ts'
import { ENTRY_POINTS, KERNEL, KERNEL_NAMES_MODULE_ACTION, MODULE_CHECKS_OTHERS_ACTION, PARTS, type Part } from './map.ts'

/*
 * The modules' permissions (decision 0010, decision 0019 point 1.3): each module declares its own actions and steps
 * in a `shared/permissions.ts` of one of its parts (`defineModulePermissions('<module>', { namespaces, actions, steps,
 * … })`), and the kernel keeps the mechanism and names none of them. Read with the TypeScript parser, never imported:
 * - the module a declaration names is the module of the part it sits in, and declares once;
 * - every action and step it declares starts with one of its own namespaces, and no namespace has two declarers (the
 *   kernel's own, `KERNEL_ACTIONS` in `kernel/actions.ts`, counts as one);
 * - no file of the kernel writes a module's action or step as a string, nor one in a namespace whose actions the module
 *   registers as they come (a namespace it declares no action in: content's `collections`), except where
 *   `KERNEL_NAMES_MODULE_ACTION` (`map.ts`) names the file with its reason, a list that only shrinks;
 * - an action or step a module's code checks by name (a string literal in a call of `can`, `assertCan` or `decide`) is
 *   its own, one of a module its part's `feature.ts` needs, a shared gate (`shared` in its declaration), or a pair
 *   `MODULE_CHECKS_OTHERS_ACTION` (`map.ts`) lists with its reason, a list that only shrinks.
 * Only string literals passed to `can`, `assertCan` and `decide` are checked: an action passed through a variable, a
 * nav's `requires:` or `definePageMeta({ can })` is not, and the service's own `assertCan` is what enforces access.
 */

/** Where a module declares its permissions, inside one of its parts. */
export const DECLARATION_FILE = 'shared/permissions.ts'
/** Where the kernel declares its own actions (`KERNEL_ACTIONS`). */
export const KERNEL_ACTIONS_FILE = 'kernel/actions.ts'

export interface PermissionDeclaration {
  module: string
  namespaces: string[]
  /** Its actions' and steps' names. */
  names: string[]
  /** Its shared gates: actions any module may check. */
  shared: string[]
}

const keysOf = (node: ts.Expression): string[] | null => {
  if (!ts.isObjectLiteralExpression(node)) return null
  const keys: string[] = []
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) || !(ts.isStringLiteral(property.name) || ts.isIdentifier(property.name))) return null
    keys.push(property.name.text)
  }
  return keys
}

/** The declaration a `shared/permissions.ts` makes, or why it can't be read. Only literals are understood. */
export function parseDeclaration(source: string): PermissionDeclaration | string {
  const sf = ts.createSourceFile(DECLARATION_FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const calls: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'defineModulePermissions') calls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (calls.length !== 1) return 'it declares one module\'s permissions: `defineModulePermissions(\'<module>\', { namespaces, actions, … })`'
  const [name, object] = calls[0]!.arguments
  if (!name || !ts.isStringLiteral(name) || !object || !ts.isObjectLiteralExpression(object)) return 'defineModulePermissions takes the module\'s name as a string and an object literal'
  const declaration: PermissionDeclaration = { module: name.text, namespaces: [], names: [], shared: [] }
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return 'defineModulePermissions takes plain properties (`actions: { … }`)'
    const key = property.name.text, value = property.initializer
    if (key === 'namespaces' || key === 'shared') {
      if (!ts.isArrayLiteralExpression(value) || !value.elements.every(ts.isStringLiteral)) return `\`${key}\` is an array of string literals`
      declaration[key] = value.elements.map(element => (element as ts.StringLiteral).text)
    } else if (key === 'actions' || key === 'steps') {
      const keys = keysOf(value)
      if (!keys) return `\`${key}\` is an object literal with plain keys`
      declaration.names.push(...keys)
    }
  }
  return declaration
}

/** The kernel's own action names (`KERNEL_ACTIONS` in `kernel/actions.ts`). */
function kernelActions(source: string): string[] {
  const sf = ts.createSourceFile(KERNEL_ACTIONS_FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'KERNEL_ACTIONS' || !declaration.initializer) continue
      let value: ts.Expression = declaration.initializer
      while (ts.isSatisfiesExpression(value) || ts.isAsExpression(value)) value = value.expression
      return keysOf(value) ?? []
    }
  }
  return []
}

/** Every string literal in a file, and the head of every template string (`collections.${slug}…`), with its line. */
function stringsIn(file: string, source: string): { text: string, line: number }[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found: { text: string, line: number }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || (ts.isTemplateHead(node) && ts.isTemplateExpression(node.parent))) found.push({ text: node.text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 })
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** The checks that name actions: `can`, `assertCan`, `decide`, as a call or a method (`ctx.can`). */
const CHECKS = new Set(['can', 'assertCan', 'decide'])

/** Every string literal passed to a check (`CHECKS`), with its line. */
function checkedIn(file: string, source: string): { text: string, line: number }[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found: { text: string, line: number }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ''
      if (CHECKS.has(callee)) {
        for (const argument of node.arguments) {
          if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) found.push({ text: argument.text, line: sf.getLineAndCharacterOfPosition(argument.getStart(sf)).line + 1 })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** Exceptions to "a module checks only its own actions, its needs' and shared gates": `{ module: { action: reason } }` (map.ts, MODULE_CHECKS_OTHERS_ACTION). */
export type ModuleChecksOthersAction = Readonly<Record<string, Readonly<Record<string, string>>>>

/** Exceptions to "the kernel names no module's action": `{ action: { file: reason } }` (map.ts, KERNEL_NAMES_MODULE_ACTION). */
export type KernelNamesModuleAction = Readonly<Record<string, Readonly<Record<string, string>>>>

/** Every way the code breaks the modules' permission declarations, as readable lines, sorted (none is ever accepted). */
export function permissionFindings(graph: Graph, read: (file: string) => string, exceptions: KernelNamesModuleAction = KERNEL_NAMES_MODULE_ACTION, crossings: ModuleChecksOthersAction = MODULE_CHECKS_OTHERS_ACTION, parts: Record<string, Part> = PARTS): string[] {
  const found = new Set<string>()
  const modules = graph.files.includes(MODULE_LIST) ? parseModules(read(MODULE_LIST)) : []
  const moduleOf = new Map<string, string>()
  if (typeof modules !== 'string') for (const module of modules) for (const part of module.parts) moduleOf.set(part, module.name)

  const owners = new Map<string, string>()
  const claim = (namespace: string, by: string, where: string) => {
    const owner = owners.get(namespace)
    if (owner !== undefined && owner !== by) found.add(`${where}: the namespace "${namespace}" is declared by ${owner} too (no namespace has two declarers)`)
    else owners.set(namespace, by)
  }
  if (graph.files.includes(KERNEL_ACTIONS_FILE)) for (const action of kernelActions(read(KERNEL_ACTIONS_FILE))) claim(action.split('.')[0]!, 'the kernel', KERNEL_ACTIONS_FILE)

  const declared = new Map<string, string>()
  const namespaceModules = new Map<string, string>()
  const declaredBy = new Map<string, string>()
  const shared = new Set<string>()
  for (const file of graph.files) {
    if (pathInPart(file) !== DECLARATION_FILE || partOf(file) === KERNEL) continue
    const declaration = parseDeclaration(read(file))
    if (typeof declaration === 'string') {
      found.add(`${file}: ${declaration}`)
      continue
    }
    const own = moduleOf.get(partOf(file))
    if (declaration.module !== own) found.add(`${file}: declares the permissions of "${declaration.module}", but the part "${partOf(file)}" is in ${own ? `the module "${own}"` : 'no module'}`)
    if (declaredBy.has(declaration.module)) found.add(`${file}: the module "${declaration.module}" declares its permissions in ${declaredBy.get(declaration.module)} too`)
    declaredBy.set(declaration.module, file)
    if (!declaration.namespaces.length) found.add(`${file}: declares no namespace`)
    for (const namespace of declaration.namespaces) {
      claim(namespace, `the module "${declaration.module}"`, file)
      namespaceModules.set(namespace, declaration.module)
    }
    for (const name of declaration.names) {
      if (!declaration.namespaces.some(namespace => name.startsWith(`${namespace}.`))) found.add(`${file}: "${name}" starts with none of the module's namespaces (${declaration.namespaces.join(', ')})`)
      declared.set(name, declaration.module)
    }
    for (const gate of declaration.shared) {
      if (!declaration.names.includes(gate)) found.add(`${file}: shares "${gate}", which it does not declare`)
      shared.add(gate)
    }
  }

  // A namespace a module declares no action in: its actions are registered as they come (`registerModuleActions`).
  const names = [...declared.keys()]
  const coming = new Map([...namespaceModules].filter(([namespace, module]) => owners.get(namespace) === `the module "${module}"` && !names.some(name => name.startsWith(`${namespace}.`))))
  const moduleOfName = (text: string): string | undefined => {
    const dot = text.indexOf('.')
    return declared.get(text) ?? (dot > 0 ? coming.get(text.slice(0, dot)) : undefined)
  }
  const used = new Set<string>()
  for (const file of graph.files) {
    if (partOf(file) !== KERNEL || !file.endsWith('.ts')) continue
    for (const { text, line } of stringsIn(file, read(file))) {
      const module = moduleOfName(text)
      if (!module) continue
      if (exceptions[text]?.[file]) used.add(`${text} ${file}`)
      else found.add(`${file}:${line}: names "${text}", an action of the module "${module}"; the kernel names no module's action (decision 0019 point 1.3): let the module declare what the kernel needs`)
    }
  }
  const needsOf = manifestNeeds(graph, read, parts)
  const crossed = new Set<string>()
  for (const file of graph.files) {
    const part = partOf(file)
    const module = moduleOf.get(part)
    if (part === KERNEL || ENTRY_POINTS.includes(part) || !module || !/\.(ts|vue)$/.test(file) || pathInPart(file) === DECLARATION_FILE) continue
    const reachable = new Set([module, ...needsOf(part).map(need => moduleOf.get(need))])
    for (const { text, line } of checkedIn(file, read(file))) {
      const owner = declared.get(text)
      if (!owner || reachable.has(owner) || shared.has(text)) continue
      if (crossings[module]?.[text]) crossed.add(`${module} ${text}`)
      else found.add(`${file}:${line}: checks "${text}", an action of the module "${owner}", which the module "${module}" does not need and which is no shared gate: need it, let "${owner}" share it, or list the pair in MODULE_CHECKS_OTHERS_ACTION with its reason`)
    }
  }
  for (const [module, actions] of Object.entries(crossings)) {
    for (const [action, reason] of Object.entries(actions)) {
      if (!crossed.has(`${module} ${action}`)) found.add(`MODULE_CHECKS_OTHERS_ACTION: the module "${module}" no longer checks "${action}"; take it out (the list only shrinks)`)
      else if (!reason.trim()) found.add(`MODULE_CHECKS_OTHERS_ACTION: "${module}" checking "${action}" gives no reason`)
    }
  }

  for (const [action, files] of Object.entries(exceptions)) {
    for (const [file, reason] of Object.entries(files)) {
      if (!used.has(`${action} ${file}`)) found.add(`KERNEL_NAMES_MODULE_ACTION: "${file}" no longer names "${action}"; take it out (the list only shrinks)`)
      else if (!reason.trim()) found.add(`KERNEL_NAMES_MODULE_ACTION: "${action}" in "${file}" gives no reason`)
    }
  }
  return [...found].sort()
}
