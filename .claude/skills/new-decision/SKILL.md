---
name: new-decision
description: Write a new decision record in docs/decisions (the next free number, the record's fixed shape, its row in the index, the decisions check). Use when a change of direction, a new design choice or a proposal needs recording, or when asked to "write a record", "propose a decision" or "add 00NN".
---

# A new decision record

The rules are in `docs/decisions/index.md`, "How records change". Read it first; this is the routine.

1. **Check it is new.** Read the index's "Start here" and the records of the area. A change to an accepted record is an
   amendment in place (until 0.1.0): edit its body and add a dated line to its *History*. Only a new subject gets a new
   record. Never change a decision's direction without the maintainer's word.
2. **Number.** The highest `NNNN-*.md` in `docs/decisions`, plus one (the numbers folded on 13 November 2026 are not
   reused; the index says from which number new records start).
3. **File** `docs/decisions/NNNN-<short-slug>.md`, in the shape of 0050–0052:
   ```markdown
   # NNNN — <Title: the decision in a few words>

   **Status: Proposed** (<day month year>). <What of it is built; which records and points it would amend.>

   ## Context
   <What is true today, read in the code (name the files), and why it is not enough.>

   ## Decision
   1. **<Point.>** <…> (numbered; cite others as "0003 point 9.4")

   ## Rejected alternatives
   - **<Alternative>**: <why not>.

   ## Threat model
   | Threat | Answer | Test |
   |---|---|---|
   | <…> | <…> | <the real test that proves it, or "To be built"> |

   ## Consequences
   ## Revisit when
   ## History
   - <day month year>: proposed, <from what reading or which answers>.
   ```
   Mark points not built yet "(to be built)". Link records as `[0004](0004-the-code-and-the-api.md)`.
4. **Index row** in `docs/decisions/index.md`, under its area's table:
   `| [NNNN](NNNN-<slug>.md) | <Title> | Proposed (<date>) |`. Add it to "Not built yet" when nothing of it is built.
5. **Wording** (decision 0001, AGENTS.md): no category word for SHADE, "self-hosted" in its own sentence, plain words,
   short sentences; the glossary's words (AGENTS.md, "Glossary").
6. **Check:** `node scripts/decisions.mjs` (every cited number has a record, every record a row, every link resolves).
   Fix what it reports.

A record that amends others names the points it changes in its Status line, and each amended record gets a dated
*History* line in the same pull request.
