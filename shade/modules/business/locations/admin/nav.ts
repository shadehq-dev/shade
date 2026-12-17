// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'business', order: 20, label: 'app.nav.locations', icon: 'i-lucide-map-pin', to: '/locations', requires: 'settings.read', keywords: ['app.search.keywords.locations'] }
])
