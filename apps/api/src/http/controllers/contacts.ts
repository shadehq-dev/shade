import { getContact, listContacts } from '@shadestack/core/services'
import { ContactListQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/** The People screen (routes/api.ts: /api/contacts; decision 0002 point 24): contacts, and one with its plugins' panels. */
export const index = async (c: Ctx) => c.json(await listContacts(c.var.ctx, query(c, ContactListQuery)))
export const show = async (c: Ctx) => c.json(await getContact(c.var.ctx, param(c, 'id')))
