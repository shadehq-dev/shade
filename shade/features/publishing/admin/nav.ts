// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'content', order: 30, label: 'app.nav.reviews', icon: 'i-lucide-list-checks', to: '/reviews', requires: 'content.read', badge: '/api/reviews/count' },
  { section: 'content', order: 40, label: 'app.nav.releases', icon: 'i-lucide-package', to: '/releases', requires: 'releases.read' }
])
