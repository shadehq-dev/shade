import type { ServiceContext } from '../../../../kernel/context.ts'
import { recentEntries } from '../../../../features/entries/server/index.ts'
import { EDITED_LATELY_COUNT, type EditedEntry } from '../shared/dashboard.ts'
import { memberOf } from './member.ts'

/**
 * Core's card "Edited lately" (decision 0012 point 22.1): the entries changed last, everyone's, that the signed-in team
 * member may open, each with who changed it and when; none in the trash. Read only, so not audited. FORBIDDEN for
 * tokens, modules, services and the system: the dashboard is a person's.
 */
export async function editedLately(ctx: ServiceContext): Promise<EditedEntry[]> {
  memberOf(ctx)
  return recentEntries(ctx, EDITED_LATELY_COUNT)
}
