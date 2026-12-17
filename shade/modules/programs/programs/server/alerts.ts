import { audited, registerAlertRule } from '../../../../modules/errors/errors/server/index.ts'

// The alert rule about programs (decisions 0018, 0006 point 2): approving one gives it a token of its own, revoking takes it.
registerAlertRule({
  name: 'programs',
  mode: 'checked',
  title: { en: 'A program approved or revoked', nl: 'Een programma goedgekeurd of ingetrokken' },
  help: {
    en: 'A program was approved, which gives it a token of its own, or revoked.',
    nl: 'Een programma is goedgekeurd, waarmee het een eigen token krijgt, of ingetrokken.'
  },
  check: audited({ action: ['programs.approve', 'programs.revoke'] })
})
