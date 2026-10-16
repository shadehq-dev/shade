import { listDeploys, reportBuild, requestDeploy } from '@shadecms/shade/core'
import { ListQuery, ReportBuildInput } from '@shadecms/shade/schema'
import type { Ctx } from '../env'
import { body, query } from '../input'

/** The deploy log and "Deploy now" (routes/api.ts: /api/deploys). */
export const index = async (c: Ctx) => c.json(await listDeploys(c.var.ctx, query(c, ListQuery)))

/** "Deploy now": fires the webhook immediately. */
export async function store(c: Ctx) {
  await requestDeploy(c.var.ctx)
  return c.json({ ok: true }, 202)
}

/** The builder (site runner) reports how a build went (routes/content.ts); "Site up to date" in the admin waits for this. */
export const report = async (c: Ctx) => c.json(await reportBuild(c.var.ctx, await body(c, ReportBuildInput)))
