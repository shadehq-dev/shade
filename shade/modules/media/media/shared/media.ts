import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

/**
 * Accepted image types. An SVG is accepted only when it passes the strict check on upload (`checkSvg`,
 * server/svg.ts: refused, never rewritten), and is served with `SVG_CSP` and `nosniff` wherever SHADE serves it.
 */
export const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/svg+xml'] as const

/** The SVG type: drawn by the browser, never resized, cropped or re-encoded by SHADE (no variants). */
export const SVG_MIME = 'image/svg+xml'

/** The largest SVG file taken (5 MB): an SVG is text, read whole by the check. */
export const MAX_SVG_BYTES = 5 * 1024 * 1024

/**
 * The policy every stored SVG is served with (the API's `/uploads`, the static site's `_headers`, the site's Caddy):
 * styles and `data:` pictures inside it, nothing else: no script, no outside loads, and `sandbox`, so an SVG opened
 * on its own runs in an origin of its own. Shown in an `<img>` an SVG runs nothing anyway.
 */
export const SVG_CSP = 'default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; sandbox'

/**
 * Why an SVG upload was refused (`checkSvg`), each with its admin text `media.errors.svg.<reason>`:
 * - `tooLarge`: over `MAX_SVG_BYTES`; `encoding`: not UTF-8; `malformed`: not well-formed XML (or nested too deep);
 * - `doctype`: a DOCTYPE or ENTITY declaration; `instruction`: a processing instruction other than the XML declaration;
 * - `script`: a `script` element; `event`: an `on…` attribute; `foreignObject`; `embedded`: `iframe`, `embed`, `object`;
 * - `external`: a link, `url()`, `@import` or `<use>` outside the file; `scriptUrl`: a `javascript:` or `data:` address
 *   (other than a PNG, JPEG or WebP picture in an `image`); `animation`: an animation of a link, an event or an
 *   attribute off the list;
 * - `element`, `attribute`, `namespace`: not on the allow-list; `style`: CSS the check doesn't take (escapes, at-rules);
 * - `notSvg`: the root is not `svg`; `size`: no width and height or `viewBox` (or a side over 100 000 pixels).
 */
export const SVG_REFUSALS = [
  'tooLarge', 'encoding', 'malformed', 'doctype', 'instruction', 'script', 'event', 'foreignObject', 'embedded',
  'external', 'scriptUrl', 'animation', 'element', 'attribute', 'namespace', 'style', 'notSvg', 'size'
] as const
export type SvgRefusal = (typeof SVG_REFUSALS)[number]

/** Documents the media library keeps besides images (for file fields). */
export const ALLOWED_DOCUMENT_MIME = ['application/pdf'] as const

/** Web fonts for the theme (`.woff2`), kept as they are like documents. */
export const ALLOWED_FONT_MIME = ['font/woff2'] as const

/** Videos for the website's `video` (MP4, WebM), kept as they are uploaded: SHADE never re-encodes or strips them. */
export const ALLOWED_VIDEO_MIME = ['video/mp4', 'video/webm'] as const

/** Audio for the website's `audio` (MP3), kept as it is uploaded. */
export const ALLOWED_AUDIO_MIME = ['audio/mpeg'] as const

/**
 * Captions, subtitles and chapters for a video's or audio's `track` (WebVTT): text, kept as it is and served as
 * `text/vtt` with `nosniff`, so a browser never reads it as a page.
 */
export const ALLOWED_CAPTIONS_MIME = ['text/vtt'] as const

/** Everything an upload may be, recognised by its content (never by name or claimed type). */
export const ALLOWED_UPLOAD_MIME = [...ALLOWED_IMAGE_MIME, ...ALLOWED_DOCUMENT_MIME, ...ALLOWED_FONT_MIME, ...ALLOWED_VIDEO_MIME, ...ALLOWED_AUDIO_MIME, ...ALLOWED_CAPTIONS_MIME] as const

/**
 * A file input's `accept` for these types (`video/*`: every allowed video type): the types, and `.vtt` beside WebVTT,
 * which some systems don't know by its type. Only a hint for the file dialog: the server sniffs every file.
 */
export function uploadAccept(accept: readonly string[]): string {
  const types: string[] = ALLOWED_UPLOAD_MIME.filter(mime => mimeAccepted(mime, accept))
  return [...types, ...(types.includes('text/vtt') ? ['.vtt'] : [])].join(',')
}

/** Images have dimensions, alt text and a focal point (and variants, but SVGs); documents have none of those. */
export const isImageMime = (mime: string): boolean => mime.startsWith('image/')

/** Whether `mime` is one of `accept`: an exact type (`application/pdf`) or a family (`image/*`). */
export const mimeAccepted = (mime: string, accept: readonly string[]): boolean =>
  accept.some(entry => entry === mime || (entry.endsWith('/*') && mime.startsWith(entry.slice(0, -1))))

