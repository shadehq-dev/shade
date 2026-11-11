// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'connections', order: 10, label: 'app.nav.email', icon: 'i-lucide-mail', to: '/email', requires: 'settings.update' }
])
