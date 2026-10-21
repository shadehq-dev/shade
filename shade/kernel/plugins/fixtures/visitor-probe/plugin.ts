import { definePlugin } from '@shadestack/plugin-sdk/server'
import { visitorProbeNotes } from './server/notes.sql'
import { addNote, deleteNote, eraseNotes, findNotes, listNotes, NoteInput } from './server/notes'
import { visitorProbePlaces, visitorProbeTasks } from './server/places.sql'
import { changeGroup, GroupChangeInput, listTasks } from './server/tasks'

/**
 * A fixture of core's tests (decision 0011): routes for signed-in visitors on a table whose rows belong to a
 * visitor, covered by its personal data; and visitor groups (decision 0011): helpers read a place's tasks, keepers
 * also give the helper group in their places, members ping. The API's tests load it, and the browser tests install it as a package
 * (e2e/server.ts, e2e/plugins.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'visitor-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a signed-in visitor\'s own notes.',
  // What it may do (decision 0008): what its parts need, declared.
  capabilities: { http: {}, users: {}, personalData: {} },
  server: {
    routes: [
      { method: 'GET', path: '/notes', auth: 'visitor', doc: { summary: 'The signed-in visitor\'s notes' }, handler: (ctx, request) => listNotes(ctx, request.visitor) },
      {
        method: 'POST',
        path: '/notes',
        auth: 'visitor',
        rateLimit: { limit: 5, windowMs: 60_000, key: 'visitor' },
        doc: { summary: 'Adds a note for the signed-in visitor', body: NoteInput },
        handler: (ctx, request) => addNote(ctx, request.visitor, request.body)
      },
      { method: 'DELETE', path: '/notes/:id', auth: 'visitor', doc: { summary: 'Deletes one of the signed-in visitor\'s notes' }, handler: async (ctx, request) => {
        await deleteNote(ctx, request.visitor, request.params.id ?? '')
        return { deleted: true }
      } },
      { method: 'GET', path: '/ping', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ pong: true }) },
      { method: 'GET', path: '/tasks', auth: { visitor: 'tasks.read' }, doc: { summary: 'The tasks of the places where the visitor helps' }, handler: (ctx, request) => listTasks(ctx, request.visitor) },
      { method: 'GET', path: '/members/ping', auth: { visitor: 'ping' }, handler: async (_ctx, request) => ({ pong: true, groups: request.visitor?.groups }) },
      { method: 'POST', path: '/groups', auth: { visitor: 'tasks.manage' }, doc: { summary: 'A keeper gives or takes a group', body: GroupChangeInput }, handler: (ctx, request) => changeGroup(ctx, request.visitor, request.body) }
    ]
  },
  visitorGroups: {
    member: { abilities: ['ping'] },
    helper: { scope: 'places', abilities: ['tasks.read'] },
    keeper: { scope: 'places', includes: ['helper'], abilities: ['tasks.manage'], assigns: ['helper'] }
  },
  // Plugins that require it may check what its helpers may do (decision 0011).
  shares: { visitorGroups: ['helper'] },
  db: {
    tables: { visitorProbeNotes, visitorProbePlaces, visitorProbeTasks },
    migrationsFolder: 'migrations'
  },
  // The notes table refers to visitor accounts: without this the plugin does not load.
  personalData: [{
    key: 'notes',
    label: 'Notes (test)',
    tables: [visitorProbeNotes],
    find: (ctx, email) => findNotes(ctx.db, email),
    erase: (ctx, email) => eraseNotes(ctx.db, email)
  }]
})
