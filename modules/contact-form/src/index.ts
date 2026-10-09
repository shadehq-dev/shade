import { defineModule } from '@shadecms/shade/modules'
import { CONTACT_FORM_ACTIONS } from './actions'
import { contactFormBlock } from './block'
import { contactFormSubmissions } from './db'
import { listSubmissionsTool } from './mcp'
import { routes } from './routes'

export * from './actions'
export * from './block'
export * from './schema'

/** Reference module: a contact form block, a submissions table and an admin inbox. */
export default defineModule({
  name: 'contact-form',
  version: '0.1.0',
  description: 'Contact form block with a submissions inbox in the admin.',

  db: {
    tables: { contactFormSubmissions },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  admin: {
    locales: 'src/admin/locales',
    pages: [
      {
        path: '/modules/contact-form/inbox',
        name: 'contact-form-inbox',
        file: 'src/admin/InboxPage.vue'
      }
    ],
    sidebar: [
      {
        label: 'Inbox',
        icon: 'i-lucide-inbox',
        to: '/modules/contact-form/inbox',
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
    definitions: [contactFormBlock],
    astro: '@shadecms/contact-form/astro'
  },

  mcp: {
    tools: [listSubmissionsTool]
  }
})
