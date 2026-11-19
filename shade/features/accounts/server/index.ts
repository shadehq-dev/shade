// The accounts part's front door for other parts' server code (decision 0004): the memberships of a plugin's account
// roles (decision 0011), which uninstalling the plugin backs up and removes.
export { forgetAccountRolesOf, accountRolesBackupOf } from './roles.ts'
// Accounts in an instance's export (decision 0003 point 11).
export { exportedAccounts, type ExportedAccount } from './export.ts'
// What runs when an account signs in with a confirmed address (decision 0053 point 6.3), and the table contacts link to.
export { onAccountSignIn, type SignInListener } from './sign-in.ts'
export { accounts } from './accounts.sql.ts'
// Invitations to an organisation (decision 0054 point 4): codes issues their links and serves their page.
export { acceptInvite, inviteForLink, rankWord, useInviteLinks, type AcceptedInvite, type InviteLinks } from './organisation-invites.ts'
