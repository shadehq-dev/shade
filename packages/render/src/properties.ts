import { isRecord, LINK_SCHEMES, urlProblem, type PlainValue } from '@shadestack/expressions/evaluation'
import type { ComponentProperty } from '@shadestack/tree'
import { isRichText } from './richtext.ts'

/*
 * A component property's value as a binding gave it, held to the property's declared type (decision 0017). The save
 * gate types a binding where it can, but it maps a choice to text, a link to a link, a URL or text, and it can't see
 * what an entry, a plugin's data source or a tree stored past it actually holds. So the rendering core checks every
 * bound value it knows before a component (or one of SHADE's widgets) reads it: a choice is one of its choices, a
 * number finite, a toggle on or off, a text a string, a link a link, an image a media library image. A value that
 * isn't is reported and the property's empty value used, the same as for a literal that doesn't fit.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLLECTION = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const ANCHOR = /^[A-Za-z][\w-]{0,63}$/

/** A link value (`LinkLiteral`), cleaned to its known fields, or null when it isn't one. A text is a link to that URL. */
export function linkValue(value: unknown): PlainValue | null {
  if (typeof value === 'string') return urlProblem(value, LINK_SCHEMES) ? null : { kind: 'url', url: value }
  if (!isRecord(value)) return null
  const newTab: Record<string, PlainValue> = value.newTab === true ? { newTab: true } : {}
  if (value.kind === 'url') return typeof value.url === 'string' && !urlProblem(value.url, LINK_SCHEMES) ? { kind: 'url', url: value.url, ...newTab } : null
  if (value.kind === 'entry') {
    if (typeof value.collection !== 'string' || value.collection.length > 64 || !COLLECTION.test(value.collection)) return null
    if (typeof value.id !== 'string' || !UUID.test(value.id)) return null
    if (value.anchor !== undefined && (typeof value.anchor !== 'string' || !ANCHOR.test(value.anchor))) return null
    return { kind: 'entry', collection: value.collection, id: value.id, ...(typeof value.anchor === 'string' ? { anchor: value.anchor } : {}), ...newTab }
  }
  return null
}

/**
 * The value a binding gave a property, as the property's type takes it (`ok`), or why it doesn't fit. Nothing (null)
 * fits every type: the property's empty value applies.
 */
export function boundProperty(property: ComponentProperty, value: unknown): { ok: true, value: unknown } | { ok: false, problem: string } {
  if (value === null || value === undefined) return { ok: true, value: null }
  const no = (problem: string) => ({ ok: false as const, problem })
  switch (property.type) {
    case 'text':
      return typeof value === 'string' ? { ok: true, value } : no('takes a text')
    case 'richtext':
      return isRichText(value) ? { ok: true, value } : no('takes rich text')
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? { ok: true, value } : no('takes a number')
    case 'toggle':
      return typeof value === 'boolean' ? { ok: true, value } : no('is on or off (true or false)')
    case 'choice':
      return typeof value === 'string' && (property.choices ?? []).includes(value) ? { ok: true, value } : no(`takes one of ${(property.choices ?? []).join(', ')}`)
    case 'link': {
      const link = linkValue(value)
      return link ? { ok: true, value: link } : no('takes a link')
    }
    case 'image':
      return isRecord(value) && typeof value.mediaId === 'string' && UUID.test(value.mediaId) ? { ok: true, value: { mediaId: value.mediaId } } : no('takes an image from the media library')
    case 'source':
    case 'class':
    case 'data':
      return no('takes a literal value only')
  }
}
