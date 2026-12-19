// Its entry in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 40, label: 'app.nav.status', icon: 'i-lucide-activity', to: '/status', requires: 'errors.read' }
])
