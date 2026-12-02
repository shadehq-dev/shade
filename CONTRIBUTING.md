Thanks for helping. SHADE gets better when changes come back
instead of living in separate forks.

Not sure where to start? Look for issues labelled
"good first issue", or open an issue to ask.

# Contributing to SHADE

## Issues and bug reports

Please open an issue for a bug or an idea for a feature. A question about how something works goes to GitHub
Discussions on this repository instead. Choose the template
that fits (**Bug report** or **Feature request**) and fill it in as far as you can. For a bug, the steps to reproduce
it and the version or commit you used help most.

Before opening one, please search the existing issues, and the
[known issues](https://github.com/shadehq-dev/shade-docs/blob/main/content/7.project/2.known-issues.md) in the
documentation.

## Pull requests

Pull requests are welcome. For a larger change, open an issue first, so we can agree on the approach before you put
time into it. Many changes fit in a plugin instead: [Writing a plugin](https://github.com/shadehq-dev/shade-docs/blob/main/content/4.developers/3.plugins/index.md)
shows how.

### Sign off your commits

Every commit in a pull request carries a sign-off under the [Developer Certificate of Origin](https://developercertificate.org/)
(DCO). With it you state that you wrote the change, or otherwise have the right to submit it under SHADE's licence
(Apache-2.0). There is no contributor agreement to sign.

Sign off with `-s`:

```sh
git commit -s -m "Fix the pager on the media screen"
```

Git adds a line with the name and email of your Git configuration:

```
Signed-off-by: Your Name <you@example.com>
```

Use your real name. Forgot it on earlier commits? `git rebase --signoff main` adds it to every commit of your branch.

### Run the checks

Run them before you open the pull request (Node 26 or later, pnpm and Docker; see the
[README](README.md#developing) to set up):

```sh
pnpm lint         # style, the folder rules and the type-aware rules (nothing `any` used unchecked, no promise left floating)
pnpm typecheck
pnpm test         # unit and Postgres tests (starts a test Postgres in Docker)
pnpm test:affected  # only the packages changed since origin/main and those that depend on them
pnpm test:e2e     # builds the admin and the API when they changed (scripts/e2e-build.mjs), then the browser tests
```

A change to what the decision records say also runs `node scripts/decisions.mjs`.
A change to Markdown also runs `pnpm docs:links` (every link leads to a file, the docs' too when they are checked out
next to SHADE), and a new migration `pnpm migrations:notes` (its header comment, its README row, a rename's test) and,
after the first release tag, `pnpm migrations:add-only` (it only adds); `pnpm test` runs all of these checks.

### How a change is put together

- One pull request does one thing, with its tests.
- The working rules are in [AGENTS.md](AGENTS.md) and [engineering-principles.md](engineering-principles.md): read them
  before a larger change. The decision records in `docs/decisions/` say why SHADE is built the way it is.
- Admin texts come in English and Dutch (`admin/locales/{en,nl}.json`).
- A change to what users can do, or to a feature's code, comes with a pull request in
  [`shade-docs`](https://github.com/shadehq-dev/shade-docs) that updates its page. The two link each other.
- No new dependency without asking in the issue first.

## Security issues

Never report a vulnerability in a public issue. Follow [SECURITY.md](SECURITY.md) to report it privately.

## Documentation

The documentation is in [`shadehq-dev/shade-docs`](https://github.com/shadehq-dev/shade-docs). Issues and pull requests
about the docs are welcome there.
