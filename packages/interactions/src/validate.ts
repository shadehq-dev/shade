import { findVariable, isName, jsonProblem, plainCopy, isReserved, NODE_ID, RESERVED_VARIABLE_PREFIXES, TREE_ID, VARIABLE_NAME, type StyleSheet } from '@shadestack/styles'
import { InteractionId, walkNodes, type ElementNode, type NodeTree, type TreeNode } from '@shadestack/tree'
import { FLASH_WINDOW_MS, flashing, flashSteps, MAX_FLASHES, type FlashPart, type FlashStep } from './flashes.ts'
import { INTERACTIONS_VERSION, milliseconds, type Interaction, type SiteInteractions } from './model.ts'
import {
  BLUR_UNITS, CLICKABLE_INPUTS, DIRECTIONS, EASING_NAMES, ENDLESS_TRIGGERS, MAX_SELF_STARTED_MS, RANGES, REDUCED_MOTION, ROTATE_UNITS, SELF_STARTED_TRIGGERS, TRANSLATE_UNITS,
  TRIGGERS, type TriggerName
} from './page-format.ts'

/** What kind of problem an issue is, for the editor to translate and group. Its `message` says it in English. */
export type InteractionIssueCode
  = | 'structure' // the shape is wrong: a missing field, a key that isn't allowed, a wrong type
    | 'too-large' // past a size limit, nested too deeply, or more issues than are listed
    | 'version' // another version of the interactions format
    | 'duplicate' // two interactions of a tree with one id, a target named twice
    | 'name' // an id that isn't allowed (pattern, or `constructor` and the like)
    | 'value' // a value of the wrong kind, an easing or direction that isn't listed, a keyframe that animates nothing
    | 'unit' // a unit the part doesn't take
    | 'range' // a number out of range, offsets out of order, a scroll range that ends before it starts
    | 'duration' // a timeline longer than its trigger allows, a repeat too fast, or more than three flashes a second
    | 'variable' // a colour that isn't one of the styles' colour variables
    | 'reference' // a tree, node or breakpoint that doesn't exist, or that couldn't be checked
    | 'trigger' // a node that can't take its trigger: not an element, or a click on what isn't interactive

