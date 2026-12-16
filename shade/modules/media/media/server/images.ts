import type { MediaVariant, VariantFormat } from '../shared/media.ts'
import sharp, { type Metadata, type Sharp, type SharpOptions } from 'sharp'
import { validation } from '../../../../kernel/errors.ts'
import { checkSvg, looksLikeXml } from './svg.ts'

/*
 * Image processing with `sharp` (libvips): fast, handles EXIF orientation, AVIF/WebP and metadata stripping.
 * Native module: not bundled (apps/api/scripts/build.mjs); the image installs it for its own platform (apps/api/Dockerfile).
 */

export interface ImageInfo {
  /** Detected from the bytes (magic numbers), never from the filename or the client's Content-Type. */
  mime: string
  width: number
  height: number
}

/**
 * Decoding limits for untrusted files: 20 MB of compressed data can still be a "decompression bomb", so refuse
 * anything above ~100 megapixels (a 12000 × 8000 photo fits).
 */
const LIMIT_INPUT_PIXELS = 100_000_000

/** The image library on untrusted bytes; never on an SVG (or other XML), which SHADE keeps as it is. */
function open(data: Uint8Array, options: SharpOptions = {}): Sharp {
  if (looksLikeXml(data)) throw new Error('SVG files are never resized, cropped or re-encoded')
  return sharp(data, { limitInputPixels: LIMIT_INPUT_PIXELS, failOn: 'error', ...options })
}

/** MIME type of a decoded format. AVIF and HEIC share the HEIF container; only AVIF (AV1) is accepted. */
function mimeOf(metadata: Metadata): string | null {
  switch (metadata.format) {
    case 'jpeg': return 'image/jpeg'
    case 'png': return 'image/png'
    case 'webp': return 'image/webp'
    case 'gif': return 'image/gif'
    case 'heif': return metadata.compression === 'av1' ? 'image/avif' : 'image/heic'
    case 'svg': return null
    default: return metadata.format ? `image/${metadata.format}` : null
  }
}

/** EXIF orientations 5–8 rotate by 90°: the displayed image is the stored one with width and height swapped. */
const swapsSides = (orientation: number | undefined) => orientation !== undefined && orientation >= 5 && orientation <= 8

/**
 * Reads format and dimensions from the file bytes. Returns `null` when the data is not a
 * decodable image. Apply EXIF orientation to width/height (a rotated portrait photo is portrait).
 */
export async function readImageInfo(data: Uint8Array): Promise<ImageInfo | null> {
  // SVG (and any other XML) is never handed to the image library: it would parse it (and its links) with librsvg.
  // SVGs are checked by `checkSvg` and kept as they are, never resized or re-encoded.
  if (looksLikeXml(data)) return null
  let metadata: Metadata
  try {
    metadata = await open(data).metadata()
  } catch {
    return null
  }
  const mime = mimeOf(metadata)
  // Animated images report the height of all frames stacked; one frame is `pageHeight`.
  const height = metadata.pageHeight ?? metadata.height
  if (!mime || !metadata.width || !height) return null
  return swapsSides(metadata.orientation)
    ? { mime, width: height, height: metadata.width }
    : { mime, width: metadata.width, height }
}

/** The largest width or height `svgToPng` draws. */
const MAX_DRAWN_SIDE = 4096

/**
 * Draws an SVG a module made as a PNG of the given size (the SDK's `svgToPng`; the website's generated social image).
 * The SVG passes the media library's upload check first (`checkSvg`: no links but to a `#fragment`, no script, no
 * DOCTYPE), so librsvg only ever reads a drawing that loads nothing. It is drawn at a density that makes its own size
 * the size asked, then fitted exactly. Text is drawn with the fonts the server has: draw text as paths for an image
 * that looks the same everywhere.
 */
