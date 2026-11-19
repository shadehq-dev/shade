// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'connections', order: 31, label: 'app.nav.channels', icon: 'i-lucide-message-square-share', to: '/channels', requires: 'plugins.manage' }
])
