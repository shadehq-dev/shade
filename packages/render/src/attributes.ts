import { ExpressionError, isRecord, MEDIA_SCHEMES, SITE_ONLY, WEB_SCHEMES, type Runtime } from '@shadestack/expressions/evaluation'
import type { AttributeSpec, ImageLiteral } from '@shadestack/tree'
import { isBoundNameAllowed } from '@shadestack/tree/dom-names'

/*
 * Attribute values as they are written: every value checked against its attribute's spec (`@shadestack/tree`'s
 * `html.ts`) whether it was written in the tree or given by an expression, on the server and in the browser alike.
 * URLs go through the expressions' runtime `url` with the attribute's own schemes (decision 0014: escaping alone never
 * makes a URL safe); a link field's value or a media library image where a URL goes is resolved to its address first
 * and checked the same way. Media library images are resolved by the caller and their address checked again.
 *
 * Browser-safe: it imports only the expressions' evaluation entry and the tree's list of DOM names
 * (`@shadestack/tree/dom-names`), never the tree's schemas (the islands' runtime uses it). A literal's shape is checked by the caller first
 * (`attributeProblem`, in resolve.ts).
 */

/** A media library image as the caller resolves it: its address, and what the renderer can write from it. */
export interface MediaFile {
  url: string
  width?: number
  height?: number
  alt?: string
  /** The file's media type (`image/jpeg`), so its other formats can be offered beside it. */
  type?: string
  /**
   * Other sizes of the same image (`srcset`), each with its address and width in pixels, and its media type when it is
   * another format (`image/avif`, `image/webp`): those become a `<picture>`'s sources.
   */
  variants?: readonly { url: string, width: number, type?: string }[]
}

/** Finds a media library image by id; undefined when it is gone. */
export type MediaResolver = (mediaId: string) => MediaFile | undefined

/** Resolves an entry link (`{ kind: 'entry', collection, id }`) to its address, or undefined when it has none. */
export type LinkResolver = (link: { collection: string, id: string, anchor?: string | undefined }) => string | undefined

/** What `attributeValue` needs besides the value. */
export interface AttributeContext {
  runtime: Runtime
  locale: string
  defaultLocale?: string | undefined
  media?: MediaResolver | undefined
  links?: LinkResolver | undefined
}

/** A checked attribute: the string to write, `true` for a present boolean, null to leave it out. */
export type AttributeOutput = string | true | null

/**
 * Schemes a resolved media file's address may use, or an address on the site. The media library's addresses come from
 * SHADE's own configuration, never from a tree or a visitor: https on an instance, http on a developer's own machine
 * (`http://localhost:3000/uploads`), its other sizes' too. Addresses written in a tree keep their place's own schemes.
 */
export const MEDIA_FILE_SCHEMES = WEB_SCHEMES

/** Text per language in `locale`, else in `fallback` (the site's default), else '' (the tree's `textIn`). */
export function translatedText(text: Readonly<Record<string, string>>, locale: string, fallback?: string): string {
  const own = (code: string | undefined) => code !== undefined && Object.hasOwn(text, code) && typeof text[code] === 'string' ? text[code] : undefined
  return own(locale) ?? own(fallback) ?? ''
}

/** A media library image's address, checked; with the file for the renderer's extras (`srcset`, sizes). */
export function mediaUrl(image: ImageLiteral, context: AttributeContext): { url: string, file: MediaFile } {
  const file = context.media?.(image.mediaId)
  if (!file) throw new ExpressionError('data', 'The image is not in the media library (any more)')
  const url = context.runtime.url(file.url, MEDIA_FILE_SCHEMES)
  if (!url) throw new ExpressionError('empty', 'The image has no address')
  return { url, file }
}

/**
 * The address a link field's value (`{ kind: 'url', url }`, `{ kind: 'entry', collection, id }`) or a media library
 * image (`{ mediaId }`) stands for, unchecked; any other value as it is. An entry without an address (or no link
 * resolver, as in the browser) throws.
 */
