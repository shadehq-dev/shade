import { defineModule } from '@shadestack/module-sdk/server'
import { accountProbeNotes } from './server/notes.sql.ts'
import { addNote, deleteNote, eraseNotes, findNotes, listNotes, NoteInput } from './server/notes.ts'
import { accountProbePlaces, accountProbeTasks } from './server/places.sql.ts'
import { accountProbeProfiles } from './server/profiles.sql.ts'
import { changeRole, RoleChangeInput, listTasks } from './server/tasks.ts'

/**
 * A fixture of core's tests (decision 0009): account routes on a table whose rows belong to an account, covered by its
 * personal data; and account roles (decision 0009): helpers read a place's tasks, keepers also give the helper role in
 * their places, members ping. The API's tests load it, and the browser tests install it as a package (e2e/server.ts,
 * e2e/modules.ts); no instance ever has it.
 */
export default defineModule({
  name: 'account-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: an account\'s own notes.',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { http: {}, accounts: {}, personalData: {} },
  server: {
    routes: [
      { method: 'GET', path: '/notes', auth: 'account', doc: { summary: 'The account\'s notes' }, handler: (ctx, request) => listNotes(ctx, request.account) },
      {
        method: 'POST',
        path: '/notes',
        auth: 'account',
        rateLimit: { limit: 5, windowMs: 60_000, key: 'account' },
        doc: { summary: 'Adds a note for the account', body: NoteInput },
        handler: (ctx, request) => addNote(ctx, request.account, request.body)
      },
      { method: 'DELETE', path: '/notes/:id', auth: 'account', doc: { summary: 'Deletes one of the account\'s notes' }, handler: async (ctx, request) => {
        await deleteNote(ctx, request.account, request.params.id ?? '')
        return { deleted: true }
      } },
      { method: 'GET', path: '/ping', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ pong: true }) },
      { method: 'GET', path: '/tasks', auth: { account: 'tasks.read' }, doc: { summary: 'The tasks of the places where the account helps' }, handler: (ctx, request) => listTasks(ctx, request.account) },
      { method: 'GET', path: '/members/ping', auth: { account: 'ping' }, handler: async (_ctx, request) => ({ pong: true, roles: request.account?.roles }) },
      { method: 'POST', path: '/roles', auth: { account: 'tasks.manage' }, doc: { summary: 'A keeper gives or takes a role', body: RoleChangeInput }, handler: (ctx, request) => changeRole(ctx, request.account, request.body) }
    ]
  },
  accounts: {
    roles: {
      member: { can: ['ping'] },
      helper: { scope: 'places', can: ['tasks.read'] },
      keeper: { scope: 'places', includes: ['helper'], can: ['tasks.manage', { ability: 'accounts.roles.give', roles: ['helper'] }] }
    },
    // A nickname per account, found, exported and erased with it by core (decision 0009 point 16).
    profile: { table: 'account_probe_profiles', column: 'account_id' }
  },
  // Modules that require it may check what its helpers may do (shared roles, decision 0009).
  shares: { accountRoles: ['helper'] },
  db: {
    tables: { accountProbeNotes, accountProbePlaces, accountProbeTasks, accountProbeProfiles },
    migrationsFolder: 'migrations'
  },
  // The notes table refers to accounts: without this the module does not load.
  personalData: [{
    key: 'notes',
    label: 'Notes (test)',
    tables: [accountProbeNotes],
    find: (ctx, email) => findNotes(ctx.db, email),
    erase: (ctx, email) => eraseNotes(ctx.db, email)
  }]
})