/** One problem: where (a dotted path from the root) and what, in plain English. */
export interface InteractionIssue {
  code: InteractionIssueCode
  /** `trees.page-1.0.animation.keyframes.1.opacity`. */
  path: string
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

export type ValidateInteractionsResult
  = | { ok: true, interactions: SiteInteractions }
    | { ok: false, issues: InteractionIssue[] }

export interface ValidateInteractionsOptions {
  /**
   * The validated tree of each tree id (`validateTree`'s), to check that every trigger and target is an element of
   * it and that click triggers are interactive. Without it, every interaction is refused: deny by default.
   */
  trees?: ((treeId: string) => NodeTree | undefined) | undefined
  /**
   * The site's validated styles (`validateStyles`'), for breakpoint scopes and colour variables. Without them, every
   * scope and every colour is refused.
   */
  styles?: StyleSheet | undefined
}

/**
 * The most of each part interactions may have; `validateInteractions` refuses more. A tree at every limit fits in
 * `MAX_VALUES`; a whole site may not, so they are validated a tree at a time (`validateTreeInteractions`).
 */
export const LIMITS = {
  trees: 5000,
  perTree: 64,
  targets: 16,
  steps: 16,
  keyframes: 8,
  breakpoints: 8,
  labelLength: 64
} as const

/**
 * How long an interaction no visitor started (`SELF_STARTED_TRIGGERS`: `load`, `inView`, `action`, which an island
 * may run on load) may run: moving content that starts by itself stops within five seconds (WCAG 2.2.2). Hover,
 * click and scroll progress may run up to `RANGES.time`.
 */
export { MAX_SELF_STARTED_MS }
/**
 * The shortest a repeated step may take each time, whatever it animates. Flashing (WCAG 2.3.1) is counted apart, per
 * change of what a node shows (`flashes.ts`, `MAX_FLASHES`).
 */
export const MIN_REPEAT_MS = 350
export { FLASH_WINDOW_MS, MAX_FLASHES }

/**
 * The most values (objects, lists, strings, numbers) the input may hold, and how deep it may nest. One tree at every
 * limit of `LIMITS` (64 interactions of 16 steps of 8 keyframes setting every part) fits.
 */
export const MAX_VALUES = 320_000
export const MAX_JSON_DEPTH = 12
/** The most issues `validateInteractions` lists; past it, one `too-large` issue says how many more there were. */
export const MAX_ISSUES = 200
const MAX_PATH_SHOWN = 200
const MAX_KEY_SHOWN = 40
const shownKey = (key: string) => key.length > MAX_KEY_SHOWN ? `${key.slice(0, MAX_KEY_SHOWN)}…` : key

/** Why `input` can't be read as interactions, or null (the shared guard over untrusted JSON, `jsonProblem`). */
export function inputProblem(input: unknown): string | null {
  return jsonProblem(input, {
    maxValues: MAX_VALUES,
    maxDepth: MAX_JSON_DEPTH,
    tooLarge: `The interactions are too large (more than ${MAX_VALUES} values)`,
    tooDeep: `The interactions are nested too deeply (more than ${MAX_JSON_DEPTH} levels)`,
    protoKey: 'Interactions cannot hold the key __proto__'
  })
}

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const join = (path: string, key: string | number) => path ? `${path}.${key}` : String(key)
const hasControl = (text: string) => [...text].some((character) => {
  const code = character.codePointAt(0)!
  return code < 0x20 || (code >= 0x7F && code <= 0x9F)
})

/** Whether an element takes clicks from the keyboard as well: a button, a summary, a link with an address, a button-like input. */
export function clickableElement(node: ElementNode): boolean {
  const attributes = node.attributes ?? {}
  switch (node.tag) {
    case 'button':
    case 'summary':
      return true
    case 'a':
      return Object.hasOwn(attributes, 'href')
    case 'input': {
      const type = Object.hasOwn(attributes, 'type') ? attributes.type : undefined
      return type?.kind === 'literal' && typeof type.value === 'string' && CLICKABLE_INPUTS.has(type.value)
    }
    default:
      return false
  }
}

/** Every node of a tree by id. */
export function nodesById(tree: NodeTree): Map<string, TreeNode> {
  const nodes = new Map<string, TreeNode>()
  walkNodes(tree, (node) => {
    nodes.set(node.id, node)
  })
  return nodes
}

/** Elements whose content may not show: a pause control inside one doesn't count. */
const MAY_HIDE = new Set(['details', 'dialog', 'noscript', 'template'])

/**
 * Whether a tree has a pause control (`shade:pause-motion`) wherever it renders: at the top or inside plain elements,
 * never in an If, an Each, an island, a component's slot or an element that may hide its content. The tree's own:
 * interactions are checked a tree at a time, and a header, footer or component it shows with changes on its own.
 */
export function hasPauseControl(tree: NodeTree): boolean {
  const stack: TreeNode[] = [...tree.nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'component' && node.component === 'shade:pause-motion') return true
    if (node.type === 'element' && !MAY_HIDE.has(node.tag) && !Object.hasOwn(node.attributes ?? {}, 'hidden')) stack.push(...(node.children ?? []))
  }
  return false
}

/** Each node's parent's id (null at the top), by node id. */
function parentsById(tree: NodeTree): Map<string, string | null> {
  const parents = new Map<string, string | null>()
  walkNodes(tree, (node, { parentId }) => {
    parents.set(node.id, parentId)
  })
  return parents
}

/** A node's ancestors, nearest first. */
function* ancestorsIn(parents: ReadonlyMap<string, string | null>, node: string): Generator<string> {
  const seen = new Set<string>([node])
  for (let parent = parents.get(node) ?? null; parent !== null && !seen.has(parent); parent = parents.get(parent) ?? null) {
    seen.add(parent)
    yield parent
  }
}

const FLASH_PART_NAMES: Record<FlashPart, string> = {
  opacity: 'opacity',
  color: 'colour',
  backgroundColor: 'background colour',
  scale: 'scale',
  blur: 'blur',
  translate: 'position'
}

class Checker {
  readonly issues: InteractionIssue[] = []
  dropped = 0

  add(code: InteractionIssueCode, path: string, message: string): void {
    if (this.issues.length >= MAX_ISSUES) {
      this.dropped++
      return
    }
    this.issues.push({ code, path: path.length > MAX_PATH_SHOWN ? `${path.slice(0, MAX_PATH_SHOWN)}…` : path, message })
  }

  result(): InteractionIssue[] {
    if (!this.dropped) return this.issues
    return [...this.issues, { code: 'too-large', path: '', message: `${this.dropped} more issues were left out; fix these first` }]
  }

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

