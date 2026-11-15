// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'connections', order: 40, label: 'app.nav.programs', icon: 'i-lucide-boxes', to: '/programs', requires: 'programs.read' }
])
