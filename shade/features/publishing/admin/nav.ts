// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'work', group: 'inbox', order: 20, label: 'app.nav.reviews', icon: 'i-lucide-list-checks', to: '/reviews', requires: 'content.read', badge: '/api/reviews/count' },
  { area: 'work', group: 'content', order: 10, label: 'app.nav.releases', icon: 'i-lucide-package', to: '/releases', requires: 'releases.read' }
])
