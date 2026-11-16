import { defineCollection } from '../define.ts'

/**
 * Built-in: forms editors build themselves (decision 0010, the form builder). A page shows one with its form element;
 * what visitors send arrives under Form submissions, and by email when addresses are set.
 */
export const formsCollection = defineCollection({
  slug: 'forms',
  // Its actions reach the visitors' submissions (names, addresses, messages) and where a form's notifications go:
  // never a plugin's or a program's (decision 0008).
  classes: ['never-plugin'],
  labels: { singular: 'Form', plural: 'Forms' },
  titleField: 'title',
  fields: [
    { kind: 'text', name: 'title', label: 'Name', required: true, maxLength: 120, help: 'For you; visitors do not see it.' },
    {
      kind: 'repeater',
      name: 'fields',
      label: 'Fields',
      min: 1,
      max: 30,
      itemLabel: 'label',
      addLabel: 'Add field',
      fields: [
        { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 120 },
        {
          kind: 'select',
          name: 'type',
          label: 'Type',
          required: true,
          defaultValue: 'text',
          options: [
            { label: 'Short text', value: 'text' },
            { label: 'Long text', value: 'textarea' },
            { label: 'Email address', value: 'email' },
            { label: 'Phone number', value: 'phone' },
            { label: 'Number', value: 'number' },
            { label: 'Date', value: 'date' },
            { label: 'Choice from a list', value: 'select' },
            { label: 'Choice of buttons', value: 'radio' },
            { label: 'Checkbox', value: 'checkbox' }
          ]
        },
        { kind: 'toggle', name: 'required', label: 'Required' },
        { kind: 'textarea', name: 'options', label: 'Choices', maxLength: 2000, help: 'One per line.', lines: true, showIf: { field: 'type', in: ['select', 'radio'] } },
        { kind: 'text', name: 'help', label: 'Help text', maxLength: 200 }
      ]
    },
    { kind: 'text', name: 'submitLabel', label: 'Button label', required: true, maxLength: 40, defaultValue: 'Send' },
    { kind: 'textarea', name: 'successMessage', label: 'Message after sending', required: true, maxLength: 300, defaultValue: 'Thank you! We received your message.' },
    // On the form, not the page, so the server can require it (decision 9).
    { kind: 'text', name: 'consent', label: 'Consent checkbox', maxLength: 300, help: 'Empty: no checkbox. Otherwise visitors must tick it to send the form, and what they agreed to is kept with the submission.' },
    { kind: 'textarea', name: 'notify', label: 'Email submissions to', maxLength: 1000, translatable: false, help: 'Email addresses, separated by commas. Empty: submissions are only kept in the admin.' }
  ],
  admin: { group: 'Content', icon: 'i-lucide-clipboard-list', listColumns: ['title', 'status', 'updatedAt'], defaultSort: '-updatedAt' },
  // Where submissions go is not the site's business.
  publicApi: { fields: ['title', 'fields', 'submitLabel', 'successMessage', 'consent'] }
})
