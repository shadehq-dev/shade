// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 40, label: 'app.nav.programs', icon: 'i-lucide-boxes', to: '/programs', requires: 'programs.read' }
])
