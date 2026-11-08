import type { FieldCheck } from '@shadestack/plugin-sdk/server'

/**
 * The fixture's check of its pages' content (decision 0005), `entry-probe:content`: any object, kept as it is, for the
 * tests that need a page's content to change (versions, history, links, media use); empty is a tree with no nodes,
 * as a website page's would be. What the content may hold is the website plugin's, not core's.
 */
export const contentCheck: FieldCheck = {
  check: value => (value && typeof value === 'object' && !Array.isArray(value)
    ? { value, issues: [] }
    : { value, issues: [{ path: '', message: 'Content is an object' }] }),
  empty: () => ({ version: 2, nodes: [] })
}