  list(value: unknown, path: string, min: number, max: number, what: string): value is unknown[] {
    if (!Array.isArray(value)) {
      this.add('structure', path, 'Expected a list')
      return false
    }
    if (value.length > max) {
      this.add('too-large', path, `At most ${max} ${what}`)
      return false
    }
    if (value.length < min) {
      this.add('structure', path, `At least ${min} ${what}`)
      return false
    }
    return true
  }

  number(value: unknown, path: string, min: number, max: number, what: string, integer = false): value is number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.add('value', path, `Expected a number (${what})`)
      return false
    }
    if (value < min || value > max || (integer && !Number.isInteger(value))) {
      this.add('range', path, `${what[0]!.toUpperCase()}${what.slice(1)}: ${integer ? 'a whole number ' : ''}from ${min} to ${max}`)
      return false
    }
    return true
  }

  boolean(value: unknown, path: string): void {
    if (value !== undefined && typeof value !== 'boolean') this.add('value', path, 'Expected true or false')
  }

  oneOf<T extends string>(value: unknown, options: readonly T[], path: string, what: string): value is T {
    if (typeof value === 'string' && (options as readonly string[]).includes(value)) return true
    this.add('value', path, `Not a ${what}: one of ${options.join(', ')}`)
    return false
  }
}

/** What validating one interaction needs to know. */
interface Context {
  check: Checker
  options: ValidateInteractionsOptions
  /** The tree's nodes by id; null when the tree couldn't be found or checked (already reported). */
  nodes: Map<string, TreeNode> | null
  /** Each node's parent's id, by node id; empty without the tree. */
  parents: ReadonlyMap<string, string | null>
  /** Whether the tree has a pause control (`hasPauseControl`). */
  pauseControl: boolean
}

/**
 * Checks untrusted input (from the editor, the API or the AI) as a site's interactions. Collects every issue instead
 * of stopping at the first. This is the gate before interactions are stored, and `pageInteractions` takes only what
 * passed it.
 *
 * Checks, in order:
 * 1. **Size**: the raw input before anything reads it, and no `__proto__` keys.
 * 2. **A plain copy**: the input is read once into a JSON copy, which is what is checked and given back, so a getter
 *    or a Proxy can't show the checks one value and the page another. The copy is sized again.
 * 3. **Shape**: strict objects (an unknown key is refused, never carried along), the version, the counts in `LIMITS`.
 * 4. **Names**: tree ids as styles' (`TREE_ID`), interaction ids as the tree's `InteractionId`, unique in their tree,
 *    never `constructor` and the like.
 * 5. **References**: every tree exists (`options.trees`), every trigger and target is an element of it, a step's
 *    targets are the interaction's, a click trigger is interactive already (a button, a link with an address, a
 *    summary, a button-like input; never a `div`), every breakpoint is the styles' and every colour one of their
 *    colour variables (`options.styles`).
 * 6. **Values**: typed as styles' (lengths, angles, times, numbers) with the units and ranges each part takes, easings
 *    and directions from their lists, offsets in order, and a keyframe that animates something.
 * 7. **Time**: a timeline lasts at most `RANGES.time`, and `MAX_SELF_STARTED_MS` when no visitor starts it; a step
 *    repeats forever (`iterations: 'infinite'`) only on `ENDLESS_TRIGGERS`, and on a self-started one only in a tree
 *    with a pause control (`hasPauseControl`), its other steps within `RANGES.time`; a step
 *    that repeats takes at least `MIN_REPEAT_MS` each time; and nothing a node shows flashes more than `MAX_FLASHES`
 *    times in any second (`flashes.ts`: its opacity, colours and hiding movement counted together, with its animated
 *    ancestors', per change, through the easing, across the steps).
 *
 * Platform step 7 validates a tree's interactions when it saves that tree (`validateTreeInteractions`), so a site of
 * many trees never meets `MAX_VALUES` as one document.
 */