export async function svgToPng(svg: string | Uint8Array, size: { width: number, height: number }): Promise<Uint8Array> {
  const { width, height } = size
  for (const side of [width, height]) {
    if (!Number.isInteger(side) || side < 1 || side > MAX_DRAWN_SIDE) throw validation(`A PNG is drawn from 1 to ${MAX_DRAWN_SIDE} pixels wide and high`)
  }
  const data = typeof svg === 'string' ? new TextEncoder().encode(svg) : svg
  const check = checkSvg(data)
  if (!check.ok) throw validation(`The SVG is refused (${check.reason}${check.name ? `: ${check.name}` : ''}, line ${check.line})`)
  // librsvg draws at 72 dpi by default: its own size in pixels.
  const density = Math.min(100_000, 72 * Math.max(width / check.width, height / check.height))
  const png = await sharp(data, { density, limitInputPixels: LIMIT_INPUT_PIXELS, failOn: 'error' })
    .resize(width, height, { fit: 'fill' })
    .png()
    .toBuffer()
  return new Uint8Array(png)
}

/**
 * Returns the image re-encoded in its original format with EXIF/XMP/IPTC metadata removed
 * (GPS location, camera serials) and orientation baked in. Keep ICC colour profiles.
 * GIFs: keep animation.
 */
export async function stripMetadata(data: Uint8Array, mime: string): Promise<Uint8Array> {
  // sharp writes no EXIF/XMP/IPTC unless asked to; `keepIccProfile` keeps colours right on wide-gamut photos.
  switch (mime) {
    case 'image/jpeg':
      return toBytes(open(data).rotate().keepIccProfile().jpeg({ quality: 90, mozjpeg: true }))
    case 'image/png':
      return toBytes(open(data).rotate().keepIccProfile().png({ compressionLevel: 9 }))
    case 'image/webp':
      return toBytes(open(data, { animated: true }).rotate().keepIccProfile().webp({ quality: 90 }))
    case 'image/avif':
      return toBytes(open(data).rotate().keepIccProfile().avif({ quality: 70 }))
    case 'image/gif':
      // GIFs carry no EXIF orientation; re-encoding drops comments and application extensions except looping.
      return toBytes(open(data, { animated: true }).gif())
    default:
      throw new Error(`stripMetadata: unsupported type ${mime}`)
  }
}

/** Whether an image has more than one frame (an animated GIF or WebP). */
export async function isAnimated(data: Uint8Array): Promise<boolean> {
  return ((await open(data).metadata()).pages ?? 1) > 1
}

/** The part `rect` (pixels) of an image, in its own format (metadata is stripped afterwards, like an upload). */
export async function cropImage(data: Uint8Array, mime: string, rect: { left: number, top: number, width: number, height: number }): Promise<Uint8Array> {
  const cut = await toBytes(open(data).extract(rect))
  return stripMetadata(cut, mime)
}

async function toBytes(image: Sharp): Promise<Uint8Array> {
  return new Uint8Array(await image.toBuffer())
}

export interface GeneratedVariant extends Omit<MediaVariant, 'storageKey' | 'size'> {
  data: Uint8Array
}

/** Encoder settings per output format: visually close to the original at a fraction of the size. */
const ENCODE: Record<VariantFormat, (image: Sharp) => Sharp> = {
  avif: image => image.avif({ quality: 55, effort: 4 }),
  webp: image => image.webp({ quality: 80 }),
  jpeg: image => image.jpeg({ quality: 82, mozjpeg: true }),
  png: image => image.png({ compressionLevel: 9 })
}

/**
 * Generates responsive renditions.
 * - One per width in `widths` that is **smaller than the original width** (never upscale), plus the
 *   original width itself so the largest rendition exists in modern formats.
 * - One file per width × format in `formats` (default `['avif', 'webp']`).
 * - Preserve aspect ratio; height = round(width × original.height / original.width).
 * - Animated GIFs: skip variants (serve the original).
 */
export async function createVariants(
  data: Uint8Array,
  info: ImageInfo,
  widths: readonly number[],
  formats: readonly VariantFormat[] = ['avif', 'webp']
): Promise<GeneratedVariant[]> {
  const metadata = await open(data).metadata()
  if ((metadata.pages ?? 1) > 1) return []

  const sizes = [...new Set([...widths.filter(width => width < info.width), info.width])].sort((a, b) => a - b)
  const variants: GeneratedVariant[] = []
  for (const width of sizes) {
    const height = Math.max(1, Math.round(width * info.height / info.width))
    for (const format of formats) {
      // `rotate()` applies any remaining EXIF orientation, so `info` (already oriented) matches the output.
      const image = ENCODE[format](open(data).rotate().resize({ width, height, fit: 'fill' }))
      variants.push({ width, height, format, data: await toBytes(image) })
    }
  }
  return variants
}
