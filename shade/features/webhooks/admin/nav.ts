// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'admin', order: 70, label: 'app.nav.webhooks', icon: 'i-lucide-webhook', to: '/webhooks', requires: 'plugins.manage' }
])
