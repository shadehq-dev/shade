import { clearCachesNow, createPurgeTarget, deletePurgeTarget, listPurgeTargets, reportFrontendBuild, testPurgeTarget } from '@shadestack/core/services'
import { PurgeTargetInput, ReportFrontendBuildInput, type PurgeTargetList } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/*
 * Purging frontends' HTTP caches (routes/api.ts: /api/purge-targets, /api/frontends/:id/builds/report; decision 0017
 * point 11).
 */

/**
 * Headers a CDN adds to the requests it forwards: Cloudflare's `CF-Ray`, the standard `CDN-Loop` (Cloudflare, Fastly,
 * Akamai), CloudFront's `X-Amz-Cf-Id`, Fastly's `Fastly-Client-IP` and Bunny's `CDN-RequestId`.
 */
const CDN_HEADERS = ['cf-ray', 'cdn-loop', 'x-amz-cf-id', 'fastly-client-ip', 'cdn-requestid']

/** Whether a request came through a CDN, by its headers: the "no purge" warning's hint that one is in front. */
export const cameThroughCdn = (headers: Headers): boolean => CDN_HEADERS.some(name => headers.has(name))

export const index = async (c: Ctx) => c.json({ targets: await listPurgeTargets(c.var.ctx), cdnLikely: cameThroughCdn(c.req.raw.headers) } satisfies PurgeTargetList)
export const store = async (c: Ctx) => c.json(await createPurgeTarget(c.var.ctx, await body(c, PurgeTargetInput)), 201)
export const test = async (c: Ctx) => c.json(await testPurgeTarget(c.var.ctx, param(c, 'id')))
export const clear = async (c: Ctx) => c.json(await clearCachesNow(c.var.ctx))
export async function destroy(c: Ctx) {
  await deletePurgeTarget(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** A core frontend's builder reports a build, with a build token (decision 0017 point 11.2). */
export const report = async (c: Ctx) => c.json(await reportFrontendBuild(c.var.ctx, param(c, 'id'), await body(c, ReportFrontendBuildInput)))
