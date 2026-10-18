import { inputProblem, LIMITS } from './limits'
import {
  MODES, PSEUDO_ELEMENTS, STATES, STYLES_VERSION, VARIABLE_TYPES,
  type Mode, type StyleSheet, type VariableType
} from './model'
import { CLASS_ID, isName, KEY, NODE_ID, VARIABLE_NAME } from './names'
import { propertySpec, type ValueSpec } from './properties'
import {
  ABSOLUTE_UNITS, ANGLE_UNITS, FLUID_UNITS, FONT_FAMILY, GENERIC_FONTS, GLOBAL_KEYWORDS, HEX_COLOR, LENGTH_UNITS,
  MAX_NUMBER, TIME_UNITS
} from './values'

/** What kind of problem an issue is, for the editor to translate and group. Its `message` says it in English. */
export type StyleIssueCode
  = | 'structure' // the shape is wrong: a missing field, a key that isn't allowed, a wrong type
    | 'too-large' // past a size limit, or nested too deeply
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
}

export type ValidateStylesResult
  = | { ok: true, styles: StyleSheet }
    | { ok: false, issues: StyleIssue[] }

/** A media library id: a UUID. */
const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/**
 * A path on the site: from the root, letters, digits, `. _ ~ - /` and percent-escapes only. Not `//` (another host),
 * no `.` or `..` segments, no quotes, parentheses, backslashes or spaces, so it can never end the `url()` it stands in.
 */
const SITE_PATH = /^\/(?!\/)(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2}|\/(?!\/))*$/
const DOT_SEGMENT = /(^|\/)\.\.?(\/|$)/
export const MAX_PATH = 500

/** Why `path` can't be a site-relative image address, or null. */
export function sitePathProblem(path: string): string | null {
  if (path.length > MAX_PATH) return `An image path may be at most ${MAX_PATH} characters`
  if (!SITE_PATH.test(path) || DOT_SEGMENT.test(path)) return 'An image path is an address on the site (/images/hero.webp): letters, digits, . _ ~ - / only'
  return null
}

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

/** Collects issues while walking the input. */
class Checker {
  readonly issues: StyleIssue[] = []
  /** Variable name → type, once the collections are read. */
  readonly variables = new Map<string, VariableType>()
  breakpoints = new Set<string>()
  containers = new Set<string>()

