// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 31, label: 'app.nav.channels', icon: 'i-lucide-message-square-share', to: '/channels', requires: 'packages.manage' }
])
