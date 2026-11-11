import type { ColorInput, Mode, StyleSheet } from '@shadestack/styles'
import type { JsonValue, NodeTree } from '@shadestack/tree'
import type { RuleId, Severity } from './rules.ts'

/*
 * What the checker takes and what it gives back (decision 0016).
 *
 * It takes a page as the website plugin will publish it: the page's tree, the layout parts around it, the component
 * library its instances name, the site's styles and its languages. It gives back `{ errors, warnings }`; errors block
 * publishing. Every issue points at the node it concerns, in the tree that holds that node, and, when that tree is a
 * component's, at the component instances the page reaches it through.
 */

/** A tree to check, with the id of the record it belongs to (a page, a layout part), which local styles are keyed by. */
export interface TreePart {
  id: string
  tree: NodeTree
}

/**
 * One component of the library, by the name instances use (`card`, `appointments.booking`). Exactly one of:
 * - `tree`: the component's own tree (a library component, editor plan C5);
 * - `code: true`: a code component, registered in a frontend's repository (the frontend's registry says so) and
 *   reviewed there. The checker can't see inside it: it lets it through as content it can't read (it counts as text
 *   where a name is needed) with a `code-component-unchecked` warning.
 * An entry with neither is refused (`component-missing`): a record that lost its tree never passes as a code component.
 * - `treeId`: the id its local styles are keyed by (decision 0015): the component's record. Default: its name;
 * - `defaults`: the values of properties an instance doesn't set, so a text bound to `props.label` is known. A
 *   property neither set nor defaulted renders nothing, and is checked as empty.
 */
export interface ComponentEntry {
  tree?: NodeTree | undefined
  code?: boolean | undefined
  treeId?: string | undefined
  defaults?: Readonly<Record<string, JsonValue>> | undefined
  /**
   * Its variants (editor plan C5), as the renderer takes them: each one's classes for the component's top elements and
   * the property defaults it changes. An instance names one, or gets `defaultVariant`.
   */
  variants?: Readonly<Record<string, ComponentVariant>> | undefined
  defaultVariant?: string | undefined
}

/** What a variant changes: classes on the component's top elements, and property defaults. */
export interface ComponentVariant {
  classes?: readonly string[] | undefined
  props?: Readonly<Record<string, JsonValue>> | undefined
}

/** The component library: a record by name (read by own key only), or a lookup. */
export type ComponentLibrary = Readonly<Record<string, ComponentEntry>> | ((name: string) => ComponentEntry | undefined)

export interface CheckLimits {
  /** The most nodes the rendered page may have, components expanded and every branch counted. Default 50,000. */
  maxRenderedNodes?: number
  /** The most component instances nested in one another. Default 16. */
  maxComponentDepth?: number
  /** The most errors and the most warnings listed (one more says how many were left out). Default 200. */
  maxIssues?: number
}

export const DEFAULT_LIMITS: Required<CheckLimits> = { maxRenderedNodes: 50_000, maxComponentDepth: 16, maxIssues: 200 }

/** The deepest the rendered page may go, components expanded. Past it the page is refused (`too-large`). */
export const MAX_RENDERED_DEPTH = 512

export interface CheckInput {
  /** The page (or template) being published. */
  page: TreePart
  /**
   * The layout around it (decision 0013: the header and footer are component instances in the layout): its parts
   * before and after the page, and whether the layout wraps the page in `<main>`. Without it, only the page is
   * checked, and a missing `<main>` may be the layout's.
   */
  layout?: {
    before?: readonly TreePart[] | undefined
    after?: readonly TreePart[] | undefined
    main?: boolean | undefined
  } | undefined
  /** The components instances name. Without it, every instance is refused (`component-missing`). */
  components?: ComponentLibrary | undefined
  /** The site's styles (`@shadestack/styles`). Without them, contrast and focus styles aren't checked. */
  styles?: StyleSheet | undefined
  /**
   * Ids the frontend's own layout already uses around the page, such as its skip link's target (`content`): an element
   * of the page with one of them is a `duplicate-id` error, instead of a link that silently leads elsewhere.
   */
  reservedIds?: readonly string[] | undefined
  /** The site's languages (decision 0005): every text is checked in each, as each language's page shows it. */
  languages?: { default: string, others?: readonly string[] | undefined } | undefined
  /**
   * The page's own colours, what text and background are where no style sets them: a hex colour (`#111111`) or a
   * colour value of the styles (`{ kind: 'var', name: 'ink' }`); anything else is an `input` error, and one that doesn't
   * resolve in every mode a `contrast-unresolved` warning (decision 0016).
   * Default: the variables `color-text` and `color-background` when the styles have them (the theme's), else black
   * on white.
   */
  colors?: { text?: ColorInput | undefined, background?: ColorInput | undefined } | undefined
  limits?: CheckLimits | undefined
}

/** A component instance on the way to a node: the instance node, in the tree that holds it. */
export interface InstanceStep {
  treeId: string
  nodeId: string
  component: string
}

/** Where a node is: its tree, its id, the component that tree is, and the instances the page reaches it through. */
export interface NodeLocation {
  treeId: string
  nodeId: string
  /** The component whose tree holds the node; absent when the node is in the page or a layout part. */
  component?: string | undefined
  /** The instances from the page (or layout part) down to the node's component, outermost first; [] outside components. */
  instances: readonly InstanceStep[]
}

export interface AccessibilityIssue {
  rule: RuleId
  severity: Severity
  /** What is wrong and how to fix it, in plain English (editors and the AI read it). Plain text, never HTML. */
  message: string
  /** The tree that holds the node; absent for a problem of the whole input. */
  treeId?: string | undefined
  nodeId?: string | undefined
  component?: string | undefined
  instances: readonly InstanceStep[]
  /** The language whose page has the problem, when not every language's has it. */
  language?: string | undefined
  /** For styles: the mode, and the breakpoint, container query or state where it shows. */
  mode?: Mode | undefined
  breakpoint?: string | undefined
  container?: string | undefined
  state?: string | undefined
  /** For contrast: the ratio found and the ratio needed. */
  ratio?: number | undefined
  required?: number | undefined
  /** Other nodes the issue concerns (the first use of a duplicated id, the other h1). */
  related?: readonly NodeLocation[] | undefined
  /** How many times the same issue occurs on the rendered page (a component used three times: 3). */
  occurrences: number
}

/** What the checker gives back. Publishing is allowed when `errors` is empty. */
export interface AccessibilityReport {
  errors: AccessibilityIssue[]
  warnings: AccessibilityIssue[]
}

/** Whether a report lets the page be published: no errors. Warnings never block. */
export const canPublish = (report: AccessibilityReport): boolean => report.errors.length === 0
