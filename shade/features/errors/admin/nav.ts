// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'admin', order: 110, label: 'app.nav.errors', icon: 'i-lucide-bug', to: '/errors', requires: 'errors.read' }
])
