import { evaluate, ExpressionError, isRecord, type PlainValue, type Runtime } from '@shadestack/expressions/evaluation'
import { attributeValue, type LinkResolver, type MediaResolver } from './attributes.ts'
import { limitError, RENDER_LIMITS, type RenderBudget } from './limits.ts'
import { HANDLER_ATTRIBUTE, type LiveValue, type ResolvedNode, type TemplateEvent, type TemplateNode } from './resolved.ts'
import { isRichText, richTextNodes } from './richtext.ts'

/*
 * Evaluating a template (resolved.ts): what a client island shows for its state, and what a deferred server island
 * shows for its visitor. The same interpreter and runtime as the server (`@shadestack/expressions`), so an island shows
 * in the browser what the server rendered for the same values. Every live attribute is checked against its spec
 * again (URLs through the runtime's `url`), event handler attributes are refused even if a template held one, and an
 * expression that fails shows nothing in its place and is reported, never a value of its own. Browser-safe: no
 * schema of the tree is loaded (the islands' runtime uses it).
 */

/** An event handler attribute (`onclick`): never written, whatever a template holds. */
const isEventAttribute = (name: string): boolean => /^on/i.test(name)

/** The names a template reads that are only known when it is evaluated: `state`, `event`, a live loop's item. */
export type LiveScope = Record<string, unknown>

/** An element's events and the scope its actions run in, by the index written in its `data-shade-on`. */
export interface Handler {
  events: TemplateEvent[]
  scope: LiveScope
}

/** What went wrong while evaluating, without the data's values (decision 0019). */
export interface TemplateIssue {
  code: string
  /** The part of the expression that failed (`args.0`). */
  path: string
  /** Where it stood: `text`, `attributes.href`, `if`, `each`. */
  place: string
}

export interface EvaluateOptions {
  runtime: Runtime
  locale: string
  defaultLocale?: string
  media?: MediaResolver
  links?: LinkResolver
  /** Collects the handlers of elements with events (client islands); without it, events are left out. */
  handlers?: Handler[]
  onIssue?: (issue: TemplateIssue) => void
  /**
   * The budget to spend, shared with others (a page's islands' first views spend what the page left); spent in place.
   * Default: a full render's (`RENDER_LIMITS`).
   */
  budget?: RenderBudget
}

/** `with` merged into the scope: the names known on the server win, and `props` merge field by field. */
function scopeFor(value: LiveValue, scope: LiveScope): Record<string, unknown> {
  if (!value.with) return scope
  const merged: Record<string, unknown> = { ...scope, ...value.with }
  if (isRecord(scope.props) && isRecord(value.with.props)) merged.props = { ...scope.props, ...value.with.props }
  return merged
}

/** The value of a live expression in `scope`. Throws `ExpressionError`. */
export function evaluateLive(value: LiveValue, scope: LiveScope, runtime: Runtime): unknown {
  return evaluate(value.live, scopeFor(value, scope), runtime)
}

/**
 * The resolved nodes of `template` for the values in `scope`. Iterative over the template's lists, bounded by the
 * render limits: a live loop gives at most `RENDER_LIMITS.items` items, and the whole at most `RENDER_LIMITS.nodes`
 * nodes and `RENDER_LIMITS.text` characters of texts and attribute values, or what is left of `options.budget` (past
 * them, `limitError` is thrown and the caller shows nothing).
 */
