import { plainCopy } from './json-guard.ts'
import { inputProblem, LIMITS } from './limits.ts'
import {
  MODES, PSEUDO_ELEMENTS, STATES, STYLES_VERSION, VARIABLE_TYPES,
  type Mode, type StyleSheet, type VariableType
} from './model.ts'
import { CLASS_ID, isName, isReserved, KEY, NODE_ID, RESERVED_CLASS_PREFIXES, RESERVED_VARIABLE_PREFIXES, TREE_ID, VARIABLE_NAME } from './names.ts'
import { propertySpec, type ValueSpec } from './properties.ts'
import { DOT_SEGMENT, ESCAPED_SEPARATOR, treeHook } from './serialize.ts'
import {
  ABSOLUTE_UNITS, ANGLE_UNITS, AREA_NAME, BLUR_UNITS, CLIP_RADII, CLIP_SHAPES, FILTER_AMOUNTS, FLUID_UNITS, FONT_FAMILY,
  GENERIC_FONTS, GLOBAL_KEYWORDS, HEX_COLOR, LENGTH_UNITS, MAX_FILTER_AMOUNT, MAX_NUMBER, RADIAL_SHAPES, RADIAL_SIZES,
  RESERVED_AREA_NAMES, STOP_UNITS, TIME_UNITS
} from './values.ts'

/** What kind of problem an issue is, for the editor to translate and group. Its `message` says it in English. */
export type StyleIssueCode
  = | 'structure' // the shape is wrong: a missing field, a key that isn't allowed, a wrong type
    | 'too-large' // past a size limit, nested too deeply, or more issues than are listed
    | 'version' // another version of the styles format
    | 'duplicate' // two breakpoints, classes, variables or rules with the same id or context
    | 'name' // an id or name that isn't allowed (pattern, or `constructor` and the like)
    | 'property' // a CSS property that isn't on the allow-list, or not allowed in this rule
    | 'value' // a value of a kind the property doesn't take, or malformed
    | 'unit' // a unit the property doesn't take
    | 'keyword' // a keyword the property doesn't take
    | 'range' // a number out of the property's range
    | 'variable' // a reference to a variable that doesn't exist or has another type, or a loop of variables
    | 'reference' // a breakpoint, container query or class that doesn't exist
    | 'url' // an image that isn't a media library image or an address on the site

/** One problem: where (a dotted path from the root of the styles) and what, in plain English. */
export interface StyleIssue {
  code: StyleIssueCode
  /** `classes.3.rules.0.declarations.color`. */
  path: string
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

export type ValidateStylesResult
  = | { ok: true, styles: StyleSheet }
    | { ok: false, issues: StyleIssue[] }

/** A media library id: a UUID. */
const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/**
 * A path on the site: from the root, letters, digits, `. _ ~ - /` and percent-escapes only. Not `//` (another host),
 * no `.` or `..` segments, plain or percent-escaped (no `%2e`, nor an escaped `/` or backslash), no quotes,
 * parentheses, backslashes or spaces, so it can never end the `url()` it stands in or climb out of its folder.
 */
const SITE_PATH = /^\/(?!\/)(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2}|\/(?!\/))*$/
export const MAX_PATH = 500

/** Why `path` can't be a site-relative image address, or null. */
export function sitePathProblem(path: string): string | null {
  if (path.length > MAX_PATH) return `An image path may be at most ${MAX_PATH} characters`
  if (!SITE_PATH.test(path) || DOT_SEGMENT.test(path) || ESCAPED_SEPARATOR.test(path)) return 'An image path is an address on the site (/images/hero.webp): letters, digits, . _ ~ - / only'
  return null
}

/** The most issues `validateStyles` lists; past it, one `too-large` issue says how many more there were. */
export const MAX_ISSUES = 200
/** How much of a path, and of a key in a message, an issue repeats. */
const MAX_PATH_SHOWN = 200
const MAX_KEY_SHOWN = 40
const shownKey = (key: string) => key.length > MAX_KEY_SHOWN ? `${key.slice(0, MAX_KEY_SHOWN)}…` : key

/** The values a variable of each type takes, as the properties' specs write it. Variables never take `inherit` and friends. */
export const VARIABLE_SPECS: Readonly<Record<VariableType, ValueSpec>> = {
  color: { keywords: ['transparent'], color: true, vars: ['color'] },
  size: { length: { units: [...ABSOLUTE_UNITS, '%'] }, fluid: true, vars: ['size'] },
  font: { font: true, vars: ['font'] },
  radius: { length: { units: [...ABSOLUTE_UNITS, '%'], min: 0 }, vars: ['radius', 'size'] },
  shadow: { keywords: ['none'], shadow: true, vars: ['shadow'] },
  number: { number: { min: -MAX_NUMBER, max: MAX_NUMBER }, vars: ['number'] }
}

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const includes = (list: readonly string[], value: unknown): value is string => typeof value === 'string' && list.includes(value)

/** Control characters (C0, DEL, C1): never in a label or a CSS string. */
const hasControl = (text: string) => [...text].some((character) => {
  const code = character.codePointAt(0)!
  return code < 0x20 || (code >= 0x7F && code <= 0x9F)
})

/** A variable as the checks know it once the collections are read: its type, its collection's modes, its values. */
interface KnownVariable {
  type: VariableType
  modes: readonly Mode[]
  values: Json
}

/** The most variables one reference is followed through (validation refuses loops; this bounds the walk anyway). */
const MAX_CHAIN = 32

/** Collects issues while walking the input. */
class Checker {
  readonly issues: StyleIssue[] = []
  /** Issues past `MAX_ISSUES`, counted but not listed. */
  dropped = 0
  /** Variables by name, once the collections are read. */
  variables = new Map<string, KnownVariable>()
  /** Every mode a collection has. */
  modes = new Set<Mode>()
  breakpoints = new Set<string>()
  containers = new Set<string>()

  add(code: StyleIssueCode, path: string, message: string): void {
    if (this.issues.length >= MAX_ISSUES) {
      this.dropped++
      return
    }
    this.issues.push({ code, path: path.length > MAX_PATH_SHOWN ? `${path.slice(0, MAX_PATH_SHOWN)}…` : path, message })
  }

  /** The issues, and one more saying how many were left out. */
  result(): StyleIssue[] {
    if (!this.dropped) return this.issues
    return [...this.issues, { code: 'too-large', path: '', message: `${this.dropped} more issues were left out; fix these first` }]
  }

  /** A checker for a trial check, knowing the same variables, modes, breakpoints and container queries. */
  trial(): Checker {
    const trial = new Checker()
    trial.variables = this.variables
    trial.modes = this.modes
    trial.breakpoints = this.breakpoints
    trial.containers = this.containers
    return trial
  }

