import { definePlugin } from '@shadestack/plugin-sdk/server'
import { userProbeNotes } from './server/notes.sql.ts'
import { addNote, deleteNote, eraseNotes, findNotes, listNotes, NoteInput } from './server/notes.ts'
import { userProbePlaces, userProbeTasks } from './server/places.sql.ts'
import { userProbeProfiles } from './server/profiles.sql.ts'
import { changeRole, RoleChangeInput, listTasks } from './server/tasks.ts'

/**
 * A fixture of core's tests (decision 0011): user routes on a table whose rows belong to a user, covered by its
 * personal data; and user roles (decision 0011): helpers read a place's tasks, keepers also give the helper role in
 * their places, members ping. The API's tests load it, and the browser tests install it as a package (e2e/server.ts,
 * e2e/plugins.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'user-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a user\'s own notes.',
  // What it may do (decision 0008): what its parts need, declared.
  capabilities: { http: {}, users: {}, personalData: {} },
  server: {
    routes: [
      { method: 'GET', path: '/notes', auth: 'user', doc: { summary: 'The user\'s notes' }, handler: (ctx, request) => listNotes(ctx, request.user) },
      {
        method: 'POST',
        path: '/notes',
        auth: 'user',
        rateLimit: { limit: 5, windowMs: 60_000, key: 'user' },
        doc: { summary: 'Adds a note for the user', body: NoteInput },
        handler: (ctx, request) => addNote(ctx, request.user, request.body)
      },
      { method: 'DELETE', path: '/notes/:id', auth: 'user', doc: { summary: 'Deletes one of the user\'s notes' }, handler: async (ctx, request) => {
        await deleteNote(ctx, request.user, request.params.id ?? '')
        return { deleted: true }
      } },
      { method: 'GET', path: '/ping', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ pong: true }) },
      { method: 'GET', path: '/tasks', auth: { user: 'tasks.read' }, doc: { summary: 'The tasks of the places where the user helps' }, handler: (ctx, request) => listTasks(ctx, request.user) },
      { method: 'GET', path: '/members/ping', auth: { user: 'ping' }, handler: async (_ctx, request) => ({ pong: true, roles: request.user?.roles }) },
      { method: 'POST', path: '/roles', auth: { user: 'tasks.manage' }, doc: { summary: 'A keeper gives or takes a role', body: RoleChangeInput }, handler: (ctx, request) => changeRole(ctx, request.user, request.body) }
    ]
  },
  users: {
    roles: {
      member: { can: ['ping'] },
      helper: { scope: 'places', can: ['tasks.read'] },
      keeper: { scope: 'places', includes: ['helper'], can: ['tasks.manage', { ability: 'users.roles.give', roles: ['helper'] }] }
    },
    // A nickname per account, found, exported and erased with it by core (decision 0011 point 6).
    profile: { table: 'user_probe_profiles', column: 'user_id' }
  },
  // Plugins that require it may check what its helpers may do (shared roles, decision 0011).
  shares: { userRoles: ['helper'] },
  db: {
    tables: { userProbeNotes, userProbePlaces, userProbeTasks, userProbeProfiles },
    migrationsFolder: 'migrations'
  },
  // The notes table refers to user accounts: without this the plugin does not load.
  personalData: [{
    key: 'notes',
    label: 'Notes (test)',
    tables: [userProbeNotes],
    find: (ctx, email) => findNotes(ctx.db, email),
    erase: (ctx, email) => eraseNotes(ctx.db, email)
  }]
})
