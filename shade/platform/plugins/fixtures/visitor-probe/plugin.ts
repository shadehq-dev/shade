import { definePlugin } from '@shadestack/plugin-sdk/server'
import { visitorProbeNotes } from './server/notes.sql'
import { addNote, deleteNote, eraseNotes, findNotes, listNotes, NoteInput } from './server/notes'

/**
 * A fixture of core's tests (decision 0053): routes for signed-in visitors on a table whose rows belong to a
 * visitor, covered by its personal data. The API's tests load it, and the browser tests install it as a package
 * (e2e/server.ts, e2e/plugins.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'visitor-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a signed-in visitor\'s own notes.',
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
      { method: 'GET', path: '/ping', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ pong: true }) }
    ]
  },
  db: {
    tables: { visitorProbeNotes },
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
