// The users part's front door for other parts' server code (decision 0004): the memberships of a plugin's user
// roles (decision 0011), which uninstalling the plugin backs up and removes.
export { forgetUserRolesOf, userRolesBackupOf } from './roles.ts'
// Users in an instance's export (decision 0003 point 11).
export { exportedUsers, type ExportedUser } from './export.ts'
// What runs when a user signs in with a confirmed address (decision 0053 point 6.3), and the table contacts link to.
export { onUserSignIn, type SignInListener } from './sign-in.ts'
export { users } from './users.sql.ts'
