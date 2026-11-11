import { resolveColor, sheetModes, TREE_ID, validateStyles, type ColorInput, type StyleSheet } from '@shadestack/styles'
import { LanguageCode, migrateTree, NodeTree, type JsonValue } from '@shadestack/tree'
import { checkContent } from './content.ts'
import type { RuleContext } from './context.ts'
import { checkHeadings } from './headings.ts'
import { checkLanguages } from './language.ts'
import { DEFAULT_LIMITS, type AccessibilityReport, type CheckInput, type TreePart } from './model.ts'
import { renderPage, type LoadedComponent } from './render.ts'
import { quote, Reporter } from './report.ts'
import { checkStructure } from './structure.ts'
import { checkStyles } from './styling.ts'
import { languagesOf } from './text.ts'

/*
 * The checker's one entry point (decision 0016). The editor runs it as an editor types (to show the issues on the
 * nodes) and the publish service runs it on every publish, on the server: only the publish service's run decides,
 * and it publishes only when `errors` is empty.
 *
 * It fails closed. Whatever it can't read (a tree that isn't a tree, styles that don't validate, a component that
 * isn't in the library or contains itself, a page past the limits) is an error (a colour it can't resolve is only a
 * warning, decision 0016: the page can be read, the contrast is checked by hand), so it blocks publishing instead of
 * passing unchecked. It reads plain copies of what it is given (a migrated, parsed tree; `validateStyles`' copy), so
 * a getter or a Proxy can't show it one page and the renderer another. An exception inside a rule becomes an
 * `internal` error rather than an empty report; the caller reports it to the error log (decision 0019).
 */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A limit from the options: a whole number from 1, else the default. */
const limitOf = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : fallback

/** A stored tree read for checking: migrated to the current version and parsed into a copy, or why it can't be. */
function readPartTree(tree: unknown): { tree: NodeTree } | { problem: string } {
  try {
    const migrated = migrateTree(tree)
    if (!migrated.ok) return { problem: migrated.issues[0]?.message ?? 'It is not a node tree' }
    const parsed = NodeTree.safeParse(migrated.tree)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return { problem: `It is not a node tree${issue ? ` (${issue.path.join('.') || 'its root'}: ${issue.message})` : ''}` }
    }
    return { tree: parsed.data }
  } catch {
    return { problem: 'It is not plain data' }
  }
}

/**
 * One of the page's own colours as the caller gives it: a hex colour, or a colour value of the styles (`{ kind:
 * 'color', hex }`, `{ kind: 'var', name }`), with whether it comes to a colour in every mode. Anything else is null, an
 * input error: the caller gave something that isn't a colour. One that is a colour the checker can't resolve (a hex
 * it can't read, a variable missing in a mode or of another type) is a `contrast-unresolved` warning (decision 0016):
 * the contrast of the text on it is checked by hand.
 */
function readColor(value: unknown, styles: Pick<StyleSheet, 'variables'>): { input: ColorInput, resolves: boolean } | null {
  let input: ColorInput
  if (typeof value === 'string') input = value
  else if (isRecord(value) && value.kind === 'color' && typeof value.hex === 'string') input = { kind: 'color', hex: value.hex }
  else if (isRecord(value) && value.kind === 'var' && typeof value.name === 'string') input = { kind: 'var', name: value.name }
  else return null
  return { input, resolves: sheetModes(styles).every(mode => resolveColor(styles, input, mode) !== null) }
}

/** Plain JSON, copied, or null when it isn't (a function, a getter that throws, a BigInt). */
function plainJson(value: unknown): JsonValue | null {
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue
  } catch {
    return null
  }
}