  /**
   * What the variable `name` comes to in `mode`: its value for the mode (else its collection's default's), following
   * the variables it refers to. Undefined when the chain is broken or loops (reported elsewhere).
   */
  resolve(name: string, mode: Mode): unknown {
    const seen = new Set<string>()
    let current: unknown = { kind: 'var', name }
    while (isRecord(current) && current.kind === 'var') {
      const next = typeof current.name === 'string' ? current.name : ''
      const known = this.variables.get(next)
      if (!known || seen.has(next) || seen.size >= MAX_CHAIN || !known.modes.length) return undefined
      seen.add(next)
      const own = known.modes.includes(mode) ? known.values[mode] : undefined
      current = own ?? known.values[known.modes[0]!]
    }
    return current
  }

  /** Whether `value` is an object with only `allowed` keys and every one of `required`. */
  shape(value: unknown, path: string, allowed: readonly string[], required: readonly string[] = []): value is Json {
    if (!isRecord(value)) {
      this.add('structure', path, 'Expected an object')
      return false
    }
    let ok = true
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        this.add('structure', join(path, shownKey(key)), `Unknown key ${JSON.stringify(shownKey(key))}`)
        ok = false
      }
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) {
        this.add('structure', join(path, key), `Missing ${key}`)
        ok = false
      }
    }
    return ok
  }

  /** Whether `value` is an array of at most `max` items. */
  list(value: unknown, path: string, max: number, what: string): value is unknown[] {
    if (!Array.isArray(value)) {
      this.add('structure', path, 'Expected a list')
      return false
    }
    if (value.length > max) {
      this.add('too-large', path, `At most ${max} ${what}`)
      return false
    }
    return true
  }

  name(value: unknown, path: string, pattern: RegExp, what: string): value is string {
    if (isName(value, pattern)) return true
    this.add('name', path, `Not a valid ${what}${typeof value === 'string' ? `: ${JSON.stringify(value.slice(0, 40))}` : ''}`)
    return false
  }

  /** An optional label for the editor: never written to CSS, but kept to plain text all the same. */
  label(value: unknown, path: string, required = false): void {
    if (value === undefined && !required) return
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > LIMITS.nameLength || hasControl(value)) {
      this.add('structure', path, `A name of 1–${LIMITS.nameLength} characters`)
    }
  }

  width(value: unknown, path: string): value is number {
    if (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 10_000) return true
    this.add('range', path, 'A width in whole pixels, 1–10000')
    return false
  }
}

const join = (path: string, key: string | number) => path ? `${path}.${key}` : String(key)

/**
 * Checks untrusted input (from the editor, the API or the AI) as a site's styles. Collects every issue instead of
 * stopping at the first. This is the gate before styles are stored, and `compileStyles` runs it again before
 * writing any CSS.
 *
 * Checks, in order:
 * 1. **Size**: the raw input before anything reads it, and no `__proto__` keys (`limits.ts`).
 * 2. **A plain copy**: the input is read once into a JSON copy, which is what is checked and given back (`styles`),
 *    so a getter or a Proxy can't show the checks one value and the compiler another. The copy is sized again.
 * 3. **Shape**: strict objects (an unknown key is refused, never carried along), the version, the counts in `LIMITS`.
 * 4. **Names**: ids and names from their narrow patterns (`names.ts`), never `constructor` and the like, never under
 *    SHADE's own prefixes (`shade-`, and `site-` for classes), unique.
 * 5. **References**: every breakpoint, container query and container class a rule or query names exists.
 * 6. **Declarations**: every property from the allow-list (`properties.ts`), `content` only on `::before`/`::after`,
 *    every value of a kind, unit, keyword and range its property takes, every `var()` naming a defined variable of a
 *    type it takes and coming to a value the property takes in every mode, images only from the media library or
 *    the site.
 * 7. **Variables**: values of their type, and no variable that refers back to itself through others.
 *
 * At most `MAX_ISSUES` issues are listed, the last saying how many more there were.
 */
export function validateStyles(untrusted: unknown): ValidateStylesResult {
  const notJson: ValidateStylesResult = { ok: false, issues: [{ code: 'structure', path: '', message: 'Styles are plain JSON data', key: 'styles.errors.notJson' }] }
  let tooLarge: string | null
  try {
    tooLarge = inputProblem(untrusted)
  } catch {
    return notJson // a getter or a Proxy that throws
  }
  if (tooLarge) return { ok: false, issues: [{ code: tooLarge.includes('__proto__') ? 'structure' : 'too-large', path: '', message: tooLarge }] }
  const copy = plainCopy(untrusted)
  if (!copy.ok) return notJson
  const input = copy.value
  // Sized again: a getter may have given the copy more than it gave the first check.
  const copyTooLarge = inputProblem(input)
  if (copyTooLarge) return { ok: false, issues: [{ code: copyTooLarge.includes('__proto__') ? 'structure' : 'too-large', path: '', message: copyTooLarge }] }
  const check = new Checker()
  if (!check.shape(input, '', ['version', 'base', 'breakpoints', 'containers', 'fluid', 'variables', 'classes', 'local'], ['version', 'base', 'breakpoints', 'variables', 'classes'])) {
    return { ok: false, issues: check.result() }
  }
  if (input.version !== STYLES_VERSION) {
    return { ok: false, issues: [{ code: 'version', path: 'version', message: `Expected styles version ${STYLES_VERSION}` }] }
  }
  if (input.base !== 'desktop-first' && input.base !== 'mobile-first') check.add('structure', 'base', 'Either desktop-first or mobile-first')
  checkBreakpoints(check, input.breakpoints)
  if (input.fluid !== undefined) checkFluidRange(check, input.fluid, 'fluid')
  checkVariables(check, input.variables)
  const containerClasses = checkClassesShape(check, input.classes)
  if (input.containers !== undefined) checkContainers(check, input.containers, containerClasses)
  if (Array.isArray(input.classes)) {
    input.classes.forEach((item, index) => {
      if (isRecord(item)) checkRules(check, item.rules, `classes.${index}.rules`)
    })
  }
  if (input.local !== undefined) checkLocal(check, input.local)
  // Kept: this is the parse; without issues every part was checked above, which the checker can't narrow as a whole.
  return check.issues.length ? { ok: false, issues: check.result() } : { ok: true, styles: input as unknown as StyleSheet }
}

function checkBreakpoints(check: Checker, value: unknown): void {
  if (!check.list(value, 'breakpoints', LIMITS.breakpoints, 'breakpoints')) return
  const widths = new Set<number>()
  value.forEach((item, index) => {
    const path = `breakpoints.${index}`
    if (!check.shape(item, path, ['id', 'label', 'width'], ['id', 'width'])) return
    if (check.name(item.id, `${path}.id`, KEY, 'breakpoint id')) {
      if (check.breakpoints.has(item.id)) check.add('duplicate', `${path}.id`, `Two breakpoints are called ${item.id}`)
      check.breakpoints.add(item.id)
    }
    check.label(item.label, `${path}.label`)
    if (check.width(item.width, `${path}.width`)) {
      if (widths.has(item.width)) check.add('duplicate', `${path}.width`, `Two breakpoints are at ${item.width}px`)
      widths.add(item.width)
    }
  })
}