export function validateInteractions(untrusted: unknown, options: ValidateInteractionsOptions = {}): ValidateInteractionsResult {
  const notJson: ValidateInteractionsResult = { ok: false, issues: [{ code: 'structure', path: '', message: 'Interactions are plain JSON data', key: 'interactions.errors.notJson' }] }
  let tooLarge: string | null
  try {
    tooLarge = inputProblem(untrusted)
  } catch {
    return notJson
  }
  if (tooLarge) return { ok: false, issues: [{ code: tooLarge.includes('__proto__') ? 'structure' : 'too-large', path: '', message: tooLarge }] }
  const copy = plainCopy(untrusted)
  if (!copy.ok) return notJson
  const input = copy.value
  const copyTooLarge = inputProblem(input)
  if (copyTooLarge) return { ok: false, issues: [{ code: copyTooLarge.includes('__proto__') ? 'structure' : 'too-large', path: '', message: copyTooLarge }] }
  const check = new Checker()
  if (!check.shape(input, '', ['version', 'trees'], ['version', 'trees'])) return { ok: false, issues: check.result() }
  if (input.version !== INTERACTIONS_VERSION) return { ok: false, issues: [{ code: 'version', path: 'version', message: `Expected interactions version ${INTERACTIONS_VERSION}` }] }
  if (!isRecord(input.trees)) {
    check.add('structure', 'trees', 'Expected an object of interactions by tree id')
    return { ok: false, issues: check.result() }
  }
  const treeIds = Object.keys(input.trees)
  if (treeIds.length > LIMITS.trees) {
    check.add('too-large', 'trees', `At most ${LIMITS.trees} trees`)
    return { ok: false, issues: check.result() }
  }
  for (const treeId of treeIds) {
    const path = join('trees', shownKey(treeId))
    if (!isName(treeId, TREE_ID)) {
      check.add('name', path, `Not a valid tree id: ${JSON.stringify(shownKey(treeId))}`)
      continue
    }
    const interactions = input.trees[treeId]
    if (!check.list(interactions, path, 0, LIMITS.perTree, 'interactions per tree')) continue
    let nodes: Map<string, TreeNode> | null = null
    let parents: ReadonlyMap<string, string | null> = new Map()
    let pauseControl = false
    if (!options.trees) {
      check.add('reference', path, 'Interactions cannot be checked: no trees were given')
    } else {
      const tree = options.trees(treeId)
      if (!tree) check.add('reference', path, `There is no tree ${treeId}`)
      else {
        nodes = nodesById(tree)
        parents = parentsById(tree)
        pauseControl = hasPauseControl(tree)
      }
    }
    const ids = new Set<string>()
    const onLoad: FlashStep[] = []
    let loads = 0
    interactions.forEach((interaction, index) => {
      const steps = checkInteraction({ check, options, nodes, parents, pauseControl }, interaction, join(path, index), ids)
      if (steps?.on === 'load') {
        loads++
        onLoad.push(...steps.steps)
      }
    })
    // Everything a tree plays on load starts together, so a visitor sees their flashes together: counted as one.
    const found = loads > 1 ? flashing(onLoad, FLASH_WINDOW_MS, node => ancestorsIn(parents, node)) : null
    if (found) {
      check.add('duration', path, `What ${found.node} shows (its ${found.parts.map(part => FLASH_PART_NAMES[part]).join(', ')}, with its animated ancestors') changes back and forth more than ${MAX_FLASHES} times within a second across the interactions this tree plays on load, which start together: nothing flashes more than ${MAX_FLASHES} times a second (WCAG 2.3.1)`)
    }
  }
  // Kept: this is the parse; without issues every part was checked above, which the checker can't narrow as a whole.
  return check.issues.length ? { ok: false, issues: check.result() } : { ok: true, interactions: input as unknown as SiteInteractions }
}

/**
 * Validates one tree's interactions, as saving that tree does (platform step 7): `validateInteractions` of a document
 * holding that tree only. Gives back the checked copy of its interactions.
 */
export function validateTreeInteractions(treeId: string, untrusted: unknown, options: ValidateInteractionsOptions = {}):
  | { ok: true, interactions: Interaction[] }
  | { ok: false, issues: InteractionIssue[] } {
  if (!isName(treeId, TREE_ID)) return { ok: false, issues: [{ code: 'name', path: 'trees', message: 'Not a valid tree id', key: 'interactions.errors.treeId' }] }
  const result = validateInteractions({ version: INTERACTIONS_VERSION, trees: { [treeId]: untrusted } }, options)
  return result.ok ? { ok: true, interactions: result.interactions.trees[treeId]! } : result
}