export function addressOf(value: unknown, context: Pick<AttributeContext, 'runtime' | 'locale' | 'media' | 'links'>): unknown {
  if (!isRecord(value)) return value
  if (typeof value.mediaId === 'string') return mediaUrl({ mediaId: value.mediaId }, context).url
  if (value.kind === 'url' && typeof value.url === 'string') return value.url
  if (value.kind === 'entry' && typeof value.collection === 'string' && typeof value.id === 'string') {
    const address = context.links?.({ collection: value.collection, id: value.id, ...(typeof value.anchor === 'string' ? { anchor: value.anchor } : {}) })
    if (address === undefined) throw new ExpressionError('data', 'The linked entry has no address (any more)')
    return address
  }
  return value
}

/** Why a number doesn't fit the attribute's range, or null. */
function rangeProblem(spec: AttributeSpec & { kind: 'number' }, value: number): string | null {
  if (spec.integer && !Number.isInteger(value)) return 'takes a whole number'
  if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) return `takes a number from ${spec.min ?? '-∞'} to ${spec.max ?? '∞'}`
  return null
}

/**
 * The value of an attribute of this spec, for a literal (`literal: true`: the tree's shape, text per language or
 * `{ mediaId }`, already checked with `attributeProblem`) or for what an expression gave. Throws `ExpressionError` for
 * a value the attribute can't take; the caller leaves the attribute out and reports it.
 */
export function attributeValue(spec: AttributeSpec, value: unknown, context: AttributeContext, literal: boolean): AttributeOutput {
  if (value === null || value === undefined) return null
  switch (spec.kind) {
    case 'text':
      if (literal && isRecord(value)) return translatedText(value as Record<string, string>, context.locale, context.defaultLocale)
      if (typeof value !== 'string') throw new ExpressionError('type', 'The attribute takes text')
      return value
    case 'string':
      if (typeof value !== 'string' || value.length > (spec.max ?? 2000)) throw new ExpressionError('type', 'The attribute takes a string')
      return value
    case 'url':
      return context.runtime.url(addressOf(value, context), spec.schemes)
    case 'image':
      if (typeof value === 'string') return context.runtime.url(value, SITE_ONLY)
      if (isRecord(value) && typeof value.mediaId === 'string') return mediaUrl({ mediaId: value.mediaId }, context).url
      throw new ExpressionError('type', 'The attribute takes an image from the media library or an address on the site')
    case 'media':
      // A media library file's type is checked on the server (resolve-element.ts).
      return context.runtime.url(addressOf(value, context), MEDIA_SCHEMES)
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new ExpressionError('type', 'The attribute takes a number')
      const problem = rangeProblem(spec, value)
      if (problem) throw new ExpressionError('range', `The attribute ${problem}`)
      return String(value)
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw new ExpressionError('type', 'The attribute is on or off')
      return value ? true : null
    case 'language':
      // The tree's `LanguageCode` (its schemas stay out of the browser).
      if (typeof value !== 'string' || !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(value)) throw new ExpressionError('type', 'The attribute takes a language code')
      return value
    case 'name':
      // Literal only, unless the spec is `bindable` (a form control's, decision 0014 as amended by E3a): then a
      // binding's text must be key-shaped and never a DOM property's name, so it never shadows the form's own.
      if (typeof value !== 'string' || (!literal && (!spec.bindable || !isBoundNameAllowed(value)))) throw new ExpressionError('type', 'The attribute takes a name: lowercase letters, digits and dashes, not one of the page\'s or form\'s own')
      return value
    case 'enum':
      // Literal only, unless the spec is `bindable` (`aria-current`): then a binding's text must be one of its values.
      if (typeof value !== 'string' || (!literal && (!spec.bindable || !spec.values.includes(value)))) throw new ExpressionError('type', `The attribute takes one of ${spec.values.join(', ')}`)
      return value
    default:
      // Ids and tokens are literal only (the tree refuses a binding there).
      if (!literal || typeof value !== 'string') throw new ExpressionError('type', 'The attribute takes a literal value only')
      return value
  }
}
