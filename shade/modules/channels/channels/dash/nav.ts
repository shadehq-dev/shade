// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 31, label: 'app.nav.channels', icon: 'i-lucide-message-square-share', to: '/channels', requires: 'packages.manage' }
])
