// The team part's front door for other parts' server code (decision 0003). Grows as parts move off its internals.
export { teamMembers } from '../../../kernel/identity/identity.sql.ts'
export { confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf, type ConfirmedBy, type ConfirmIdentityInput } from './confirm-identity.ts'
export type { TeamAuth } from './auth-loader.ts'
// The one way a copy of the instance's data leaves it (decision 0007 point 10): its producers register through the API.
export type { DataProducer } from './take-data.ts'
export { deleteProgramToken, deleteProgramTokensOf, issueProgramToken } from './program-tokens.ts'
export { apiTokens } from './team.sql.ts'
// Team groups (decision 0010 point 19): entries belong to groups, and limits read a member's.
export { teamGroups } from './groups.sql.ts'
export { existingGroupIds, groupIdsOf, memberGroupsOf } from './groups.ts'
export { readOwnTheme, storeOwnTheme } from './appearance.ts'
export { getPinnedPages, setPinnedPages } from './pinned-pages.ts'
export { readingActorOf } from './actor.ts'
export { activeAdmins, apiTokenPrefixes, teamMemberByEmail, teamMemberNames, teamMembersOf } from './directory.ts'
// The team in an instance's export (decision 0007 point 11).
export { exportedTeamMembers } from './export.ts'
// Module roles: a removed module's roles go, their members deactivated.
export { customRolesChanged, removeModuleRoles } from './roles.ts'
// Rotating APP_SECRET (decision 0007 point 12): two-factor secrets counted and encrypted again.
export { countOldTwoFactorSecrets, resealTwoFactorSecrets } from './secrets-rotation.ts'
export type { TeamAuthKeys } from './auth-common.ts'
