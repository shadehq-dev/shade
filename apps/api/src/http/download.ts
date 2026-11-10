import type { Ctx } from './env.ts'

/**
 * The headers of a file to save (review API 18): `attachment` with its name as RFC 6266 asks, a plain fallback of
 * letters, digits and `._-` (a quote, a line break or a semicolon in a plugin's name can't break the header) and the
 * full name in `filename*`, and never cached, since a download may hold personal data.
 */
export function attachmentHeaders(filename: string): Record<string, string> {
  const plain = filename.replace(/[^A-Za-z0-9._-]/g, '_') || 'download'
  return {
    'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'cache-control': 'no-store'
  }
}

/** A JSON file to save (`attachmentHeaders`). */
export function downloadJson(c: Ctx, filename: string, data: unknown): Response {
  for (const [name, value] of Object.entries(attachmentHeaders(filename))) c.header(name, value)
  return c.json(data)
}
