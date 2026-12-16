import * as z from 'zod'
import { BaseUpdatedAt, Id } from '../../../../kernel/common.ts'

/* Team groups (decision 0010 point 19): named sets of team members, made by admins on the Team screen. */

export const TeamGroupName = z.string().trim().min(1).max(80)

export interface TeamGroup {
  id: string
  name: string
  /** The ids of its team members. */
  members: string[]
  updatedAt: string
}

export const CreateTeamGroupInput = z.object({
  name: TeamGroupName,
  members: z.array(Id).max(1000).default([])
})
export type CreateTeamGroupInput = z.infer<typeof CreateTeamGroupInput>

export const UpdateTeamGroupInput = z.object({
  name: TeamGroupName.optional(),
  /** Every member it has after the change; left out, they stay. */
  members: z.array(Id).max(1000).optional(),
  /** The group's `updatedAt` as the form read it: CONFLICT when someone else saved it since (concurrency pass CP1). */
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateTeamGroupInput = z.infer<typeof UpdateTeamGroupInput>