function checkFluidRange(check: Checker, value: unknown, path: string): void {
  if (!check.shape(value, path, ['minViewport', 'maxViewport'], ['minViewport', 'maxViewport'])) return
  viewportRange(check, value.minViewport, value.maxViewport, path)
}

function viewportRange(check: Checker, min: unknown, max: unknown, path: string): void {
  const valid = (width: unknown) => isFiniteNumber(width) && width > 0 && width <= 10_000
  if (!valid(min) || !valid(max) || (min as number) >= (max as number)) {
    check.add('range', path, 'A viewport range from a smaller to a larger width, in pixels up to 10000')
  }
}

function checkVariables(check: Checker, value: unknown): void {
  if (!check.list(value, 'variables', LIMITS.collections, 'variable collections')) return
  const collections = new Set<string>()
  const pending: { modes: Mode[], variable: Json, path: string }[] = []
  let count = 0
  value.forEach((item, index) => {
    const path = `variables.${index}`
    if (!check.shape(item, path, ['id', 'label', 'modes', 'variables'], ['id', 'modes', 'variables'])) return
    if (check.name(item.id, `${path}.id`, KEY, 'collection id')) {
      if (collections.has(item.id)) check.add('duplicate', `${path}.id`, `Two collections are called ${item.id}`)
      collections.add(item.id)
    }
    check.label(item.label, `${path}.label`)
    const modes = checkModes(check, item.modes, `${path}.modes`)
    for (const mode of modes ?? []) check.modes.add(mode)
    if (!check.list(item.variables, `${path}.variables`, LIMITS.variables, 'variables')) return
    count += item.variables.length
    item.variables.forEach((variable, at) => {
      const variablePath = `${path}.variables.${at}`
      if (!check.shape(variable, variablePath, ['name', 'type', 'label', 'values'], ['name', 'type', 'values'])) return
      check.label(variable.label, `${variablePath}.label`)
      if (!includes(VARIABLE_TYPES, variable.type)) {
        check.add('structure', `${variablePath}.type`, `A variable's type is one of ${VARIABLE_TYPES.join(', ')}`)
        return
      }
      if (!check.name(variable.name, `${variablePath}.name`, VARIABLE_NAME, 'variable name (lowercase letters, digits and dashes)')) return
      if (isReserved(variable.name, RESERVED_VARIABLE_PREFIXES)) {
        check.add('name', `${variablePath}.name`, `Variable names starting with ${RESERVED_VARIABLE_PREFIXES.join(' or ')} are SHADE's own`)
        return
      }
      if (check.variables.has(variable.name)) check.add('duplicate', `${variablePath}.name`, `Two variables are called ${variable.name}`)
      check.variables.set(variable.name, { type: variable.type as VariableType, modes: modes ?? [], values: isRecord(variable.values) ? variable.values : {} })
      if (modes) pending.push({ modes, variable, path: variablePath })
    })
  })
  if (count > LIMITS.variables) check.add('too-large', 'variables', `At most ${LIMITS.variables} variables`)
  // Values second, so a variable may refer to one defined after it.
  const edges = new Map<string, Set<string>>()
  for (const { modes, variable, path } of pending) {
    if (!check.shape(variable.values, `${path}.values`, modes, [modes[0]!])) continue
    const name = variable.name as string
    const spec = VARIABLE_SPECS[variable.type as VariableType]
    for (const mode of modes) {
      const modeValue = variable.values[mode]
      if (modeValue === undefined) continue
      checkValue(check, modeValue, spec, `${path}.values.${mode}`, false)
      if (isRecord(modeValue) && modeValue.kind === 'var' && typeof modeValue.name === 'string') {
        if (!edges.has(name)) edges.set(name, new Set())
        edges.get(name)!.add(modeValue.name)
      }
    }
  }
  for (const name of variableLoops(edges)) check.add('variable', 'variables', `The variable ${name} refers back to itself`)
}

/** The variables that reach themselves by following their references (in any mode). Iterative. */
function variableLoops(edges: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const loops: string[] = []
  for (const start of edges.keys()) {
    const seen = new Set<string>()
    const stack = [...edges.get(start)!]
    while (stack.length) {
      const next = stack.pop()!
      if (next === start) {
        loops.push(start)
        break
      }
      if (seen.has(next)) continue
      seen.add(next)
      stack.push(...(edges.get(next) ?? []))
    }
  }
  return loops
}

function checkModes(check: Checker, value: unknown, path: string): Mode[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MODES.length || !value.every(mode => includes(MODES, mode)) || new Set(value).size !== value.length) {
    check.add('structure', path, `A collection's modes: one or more of ${MODES.join(', ')}, its default first`)
    return null
  }
  return value as Mode[]
}

/** Checks the classes' own fields (not their rules yet); gives the ids of the container classes. */
function checkClassesShape(check: Checker, value: unknown): Set<string> {
  const ids = new Set<string>()
  const containers = new Set<string>()
  if (!check.list(value, 'classes', LIMITS.classes, 'classes')) return containers
  value.forEach((item, index) => {
    const path = `classes.${index}`
    if (!check.shape(item, path, ['id', 'name', 'container', 'rules'], ['id', 'name', 'rules'])) return
    if (check.name(item.id, `${path}.id`, CLASS_ID, 'class id')) {
      if (isReserved(item.id, RESERVED_CLASS_PREFIXES)) check.add('name', `${path}.id`, `Class ids starting with ${RESERVED_CLASS_PREFIXES.join(' or ')} are SHADE's own`)
      if (ids.has(item.id)) check.add('duplicate', `${path}.id`, `Two classes have the id ${item.id}`)
      ids.add(item.id)
    }
    check.label(item.name, `${path}.name`, true)
    if (item.container !== undefined) {
      if (item.container !== 'inline-size' && item.container !== 'size') check.add('structure', `${path}.container`, 'A container is inline-size or size')
      else if (typeof item.id === 'string') containers.add(item.id)
    }
  })
  return containers
}