/** Checks one interaction; gives back its trigger and steps when it passed, for what the tree counts across them. */
function checkInteraction(context: Context, value: unknown, path: string, ids: Set<string>): { on: string, steps: FlashStep[] } | null {
  const { check } = context
  const before = check.issues.length + check.dropped
  if (!check.shape(value, path, ['id', 'label', 'trigger', 'targets', 'animation', 'scope', 'reducedMotion'], ['id', 'trigger', 'targets', 'animation'])) return null
  if (!InteractionId.safeParse(value.id).success) {
    check.add('name', join(path, 'id'), 'An interaction id: 1–64 letters, digits, - and _ (not a name such as constructor)')
  } else {
    const id = value.id as string
    if (ids.has(id)) check.add('duplicate', join(path, 'id'), `Two interactions of this tree are called ${id}`)
    ids.add(id)
  }
  if (value.label !== undefined && (typeof value.label !== 'string' || !value.label.trim() || value.label.length > LIMITS.labelLength || hasControl(value.label))) {
    check.add('structure', join(path, 'label'), `A name of 1–${LIMITS.labelLength} characters`)
  }
  const on = checkTrigger(context, value.trigger, join(path, 'trigger'))
  const targets = checkTargets(context, value.targets, join(path, 'targets'), null)
  const times = checkAnimation(context, value.animation, join(path, 'animation'), targets)
  const total = times && times.total
  if (times && on && total === Infinity) {
    const at = join(path, 'animation')
    if (!ENDLESS_TRIGGERS.includes(on as TriggerName)) {
      check.add('duration', at, 'Only what plays on hover or focus, on load, in view or on an action repeats forever; a click or the scroll plays a set number of times')
    } else if (times.finite > RANGES.time) {
      check.add('duration', at, `A timeline runs at most ${RANGES.time / 1000} seconds besides what repeats forever; this one runs ${times.finite} ms`)
    } else if (SELF_STARTED_TRIGGERS.includes(on as TriggerName) && !context.pauseControl) {
      check.add('duration', at, 'What starts by itself repeats forever only on a page visitors can pause (WCAG 2.2.2): add "Pause animations" to this page (Add element → Interactive), outside an If, a list or an interactive part')
    }
  } else if (total !== null && on) {
    const most = SELF_STARTED_TRIGGERS.includes(on as TriggerName) ? MAX_SELF_STARTED_MS : RANGES.time
    if (total > most) {
      check.add('duration', join(path, 'animation'), most === MAX_SELF_STARTED_MS
        ? `What starts by itself stops within ${MAX_SELF_STARTED_MS / 1000} seconds (WCAG 2.2.2); this one runs ${total} ms`
        : `A timeline runs at most ${RANGES.time / 1000} seconds; this one runs ${total} ms`)
    }
  }
  if (value.scope !== undefined) checkScope(context, value.scope, join(path, 'scope'))
  if (value.reducedMotion !== undefined) check.oneOf(value.reducedMotion, REDUCED_MOTION, join(path, 'reducedMotion'), 'reduced motion choice')
  // Flashing is worked out from the whole animation, so only once everything else about it holds.
  if (!on || check.issues.length + check.dropped !== before) return null
  // Kept: every part was checked above (no issue since `before`); the checker reads parts, so it can't narrow the whole.
  const steps = flashSteps(value as unknown as Interaction)
  const found = flashing(
    steps,
    on === 'scrollProgress' ? Number.POSITIVE_INFINITY : FLASH_WINDOW_MS,
    node => ancestorsIn(context.parents, node)
  )
  if (!found) return { on, steps }
  const what = `What ${found.node} shows (its ${found.parts.map(part => FLASH_PART_NAMES[part]).join(', ')}, with its animated ancestors')`
  check.add('duration', join(path, 'animation'), on === 'scrollProgress'
    ? `${what} changes back and forth more than ${MAX_FLASHES} times, and a visitor can scroll through it in an instant: nothing flashes more than ${MAX_FLASHES} times a second (WCAG 2.3.1)`
    : `${what} changes back and forth more than ${MAX_FLASHES} times within a second: nothing flashes more than ${MAX_FLASHES} times a second (WCAG 2.3.1)`)
  return null
}

/** The node `id` as a trigger or target: an element of the tree. */
function elementNode(context: Context, id: unknown, path: string, what: string): ElementNode | null {
  const { check, nodes } = context
  if (!isName(id, NODE_ID)) {
    check.add('name', path, `Not a valid node id${typeof id === 'string' ? `: ${JSON.stringify(shownKey(id))}` : ''}`)
    return null
  }
  if (!nodes) return null
  const node = nodes.get(id)
  if (!node) {
    check.add('reference', path, `The tree has no node ${id}`)
    return null
  }
  if (node.type !== 'element') {
    check.add('trigger', path, `${what} is an element; ${id} is a ${node.type} node, which has no element of its own (put it in one)`)
    return null
  }
  return node
}

