// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'accounts', order: 30, label: 'app.nav.accounts', icon: 'i-lucide-user-round', to: '/accounts', requires: 'private.read' }
])
