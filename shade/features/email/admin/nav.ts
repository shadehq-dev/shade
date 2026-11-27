// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'business', order: 40, label: 'app.nav.email', icon: 'i-lucide-mail', to: '/email', requires: 'settings.update', keywords: ['app.search.keywords.email'] }
])