function run(input: CheckInput, reporter: Reporter): void {
  if (!isRecord(input) || !isRecord(input.page)) {
    reporter.add('input', null, 'There is no page to check')
    return
  }
  const limits = isRecord(input.limits) ? input.limits : {}

  // The parts, in the order they render.
  const layout = isRecord(input.layout) ? input.layout : undefined
  const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : []
  const parts: { id: string, tree: NodeTree, main?: boolean }[] = []
  let readable = true
  const readPart = (part: unknown, what: string, main = false) => {
    const record = isRecord(part) ? part as Partial<TreePart> : {}
    const id = typeof record.id === 'string' && TREE_ID.test(record.id) ? record.id : null
    if (!id) {
      reporter.add('input', null, `The ${what} has no id (letters, digits, - and _), which its local styles are keyed by`)
      readable = false
      return
    }
    const read = readPartTree(record.tree)
    if ('problem' in read) {
      reporter.add('input', { ref: { treeId: id, nodeId: '', instances: [] }, order: -1 }, `The ${what}'s tree can't be read: ${read.problem}`)
      readable = false
      return
    }
    parts.push({ id, tree: read.tree, ...(main ? { main } : {}) })
  }
  listOf(layout?.before).forEach(part => readPart(part, 'layout part'))
  readPart(input.page, 'page', layout?.main === true)
  listOf(layout?.after).forEach(part => readPart(part, 'layout part'))

  // The site's languages.
  let languages = input.languages
  if (languages !== undefined) {
    const valid = isRecord(languages) && LanguageCode.safeParse(languages.default).success
      && (languages.others === undefined || (Array.isArray(languages.others) && languages.others.every(code => LanguageCode.safeParse(code).success)))
    if (!valid) {
      reporter.add('input', null, 'The site\'s languages are not language codes such as nl, en or nl-BE')
      readable = false
      languages = undefined
    }
  }

  // The ids the frontend's layout uses: a list of ids, read as a copy.
  const reservedIds = new Set<string>()
  if (input.reservedIds !== undefined) {
    if (Array.isArray(input.reservedIds) && input.reservedIds.length <= 50 && input.reservedIds.every(id => typeof id === 'string' && /^[A-Za-z][\w-]{0,63}$/.test(id))) {
      for (const id of input.reservedIds as string[]) reservedIds.add(id)
    } else {
      reporter.add('input', null, 'The ids the layout uses are not a list of ids (letters, digits, - and _, at most 50)')
      readable = false
    }
  }

  // The styles, validated: the checker reads the copy validateStyles gives back.
  let styles: StyleSheet | undefined
  if (input.styles !== undefined) {
    const result = validateStyles(input.styles)
    if (result.ok) {
      styles = result.styles
    } else {
      reporter.add('input', null, `The site's styles don't validate, so contrast and focus can't be checked: ${result.issues.slice(0, 3).map(issue => `${issue.path || 'styles'}: ${issue.message}`).join('; ')}`)
      readable = false
    }
  }
  // The page's own colours, each a colour that resolves in every mode.
  let colors: { text?: ColorInput, background?: ColorInput } | undefined
  if (input.colors !== undefined) {
    const raw = isRecord(input.colors) ? plainJson(input.colors) : null
    colors = {}
    if (!isRecord(raw)) {
      reporter.add('input', null, 'The page\'s colours are not { text, background }')
      readable = false
    } else {
      for (const name of ['text', 'background'] as const) {
        if (raw[name] === undefined) continue
        const color = readColor(raw[name], styles ?? { variables: [] })
        if (color === null) {
          reporter.add('input', null, `The page's ${name} colour is not a hex colour or a colour variable of the styles`)
          readable = false
        } else {
          // One that doesn't resolve stays the page's colour: the contrast of the text on it is unresolved (a warning).
          if (!color.resolves) reporter.add('contrast-unresolved', null, `The page's ${name} colour doesn't come to a colour in every mode (a hex colour the checker can't read, or a variable missing in a mode or not a colour), so the contrast of the text on it can't be computed: check it by hand, or give a colour the styles resolve`)
          colors[name] = color.input
        }
      }
    }
  }

  if (!readable) return

  // The component library, read by own key, each tree read once.
  const library = input.components
  const components = new Map<string, LoadedComponent | undefined>()
  const component = (name: string) => {
    if (components.has(name)) return components.get(name)
    let found: unknown
    if (typeof library === 'function') found = library(name)
    else if (isRecord(library) && Object.hasOwn(library, name)) found = library[name]
    let entry: LoadedComponent | undefined
    if (isRecord(found)) {
      const treeId = found.treeId === undefined ? name.replaceAll('.', '-') : found.treeId
      const defaults = found.defaults === undefined ? {} : plainJson(found.defaults)
      if (typeof treeId !== 'string' || !TREE_ID.test(treeId) || !isRecord(defaults)) {
        reporter.add('component-missing', null, `The component ${quote(name)} in the library has no usable tree id or defaults, so the checker can't read it`)
        entry = { tree: null }
      } else if (found.code === true || found.tree === undefined || (found.code !== undefined && found.code !== false)) {
        // A code component only when the library says so (the frontend's registry), and then without a tree: an
        // entry that lost its tree, or a lookup that gives {}, is refused rather than let through unseen.
        if (found.code === true && found.tree === undefined) {
          entry = { treeId, defaults: defaults as Record<string, JsonValue> }
        } else {
          reporter.add('component-missing', null, found.code === true
            ? `The component ${quote(name)} in the library is marked as a code component and has a tree: give it one or the other`
            : `The component ${quote(name)} in the library has no tree and is not marked as a code component (code: true), so the checker can't see what it renders`)
          entry = { tree: null }
        }
      } else {
        const read = readPartTree(found.tree)
        if ('problem' in read) reporter.add('input', { ref: { treeId, nodeId: '', component: name, instances: [] }, order: -1 }, `The component ${quote(name)}'s tree can't be read: ${read.problem}`)
        entry = { treeId, defaults: defaults as Record<string, JsonValue>, tree: 'problem' in read ? null : read.tree, ...variantsOf(found) }
      }
    }
    components.set(name, entry)
    return entry
  }

  /**
   * A library entry's variants, read as plain data: each a record with classes (texts) and property defaults (JSON).
   * One that isn't is left out, so an instance of it is refused as a variant the component lacks.
   */
  function variantsOf(found: Record<string, unknown>): Pick<LoadedComponent, 'variants' | 'defaultVariant'> {
    const variants: Record<string, { classes?: string[], props?: Record<string, JsonValue> }> = {}
    if (isRecord(found.variants)) {
      for (const [variant, value] of Object.entries(found.variants)) {
        if (!isRecord(value)) continue
        const classes = value.classes === undefined ? [] : Array.isArray(value.classes) && value.classes.every(item => typeof item === 'string') ? value.classes as string[] : null
        const props = value.props === undefined ? {} : plainJson(value.props)
        if (classes && isRecord(props)) variants[variant] = { classes, props: props as Record<string, JsonValue> }
      }
    }
    return { variants, ...(typeof found.defaultVariant === 'string' ? { defaultVariant: found.defaultVariant } : {}) }
  }

  const page = renderPage({
    parts,
    component,
    maxRenderedNodes: limitOf(limits.maxRenderedNodes, DEFAULT_LIMITS.maxRenderedNodes),
    maxComponentDepth: limitOf(limits.maxComponentDepth, DEFAULT_LIMITS.maxComponentDepth)
  }, reporter)
  if (!page) return

  const context: RuleContext = { page, reporter, languages: languagesOf(languages) }
  checkHeadings(context)
  checkStructure(context, { layoutGiven: layout !== undefined, reservedIds })
  checkContent(context)
  checkLanguages(context)
  if (styles) checkStyles(context, styles, colors)
}

/**
 * Checks a page for accessibility (decision 0016): the page's tree with its layout, inside its components and through
 * every branch, against its styles in every mode and its languages. Errors block publishing; warnings don't
 * (`canPublish`). Never throws for what it is given: what it can't read is an error in the report.
 */
export function checkAccessibility(input: CheckInput): AccessibilityReport {
  const reporter = new Reporter()
  const maxIssues = limitOf(isRecord(input) && isRecord(input.limits) ? input.limits.maxIssues : undefined, DEFAULT_LIMITS.maxIssues)
  try {
    run(input, reporter)
  } catch (error) {
    reporter.add('internal', null, `The accessibility check stopped before the end, so the page can't be published until it runs: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`)
  }
  return reporter.report(maxIssues)
}
