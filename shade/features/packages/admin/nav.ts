// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'modules', order: 10, label: 'app.nav.modules', icon: 'i-lucide-puzzle', to: '/plugins', requires: 'packages.read' }
])