  add(code: StyleIssueCode, path: string, message: string): void {
    this.issues.push({ code, path, message })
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
        this.add('structure', join(path, key), `Unknown key ${JSON.stringify(key)}`)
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
 * 2. **Shape**: strict objects (an unknown key is refused, never carried along), the version, the counts in `LIMITS`.
 * 3. **Names**: ids and names from their narrow patterns (`names.ts`), never `constructor` and the like, unique.
 * 4. **References**: every breakpoint, container query and container class a rule or query names exists.
 * 5. **Declarations**: every property from the allow-list (`properties.ts`), `content` only on `::before`/`::after`,
 *    every value of a kind, unit, keyword and range its property takes, every `var()` naming a defined variable of a
 *    type it takes, images only from the media library or the site.
 * 6. **Variables**: values of their type, and no variable that refers back to itself through others.
 */
export function validateStyles(input: unknown): ValidateStylesResult {
  const tooLarge = inputProblem(input)
  if (tooLarge) return { ok: false, issues: [{ code: tooLarge.includes('__proto__') ? 'structure' : 'too-large', path: '', message: tooLarge }] }
  const check = new Checker()
  if (!check.shape(input, '', ['version', 'base', 'breakpoints', 'containers', 'fluid', 'variables', 'classes', 'local'], ['version', 'base', 'breakpoints', 'variables', 'classes'])) {
    return { ok: false, issues: check.issues }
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
  return check.issues.length ? { ok: false, issues: check.issues } : { ok: true, styles: input as unknown as StyleSheet }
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
      if (check.variables.has(variable.name)) check.add('duplicate', `${variablePath}.name`, `Two variables are called ${variable.name}`)
      check.variables.set(variable.name, variable.type as VariableType)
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
  if (!isRecord(value)) return check.add('structure', 'local', 'Expected local styles by node id')
  const ids = Object.keys(value)
  if (ids.length > LIMITS.localStyles) return check.add('too-large', 'local', `At most ${LIMITS.localStyles} nodes with local styles`)
  for (const id of ids) {
    const path = `local.${id}`
    if (!check.name(id, path, NODE_ID, 'node id')) continue
    if (check.shape(value[id], path, ['rules'], ['rules'])) checkRules(check, (value[id] as Json).rules, `${path}.rules`)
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
    const at = join(path, property)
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
      else checkSingle(check, item, spec, `${path}.items.${index}`, false)
    })
    return
  }
  checkSingle(check, value, spec, path, globals)
}

const KINDS: readonly string[] = ['keyword', 'length', 'number', 'angle', 'time', 'color', 'var', 'fluid', 'font', 'shadow', 'image', 'gradient', 'tracks', 'placement', 'ratio', 'string']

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
      return checkVar(check, value, path, spec.vars)
    case 'fluid':
      if (!spec.fluid) return refuse()
      return checkFluid(check, value, path, spec.length?.min)
    case 'font':
      if (!spec.font) return refuse()
      return checkFont(check, value, path)
    case 'shadow':
      if (!spec.shadow) return refuse()
      return checkShadow(check, value, path)
    case 'image':
      if (!spec.image) return refuse()
      return checkImage(check, value, path)
    case 'gradient':
      if (!spec.gradient) return refuse()
      return checkGradient(check, value, path)
    case 'tracks':
      if (!spec.tracks) return refuse()
      return checkTracks(check, value, path)
    case 'placement':
      if (!spec.placement) return refuse()
      return checkPlacement(check, value, path)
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

function checkVar(check: Checker, value: Json, path: string, types: readonly VariableType[]): void {
  if (!check.shape(value, path, ['kind', 'name'], ['name'])) return
  if (!check.name(value.name, `${path}.name`, VARIABLE_NAME, 'variable name')) return
  const type = check.variables.get(value.name)
  if (!type) check.add('variable', `${path}.name`, `No variable called ${value.name}`)
  else if (!types.includes(type)) check.add('variable', `${path}.name`, `${value.name} is a ${type} variable; this takes ${types.join(' or ')}`)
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

function checkShadow(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'layers'], ['layers'])) return
  if (!Array.isArray(value.layers) || value.layers.length === 0 || value.layers.length > LIMITS.shadowLayers) {
    return check.add('value', `${path}.layers`, `1–${LIMITS.shadowLayers} shadows`)
  }
  value.layers.forEach((layer, index) => {
    const at = `${path}.layers.${index}`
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

function checkGradient(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'angle', 'stops'], ['angle', 'stops'])) return
  checkNumber(check, value.angle, `${path}.angle`, -360, 360)
  if (!Array.isArray(value.stops) || value.stops.length < 2 || value.stops.length > LIMITS.gradientStops) {
    return check.add('value', `${path}.stops`, `2–${LIMITS.gradientStops} colour stops`)
  }
  value.stops.forEach((stop, index) => {
    const at = `${path}.stops.${index}`
    if (!check.shape(stop, at, ['color', 'at'], ['color'])) return
    checkColorLike(check, stop.color, `${at}.color`)
    if (stop.at !== undefined) checkNumber(check, stop.at, `${at}.at`, 0, 100)
  })
}

const TRACK_KEYWORDS = ['auto', 'min-content', 'max-content'] as const
const TRACK_UNITS = [...ABSOLUTE_UNITS, '%', 'fr'] as const

function checkTracks(check: Checker, value: Json, path: string): void {
  if (!check.shape(value, path, ['kind', 'repeat', 'tracks'], ['tracks'])) return
  if (value.repeat !== undefined && value.repeat !== 'auto-fill' && value.repeat !== 'auto-fit' && !(Number.isInteger(value.repeat) && (value.repeat as number) >= 1 && (value.repeat as number) <= 24)) {
    check.add('value', `${path}.repeat`, 'Repeat 1–24 times, auto-fill or auto-fit')
  }
  if (!Array.isArray(value.tracks) || value.tracks.length === 0 || value.tracks.length > LIMITS.tracks) {
    return check.add('value', `${path}.tracks`, `1–${LIMITS.tracks} tracks`)
  }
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
    } else {
      sizeOf(track, at)
    }
  })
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