function checkTrigger(context: Context, value: unknown, path: string): string | null {
  const { check } = context
  if (!isRecord(value) || !check.oneOf(value.on, TRIGGERS, join(path, 'on'), 'trigger')) {
    if (!isRecord(value)) check.add('structure', path, 'Expected an object')
    return null
  }
  const on = value.on as string
  switch (on) {
    case 'load':
    case 'action':
      check.shape(value, path, ['on'])
      break
    case 'hover':
      if (check.shape(value, path, ['on', 'node'], ['node'])) elementNode(context, value.node, join(path, 'node'), 'What a hover starts from')
      break
    case 'click':
      if (check.shape(value, path, ['on', 'node', 'toggle'], ['node'])) {
        const node = elementNode(context, value.node, join(path, 'node'), 'What a click starts from')
        if (node && !clickableElement(node)) {
          check.add('trigger', join(path, 'node'), `A click plays only on what a keyboard can click too: a button, a link with an address, a summary or a button-like input, not <${node.tag}> (it is never made clickable)`)
        }
        check.boolean(value.toggle, join(path, 'toggle'))
      }
      break
    case 'inView':
      if (check.shape(value, path, ['on', 'node', 'threshold', 'once'], ['node', 'threshold'])) {
        elementNode(context, value.node, join(path, 'node'), 'What comes into view')
        check.number(value.threshold, join(path, 'threshold'), 0, 1, 'the part in view')
        check.boolean(value.once, join(path, 'once'))
      }
      break
    case 'scrollProgress':
      if (check.shape(value, path, ['on', 'node', 'start', 'end'], ['start', 'end'])) {
        if (value.node !== undefined) elementNode(context, value.node, join(path, 'node'), 'What the scroll follows')
        const start = check.number(value.start, join(path, 'start'), 0, 1, 'the start')
        const end = check.number(value.end, join(path, 'end'), 0, 1, 'the end')
        if (start && end && (value.end as number) <= (value.start as number)) check.add('range', join(path, 'end'), 'The end comes after the start')
      }
      break
  }
  return on
}

/** Checks a list of target node ids; `within` (a step's) must be among the interaction's. Gives the ids. */
function checkTargets(context: Context, value: unknown, path: string, within: ReadonlySet<string> | null): Set<string> {
  const { check } = context
  const targets = new Set<string>()
  if (!check.list(value, path, 1, LIMITS.targets, 'targets')) return targets
  value.forEach((target, index) => {
    const at = join(path, index)
    if (typeof target === 'string' && targets.has(target)) {
      check.add('duplicate', at, `${target} is named twice`)
      return
    }
    if (within) {
      if (!isName(target, NODE_ID)) check.add('name', at, 'Not a valid node id')
      else if (!within.has(target)) check.add('reference', at, `A step animates the interaction's targets only; ${target} is not one`)
      else targets.add(target)
      return
    }
    if (elementNode(context, target, at, 'What an interaction animates') || (!context.nodes && isName(target, NODE_ID))) targets.add(target as string)
  })
  return targets
}

/**
 * Checks the animation; gives how long it runs in milliseconds (`Infinity` when a step repeats forever) and how long its
 * other steps run, or null when it couldn't be read.
 */
function checkAnimation(context: Context, value: unknown, path: string, targets: ReadonlySet<string>): { total: number, finite: number } | null {
  const { check } = context
  if (!isRecord(value) || !check.oneOf(value.kind, ['keyframes', 'timeline'], join(path, 'kind'), 'kind of animation')) {
    if (!isRecord(value)) check.add('structure', path, 'Expected an object')
    return null
  }
  if (value.kind === 'keyframes') {
    if (!check.shape(value, path, ['kind', 'keyframes', 'timing'], ['keyframes', 'timing'])) return null
    checkKeyframes(context, value.keyframes, join(path, 'keyframes'))
    const end = checkTiming(context, value.timing, join(path, 'timing'), 0)
    return end === null ? null : { total: end, finite: end === Infinity ? 0 : end }
  }
  if (!check.shape(value, path, ['kind', 'steps'], ['steps'])) return null
  if (!check.list(value.steps, join(path, 'steps'), 1, LIMITS.steps, 'steps')) return null
  let total: number | null = 0
  let finite = 0
  value.steps.forEach((step, index) => {
    const at = join(join(path, 'steps'), index)
    if (!check.shape(step, at, ['targets', 'at', 'keyframes', 'timing'], ['keyframes', 'timing'])) {
      total = null
      return
    }
    if (step.targets !== undefined) checkTargets(context, step.targets, join(at, 'targets'), targets)
    let start = 0
    if (step.at !== undefined) {
      const time = checkTime(context, step.at, join(at, 'at'), 'the start')
      if (time === null) total = null
      else start = time
    }
    checkKeyframes(context, step.keyframes, join(at, 'keyframes'))
    const end = checkTiming(context, step.timing, join(at, 'timing'), start)
    total = total === null || end === null ? null : Math.max(total, end)
    if (end !== null && end !== Infinity) finite = Math.max(finite, end)
  })
  return total === null ? null : { total, finite }
}

