// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 30, label: 'app.nav.errors', icon: 'i-lucide-bug', to: '/errors', requires: 'errors.read', keywords: ['app.search.keywords.errors'] }
])
