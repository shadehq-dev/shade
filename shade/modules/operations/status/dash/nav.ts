// Its entry in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 40, label: 'app.nav.status', icon: 'i-lucide-activity', to: '/status', requires: 'errors.read' }
])
