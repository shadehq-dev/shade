// The accounts part's front door for other parts' server code (decision 0003): the memberships of a module's account
// roles (decision 0009), which uninstalling the module backs up and removes.
export { forgetAccountRolesOf } from './roles.ts'
// RS5d: the accounts' entities register themselves for the instance's export from their declarations (entity-exports.ts).
// What runs when an account signs in with a confirmed address (decision 0002 point 24.3), and the table contacts link to.
export { onAccountSignIn } from './sign-in.ts'
export { accounts } from './accounts.sql.ts'
// Invitations to an organisation (decision 0009 point 24): codes issues their links and serves their page.
export { acceptInvite, inviteForLink, rankWord, useInviteLinks } from './organisation-invites.ts'
