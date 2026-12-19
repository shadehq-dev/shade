// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'modules', order: 10, label: 'app.nav.modules', icon: 'i-lucide-puzzle', to: '/modules', requires: 'packages.read' }
])
