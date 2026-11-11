// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'people', order: 30, label: 'app.nav.users', icon: 'i-lucide-user-round', to: '/users', requires: 'private.read' }
])
