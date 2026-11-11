// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'connections', order: 20, label: 'app.nav.payments', icon: 'i-lucide-credit-card', to: '/payments', requires: 'settings.update' }
])
