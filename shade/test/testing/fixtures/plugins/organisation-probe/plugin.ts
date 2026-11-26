import { definePlugin } from '@shadestack/plugin-sdk/server'
import { organisationProbeDocuments } from './server/documents.sql.ts'
import { addDocument, DocumentInput, findDocuments, listDocuments } from './server/documents.ts'

/**
 * A fixture of core's tests (decision 0009 point 31): a client portal. Its organisations' accounts read their
 * organisation's documents (`client`); editors add them too. Both roles are given per organisation (`scope:
 * 'organisation'`), by an owner or manager of that organisation (`givenByRank`); the documents belong to the
 * organisation (`organisationReference`) and go with it. No instance ever has it.
 */
export default definePlugin({
  name: 'organisation-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a client portal of documents per organisation.',
  capabilities: { http: {}, accounts: {}, personalData: {} },
  server: {
    routes: [
      { method: 'GET', path: '/documents', auth: { account: 'documents.read' }, doc: { summary: 'The documents of the account\'s organisations' }, handler: (ctx, request) => listDocuments(ctx, request.account) },
      { method: 'POST', path: '/documents', auth: { account: 'documents.write' }, doc: { summary: 'Adds a document to one of the account\'s organisations', body: DocumentInput }, handler: (ctx, request) => addDocument(ctx, request.account, request.body) }
    ]
  },
  accounts: {
    roles: {
      client: { scope: 'organisation', can: ['documents.read'], givenByRank: 'manager' },
      editor: { scope: 'organisation', includes: ['client'], can: ['documents.write'], givenByRank: 'owner' }
    }
  },
  db: {
    tables: { organisationProbeDocuments },
    migrationsFolder: 'migrations'
  },
  // The documents belong to an organisation: a person's export finds those of their organisations, and they go with
  // the organisation, never with one person. Without this source the plugin does not load.
  personalData: [{
    key: 'documents',
    label: 'Documents (test)',
    tables: [organisationProbeDocuments],
    find: (ctx, email) => findDocuments(ctx.db, email),
    keepReason: 'They belong to the organisation: they go when the organisation is deleted.'
  }]
})
