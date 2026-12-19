// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 30, label: 'app.nav.errors', icon: 'i-lucide-bug', to: '/errors', requires: 'errors.read', keywords: ['app.search.keywords.errors'] }
])
