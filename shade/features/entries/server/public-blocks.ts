import { isNodeTree, withoutUnavailableBlocks } from '../../../blocks'
import { blockView, fieldType } from '../../../fields'
import type { FieldDescriptor } from '../../../fields'

type Data = Record<string, unknown>

/**
 * Published entry data as the public API gives it: every blocks field, at the top, in groups and in repeater items, as
 * its block view (decision 0014: the site and the framework packages render blocks as before), without the blocks of
 * plugins that are off (decision 0007).
 *
 * Only fields the data holds are touched: a field `publicApi.fields` left out stays out, and a value that is no tree
 * (`null`) stays as it is.
 */
export function publicBlockViews(fields: readonly FieldDescriptor[], data: Data): Data {
  const out: Data = { ...data }
  for (const field of fields) {
    if (!Object.hasOwn(data, field.name)) continue
    const value = data[field.name]
    const nested = fieldType(field).nested?.(field)
    if (field.kind === 'blocks') {
      if (Array.isArray(value) || isNodeTree(value)) out[field.name] = withoutUnavailableBlocks(blockView(value))
    } else if (nested?.table === 'same' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[field.name] = publicBlockViews(nested.fields, value as Data)
    } else if (nested && Array.isArray(value)) {
      out[field.name] = value.map(item => (item && typeof item === 'object' && !Array.isArray(item) ? publicBlockViews(nested.fields, item as Data) : item))
    }
  }
  return out
}
