import { approveReview, countReviewQueue, getReviewQueue, listReviewRequests, sendBackReview, submitForReview, withdrawReview } from '@shadestack/core/services'
import { ApproveReviewInput, ReviewTargetQuery, SendBackReviewInput, SubmitReviewInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** Review workflows (routes/api.ts: /api/reviews; decision 0012). */
export const queue = async (c: Ctx) => c.json(await getReviewQueue(c.var.ctx))
export const count = async (c: Ctx) => c.json(await countReviewQueue(c.var.ctx))
export const forItem = async (c: Ctx) => c.json(await listReviewRequests(c.var.ctx, query(c, ReviewTargetQuery)))
export const submit = async (c: Ctx) => c.json(await submitForReview(c.var.ctx, await body(c, SubmitReviewInput)), 201)
export const approve = async (c: Ctx) => c.json(await approveReview(c.var.ctx, param(c, 'id'), await body(c, ApproveReviewInput)))
export const sendBack = async (c: Ctx) => c.json(await sendBackReview(c.var.ctx, param(c, 'id'), await body(c, SendBackReviewInput)))
export const withdraw = async (c: Ctx) => c.json(await withdrawReview(c.var.ctx, param(c, 'id')))
