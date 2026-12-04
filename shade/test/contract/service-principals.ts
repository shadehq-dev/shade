import type { CoreStep } from '../../exports/permissions.ts'

/*
 * The services that refuse someone `decide()` lets through (decision 0010 point 7), and the rule they refuse by.
 * `service-access.test.ts` calls every service that refuses (`service-access.ts`) as every principal and token kind;
 * a refusal that is not `decide()`'s permission refusal must be one of the rules its line here names, and each rule
 * named must still refuse someone, so a role checked by hand beside the one model shows up here, decided on purpose.
 *
 * - `{ step }`: one of the modules' steps (`ModulePermissions.steps`), which `decide()` refuses by its ceiling (decision 0010 point 4).
 * - `signed-in`: anyone signed in (`assertSignedIn`): no module acting as itself, program or core's own work.
 * - `in-person`: a person (`assertInPerson`): `signed-in`, and no automation token.
 * - `team-member`: a team member's own id (`teamMemberIdOf`), never the system's: no console, module, program or core's
 *   own work.
 * - `no-token`: never a token of any kind.
 * - `own-module`: the context SHADE gave a module's code (`moduleOfContext`), for that module's own records.
 * - `account`: an account, passed beside the context: abilities, never actions (decision 0010 point 27).
 * - `console`: the console only (`via: 'cli'`).
 * - `system`: core's own work only.
 * - `mcp-token`: an AI team member calling with its MCP token, nothing else (an AI context without one gets nothing).
 */

export type PrincipalRule = { step: CoreStep } | 'signed-in' | 'in-person' | 'team-member' | 'no-token' | 'own-plugin' | 'account' | 'console' | 'system' | 'mcp-token'

export interface BeyondDecide {
  rules: readonly PrincipalRule[]
  why: string
}

const beyond = (why: string, ...rules: PrincipalRule[]): BeyondDecide => ({ rules, why })

const SIGNED_IN = beyond('for whoever is signed in, about themselves or what every team member sees', 'signed-in')
const IN_PERSON = beyond('a person\'s own account, never an automation token acting for them (decision 0010 point 14)', 'in-person')
const APPROVAL = beyond('approving a plugin signs a person in again (decision 0011 point 6)', 'in-person')
const PRESENCE = beyond('who has an entry open is a person in the admin (decision 0014 point 11)', 'in-person')
const DASHBOARD = beyond('a team member\'s own dashboard, signed in without a token', 'in-person', 'team-member', 'no-token')
const OWN_PLUGIN = beyond('a plugin\'s own records, through its own context only', 'own-plugin')
const ACCOUNT = beyond('the accounts\' side: an account\'s own organisations and data, never a team member\'s (decision 0010 point 27)', 'account')
const CONSOLE = beyond('the console\'s export and import --content only (decision 0007 point 11)', 'console')

export const BEYOND_DECIDE: Readonly<Record<string, BeyondDecide>> = {
  aboutShade: SIGNED_IN,
  allowPasskeyAddition: IN_PERSON,
  approvalPasskeyOptions: APPROVAL,
  approvalReview: APPROVAL,
  approveModulePackage: APPROVAL,
  backgroundWorkStatus: SIGNED_IN,
  changeOrganisationRole: ACCOUNT,
  changePassword: IN_PERSON,
  confirmKeptSecretsCopy: beyond('the owner\'s own word that a copy of the kept secrets exists, never a token\'s (decision 0004 point 17)', 'in-person'),
  confirmTwoFactor: IN_PERSON,
  createEntryPreview: beyond('a preview link is a person\'s, signed in, with an id of their own', { step: 'content.preview.make' }, 'team-member'),
  createMyOrganisation: ACCOUNT,
  createSetPreview: OWN_PLUGIN,
  cropMedia: beyond('the AI changes alt text only (decision 0010 point 15)', { step: 'media.edit' }),
  disableTwoFactor: IN_PERSON,
  discardPendingApproval: APPROVAL,
  editedLately: DASHBOARD,
  emptyTrash: SIGNED_IN,
  entryPresence: PRESENCE,
  entrySavedBy: PRESENCE,
  exportOwnPersonalData: ACCOUNT,
  getCurrentTeamMember: SIGNED_IN,
  getDashboardLayout: DASHBOARD,
  getMaintenance: SIGNED_IN,
  getModuleSettings: OWN_PLUGIN,
  getSwitches: SIGNED_IN,
  heartbeatEntry: PRESENCE,
  importContent: CONSOLE,
  leaveEntry: PRESENCE,
  listEnabledModules: SIGNED_IN,
  listOffModules: SIGNED_IN,
  listPendingApprovals: APPROVAL,
  listSetPreviewShares: OWN_PLUGIN,
  listTrash: SIGNED_IN,
  myOrganisation: ACCOUNT,
  myOrganisations: ACCOUNT,
  organisationRoles: ACCOUNT,
  organisationsOf: ACCOUNT,
  modulePackageFile: SIGNED_IN,
  modulePackagesAdmin: SIGNED_IN,
  reauthenticateForApproval: APPROVAL,
  replaceMedia: beyond('the AI changes alt text only (decision 0010 point 15)', { step: 'media.edit' }),
  reportBuildHooks: OWN_PLUGIN,
  reportModulePartError: SIGNED_IN,
  requestEmailChange: IN_PERSON,
  resetDashboardLayout: DASHBOARD,
  revertAiChange: beyond('undoing an AI change is a person\'s decision (decision 0010 point 15)', { step: 'ai.changes.revert' }),
  revokeModuleApproval: APPROVAL,
  runMcpTool: beyond('MCP tools are for an AI team member, through its MCP token only (decision 0010 point 15)', 'mcp-token'),
  saveDashboardLayout: DASHBOARD,
  setOwnLocale: IN_PERSON,
  getAppearance: SIGNED_IN,
  setOwnAppearance: IN_PERSON,
  getPinnedPages: SIGNED_IN,
  setPinnedPages: IN_PERSON,
  startContentExport: CONSOLE,
  startOAuth: beyond('connecting a plugin\'s account is a person\'s, in the admin (decision 0002 point 9.9)', 'in-person'),
  startTwoFactor: IN_PERSON,
  submitForApproval: APPROVAL,
  switchMaintenanceAsSystem: beyond('the console and a restore switch maintenance as the system (decision 0004 point 14.4)', 'system'),
  updateMedia: beyond('the AI changes alt text only (decision 0010 point 15)', { step: 'media.edit' }),
  updateOwnProfile: IN_PERSON
}
