// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'work', group: 'inbox', order: 10, label: 'app.nav.formSubmissions', icon: 'i-lucide-inbox', to: '/form-submissions', requires: 'collections.forms.read', badge: '/api/forms/submissions/unread-count' }
])
