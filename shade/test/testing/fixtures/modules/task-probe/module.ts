import { defineModule } from '@shadestack/module-sdk/server'

/**
 * A fixture of core's tests (decision 0013 point 21): a trusted module with thread tasks. `double` doubles the number
 * it is given, after a promise; `fail` throws; `fn` returns a function, which can't cross back. The thread tasks' tests
 * run it; no instance ever has it.
 */
export default defineModule({
  name: 'task-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with thread tasks.',
  threadTasks: {
    double: async input => ({ doubled: (input as { n: number }).n * 2 }),
    fail: () => {
      throw new Error('The task failed on purpose')
    },
    fn: () => () => 1
  }
})
