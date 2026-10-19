/*
 * Every rule the checker has, with its severity, in one place (decisions 0065 and 0072). **Errors block publishing;
 * warnings are shown and don't.** The line between them (0072):
 * - an **error** is a failure of WCAG 2.1 AA (decision 0019) the checker can see in the tree and the styles (an image
 *   without alt text, text that fails contrast, a link, button or field without a name, focusable content hidden from
 *   screen readers, a focus outline taken away with nothing else showing focus), or a page the checker can't read at
 *   all (it fails closed: a tree, component or styles it can't read is never let through);
 * - a **warning** is anything WCAG doesn't require, however questionable: a choice the client may make (more than one
 *   `h1`, a skipped heading level, unlabelled navigations, a hover style without a focus style of its own while the
 *   browser's focus ring stays), HTML's content rules (nesting, the order of first children), a colour the checker
 *   can't resolve, a heuristic (an alt text that looks like a file name), or content it can't see into (an embed, text
 *   over a background image).
 * Changing a rule's severity is changing its line here; the tests read this table.
 */

export type Severity = 'error' | 'warning'

export interface RuleSpec {
  severity: Severity
  /** What the rule asks, in plain English, for the editor's list of rules. */
  title: string
  /** The WCAG 2.2 success criteria it checks, when there are any. */
  wcag?: readonly string[]
}

const error = (title: string, ...wcag: string[]): RuleSpec => ({ severity: 'error', title, ...(wcag.length ? { wcag } : {}) })
const warning = (title: string, ...wcag: string[]): RuleSpec => ({ severity: 'warning', title, ...(wcag.length ? { wcag } : {}) })

export const RULES = {
  // The check itself: fail closed.
  'input': error('The page, its components and styles can be read'),
  'too-large': error('The page is small enough to check'),
  'component-missing': error('Every component the page uses exists'),
  'component-cycle': error('No component contains itself'),
  'component-variant': error('Every component variant the page uses can be checked'),
  'internal': error('The check ran to the end'),
  // Ends a list cut at `maxIssues`: an error among the errors (they still block), a warning among the warnings.
  'truncated': error('Not every issue is listed'),

  // Headings.
  'heading-order': warning('Heading levels go down one at a time (no h2 followed by an h4)'),
  'heading-one': warning('A page has one h1, counting its components and repeated content'),
  'heading-missing': warning('A page has an h1', '2.4.6'),
  'heading-empty': error('Headings have text', '1.3.1', '2.4.6'),

  // Images and media.
  'image-alt': error('Images have alt text, or are marked decorative with an empty alt', '1.1.1'),
  'image-alt-language': warning('An image is decorative in every language or in none', '1.1.1'),
  'image-alt-text': warning('Alt text describes the image, not its file', '1.1.1'),
  'media-captions': warning('Videos have captions', '1.2.2'),
  'embed-unchecked': warning('Raw HTML is checked by hand: the checker can\'t see into it'),
  'code-component-unchecked': warning('Code components are checked in their frontend\'s repository: the checker can\'t see into them'),

  // Names.
  'link-name': error('Links have an accessible name', '2.4.4', '4.1.2'),
  'link-empty': error('Links are not empty', '2.4.4', '4.1.2'),
  'button-name': error('Buttons have an accessible name', '4.1.2'),
  'button-empty': error('Buttons are not empty', '4.1.2'),
  'form-label': error('Form fields have a label', '1.3.1', '3.3.2', '4.1.2'),
  'aria-hidden-focus': error('Nothing hidden from screen readers can take focus', '4.1.2'),
  'control-keyboard': error('What answers a click is a button, or a link with an href, so a keyboard reaches it', '2.1.1', '4.1.2'),

  // Structure.
  'summary-first': warning('A details element\'s summary is its first child', '1.3.1'),
  'legend-first': warning('A fieldset\'s legend is its first child', '1.3.1'),
  'caption-first': warning('A table\'s caption is its first child', '1.3.1'),
  'details-summary': warning('A details element has a summary', '4.1.2'),
  'fieldset-legend': warning('A fieldset has a legend that names the group', '1.3.1'),
  'nesting': warning('Elements nest as HTML allows on the rendered page, components counted (no interactive element inside another, no heading in a heading)', '1.3.1', '4.1.2'),
  'duplicate-id': error('Ids are unique on the rendered page', '1.3.1', '4.1.2'),
  'id-reference': error('Labels and descriptions refer to ids that are on the page', '1.3.1', '4.1.2'),

  // Landmarks.
  'main-one': warning('A page has at most one main landmark'),
  'main-missing': warning('A page has a main landmark', '1.3.1', '2.4.1'),
  'nav-label': warning('When a page has more than one navigation, each has a label'),
  'nav-label-unique': warning('Navigations have different labels', '2.4.1'),

  // Styles.
  'contrast': error('Text contrasts with its background in every mode: 4.5:1, or 3:1 for large text', '1.4.3'),
  'contrast-unknown': warning('Text over a background image is checked by hand (its colour below the image is checked)', '1.4.3'),
  'contrast-unresolved': warning('Text colours and backgrounds can be computed in every mode (check the contrast by hand where they can\'t)', '1.4.3'),
  'focus-style': warning('An interactive element with a hover style has a focus style of its own (the browser\'s focus ring already shows focus)'),
  'focus-removed': error('An interactive element keeps a visible focus indicator', '2.4.7'),

  // Language.
  'lang-fallback': warning('Text shown in another language than the page\'s is marked with its language', '3.1.2'),
  'lang-mismatch': warning('A language mark matches the text it marks', '3.1.2')
} as const satisfies Record<string, RuleSpec>

export type RuleId = keyof typeof RULES

export const RULE_IDS = Object.keys(RULES) as RuleId[]

/** The severity of a rule (own keys only). */
export const severityOf = (rule: RuleId): Severity => RULES[rule].severity
