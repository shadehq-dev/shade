// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'records', order: 30, label: 'app.nav.errors', icon: 'i-lucide-bug', to: '/errors', requires: 'errors.read', keywords: ['app.search.keywords.errors'] }
])
