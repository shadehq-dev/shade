import { audited, registerAlertRule } from '../../../modules/errors/errors/server/index.ts'

// The alert rule about account roles (decision 0018; review foundation 9): read from the accounts' audit entries.

// An account given a role that lets its members give roles (decision 0009), as an admin role change is above.
registerAlertRule({
  name: 'account-roles',
  mode: 'checked',
  title: { en: 'An account given a role that gives roles', nl: 'Een gebruiker kreeg een rol die rollen geeft' },
  help: {
    en: 'An account was given an account role whose members may give roles themselves (such as a manager), by an admin or by another account.',
    nl: 'Een gebruiker kreeg een gebruikersrol waarvan de leden zelf rollen mogen geven (zoals een manager), van een beheerder of van een andere gebruiker.'
  },
  check: audited({ all: [{ action: 'accounts.roles' }, { meta: ['change'], equals: 'give' }, { meta: ['givesRoles'], equals: true }] })
})
