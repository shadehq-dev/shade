// Its entry in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'records', order: 40, label: 'app.nav.status', icon: 'i-lucide-activity', to: '/status', requires: 'errors.read' }
])
