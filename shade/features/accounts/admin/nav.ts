// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'customers', order: 30, label: 'app.nav.accounts', icon: 'i-lucide-user-round', to: '/accounts', requires: 'private.read', keywords: ['app.search.keywords.accounts'] },
  { section: 'customers', order: 35, label: 'app.nav.organisations', icon: 'i-lucide-building-2', to: '/organisations', requires: 'accounts.organisations.read' }
])
