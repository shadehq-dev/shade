# How SHADE uses AI

Most of SHADE's code is written with Claude Code, an AI coding tool. We say so openly.

## What keeps it in check

- Dimitri, SHADE's maintainer, reviews every pull request before it is merged.
- Every change runs the type checker, the linter and the tests. Security scans run too.
- Decisions are written down in [`docs/decisions`](docs/decisions/index.md) before they are built, and the code is
  checked against them.
- An external penetration test comes before the first release.

## The hard line

AI never handles customer data or anything sensitive. No production data, instance data, backups or secrets ever go
into an AI tool. The AI works on the code, with test data only.

## Inside SHADE

SHADE has an MCP server, so a business can let an AI assistant work on its content. That is the business's own choice,
off until an admin turns it on, and limited to what the `ai` role is given. See the docs: Guide, AI, Assistants.