function checkContainers(check: Checker, value: unknown, containerClasses: ReadonlySet<string>): void {
  if (!check.list(value, 'containers', LIMITS.containers, 'container queries')) return
  value.forEach((item, index) => {
    const path = `containers.${index}`
    if (!check.shape(item, path, ['id', 'label', 'container', 'minWidth', 'maxWidth'], ['id', 'container'])) return
    if (check.name(item.id, `${path}.id`, KEY, 'container query id')) {
      if (check.containers.has(item.id) || check.breakpoints.has(item.id)) check.add('duplicate', `${path}.id`, `${item.id} is already a breakpoint or container query`)
      check.containers.add(item.id)
    }
    check.label(item.label, `${path}.label`)
    if (typeof item.container !== 'string' || !containerClasses.has(item.container)) {
      check.add('reference', `${path}.container`, 'A container query is on a class marked as a container')
    }
    if (item.minWidth === undefined && item.maxWidth === undefined) check.add('structure', path, 'A container query needs a minimum or maximum width')
    const min = item.minWidth === undefined || check.width(item.minWidth, `${path}.minWidth`)
    const max = item.maxWidth === undefined || check.width(item.maxWidth, `${path}.maxWidth`)
    if (min && max && isFiniteNumber(item.minWidth) && isFiniteNumber(item.maxWidth) && item.minWidth >= item.maxWidth) {
      check.add('range', path, 'The minimum width is below the maximum')
    }
  })
}

function checkLocal(check: Checker, value: unknown): void {
  if (!isRecord(value)) return check.add('structure', 'local', 'Expected local styles by tree id, then node id')
  const trees = Object.keys(value)
  const tooMany = () => check.add('too-large', 'local', `At most ${LIMITS.localStyles} nodes with local styles`)
  if (trees.length > LIMITS.localStyles) return tooMany()
  let count = 0
  const hooks = new Map<string, string>()
  for (const tree of trees) {
    const treePath = `local.${shownKey(tree)}`
    if (!check.name(tree, treePath, TREE_ID, 'tree id')) continue
    // Two trees with one hook would share their nodes' styles (`treeHook`): rare enough to refuse rather than avoid.
    const hook = treeHook(tree)
    const other = hooks.get(hook)
    if (other !== undefined) check.add('reference', treePath, `Shares its styles' hook with ${shownKey(other)} (a renamed component or a copied page gets another)`)
    hooks.set(hook, tree)
    const nodes = value[tree]
    if (!isRecord(nodes)) {
      check.add('structure', treePath, 'Expected local styles by node id')
      continue
    }
    const ids = Object.keys(nodes)
    count += ids.length
    if (count > LIMITS.localStyles) return tooMany()
    for (const id of ids) {
      const path = `${treePath}.${shownKey(id)}`
      if (!check.name(id, path, NODE_ID, 'node id')) continue
      if (check.shape(nodes[id], path, ['rules'], ['rules'])) checkRules(check, (nodes[id] as Json).rules, `${path}.rules`)
    }
  }
}

function checkRules(check: Checker, value: unknown, path: string): void {
  if (!check.list(value, path, LIMITS.rulesPerStyle, 'rules')) return
  const contexts = new Set<string>()
  value.forEach((rule, index) => {
    const rulePath = `${path}.${index}`
    if (!check.shape(rule, rulePath, ['breakpoint', 'container', 'state', 'pseudo', 'declarations'], ['declarations'])) return
    if (rule.breakpoint !== undefined && !(typeof rule.breakpoint === 'string' && check.breakpoints.has(rule.breakpoint))) {
      check.add('reference', `${rulePath}.breakpoint`, 'No such breakpoint')
    }
    if (rule.container !== undefined && !(typeof rule.container === 'string' && check.containers.has(rule.container))) {
      check.add('reference', `${rulePath}.container`, 'No such container query')
    }
    if (rule.breakpoint !== undefined && rule.container !== undefined) check.add('structure', rulePath, 'A rule is for a breakpoint or a container query, not both')
    if (rule.state !== undefined && !includes(STATES, rule.state)) check.add('structure', `${rulePath}.state`, `A state is one of ${STATES.join(', ')}`)
    if (rule.pseudo !== undefined && !includes(PSEUDO_ELEMENTS, rule.pseudo)) check.add('structure', `${rulePath}.pseudo`, `A pseudo-element is one of ${PSEUDO_ELEMENTS.join(', ')}`)
    const context = [rule.breakpoint, rule.container, rule.state, rule.pseudo].map(part => String(part ?? '')).join('|')
    if (contexts.has(context)) check.add('duplicate', rulePath, 'Two rules for the same breakpoint, state and pseudo-element')
    contexts.add(context)
    checkDeclarations(check, rule.declarations, `${rulePath}.declarations`, rule.pseudo)
  })
}

function checkDeclarations(check: Checker, value: unknown, path: string, pseudo: unknown): void {
  if (!isRecord(value)) return check.add('structure', path, 'Expected declarations by CSS property')
  const properties = Object.keys(value)
  if (properties.length > LIMITS.declarationsPerRule) return check.add('too-large', path, `At most ${LIMITS.declarationsPerRule} declarations in a rule`)
  for (const property of properties) {
    const at = join(path, shownKey(property))
    const spec = propertySpec(property)
    if (!spec) {
      check.add('property', at, `${JSON.stringify(property.slice(0, 40))} is not a CSS property styles may set`)
      continue
    }
    if (spec.string && pseudo !== 'before' && pseudo !== 'after') {
      check.add('property', at, `${property} is only for ::before and ::after`)
      continue
    }
    checkValue(check, value[property], spec, at, true)
  }
}

/**
 * Checks one value against what its property (or variable type) takes. `globals`: whether `inherit`, `initial` and
 * `unset` are allowed (not in variables, nor inside a list).
 */
function checkValue(check: Checker, value: unknown, spec: ValueSpec, path: string, globals: boolean): void {
  if (!isRecord(value) || typeof value.kind !== 'string') return check.add('value', path, 'Expected a typed value ({ kind: … })')
  if (value.kind === 'list') {
    if (!spec.list) return check.add('value', path, 'This property takes one value, not a list')
    if (!check.shape(value, path, ['kind', 'items'], ['items'])) return
    if (!Array.isArray(value.items) || value.items.length === 0 || value.items.length > spec.list.max) {
      return check.add('value', `${path}.items`, `A list of 1–${spec.list.max} values`)
    }
    value.items.forEach((item, index) => {
      if (isRecord(item) && item.kind === 'list') check.add('value', `${path}.items.${index}`, 'A list cannot hold a list')
      // `none` is a whole value (`translate: none`), never one of several (`none 3px`, `none, opacity`); so are the
      // list's `alone` keywords (`cover`).
      else if (isRecord(item) && item.kind === 'keyword' && (item.value === 'none' || spec.list!.alone?.includes(String(item.value)))) check.add('keyword', `${path}.items.${index}`, `${String(item.value)} stands alone, not in a list`)
      else checkSingle(check, item, spec, `${path}.items.${index}`, false)
    })
    if (spec.position) checkPosition(check, value.items, path)
    return
  }
  checkSingle(check, value, spec, path, globals)
}

