// The team part's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { teamMembers } from '../../../kernel/identity/identity.sql.ts'
export { hashPassword, verifyPassword } from './crypto.ts'
export { confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf, type ConfirmedBy, type ConfirmIdentityInput } from './confirm-identity.ts'
export type { TeamAuth } from './auth-loader.ts'
// The one way a copy of the instance's data leaves it (decision 0003 point 10): its producers register through the API.
export type { DataProducer, PreparedData } from './take-data.ts'
export { deleteProgramToken, deleteProgramTokensOf, issueProgramToken } from './program-tokens.ts'
export { apiTokens } from './team.sql.ts'
// Team groups (decision 0006 point 17): entries belong to groups, and limits read a member's.
export { teamGroups } from './groups.sql.ts'
export { existingGroupIds, groupIdsOf } from './groups.ts'
export { actorOf, readingActorOf } from './actor.ts'
export { activeAdmins, apiTokenPrefixes, teamMemberNames, teamMembersOf, type TeamMemberBrief } from './directory.ts'
// The team in an instance's export (decision 0003 point 11).
export { exportedTeamMembers, type ExportedTeamMember } from './export.ts'
// Plugin roles: a removed plugin's roles go, their members deactivated.
export { customRolesChanged, removePluginRoles } from './roles.ts'
// Rotating APP_SECRET (decision 0003 point 12): two-factor secrets counted and encrypted again.
export { countOldTwoFactorSecrets, resealTwoFactorSecrets } from './secrets-rotation.ts'
export type { TeamAuthKeys } from './auth-common.ts'