/** A time (styles' `TimeValue`) in milliseconds, 0 to `RANGES.time`, or null. */
function checkTime(context: Context, value: unknown, path: string, what: string): number | null {
  const { check } = context
  if (!check.shape(value, path, ['kind', 'value', 'unit'], ['kind', 'value', 'unit'])) return null
  if (value.kind !== 'time') {
    check.add('value', path, `Expected a time (${what})`)
    return null
  }
  if (!check.oneOf(value.unit, ['ms', 's'], join(path, 'unit'), 'time unit')) return null
  if (typeof value.value !== 'number' || !Number.isFinite(value.value)) {
    check.add('value', join(path, 'value'), `Expected a number (${what})`)
    return null
  }
  const ms = milliseconds({ kind: value.kind, value: value.value, unit: value.unit })
  if (ms < 0 || ms > RANGES.time) {
    check.add('range', join(path, 'value'), `${what[0]!.toUpperCase()}${what.slice(1)}: from 0 to ${RANGES.time} ms`)
    return null
  }
  return ms
}

/** Checks a timing that starts `start` ms into the timeline; gives when it ends (`Infinity`: never), or null. */
function checkTiming(context: Context, value: unknown, path: string, start: number): number | null {
  const { check } = context
  if (!check.shape(value, path, ['duration', 'delay', 'easing', 'iterations', 'direction'], ['duration'])) return null
  const duration = checkTime(context, value.duration, join(path, 'duration'), 'the duration')
  const delay = value.delay === undefined ? 0 : checkTime(context, value.delay, join(path, 'delay'), 'the delay')
  if (value.easing !== undefined) check.oneOf(value.easing, EASING_NAMES, join(path, 'easing'), 'listed easing')
  if (value.direction !== undefined) check.oneOf(value.direction, DIRECTIONS, join(path, 'direction'), 'direction')
  let iterations = 1
  if (value.iterations === 'infinite') {
    iterations = Infinity
  } else if (value.iterations !== undefined) {
    if (!check.number(value.iterations, join(path, 'iterations'), 1, RANGES.iterations, 'the repeats', true)) return null
    iterations = value.iterations
  }
  if (duration === null || delay === null) return null
  if (iterations > 1 && duration < MIN_REPEAT_MS) {
    check.add('duration', join(path, 'duration'), `A step that repeats takes at least ${MIN_REPEAT_MS} ms each time`)
  }
  return iterations === Infinity ? Infinity : start + delay + duration * iterations
}

const KEYFRAME_KEYS = ['offset', 'opacity', 'translateX', 'translateY', 'scale', 'rotate', 'blur', 'color', 'backgroundColor'] as const

function checkKeyframes(context: Context, value: unknown, path: string): void {
  const { check } = context
  if (!check.list(value, path, 1, LIMITS.keyframes, 'keyframes')) return
  let lastOffset = -1
  value.forEach((frame, index) => {
    const at = join(path, index)
    if (!check.shape(frame, at, KEYFRAME_KEYS)) return
    if (frame.offset !== undefined && check.number(frame.offset, join(at, 'offset'), 0, 1, 'the offset')) {
      if ((frame.offset as number) < lastOffset) check.add('range', join(at, 'offset'), 'Keyframes stand in order of their offsets')
      lastOffset = frame.offset as number
    }
    if (!KEYFRAME_KEYS.some(key => key !== 'offset' && frame[key] !== undefined)) check.add('value', at, 'A keyframe animates something: opacity, translate, scale, rotate, blur or a colour')
    if (frame.opacity !== undefined) checkNumberValue(check, frame.opacity, join(at, 'opacity'), 0, 1, 'the opacity')
    if (frame.scale !== undefined) checkNumberValue(check, frame.scale, join(at, 'scale'), 0, RANGES.scale, 'the scale')
    if (frame.translateX !== undefined) checkLength(check, frame.translateX, join(at, 'translateX'), TRANSLATE_UNITS, -RANGES.translate, RANGES.translate)
    if (frame.translateY !== undefined) checkLength(check, frame.translateY, join(at, 'translateY'), TRANSLATE_UNITS, -RANGES.translate, RANGES.translate)
    if (frame.blur !== undefined) checkLength(check, frame.blur, join(at, 'blur'), BLUR_UNITS, 0, RANGES.blur)
    if (frame.rotate !== undefined) checkAngle(check, frame.rotate, join(at, 'rotate'))
    if (frame.color !== undefined) checkColor(context, frame.color, join(at, 'color'))
    if (frame.backgroundColor !== undefined) checkColor(context, frame.backgroundColor, join(at, 'backgroundColor'))
  })
}

