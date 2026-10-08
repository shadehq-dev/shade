import type { AstroIntegration } from 'astro'
import { fileURLToPath } from 'node:url'

export interface StaticMediaOptions {
  /** Where the CMS serves media, e.g. `https://cms.example.com/uploads` (or the S3/CDN base URL). */
  mediaBaseUrl: string
  /** Path inside the build output the files are copied to. Default `/media`. */
  publicPath?: string
}

/**
 * Makes the published site self-contained: after the build, every media file a page references is
 * downloaded into the static output and the HTML is rewritten to point at it. Visitors never request
 * the CMS — images are static files, cached and served like the pages (and by a CDN, if one is used).
 *
 * The /preview server does not go through this: drafts keep using CMS URLs (editors only).
 */
export function staticMedia(options: StaticMediaOptions): AstroIntegration {
  return {
    name: 'shade-static-media',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        await copyMediaIntoBuild({
          outDir: fileURLToPath(dir),
          mediaBaseUrl: options.mediaBaseUrl.replace(/\/+$/, ''),
          publicPath: options.publicPath ?? '/media',
          log: message => logger.info(message)
        })
      }
    }
  }
}

/**
 * Copies referenced media into the build and rewrites references.
 * TODO(08-standalone-api):
 * - Walk every `.html` (and `sitemap.xml`, `.json`) file under `outDir`; collect every URL that starts with
 *   `mediaBaseUrl` (in `src`, `srcset`, `href`, `content`, inline `style` url(...)).
 * - Download each unique file once (limited concurrency, e.g. 6; retry twice; fail the build on a 404 —
 *   a published page must not reference missing media) to `outDir + publicPath + <key>`, keeping the key
 *   path so names stay content-addressed and cacheable forever.
 * - Rewrite each occurrence to `publicPath + <key>` (relative to the site root, so a CDN or another domain works).
 * - Skip files that already exist with the same size (incremental builds in CI caches).
 * - Log the number of files and total bytes copied.
 */
export async function copyMediaIntoBuild(_options: {
  outDir: string
  mediaBaseUrl: string
  publicPath: string
  log: (message: string) => void
}): Promise<void> {
  // TODO(08-standalone-api)
  throw new Error('Not implemented')
}