/** Maximum upload size in bytes (20 MB): images, documents, fonts and captions. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

/** Maximum upload size of a video or audio file (100 MB). */
export const MAX_PLAYABLE_UPLOAD_BYTES = 100 * 1024 * 1024

/** The largest file of this type an upload takes. */
export const maxUploadBytes = (mime: string): number => mime.startsWith('video/') || mime.startsWith('audio/') ? MAX_PLAYABLE_UPLOAD_BYTES : MAX_UPLOAD_BYTES

/** Responsive widths generated per image (never upscaled beyond the original). */
export const IMAGE_VARIANT_WIDTHS = [320, 640, 960, 1280, 1920, 2560] as const

export const VariantFormat = z.enum(['avif', 'webp', 'jpeg', 'png'])
export type VariantFormat = z.infer<typeof VariantFormat>

/** Point of interest for cropping, as fractions of width/height (0,0 = top left). */
export const FocalPoint = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1)
})
export type FocalPoint = z.infer<typeof FocalPoint>

/** One generated rendition, as stored in `media.variants`. */
export const MediaVariant = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  format: VariantFormat,
  storageKey: z.string(),
  size: z.number().int().nonnegative()
})
export type MediaVariant = z.infer<typeof MediaVariant>

/** A media item as returned by the admin API. URLs are absolute (from the storage driver). */
export const Media = z.object({
  id: Id,
  filename: z.string(),
  storageKey: z.string(),
  mime: z.string(),
  size: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  /** Empty string = missing. Pages that use the image cannot be published without it. */
  alt: z.string(),
  /** Alt text in the site's other languages, by language code (decision 0008). Missing: the default `alt` is used. */
  translations: z.record(z.string(), z.object({ alt: z.string() })),
  focal: FocalPoint.nullable(),
  url: z.url(),
  variants: z.array(MediaVariant.extend({ url: z.url() })),
  createdBy: Id.nullable(),
  createdAt: Timestamp
})
export type Media = z.infer<typeof Media>

export const MediaListQuery = ListQuery.extend({
  /** Exact mime type, or a family like `image/*`. */
  mime: z.string().regex(/^[a-z]+\/(\*|[\w.+-]+)$/).optional(),
  /** Only items whose alt text is empty. */
  missingAlt: z.stringbool().optional()
})
export type MediaListQuery = z.infer<typeof MediaListQuery>

/** A part of an image to keep, as fractions of its width and height (0–1). */
export const CropMediaInput = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1),
  height: z.number().gt(0).max(1)
})
export type CropMediaInput = z.infer<typeof CropMediaInput>

export const UpdateMediaInput = z.object({
  alt: z.string().trim().max(300).optional(),
  /**
   * Alt text in other languages: the languages given are replaced, an empty alt removes that language's text.
   * Codes must be among the site's other languages.
   */
  translations: z.record(z.string().max(10), z.object({ alt: z.string().trim().max(300) })).optional(),
  focal: FocalPoint.nullable().optional(),
  /** Display name only; the storage key never changes. */
  filename: z.string().trim().min(1).max(200).optional()
})
export type UpdateMediaInput = z.infer<typeof UpdateMediaInput>

/** Where a media item is referenced. Used for the usage list and the delete guard. */
export const MediaUsage = z.object({
  /** An entry of a collection, the site settings (default social image), or a module's own use (a theme's fonts). */
  kind: z.enum(['entry', 'settings', 'package']),
  /** Collection slug for entries (`team-members`), `null` for settings and modules. */
  collection: z.string().nullable(),
  /** Entry id (`1` for singletons), `settings`, or the module's name. */
  id: z.string(),
  /** Entry title, the singleton's name, "Site settings", or what of the module uses it. */
  title: z.string(),
  /** Which versions reference it. */
  in: z.array(z.enum(['latest', 'published'])),
  /** Where inside the content, e.g. `hero.image`, `seo.image`. */
  locations: z.array(z.string()),
  /** The entry is in the trash (decision 0008 point 14): only when deleting forever is refused. */
  trashed: z.literal(true).optional()
})
export type MediaUsage = z.infer<typeof MediaUsage>

/** Media as the public read API serves it: absolute URLs, alt text in the page's language. */
export const PublishedMedia = z.object({
  id: Id,
  /** Absolute URL of the original. */
  url: z.url(),
  mime: z.string(),
  /** Bytes (documents show it next to their link). */
  size: z.number().int().optional(),
  width: z.number().int(),
  height: z.number().int(),
  alt: z.string(),
  focal: FocalPoint.nullable(),
  variants: z.array(z.object({
    width: z.number().int(),
    height: z.number().int(),
    format: VariantFormat,
    url: z.url()
  }))
})
export type PublishedMedia = z.infer<typeof PublishedMedia>