export function evaluateTemplate(template: readonly TemplateNode[], scope: LiveScope, options: EvaluateOptions): ResolvedNode[] {
  const context = { runtime: options.runtime, locale: options.locale, defaultLocale: options.defaultLocale, media: options.media, links: options.links }
  const budget: RenderBudget = options.budget ?? { nodes: RENDER_LIMITS.nodes, text: RENDER_LIMITS.text }
  const whose = options.budget ? 'The page with its islands\' first views gives' : 'A template gives'
  const spend = () => {
    if (--budget.nodes < 0) throw limitError(`${whose} more than ${RENDER_LIMITS.nodes} nodes`)
  }
  const spendText = (text: string) => {
    budget.text -= text.length
    if (budget.text < 0) throw limitError(`${whose} more than ${RENDER_LIMITS.text} characters of text`)
  }
  const fail = (error: unknown, place: string) => {
    if (!(error instanceof ExpressionError)) throw error
    options.onIssue?.({ code: error.code, path: error.path, place })
  }
  const live = (value: LiveValue, current: LiveScope, place: string): { ok: true, value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: evaluateLive(value, current, options.runtime) }
    } catch (error) {
      fail(error, place)
      return { ok: false }
    }
  }

  const walk = (nodes: readonly TemplateNode[], current: LiveScope, captures: ReadonlyMap<number, LiveScope>, key: string | undefined): ResolvedNode[] => {
    const out: ResolvedNode[] = []
    for (const node of nodes) {
      spend()
      switch (node.kind) {
        case 'text':
          spendText(node.text)
          out.push(node)
          break
        case 'icon':
          // The SVG the server wrote (resolve-widget.ts): as it is.
          spendText(node.svg)
          out.push(node)
          break
        case 'live-text': {
          const result = live(node.value, current, 'text')
          if (!result.ok) break
          if (result.value === null || result.value === undefined) break
          if (node.rich && isRichText(result.value)) {
            out.push(...richTextNodes(result.value, {
              ...node.rich,
              runtime: options.runtime,
              spend: (text) => {
                spend()
                if (text !== undefined) spendText(text)
              }
            }))
            break
          }
          if (typeof result.value !== 'string') {
            fail(new ExpressionError('type', 'A text is needed here'), 'text')
            break
          }
          spendText(result.value)
          out.push({ kind: 'text', text: result.value })
          break
        }
        case 'element': {
          const bound = new Map<string, string | true | null>()
          for (const attribute of node.live ?? []) {
            if (isEventAttribute(attribute.name)) continue
            const result = live(attribute.value, current, `attributes.${attribute.name}`)
            if (!result.ok) continue
            try {
              bound.set(attribute.name, attributeValue(attribute.spec, result.value, context, false))
            } catch (error) {
              fail(error, `attributes.${attribute.name}`)
            }
          }
          // The template's own attributes, a live one's value in its place; never an `on…` one, whatever a template holds.
          const attributes: Record<string, string | true> = {}
          for (const [name, value] of Object.entries(node.attributes)) if (!isEventAttribute(name) && !bound.has(name)) attributes[name] = value
          for (const [name, value] of bound) if (value !== null) attributes[name] = value
          for (const value of Object.values(attributes)) if (typeof value === 'string') spendText(value)
          if (node.events?.length && options.handlers) {
            attributes[HANDLER_ATTRIBUTE] = String(options.handlers.length)
            options.handlers.push({ events: node.events, scope: current })
          }
          out.push({
            kind: 'element',
            tag: node.tag,
            attributes,
            children: walk(node.children, current, captures, undefined),
            ...(key !== undefined ? { key } : node.key !== undefined ? { key: node.key } : {}),
            ...(bound.size ? { bound: [...bound.keys()] } : {})
          })
          break
        }
        case 'if': {
          const result = live(node.condition, current, 'if')
          if (!result.ok) break
          if (typeof result.value !== 'boolean') {
            fail(new ExpressionError(result.value === null ? 'empty' : 'type', 'An on/off value is needed here'), 'if')
            break
          }
          out.push(...walk(result.value ? node.then : node.else, current, captures, key))
          break
        }
        case 'each': {
          const result = live(node.source, current, 'each')
          if (!result.ok) break
          const items = result.value ?? []
          if (!Array.isArray(items)) {
            fail(new ExpressionError('type', 'A loop goes over a list here; data sources load on the server'), 'each')
            break
          }
          if (items.length > RENDER_LIMITS.items) {
            fail(new ExpressionError('range', `A loop goes over at most ${RENDER_LIMITS.items} items`), 'each')
            break
          }
          if (!items.length) {
            out.push(...walk(node.empty, current, captures, key))
            break
          }
          const seen = new Set<string>()
          items.forEach((item: unknown, index) => {
            const inner: LiveScope = { ...current, [node.item]: item as PlainValue, ...(node.index ? { [node.index]: index } : {}) }
            const keyed = live(node.key, inner, 'each.key')
            let itemKey = keyed.ok && (typeof keyed.value === 'string' || typeof keyed.value === 'number') ? String(keyed.value) : `#${index}`
            if (seen.has(itemKey)) {
              fail(new ExpressionError('data', 'Two items of a loop have the same key'), 'each.key')
              itemKey = `${itemKey}#${index}`
            }
            seen.add(itemKey)
            out.push(...walk(node.children, inner, captures, key === undefined ? itemKey : `${key}/${itemKey}`))
          })
          break
        }
        case 'scope': {
          const next = new Map(captures)
          if (node.capture !== undefined) next.set(node.capture, current)
          let inner: LiveScope = node.restore !== undefined ? next.get(node.restore) ?? {} : current
          if (node.props) {
            const props: Record<string, unknown> = {}
            for (const [name, value] of Object.entries(node.props)) {
              const result = live(value, current, `props.${name}`)
              props[name] = result.ok ? result.value : null
            }
            inner = { ...inner, props }
          }
          out.push(...walk(node.children, inner, next, key))
          break
        }
        default:
          // Islands don't nest: an island in a template is refused.
          fail(new ExpressionError('structure', 'An island cannot stand inside another'), 'island')
      }
    }
    return out
  }
  return walk(template, scope, new Map(), undefined)
}
