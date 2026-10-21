import { blockView, fieldType, hasTranslatable, isTranslatable } from '../../../fields'
import type { FieldDescriptor } from '../../../fields'

type Data = Record<string, unknown>
interface Node { id: string, props: Data, children?: Node[] }

/**
 * The text of one language to send to the server (decision 0005), from the entry as the editor shows it in that
 * language (`data`: the server's translation laid over the default language).
 *
 * Translatable fields only: group members as objects, repeater items as `{ id, …members }`, a blocks field as
 * `{ [blockId]: props }` (the server keeps the translatable props), with a block's repeater items (those with an
 * `id`) as `{ id, …members }` too. Text that was `missing` when loaded (it shows
 * the default language) and was not changed is left out, so it keeps falling back instead of being saved as a
 * copy; a save replaces the language's text, so everything else is sent.
 */
export function toTranslation(fields: readonly FieldDescriptor[], data: Data, loaded: Data, missing: ReadonlySet<string>): Data {
  // Blocks fields in their block view (decision 0014): translations are by block id, `missing` holds block paths.
  const viewed = withBlockViews(fields, loaded)
  const unchangedFallback = (path: string, value: unknown) => missing.has(path) && same(value, at(viewed, path))
  return collect(fields, withBlockViews(fields, data), '', unchangedFallback)
}

/** `data` with every blocks field (in groups and repeater items too) as its block view. */
function withBlockViews(fields: readonly FieldDescriptor[], data: Data): Data {
  const out: Data = { ...data }
  for (const field of fields) {
    const value = data[field.name]
    const nested = fieldType(field).nested?.(field)
    if (field.kind === 'blocks') out[field.name] = blockView(value)
    else if (nested?.table === 'same' && value && typeof value === 'object') out[field.name] = withBlockViews(nested.fields, value as Data)
    else if (nested && Array.isArray(value)) out[field.name] = value.map(item => (item && typeof item === 'object' ? withBlockViews(nested.fields, item as Data) : item))
  }
  return out
}

function collect(fields: readonly FieldDescriptor[], data: Data, base: string, skip: (path: string, value: unknown) => boolean): Data {
  const out: Data = {}
  const path = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    const nested = fieldType(field).nested?.(field)
    if (nested) {
      if (!hasTranslatable(nested.fields)) continue
      if (nested.table === 'same') {
        const group = collect(nested.fields, (value as Data | null) ?? {}, path(field.name), skip)
        if (Object.keys(group).length) out[field.name] = group
      } else {
        const items = ((value as Data[] | null) ?? []).flatMap((item, index) => typeof item.id === 'string'
          ? [{ id: item.id, ...collect(nested.fields, item, `${path(field.name)}.${index}`, skip) }]
          : [])
        if (items.length) out[field.name] = items
      }
    } else if (field.kind === 'blocks' && isTranslatable(field)) {
      const byId: Record<string, Data> = {}
      const walk = (tree: Node[], at: string) => tree.forEach((node, index) => {
        const props: Data = {}
        for (const [name, prop] of Object.entries(node.props)) {
          const propPath = `${at}.${index}.props.${name}`
          if (isItemList(prop)) {
            // A repeater prop: each item's text, by item id, leaving out members that only show the fallback.
            props[name] = prop.map((item, position) => ({
              id: item.id,
              ...Object.fromEntries(Object.entries(item).filter(([member, text]) => member !== 'id' && !skip(`${propPath}.${position}.${member}`, text)))
            }))
          } else if (!skip(propPath, prop)) {
            props[name] = prop
          }
        }
        if (Object.keys(props).length) byId[node.id] = props
        if (node.children) walk(node.children, `${at}.${index}.children`)
      })
      walk((value as Node[] | null) ?? [], path(field.name))
      if (Object.keys(byId).length) out[field.name] = byId
    } else if (isTranslatable(field) && !skip(path(field.name), value)) {
      out[field.name] = value
    }
  }
  return out
}

/** A block's repeater prop whose items all have an id (`withItemIds`). */
function isItemList(value: unknown): value is (Data & { id: string })[] {
  return Array.isArray(value) && value.length > 0 && value.every(item => !!item && typeof item === 'object' && typeof (item as Data).id === 'string')
}

/** The value at a dotted path (`items.2.label`). */
function at(data: Data, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (node as Data | null | undefined)?.[key], data)
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
