/*
 * Video, audio and caption files recognised by their content, never by name or claimed type (decision 0005). Each is
 * kept as it was uploaded: SHADE never decodes, re-encodes or strips them, so the check is only the file's own
 * signature, and the file is served with its type and `nosniff` (`apps/api`'s /uploads).
 */

/** The ISO base media brands of a video file (MP4); audio-only (`M4A `) and QuickTime (`qt  `) are not among them. */
const MP4_VIDEO_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'mmp4'])

const ascii = (data: Uint8Array, start: number, end: number) => String.fromCharCode(...data.subarray(start, end))

/** An MP4 video: an `ftyp` box at offset 4 whose major brand is a video brand. */
export function isMp4Video(data: Uint8Array): boolean {
  return data.byteLength >= 12 && ascii(data, 4, 8) === 'ftyp' && MP4_VIDEO_BRANDS.has(ascii(data, 8, 12))
}

/**
 * A WebM video: the EBML header (`1A 45 DF A3`) whose DocType element (`42 82`, a one-byte size of 4) is `webm`. The
 * header is small, so the DocType is looked for in its first 64 bytes.
 */
export function isWebm(data: Uint8Array): boolean {
  if (data.byteLength < 16 || data[0] !== 0x1A || data[1] !== 0x45 || data[2] !== 0xDF || data[3] !== 0xA3) return false
  const head = data.subarray(4, Math.min(data.byteLength, 64))
  for (let i = 0; i + 7 <= head.byteLength; i++) {
    if (head[i] === 0x42 && head[i + 1] === 0x82 && head[i + 2] === 0x84 && ascii(head, i + 3, i + 7) === 'webm') return true
  }
  return false
}

/**
 * An MP3: an ID3 tag at the start, or an MPEG audio Layer III frame header (an 11-bit frame sync, a version that isn't
 * reserved, and a bitrate and sample rate that are valid).
 */
export function isMp3(data: Uint8Array): boolean {
  if (data.byteLength < 4) return false
  if (ascii(data, 0, 3) === 'ID3') return true
  const [sync, second, third] = [data[0]!, data[1]!, data[2]!]
  const version = (second >> 3) & 0b11
  const layer = (second >> 1) & 0b11
  const bitrate = third >> 4
  const sampleRate = (third >> 2) & 0b11
  return sync === 0xFF && (second & 0xE0) === 0xE0 && version !== 0b01 && layer === 0b01 && bitrate !== 0 && bitrate !== 0xF && sampleRate !== 0b11
}

/**
 * A WebVTT file (captions, subtitles, chapters): UTF-8 text that starts with `WEBVTT` (after an optional byte order
 * mark), followed by the end of the file, a space, a tab or a line break.
 */
export function isWebVtt(data: Uint8Array): boolean {
  const start = data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF ? 3 : 0
  if (data.byteLength < start + 6 || ascii(data, start, start + 6) !== 'WEBVTT') return false
  const next = data[start + 6]
  if (next !== undefined && next !== 0x20 && next !== 0x09 && next !== 0x0A && next !== 0x0D) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data)
    return true
  } catch {
    return false
  }
}

/** The type of a video, audio or caption file by its content, or null when it is none of them. */
export function sniffPlayable(data: Uint8Array): 'video/mp4' | 'video/webm' | 'audio/mpeg' | 'text/vtt' | null {
  if (isMp4Video(data)) return 'video/mp4'
  if (isWebm(data)) return 'video/webm'
  if (isWebVtt(data)) return 'text/vtt'
  if (isMp3(data)) return 'audio/mpeg'
  return null
}
