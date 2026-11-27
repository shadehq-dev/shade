// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'records', order: 10, label: 'app.nav.privacy', icon: 'i-lucide-shield-check', to: '/privacy', requires: 'settings.update', keywords: ['app.search.keywords.privacy'] }
])
