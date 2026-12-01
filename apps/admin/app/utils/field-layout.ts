/**
 * Field kinds that take a row to themselves in a form's columns (`form-grid`, decision 0012 point 12); the others
 * flow into columns. One list for the field forms of entries, settings and plugin pages.
 */
const ROW_KINDS: ReadonlySet<string> = new Set(['richtext', 'textarea', 'json', 'repeater', 'group'])

/** The class that puts a field of this kind on a row of its own, or nothing. */
export const fieldRowClass = (kind: string) => (ROW_KINDS.has(kind) ? 'form-grid-wide' : undefined)