const KINDS: readonly string[] = ['keyword', 'length', 'number', 'angle', 'time', 'color', 'var', 'fluid', 'calc', 'font', 'shadow', 'image', 'gradient', 'radial-gradient', 'tracks', 'placement', 'ratio', 'string', 'areas', 'area', 'filter', 'clip']

function checkSingle(check: Checker, value: unknown, spec: ValueSpec, path: string, globals: boolean): void {
  if (!isRecord(value) || !includes(KINDS, value.kind)) {
    return check.add('value', path, 'Expected a typed value: a keyword, length, number, colour, variable or another kind styles know')
  }
  const refuse = () => check.add('value', path, `This property doesn't take a ${value.kind} value`)
  switch (value.kind) {
    case 'keyword': {
      if (!check.shape(value, path, ['kind', 'value'], ['value'])) return
      const allowed = [...(spec.keywords ?? []), ...(globals ? GLOBAL_KEYWORDS : [])]
      if (!includes(allowed, value.value)) {
        check.add('keyword', path, allowed.length ? `Not a keyword this property takes (${allowed.join(', ')})` : 'This property takes no keywords')
      }
      return
    }
    case 'length':
      if (!spec.length) return refuse()
      return checkLength(check, value, path, spec.length.units, spec.length.min, spec.length.max)
    case 'number': {
      if (!spec.number) return refuse()
      if (!check.shape(value, path, ['kind', 'value'], ['value'])) return
      checkNumber(check, value.value, `${path}.value`, spec.number.min ?? -MAX_NUMBER, spec.number.max ?? MAX_NUMBER, spec.number.integer)
      return
    }
    case 'angle':
      if (!spec.angle) return refuse()
      if (!check.shape(value, path, ['kind', 'value', 'unit'], ['value', 'unit'])) return
      if (!includes(ANGLE_UNITS, value.unit)) check.add('unit', `${path}.unit`, `An angle in ${ANGLE_UNITS.join(' or ')}`)
      checkNumber(check, value.value, `${path}.value`, -3600, 3600)
      return
    case 'time':
      if (!spec.time) return refuse()
      if (!check.shape(value, path, ['kind', 'value', 'unit'], ['value', 'unit'])) return
      if (!includes(TIME_UNITS, value.unit)) check.add('unit', `${path}.unit`, `A time in ${TIME_UNITS.join(' or ')}`)
      checkNumber(check, value.value, `${path}.value`, 0, value.unit === 's' ? 60 : 60_000)
      return
    case 'color':
      if (!spec.color) return refuse()
      return checkColor(check, value, path)
    case 'var':
      if (!spec.vars?.length) return refuse()
      return checkVar(check, value, path, spec.vars, spec)
    case 'fluid':
      if (!spec.fluid) return refuse()
      return checkFluid(check, value, path, spec.length?.min)
    case 'calc':
      if (!spec.calc || !spec.length) return refuse()
      return checkCalc(check, value, path, spec.length.units)
    case 'font':
      if (!spec.font) return refuse()
      return checkFont(check, value, path)
    case 'shadow':
      if (!spec.shadow && !spec.textShadow) return refuse()
      return checkShadow(check, value, path, !spec.shadow)
    case 'image':
      if (!spec.image) return refuse()
      return checkImage(check, value, path)
    case 'gradient':
      if (!spec.gradient) return refuse()
      return checkGradient(check, value, path)
    case 'radial-gradient':
      if (!spec.gradient) return refuse()
      return checkRadialGradient(check, value, path)
    case 'tracks':
      if (!spec.tracks) return refuse()
      return checkTracks(check, value, path)
    case 'placement':
      if (!spec.placement) return refuse()
      return checkPlacement(check, value, path)
    case 'areas':
      if (!spec.areas) return refuse()
      return checkAreas(check, value, path)
    case 'area':
      if (!spec.area) return refuse()
      if (!check.shape(value, path, ['kind', 'name'], ['name'])) return
      checkAreaName(check, value.name, `${path}.name`)
      return
    case 'filter':
      if (!spec.filter) return refuse()
      return checkFilter(check, value, path)
    case 'clip':
      if (!spec.clip) return refuse()
      return checkClip(check, value, path)
    case 'ratio':
      if (!spec.ratio) return refuse()
      if (!check.shape(value, path, ['kind', 'width', 'height'], ['width', 'height'])) return
      checkNumber(check, value.width, `${path}.width`, 0.01, 10_000)
      checkNumber(check, value.height, `${path}.height`, 0.01, 10_000)
      return
    case 'string':
      if (!spec.string) return refuse()
      if (!check.shape(value, path, ['kind', 'value'], ['value'])) return
      if (typeof value.value !== 'string' || value.value.length > LIMITS.contentLength || hasControl(value.value)) {
        check.add('value', `${path}.value`, `Text of at most ${LIMITS.contentLength} characters, without control characters`)
      }
  }
}

function checkNumber(check: Checker, value: unknown, path: string, min: number, max: number, integer = false): void {
  if (!isFiniteNumber(value)) return check.add('value', path, 'Expected a number')
  if (value < min || value > max) check.add('range', path, `A number from ${min} to ${max}`)
  else if (integer && !Number.isInteger(value)) check.add('range', path, 'A whole number')
}

function checkLength(check: Checker, value: Json, path: string, units: readonly string[], min?: number, max?: number): void {
  if (!check.shape(value, path, ['kind', 'value', 'unit'], ['value', 'unit'])) return
  if (!includes(units, value.unit)) {
    check.add('unit', `${path}.unit`, includes(LENGTH_UNITS, value.unit) ? `This property takes lengths in ${units.join(', ')}` : 'Not a unit styles know')
  }
  checkNumber(check, value.value, `${path}.value`, min ?? -MAX_NUMBER, max ?? MAX_NUMBER)
}

function checkColor(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'hex'], ['hex'])) return
  if (typeof value.hex !== 'string' || !HEX_COLOR.test(value.hex)) check.add('value', `${path}.hex`, 'A hex colour: #rgb, #rgba, #rrggbb or #rrggbbaa')
}

/**
 * A `var()`: a defined variable of a type the property takes. With `spec`, what the variable comes to in every mode
 * must also be a value the property takes (its units, keywords and range): a size variable holding `%` can't stand in
 * `border-top-width`, nor a negative one in `padding-top`, though both are sizes.
 */
