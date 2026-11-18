/*
 * The page's own words, besides the landing text and the form's (which the forms plugin gives in the page's language):
 * how a send went, and the note without scripts. English and Dutch; another language is one more entry.
 */

export interface Words {
  choose: string
  sending: string
  refused: string
  busy: string
  failed: string
  noScript: string
  unavailable: string
}

const WORDS: Record<string, Words> = {
  en: {
    choose: 'Choose…',
    sending: 'Sending…',
    refused: 'Sending did not work. Check the fields and try again.',
    busy: 'You just sent this a few times. Please try again in a few minutes.',
    failed: 'Sending did not work. Please try again later.',
    noScript: 'This form needs JavaScript to send. You can also email us.',
    unavailable: 'The form is not available right now. Please try again later.'
  },
  nl: {
    choose: 'Kies…',
    sending: 'Bezig met versturen…',
    refused: 'Het versturen is niet gelukt. Controleer de velden en probeer het opnieuw.',
    busy: 'Je hebt net al een paar keer verstuurd. Probeer het over een paar minuten opnieuw.',
    failed: 'Het versturen is niet gelukt. Probeer het later opnieuw.',
    noScript: 'Dit formulier heeft JavaScript nodig om te versturen. Je kunt ons ook mailen.',
    unavailable: 'Het formulier is nu niet beschikbaar. Probeer het later opnieuw.'
  }
}

/** The words in `language` (`nl-BE` takes `nl`), else English. */
export function wordsIn(language: string): Words {
  return WORDS[language] ?? WORDS[language.split('-')[0]!] ?? WORDS.en!
}
