import * as z from 'zod'
import { Via } from '../../users/shared/auth'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

export const AuditEntry = z.object({
  id: Id,
  actorId: Id.nullable(),
  /** Denormalised so entries stay readable after a user is deleted. */
  actorName: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  summary: z.string(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  via: Via,
  createdAt: Timestamp
})
export type AuditEntry = z.infer<typeof AuditEntry>

export const AuditQuery = ListQuery.extend({
  actorId: Id.optional(),
  action: z.string().max(100).optional(),
  targetType: z.string().optional(),
  targetId: z.string().optional(),
  via: Via.optional()
})
export type AuditQuery = z.infer<typeof AuditQuery>
