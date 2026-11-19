# SHADE starter: lead site (Astro)

A landing page that asks visitors to get in touch: what the business offers, and a form. The form is one of the forms
plugin's, as it is published: its fields, their purpose (so browsers fill them in), its consent box and its button.
What a visitor sends goes through SHADE's spam check and lands in the forms inbox in the admin, which emails the form's
addresses. The website plugin is not used. Shade Desk copies it into a new site's folder; you can copy it by hand too.
The other starters are in `..`; the guide for every framework: [Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks).

## Run it

1. In SHADE, install and switch on the forms plugin. Under *Forms*, build the form (for example *Name* with the purpose
   *Full name*, *Email* with the purpose *Email address*, and *Message*), fill in *Email submissions to* and the consent
   box's text if you ask for one, give it the key `contact`, and publish it.
2. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address, `SHADE_ACCOUNT_URL` to where browsers reach
   SHADE's account API (the same address, or empty when this site's own domain proxies `/api/v1/account/*` to SHADE), and
   `LEAD_FORM_KEY` and `SITE_LANGUAGE` to the form's key and the page's language.
3. `pnpm install`, then `pnpm dev`, and open <http://localhost:4321>.

`pnpm build` writes a Node server to `dist/` (`node dist/server/entry.mjs`). The page reads its form when it is asked
for, so a published change shows at once and the build needs no SHADE. `pnpm test` runs the starter's own tests
(`node --test`).

When the site and SHADE have different domains, SHADE's *Site URL* setting must be this site's address: SHADE answers
its public routes for the site's origin. Inside SHADE's repository the starter uses SHADE's packages from the repository
(`workspace:*`); outside it, depend on the published `@shadestack/client`.

## How it works

- `src/pages/index.astro`: the landing text (write the client's own), and the form read on the server from the forms
  plugin's public route `GET /api/v1/account/forms/published/<key>?language=<language>`. Each field's label stands above
  its control, its key is the control's name and its purpose its `autocomplete`; radio buttons are a fieldset named by
  its legend. A small script first works out the forms plugin's proof-of-work challenge (`GET
  /api/v1/account/forms/challenge`, solved with `solveChallenge` of `@shadestack/client/challenge`: ALTCHA, no outside
  service), then sends the form with its answer as `altcha` with `callAccountRoute` (`@shadestack/client/account`) to
  `POST /api/v1/account/forms/submit`, straight from the browser so SHADE's rate limit counts the visitor, and says in a live
  region how it went. Without JavaScript the page says so.
- `src/lib/lead.ts`: the form's shape (`LeadForm`), the controls' input types, `submission` (the body: the form's id,
  every field's value by key, the hidden `website` field and how long the page was open, which SHADE's spam check
  reads, the consent box's text and the language) and `outcomeOf` (sent, refused, busy or failed, by the answer's status).
- `src/lib/words.ts`: the page's own messages in English and Dutch; another language is one more entry.

## What to change

- The landing text and the styles in `index.astro`: they are the client's.
- Another form: its key in `LEAD_FORM_KEY`. Its fields, labels, choices and messages come from SHADE.
- The privacy statement the consent box points to: a link in the form's consent text, or a page of the site.