function checkVar(check: Checker, value: Json, path: string, types: readonly VariableType[], spec?: ValueSpec): void {
  if (!check.shape(value, path, ['kind', 'name'], ['name'])) return
  if (!check.name(value.name, `${path}.name`, VARIABLE_NAME, 'variable name')) return
  const known = check.variables.get(value.name)
  if (!known) return check.add('variable', `${path}.name`, `No variable called ${value.name}`)
  if (!types.includes(known.type)) return check.add('variable', `${path}.name`, `${value.name} is a ${known.type} variable; this takes ${types.join(' or ')}`)
  if (!spec) return
  for (const mode of check.modes) {
    const resolved = check.resolve(value.name, mode)
    if (!isRecord(resolved)) continue
    const trial = check.trial()
    checkSingle(trial, resolved, { ...spec, vars: [] }, path, false)
    if (trial.issues.length) {
      return check.add('variable', `${path}.name`, `${value.name} comes to a value this doesn't take in ${mode} mode: ${trial.issues[0]!.message}`)
    }
  }
}

/** A colour or a colour variable, in a shadow or a gradient. */
function checkColorLike(check: Checker, value: unknown, path: string): void {
  if (isRecord(value) && value.kind === 'var') return checkVar(check, value, path, ['color'])
  if (isRecord(value) && value.kind === 'color') return checkColor(check, value, path)
  check.add('value', path, 'A colour or a colour variable')
}

function checkFluid(check: Checker, value: Json, path: string, min?: number): void {
  if (!check.shape(value, path, ['kind', 'min', 'max', 'minViewport', 'maxViewport'], ['min', 'max'])) return
  for (const end of ['min', 'max'] as const) {
    const length = value[end]
    if (!isRecord(length) || length.kind !== 'length') check.add('value', `${path}.${end}`, 'A length in px or rem')
    else checkLength(check, length, `${path}.${end}`, FLUID_UNITS, min, MAX_NUMBER)
  }
  if (value.minViewport !== undefined || value.maxViewport !== undefined) viewportRange(check, value.minViewport, value.maxViewport, path)
}

function checkFont(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'families'], ['families'])) return
  const families = value.families
  if (!Array.isArray(families) || families.length === 0 || families.length > LIMITS.fontFamilies) {
    return check.add('value', `${path}.families`, `A font stack of 1–${LIMITS.fontFamilies} families`)
  }
  families.forEach((family, index) => {
    if (!(typeof family === 'string' && (FONT_FAMILY.test(family) || includes(GENERIC_FONTS, family)))) {
      check.add('value', `${path}.families.${index}`, 'A font family name: letters, digits, spaces, dashes and underscores')
    }
  })
}

/** One or more shadows; `text`: a text shadow's, which has no spread and is never inset. */
function checkShadow(check: Checker, value: Json, path: string, text = false): void {
  if (!check.shape(value, path, ['kind', 'layers'], ['layers'])) return
  if (!Array.isArray(value.layers) || value.layers.length === 0 || value.layers.length > LIMITS.shadowLayers) {
    return check.add('value', `${path}.layers`, `1–${LIMITS.shadowLayers} shadows`)
  }
  value.layers.forEach((layer, index) => {
    const at = `${path}.layers.${index}`
    if (text && isRecord(layer) && (layer.spread !== undefined || layer.inset !== undefined)) {
      return check.add('value', at, 'A text shadow has no spread and is never inset')
    }
    if (!check.shape(layer, at, ['x', 'y', 'blur', 'spread', 'color', 'inset'], ['x', 'y', 'color'])) return
    for (const key of ['x', 'y', 'blur', 'spread'] as const) {
      const length = layer[key]
      if (length === undefined) continue
      if (!isRecord(length) || length.kind !== 'length') check.add('value', `${at}.${key}`, 'A length')
      else checkLength(check, length, `${at}.${key}`, ABSOLUTE_UNITS, key === 'blur' ? 0 : -1000, 1000)
    }
    checkColorLike(check, layer.color, `${at}.color`)
    if (layer.inset !== undefined && typeof layer.inset !== 'boolean') check.add('structure', `${at}.inset`, 'Expected true or false')
  })
}

function checkImage(check: Checker, value: Json, path: string): void {
  if (Object.hasOwn(value, 'mediaId')) {
    if (!check.shape(value, path, ['kind', 'mediaId'], ['mediaId'])) return
    if (typeof value.mediaId !== 'string' || !MEDIA_ID.test(value.mediaId)) check.add('url', `${path}.mediaId`, 'A media library image id')
    return
  }
  if (!check.shape(value, path, ['kind', 'path'], ['path'])) return
  const problem = typeof value.path === 'string' ? sitePathProblem(value.path) : 'Expected a path on the site'
  if (problem) check.add('url', `${path}.path`, problem)
}

/**
 * A length that adds or subtracts two lengths (`calc()`): each in the property's units, mixed. Their range is not the
 * property's: the browser keeps the result in it.
 */
function checkCalc(check: Checker, value: Json, path: string, units: readonly string[]): void {
  if (!check.shape(value, path, ['kind', 'left', 'operator', 'right'], ['left', 'operator', 'right'])) return
  if (value.operator !== '+' && value.operator !== '-') check.add('value', `${path}.operator`, 'Lengths are added (+) or subtracted (-)')
  for (const side of ['left', 'right'] as const) {
    const length = value[side]
    if (!isRecord(length) || length.kind !== 'length') check.add('value', `${path}.${side}`, 'A length')
    else checkLength(check, length, `${path}.${side}`, units)
  }
}

function checkGradient(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'angle', 'stops', 'repeating'], ['angle', 'stops'])) return
  checkNumber(check, value.angle, `${path}.angle`, -360, 360)
  checkRepeating(check, value.repeating, path)
  checkStops(check, value.stops, `${path}.stops`)
}

/** A radial gradient: a shape and a size from their keywords, a centre in percentages of the box, its stops. */
function checkRadialGradient(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'shape', 'size', 'position', 'stops', 'repeating'], ['stops'])) return
  if (value.shape !== undefined && !includes(RADIAL_SHAPES, value.shape)) check.add('keyword', `${path}.shape`, `A shape is ${RADIAL_SHAPES.join(' or ')}`)
  if (value.size !== undefined && !includes(RADIAL_SIZES, value.size)) check.add('keyword', `${path}.size`, `A size is one of ${RADIAL_SIZES.join(', ')}`)
  if (value.position !== undefined && check.shape(value.position, `${path}.position`, ['x', 'y'], ['x', 'y'])) {
    checkNumber(check, value.position.x, `${path}.position.x`, 0, 100)
    checkNumber(check, value.position.y, `${path}.position.y`, 0, 100)
  }
  checkRepeating(check, value.repeating, path)
  checkStops(check, value.stops, `${path}.stops`)
}

function checkRepeating(check: Checker, value: unknown, path: string): void {
  if (value !== undefined && typeof value !== 'boolean') check.add('structure', `${path}.repeating`, 'Expected true or false')
}

