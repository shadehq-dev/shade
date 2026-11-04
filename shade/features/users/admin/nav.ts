// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'admin', order: 80, label: 'app.nav.users', icon: 'i-lucide-user-round', to: '/users', requires: 'private.read' }
])
