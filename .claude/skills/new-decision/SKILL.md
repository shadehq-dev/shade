---
name: new-decision
description: Write a new decision record in docs/decisions (the next free number, the record's fixed shape, its row in the index, the decisions check). Use when a change of direction, a new design choice or a proposal needs recording, or when asked to "write a record", "propose a decision" or "add 00NN".
---

# A new decision record

The rules are in `docs/decisions/index.md`, "How records change". Read it first; this is the routine.

1. **Check it is new.** Read 0001's "Start here" and the records of the area. A change to an accepted record is an
   amendment in place (until 0.1.0): edit its body and add a dated line to its history (`history/NNNN.md`, or the
   *History* list at its end in a record not yet in the short shape). Only a new subject gets a new
   record. Never change a decision's direction without the maintainer's word.
2. **Number.** The highest `NNNN-*.md` in `docs/decisions`, plus one (the numbers folded on 13 November 2026 are not
   reused; the index says from which number new records start).
3. **File** `docs/decisions/NNNN-<short-slug>.md`, in the short shape (the index, "How records change"; 0019 and
   0055 are examples), 150 to 250 lines:
   ```markdown
   # NNNN — <Title: the decision in a few words>

   **Status: Proposed** (<day month year>). <What of it is built and where (the features' README.md); which records
   and points it would amend.> Changes: [history](history/NNNN.md).

   ## Context
   <Optional: a paragraph or two, when the why spans several points.>

   ## What it decides
   1. **<Point.>** <One to five lines: the rule and why. No file lists, routes, tables or constant names; those go in
      the README beside the code.> (cite others as "0003 point 9.4")

   ## Rejected alternatives
   - **<Alternative>**: <why not>.

   ## Threat model
   | Threat | Answer | Test |
   |---|---|---|
   | <…> | <…> | <the real test that proves it, or "To be built"> |

   ## Revisit when
   ```
   and `docs/decisions/history/NNNN.md`:
   ```markdown
   # NNNN — History

   The changes to [NNNN](../NNNN-<slug>.md), oldest first. Point numbers are the record's.

   - <day month year>: proposed, <from what reading or which answers>.
   ```
   Mark points not built yet "(to be built)". Link records as `[0004](0004-the-code-and-the-api.md)` (from the
   history file, `../0004-…`).
4. **Index row** in `docs/decisions/index.md`, in number order:
   `| [NNNN](NNNN-<slug>.md) | <Title> | Proposed (<date>) | <what it decides, in one line> |`. Add it to "Not built yet" when nothing of it is built.
5. **Wording** (decision 0001 point 9, AGENTS.md): no category word for SHADE, "self-hosted" in its own sentence, no
   hype; the voice of decision 0057 point 14 (mixed sentence lengths, a concrete example over a claim, no formulas);
   the glossary's words (AGENTS.md, "Glossary").
6. **Check:** `node scripts/decisions.mjs` (every cited number has a record, every cited point is in its record,
   every record a row, every link resolves).
   Fix what it reports.

A record that amends others names the points it changes in its Status line, and each amended record gets a dated
history line in the same pull request.