/** A gradient's colour stops: 2 or more, each a colour at an optional percentage or length (`STOP_UNITS`). */
function checkStops(check: Checker, value: unknown, path: string): void {
  if (!Array.isArray(value) || value.length < 2 || value.length > LIMITS.gradientStops) {
    return check.add('value', path, `2–${LIMITS.gradientStops} colour stops`)
  }
  value.forEach((stop, index) => {
    const at = `${path}.${index}`
    if (!check.shape(stop, at, ['color', 'at'], ['color'])) return
    checkColorLike(check, stop.color, `${at}.color`)
    if (isRecord(stop.at)) {
      if (stop.at.kind !== 'length') check.add('value', `${at}.at`, 'A percentage or a length')
      else checkLength(check, stop.at, `${at}.at`, STOP_UNITS, 0, 10_000)
    } else if (stop.at !== undefined) {
      checkNumber(check, stop.at, `${at}.at`, 0, 100)
    }
  })
}

const TRACK_KEYWORDS = ['auto', 'min-content', 'max-content'] as const
const TRACK_UNITS = [...ABSOLUTE_UNITS, '%', 'fr'] as const
/** A fixed size: a length that isn't a fraction (`16rem`, `50%`), what `repeat(auto-fit, …)` repeats. */
const isFixed = (track: unknown) => isRecord(track) && track.kind === 'length' && track.unit !== 'fr'
const isFraction = (track: unknown) => isRecord(track) && track.kind === 'length' && track.unit === 'fr'

/**
 * Grid tracks as CSS takes them: a fraction is never a `minmax()` minimum, and `repeat(auto-fill | auto-fit, …)`
 * repeats fixed sizes only (a length that isn't `fr`, or a `minmax()` with one at either end), since the browser must
 * know how many fit.
 */
function checkTracks(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'repeat', 'tracks'], ['tracks'])) return
  if (value.repeat !== undefined && value.repeat !== 'auto-fill' && value.repeat !== 'auto-fit' && !(Number.isInteger(value.repeat) && (value.repeat as number) >= 1 && (value.repeat as number) <= 24)) {
    check.add('value', `${path}.repeat`, 'Repeat 1–24 times, auto-fill or auto-fit')
  }
  if (!Array.isArray(value.tracks) || value.tracks.length === 0 || value.tracks.length > LIMITS.tracks) {
    return check.add('value', `${path}.tracks`, `1–${LIMITS.tracks} tracks`)
  }
  const autoRepeat = value.repeat === 'auto-fill' || value.repeat === 'auto-fit'
  const sizeOf = (track: unknown, at: string) => {
    if (isRecord(track) && track.kind === 'length') return checkLength(check, track, at, TRACK_UNITS, 0)
    if (isRecord(track) && track.kind === 'keyword') {
      if (check.shape(track, at, ['kind', 'value'], ['value']) && !includes(TRACK_KEYWORDS, track.value)) check.add('keyword', at, `A track is a length, ${TRACK_KEYWORDS.join(', ')} or minmax()`)
      return
    }
    check.add('value', at, 'A track size: a length or a keyword')
  }
  value.tracks.forEach((track, index) => {
    const at = `${path}.tracks.${index}`
    if (isRecord(track) && track.kind === 'minmax') {
      if (!check.shape(track, at, ['kind', 'min', 'max'], ['min', 'max'])) return
      sizeOf(track.min, `${at}.min`)
      sizeOf(track.max, `${at}.max`)
      if (isFraction(track.min)) check.add('value', `${at}.min`, 'A fraction (fr) is never the smallest size of minmax()')
      else if (autoRepeat && !isFixed(track.min) && !isFixed(track.max)) check.add('value', at, 'auto-fill and auto-fit repeat fixed sizes: minmax() needs a length (not fr) at one end')
    } else {
      sizeOf(track, at)
      if (autoRepeat && !isFixed(track)) check.add('value', at, 'auto-fill and auto-fit repeat fixed sizes: a length (not fr or a keyword), or minmax()')
    }
  })
}

const HORIZONTAL = ['left', 'right'] as const
const VERTICAL = ['top', 'bottom'] as const

/**
 * Two values of a position (`background-position`, `object-position`) as CSS takes them: two keywords on different
 * axes in either order (`top left`, `center right`), or else the horizontal one first (`left 10px`, `10px top`).
 */
function checkPosition(check: Checker, items: readonly unknown[], path: string): void {
  if (items.length !== 2) return
  const axis = (item: unknown) => {
    if (!(isRecord(item) && item.kind === 'keyword')) return 'length'
    return includes(HORIZONTAL, item.value) ? 'x' : includes(VERTICAL, item.value) ? 'y' : 'center'
  }
  const [first, second] = items.map(axis)
  const valid = first !== 'length' && second !== 'length'
    ? first === 'center' || first !== second
    : first !== 'y' && second !== 'x'
  if (!valid) check.add('value', path, 'A position is a horizontal then a vertical value (left 10px, 10px top), or two keywords on different axes')
}

function checkPlacement(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'start', 'end', 'span'])) return
  const line = (key: 'start' | 'end') => {
    const at = value[key]
    if (at !== undefined && !(Number.isInteger(at) && at !== 0 && Math.abs(at as number) <= 100)) check.add('range', `${path}.${key}`, 'A grid line: a whole number from -100 to 100, not 0')
  }
  line('start')
  line('end')
  if (value.span !== undefined && !(Number.isInteger(value.span) && (value.span as number) >= 1 && (value.span as number) <= 100)) check.add('range', `${path}.span`, 'Span 1–100 tracks')
  if (value.start === undefined && value.end === undefined && value.span === undefined) check.add('value', path, 'A placement needs a start, an end or a span')
  if (value.end !== undefined && value.span !== undefined) check.add('value', path, 'A placement has an end or a span, not both')
}

/** A grid area's name: `AREA_NAME`, and never a word CSS reads as a keyword there. */
function checkAreaName(check: Checker, value: unknown, path: string): boolean {
  if (typeof value === 'string' && AREA_NAME.test(value) && !includes(RESERVED_AREA_NAMES, value)) return true
  check.add('name', path, `An area's name: lowercase letters, digits and dashes, starting with a letter, and not ${RESERVED_AREA_NAMES.join(', ')}`)
  return false
}

/**
 * A grid's named areas as CSS takes them: 1–`LIMITS.areaRows` rows of the same number of cells (1–`LIMITS.areaColumns`),
 * each a name or null (empty), and each name's cells one rectangle (CSS drops the whole declaration otherwise).
 */
