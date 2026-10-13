import { deleteVisitor, getVisitorAccountSettings, listVisitors, resendVisitorConfirmation, signOutVisitor, updateVisitor, updateVisitorAccountSettings } from '@shadecms/shade/core'
import { UpdateVisitorInput, VisitorAccountSettings, VisitorListQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** /api/visitors: switching visitor accounts on, the visitors, deleting one (decision 0016). */
export const visitorRoutes = new Hono<AppEnv>()
  .get('/settings', async c => c.json(await getVisitorAccountSettings(c.var.ctx)))
  .put('/settings', async c => c.json(await updateVisitorAccountSettings(c.var.ctx, await body(c, VisitorAccountSettings))))
  .get('/', async c => c.json(await listVisitors(c.var.ctx, query(c, VisitorListQuery))))
  // Helping a visitor: a typo in the name, confirming by hand, the confirmation email again, signing out everywhere.
  .patch('/:id', async c => c.json(await updateVisitor(c.var.ctx, param(c, 'id'), await body(c, UpdateVisitorInput))))
  .post('/:id/resend-confirmation', async (c) => {
    const { runtime } = c.var
    // Better Auth signs the link; it leads back to the site's account page.
    await resendVisitorConfirmation(c.var.ctx, param(c, 'id'), async (email) => {
      await runtime.visitorAuth.api.sendVerificationEmail({ body: { email, callbackURL: `${runtime.config.siteOrigin}/account` } })
    })
    return c.body(null, 204)
  })
  .post('/:id/sign-out', async c => c.json(await signOutVisitor(c.var.ctx, param(c, 'id'))))
  .delete('/:id', async (c) => {
    await deleteVisitor(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })
