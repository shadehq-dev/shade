// The accounts part's front door for other parts' server code (decision 0003): the memberships of a module's account
// roles (decision 0009), which uninstalling the module backs up and removes.
export { forgetAccountRolesOf } from './roles.ts'
// Accounts in an instance's export (decision 0007 point 11).
export { exportedAccounts } from './export.ts'
// What runs when an account signs in with a confirmed address (decision 0002 point 24.3), and the table contacts link to.
export { onAccountSignIn } from './sign-in.ts'
export { accounts } from './accounts.sql.ts'
// Invitations to an organisation (decision 0009 point 24): codes issues their links and serves their page.
export { acceptInvite, inviteForLink, rankWord, useInviteLinks } from './organisation-invites.ts'