function checkAreas(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'rows'], ['rows'])) return
  const rows = value.rows
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > LIMITS.areaRows) return check.add('value', `${path}.rows`, `1–${LIMITS.areaRows} rows`)
  const width = Array.isArray(rows[0]) ? rows[0].length : 0
  if (width === 0 || width > LIMITS.areaColumns) return check.add('value', `${path}.rows.0`, `1–${LIMITS.areaColumns} cells in a row`)
  /** The box around each name's cells, and how many cells it has. */
  const boxes = new Map<string, { top: number, bottom: number, left: number, right: number, count: number }>()
  let named = true
  rows.forEach((row, y) => {
    if (!Array.isArray(row) || row.length !== width) {
      named = false
      return check.add('value', `${path}.rows.${y}`, `Every row has ${width} cells`)
    }
    row.forEach((cell, x) => {
      if (cell === null) return
      if (!checkAreaName(check, cell, `${path}.rows.${y}.${x}`)) {
        named = false
        return
      }
      const box = boxes.get(cell as string)
      if (!box) return boxes.set(cell as string, { top: y, bottom: y, left: x, right: x, count: 1 })
      box.top = Math.min(box.top, y)
      box.bottom = Math.max(box.bottom, y)
      box.left = Math.min(box.left, x)
      box.right = Math.max(box.right, x)
      box.count++
    })
  })
  if (!named) return
  // A name's cells form a rectangle when they fill the box around them.
  for (const [name, box] of boxes) {
    if (box.count !== (box.bottom - box.top + 1) * (box.right - box.left + 1)) check.add('value', `${path}.rows`, `The area ${name} is not a rectangle`)
  }
}

const UNIT_AMOUNTS: readonly string[] = ['grayscale', 'invert', 'opacity', 'sepia']

/** Filter functions: 1–`LIMITS.filterFunctions`, each with its own typed argument. */
function checkFilter(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'functions'], ['functions'])) return
  if (!Array.isArray(value.functions) || value.functions.length === 0 || value.functions.length > LIMITS.filterFunctions) {
    return check.add('value', `${path}.functions`, `1–${LIMITS.filterFunctions} filter functions`)
  }
  value.functions.forEach((item, index) => {
    const at = `${path}.functions.${index}`
    if (!isRecord(item)) return check.add('value', at, 'Expected a filter function ({ name: … })')
    const lengthAt = (key: string, units: readonly string[], min: number, max: number) => {
      const part = item[key]
      if (!isRecord(part) || part.kind !== 'length') check.add('value', `${at}.${key}`, 'A length')
      else checkLength(check, part, `${at}.${key}`, units, min, max)
    }
    if (item.name === 'blur') {
      if (check.shape(item, at, ['name', 'radius'], ['radius'])) lengthAt('radius', BLUR_UNITS, 0, 1000)
    } else if (includes(FILTER_AMOUNTS, item.name)) {
      if (check.shape(item, at, ['name', 'amount'], ['amount'])) checkNumber(check, item.amount, `${at}.amount`, 0, UNIT_AMOUNTS.includes(item.name) ? 1 : MAX_FILTER_AMOUNT)
    } else if (item.name === 'hue-rotate') {
      if (!check.shape(item, at, ['name', 'angle'], ['angle'])) return
      const angle = item.angle
      if (!isRecord(angle) || angle.kind !== 'angle') return check.add('value', `${at}.angle`, 'An angle')
      if (!check.shape(angle, `${at}.angle`, ['kind', 'value', 'unit'], ['value', 'unit'])) return
      if (!includes(ANGLE_UNITS, angle.unit)) check.add('unit', `${at}.angle.unit`, `An angle in ${ANGLE_UNITS.join(' or ')}`)
      checkNumber(check, angle.value, `${at}.angle.value`, -3600, 3600)
    } else if (item.name === 'drop-shadow') {
      if (!check.shape(item, at, ['name', 'x', 'y', 'blur', 'color'], ['x', 'y', 'color'])) return
      lengthAt('x', ABSOLUTE_UNITS, -1000, 1000)
      lengthAt('y', ABSOLUTE_UNITS, -1000, 1000)
      if (item.blur !== undefined) lengthAt('blur', ABSOLUTE_UNITS, 0, 1000)
      checkColorLike(check, item.color, `${at}.color`)
    } else {
      check.add('value', `${at}.name`, `A filter is one of blur, ${FILTER_AMOUNTS.join(', ')}, hue-rotate, drop-shadow`)
    }
  })
}

const CLIP_UNITS = [...ABSOLUTE_UNITS, '%'] as const

/** A clip shape: `inset()`, `circle()`, `ellipse()` or `polygon()`, every length in `CLIP_UNITS`. */
function checkClip(check: Checker, value: Json, path: string): void {
  const length = (part: unknown, at: string, min: number) => {
    if (!isRecord(part) || part.kind !== 'length') check.add('value', at, 'A length or a percentage')
    else checkLength(check, part, at, CLIP_UNITS, min, MAX_NUMBER)
  }
  const radius = (part: unknown, at: string) => {
    if (part === undefined) return
    if (typeof part === 'string') {
      if (!includes(CLIP_RADII, part)) check.add('keyword', at, `A radius is a length, ${CLIP_RADII.join(' or ')}`)
      return
    }
    length(part, at, 0)
  }
  const point = (part: unknown, at: string) => {
    if (!check.shape(part, at, ['x', 'y'], ['x', 'y'])) return
    length(part.x, `${at}.x`, -MAX_NUMBER)
    length(part.y, `${at}.y`, -MAX_NUMBER)
  }
  switch (value.shape) {
    case 'inset':
      if (!check.shape(value, path, ['kind', 'shape', 'top', 'right', 'bottom', 'left', 'round'], ['top', 'right', 'bottom', 'left'])) return
      for (const side of ['top', 'right', 'bottom', 'left'] as const) length(value[side], `${path}.${side}`, 0)
      if (value.round !== undefined) length(value.round, `${path}.round`, 0)
      return
    case 'circle':
      if (!check.shape(value, path, ['kind', 'shape', 'radius', 'at'])) return
      radius(value.radius, `${path}.radius`)
      if (value.at !== undefined) point(value.at, `${path}.at`)
      return
    case 'ellipse':
      if (!check.shape(value, path, ['kind', 'shape', 'rx', 'ry', 'at'])) return
      radius(value.rx, `${path}.rx`)
      radius(value.ry, `${path}.ry`)
      if (value.at !== undefined) point(value.at, `${path}.at`)
      return
    case 'polygon':
      if (!check.shape(value, path, ['kind', 'shape', 'points'], ['points'])) return
      if (!Array.isArray(value.points) || value.points.length < 3 || value.points.length > LIMITS.polygonPoints) {
        return check.add('value', `${path}.points`, `3–${LIMITS.polygonPoints} points`)
      }
      value.points.forEach((item, index) => point(item, `${path}.points.${index}`))
      return
    default:
      check.add('value', `${path}.shape`, `A clip shape is one of ${CLIP_SHAPES.join(', ')}`)
  }
}
