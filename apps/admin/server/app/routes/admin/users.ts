import { createApiToken, createUser, listApiTokens, listAudit, listAuditActions, listUsers, revokeApiToken, updateUser, resetTwoFactor, deleteUser, sendInvitation } from '@shadecms/shade/core'
import { AuditQuery, CreateApiTokenInput, CreateUserInput, UpdateUserInput, UserListQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** /api/users, /api/tokens, /api/audit. */
export const userRoutes = new Hono<AppEnv>()
  .get('/users', async c => c.json(await listUsers(c.var.ctx, query(c, UserListQuery))))
  .post('/users', async c => c.json(await createUser(c.var.ctx, await body(c, CreateUserInput)), 201))
  .patch('/users/:id', async c => c.json(await updateUser(c.var.ctx, param(c, 'id'), await body(c, UpdateUserInput))))
  .delete('/users/:id', async (c) => {
    await deleteUser(c.var.ctx, param(c, 'id'))
    return c.json({ ok: true })
  })
  .post('/users/:id/invite', async c => c.json(await sendInvitation(c.var.ctx, param(c, 'id'))))
  .post('/users/:id/reset-two-factor', async c => c.json(await resetTwoFactor(c.var.ctx, param(c, 'id'))))
  .get('/tokens', async c => c.json(await listApiTokens(c.var.ctx)))
  /** Responds with `{ token, raw }`. The raw token is shown once and never retrievable again. */
  .post('/tokens', async c => c.json(await createApiToken(c.var.ctx, await body(c, CreateApiTokenInput)), 201))
  .delete('/tokens/:id', async (c) => {
    await revokeApiToken(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })
  .get('/audit', async c => c.json(await listAudit(c.var.ctx, query(c, AuditQuery))))
  .get('/audit/actions', async c => c.json(await listAuditActions(c.var.ctx)))