function checkNumberValue(check: Checker, value: unknown, path: string, min: number, max: number, what: string): void {
  if (!check.shape(value, path, ['kind', 'value'], ['kind', 'value'])) return
  if (value.kind !== 'number') check.add('value', path, `Expected a number (${what})`)
  else check.number(value.value, join(path, 'value'), min, max, what)
}

function checkLength(check: Checker, value: unknown, path: string, units: readonly string[], min: number, max: number): void {
  if (!check.shape(value, path, ['kind', 'value', 'unit'], ['kind', 'value', 'unit'])) return
  if (value.kind !== 'length') {
    check.add('value', path, 'Expected a length')
    return
  }
  if (typeof value.unit !== 'string' || !units.includes(value.unit)) check.add('unit', join(path, 'unit'), `A unit of ${units.join(', ')}`)
  check.number(value.value, join(path, 'value'), min, max, 'the length')
}

function checkAngle(check: Checker, value: unknown, path: string): void {
  if (!check.shape(value, path, ['kind', 'value', 'unit'], ['kind', 'value', 'unit'])) return
  if (value.kind !== 'angle') {
    check.add('value', path, 'Expected an angle')
    return
  }
  if (typeof value.unit !== 'string' || !(ROTATE_UNITS as readonly string[]).includes(value.unit)) {
    check.add('unit', join(path, 'unit'), `A unit of ${ROTATE_UNITS.join(', ')}`)
    return
  }
  const most = value.unit === 'deg' ? RANGES.rotateDeg : RANGES.rotateTurn
  check.number(value.value, join(path, 'value'), -most, most, 'the angle')
}

/** A colour: one of the styles' colour variables, never a hex or other CSS. */
function checkColor(context: Context, value: unknown, path: string): void {
  const { check, options } = context
  if (isRecord(value) && value.kind !== 'var') {
    check.add('variable', path, 'A colour is one of the site\'s colour variables (never a hex or other CSS), so it follows the modes')
    return
  }
  if (!check.shape(value, path, ['kind', 'name'], ['kind', 'name'])) return
  if (!isName(value.name, VARIABLE_NAME) || isReserved(value.name, RESERVED_VARIABLE_PREFIXES)) {
    check.add('name', join(path, 'name'), 'Not a valid variable name (shade- variables are SHADE\'s own)')
    return
  }
  if (!options.styles) {
    check.add('reference', join(path, 'name'), 'Colours cannot be checked: no styles were given')
    return
  }
  const found = findVariable(options.styles, value.name)
  if (!found) check.add('variable', join(path, 'name'), `There is no variable ${value.name}`)
  else if (found.variable.type !== 'color') check.add('variable', join(path, 'name'), `${value.name} is a ${found.variable.type} variable, not a colour`)
}

function checkScope(context: Context, value: unknown, path: string): void {
  const { check, options } = context
  if (!check.shape(value, path, ['base', 'breakpoints'], ['base', 'breakpoints'])) return
  check.boolean(value.base, join(path, 'base'))
  if (!check.list(value.breakpoints, join(path, 'breakpoints'), 0, LIMITS.breakpoints, 'breakpoints')) return
  if (value.base !== true && !value.breakpoints.length) check.add('reference', path, 'An interaction plays at one width at least: the base or a breakpoint')
  if (!options.styles) {
    check.add('reference', path, 'Breakpoints cannot be checked: no styles were given')
    return
  }
  const known = new Set(options.styles.breakpoints.map(breakpoint => breakpoint.id))
  const seen = new Set<string>()
  value.breakpoints.forEach((id, index) => {
    const at = join(join(path, 'breakpoints'), index)
    if (typeof id !== 'string' || !known.has(id)) check.add('reference', at, `The styles have no breakpoint ${typeof id === 'string' ? shownKey(id) : String(id)}`)
    else if (seen.has(id)) check.add('duplicate', at, `${id} is named twice`)
    else seen.add(id)
  })
}
