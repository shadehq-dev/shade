import { ExpressionError, isRecord, MEDIA_SCHEMES, SITE_ONLY, type Runtime } from '@shadecms/expressions'
import { attributeProblem, textIn, type AttributeSpec, type ImageLiteral } from '@shadecms/tree'

/*
 * Attribute values as they are written: every value checked against its attribute's spec (`@shadecms/tree`'s
 * `html.ts`) whether it was written in the tree or given by an expression, on the server and in the browser alike.
 * URLs go through the expressions' runtime `url` with the attribute's own schemes (decision 0061: escaping alone never
 * makes a URL safe), media library images are resolved by the caller and their address checked again.
 */

/** A media library image as the caller resolves it: its address, and what the renderer can write from it. */
export interface MediaFile {
  url: string
  width?: number
  height?: number
  alt?: string
  /** Other sizes of the same image (`srcset`), each with its address and width in pixels. */
  variants?: readonly { url: string, width: number }[]
}

/** Finds a media library image by id; undefined when it is gone. */
export type MediaResolver = (mediaId: string) => MediaFile | undefined

/** What `attributeValue` needs besides the value. */
export interface AttributeContext {
  runtime: Runtime
  locale: string
  defaultLocale?: string | undefined
  media?: MediaResolver | undefined
}

/** A checked attribute: the string to write, `true` for a present boolean, null to leave it out. */
export type AttributeOutput = string | true | null

/** Schemes a resolved media file's address may use: https, or an address on the site. */
const MEDIA_FILE_SCHEMES = MEDIA_SCHEMES

/** A media library image's address, checked; with the file for the renderer's extras (`srcset`, sizes). */
export function mediaUrl(image: ImageLiteral, context: AttributeContext): { url: string, file: MediaFile } {
  const file = context.media?.(image.mediaId)
  if (!file) throw new ExpressionError('data', 'The image is not in the media library (any more)')
  const url = context.runtime.url(file.url, MEDIA_FILE_SCHEMES)
  if (!url) throw new ExpressionError('empty', 'The image has no address')
  return { url, file }
}

/**
 * The value of an attribute of this spec, for a literal (`literal: true`, already the tree's shape: text per language,
 * `{ mediaId }`) or for what an expression gave. Throws `ExpressionError` for a value the attribute can't take; the
 * caller leaves the attribute out and reports it.
 */
export function attributeValue(spec: AttributeSpec, value: unknown, context: AttributeContext, literal: boolean): AttributeOutput {
  if (literal) {
    const problem = attributeProblem(spec, value)
    if (problem) throw new ExpressionError(spec.kind === 'url' || spec.kind === 'image' ? 'url' : 'type', `The attribute ${problem}`)
  }
  if (value === null || value === undefined) return null
  switch (spec.kind) {
    case 'text':
      if (literal) return textIn(value as Record<string, string>, context.locale, context.defaultLocale)
      if (typeof value !== 'string') throw new ExpressionError('type', 'The attribute takes text')
      return value
    case 'string':
      if (typeof value !== 'string' || value.length > (spec.max ?? 2000)) throw new ExpressionError('type', 'The attribute takes a string')
      return value
    case 'url':
      return context.runtime.url(value, spec.schemes)
    case 'image':
      if (typeof value === 'string') return context.runtime.url(value, SITE_ONLY)
      if (isRecord(value) && typeof value.mediaId === 'string') return mediaUrl({ mediaId: value.mediaId }, context).url
      throw new ExpressionError('type', 'The attribute takes an image from the media library or an address on the site')
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new ExpressionError('type', 'The attribute takes a number')
      if (!literal) {
        const problem = attributeProblem(spec, value)
        if (problem) throw new ExpressionError('range', `The attribute ${problem}`)
      }
      return String(value)
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw new ExpressionError('type', 'The attribute is on or off')
      return value ? true : null
    default:
      // Ids, names, enums, tokens and languages are literal only (the tree refuses a binding there).
      if (!literal || typeof value !== 'string') throw new ExpressionError('type', 'The attribute takes a literal value only')
      return value
  }
}
