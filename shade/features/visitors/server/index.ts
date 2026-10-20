// The visitors part's front door for other parts' server code (decision 0048): the memberships of a plugin's visitor
// groups (decision 0070), which uninstalling the plugin backs up and removes.
export { forgetVisitorGroupsOf, visitorGroupsBackupOf } from './groups'
export { visitorMemberships } from './visitors.sql'
