// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'plugins', order: 10, label: 'app.nav.plugins', icon: 'i-lucide-puzzle', to: '/plugins', requires: 'plugins.read' }
])
