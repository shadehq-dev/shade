// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'connections', order: 31, label: 'app.nav.channels', icon: 'i-lucide-message-square-share', to: '/channels', requires: 'packages.manage' }
])
