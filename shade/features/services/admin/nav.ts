// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'connections', order: 40, label: 'app.nav.services', icon: 'i-lucide-boxes', to: '/services', requires: 'services.read' }
])
