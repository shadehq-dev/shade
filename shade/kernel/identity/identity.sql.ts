import { pgEnum } from 'drizzle-orm/pg-core'
import { Via } from '../actor.ts'
import { enumValues } from '../db/columns.ts'

/*
 * Who can act in SHADE, as the kernel knows it (decision 0003): the surfaces a call comes through. What an actor is
 * (`kernel/actor.ts`) and the ids of the two sides (`kernel/identity/ids.ts`) stay here. The team's two tables
 * (`team_members`, `team_roles`) moved to the team's own `*.sql.ts` (modules/team/team/server/identity.sql.ts) in
 * RS9b: only the team declares, reads, writes and joins them, and the kernel holds a foreign key to a team member
 * through the team's front door where it must (KERNEL_TEAM_DOOR_USES in scripts/architecture/map.ts).
 */

export const viaEnum = pgEnum('via', enumValues(Via))
