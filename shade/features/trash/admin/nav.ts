// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts). The Trash shows each team member
// what they may delete (decision 0008 point 14), so it has no single action to require.
export default defineAdminNav([
  { area: 'work', group: 'content', order: 30, label: 'app.nav.trash', icon: 'i-lucide-trash-2', to: '/trash' }
])
