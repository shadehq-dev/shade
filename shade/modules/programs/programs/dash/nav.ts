// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 40, label: 'app.nav.programs', icon: 'i-lucide-boxes', to: '/programs', requires: 'programs.read' }
])
