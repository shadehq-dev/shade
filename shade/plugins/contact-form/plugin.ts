import { lt } from 'drizzle-orm'
import { definePlugin } from '../../platform/plugins'
import { CONTACT_FORM_ACTIONS } from './shared/actions'
import { contactFormBlock } from './shared/block'
import { contactFormSubmissions } from './server/contact-form.sql'
import { listSubmissionsTool } from './server/mcp'
import { routes } from './server/routes'

export * from './shared/actions'
export * from './shared/block'
export * from './shared/schema'

/** Reference plugin: a contact form block, a submissions table and an admin inbox. */
export default definePlugin({
  name: 'contact-form',
  version: '0.1.0',
  description: 'Contact form block with a submissions inbox in the admin.',

  // Notifications go out by email (decision 0012).
  services: ['email'],

  settings: {
    fields: [
      {
        kind: 'textarea',
        name: 'recipients',
        label: 'contactForm.settings.recipients',
        help: 'contactForm.settings.recipientsHelp',
        required: true,
        maxLength: 1000
      }
    ]
  },

  db: {
    tables: { contactFormSubmissions },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  admin: {
    locales: 'admin/locales',
    pages: [
      {
        path: '/plugins/contact-form/inbox',
        name: 'contact-form-inbox',
        file: 'admin/InboxPage.vue'
      }
    ],
    sidebar: [
      {
        label: 'contactForm.sidebar.inbox',
        icon: 'i-lucide-inbox',
        to: '/plugins/contact-form/inbox',
        requires: 'contact-form.submissions.read',
        badge: '/submissions/unread-count'
      }
    ]
  },

  permissions: {
    actions: CONTACT_FORM_ACTIONS,
    grants: {
      editor: ['contact-form.submissions.read', 'contact-form.submissions.manage']
    }
  },

  blocks: {
    definitions: [contactFormBlock]
  },

  mcp: {
    tools: [listSubmissionsTool]
  },

  // Messages hold a name, an email address and whatever the visitor wrote (decision 0026).
  retention: [
    {
      key: 'messages',
      label: 'contactForm.retention.messages',
      defaultDays: 365,
      minDays: 30,
      purge: async (db, before) => (await db.delete(contactFormSubmissions).where(lt(contactFormSubmissions.createdAt, before)).returning({ id: contactFormSubmissions.id })).length
    }
  ]
})
