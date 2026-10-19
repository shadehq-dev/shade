# 0072 — The accessibility check blocks only WCAG failures

**Status: Accepted** (October 2026). Recorded with Dimitri on 19 October 2026, answering the open calls of the
website editor's accessibility checker. Amends [0065](0065-accessibility-checked-on-the-tree.md).

## Context
0065 made the checker (`@shadecms/a11y`) block publishing on every failure of WCAG 2.1 AA it can see, but also on rules
WCAG doesn't require: the ones the editor plan named (one `h1`, labelled navigations, a focus style wherever a hover
style exists), HTML's content rules checked again on the rendered page (nesting, a summary, legend or caption first),
and colours it can't resolve (it failed closed). Its *Choices made* listed them as the safer side, one line each to
change in `rules.ts`.

Asked on 19 October 2026, Dimitri chose the client's freedom: "while the choices a client makes are questionable we
should still allow them". Asked whether that means the rules stricter than WCAG become warnings while real WCAG
failures still block, he answered "correct". SHADE's commitment is WCAG 2.1 AA (0019); a page that meets it publishes,
with the checker's advice shown.

## Decision
1. **An error is a WCAG 2.1 AA failure the checker can see, or a page it can't read.** Everything else is a warning,
   shown on its node in the editor and never blocking. `RULES` in `packages/a11y/src/rules.ts` stays the one table
   of severities; its header states this line.
2. **These rules become warnings** (each judged against WCAG 2.1 AA):

   | Rule | Was | Now | Why WCAG doesn't require it |
   | --- | --- | --- | --- |
   | `heading-one` | error | warning | WCAG asks for no number of `h1`s; one is a convention. |
   | `heading-order` | error | warning | Skipping a level (an `h2` then an `h4`) is not a failure of 1.3.1 or 2.4.6; the levels are still exposed. |
   | `nav-label` | error | warning | Labels on several navigations are advice (ARIA11), not required by 1.3.1 or 2.4.1. |
   | `main-one` | error | warning | A second `main` is an HTML conformance problem, not a WCAG failure. |
   | `nesting` | error | warning | HTML's content rules on the rendered page (no link in a link, no heading in a heading): WCAG 2.1's 4.1.1 Parsing is, per the 2023 errata, always met by HTML, and 0060's `validateTree` still refuses such nesting when a tree is saved. |
   | `summary-first`, `legend-first`, `caption-first` | error | warning | The order of first children is a content rule too; a missing summary or legend was already a warning. |
   | `contrast-unresolved` | error | warning | A colour the checker can't compute (a variable that comes to no colour in a mode, too many see-through gradients) is not known to fail 1.4.3: the text's contrast is checked by hand. Page colours (`colors`) that are colours but don't resolve in every mode are this warning too, on the page and on each text on them, instead of an `input` error that stopped the check. |
   | `focus-style` | error | warning | A hover style without a focus style of its own passes 2.4.7 as long as the browser's focus ring stays. |

   `contrast-unknown` (text over a background image) was already a warning and stays one.
3. **These stay errors**, as WCAG failures: `image-alt` (1.1.1), `link-name`, `link-empty`, `button-name`,
   `button-empty` (2.4.4, 4.1.2), `form-label` (1.3.1, 3.3.2, 4.1.2), `aria-hidden-focus` (4.1.2), `heading-empty`
   (a heading with nothing to describe, 1.3.1 and 2.4.6), `contrast` (1.4.3), and `focus-removed`: a style that takes
   the focus outline away with nothing else showing focus fails 2.4.7, whether or not there is a hover style. Also:
   - `control-keyboard`, an `<a>` without `href` that answers a click: a keyboard can't reach it (2.1.1, failure F42)
     and it is not exposed as a control (4.1.2, failure F59; the tree has no `role` attribute to make it one). It is a
     WCAG failure, not a choice, so it stays an error.
   - `duplicate-id`: a duplicated id makes a label's `for`, `aria-labelledby` or a cell's `headers` point at the
     wrong element (4.1.2, 1.3.1), which the naming rules, reading every element with the id, can't see; so it stays
     an error.
   - `id-reference`: a label, description or header cell that points at nothing (1.3.1, 4.1.2).
   - The checker failing closed on what it can't read (`input`, `too-large`, `component-missing`, `component-cycle`,
     `component-variant`, `internal`) and `truncated` among the errors: a page that can't be checked can't be shown to
     meet WCAG.
4. **Warnings still say how to fix them**, with the same messages, nodes and instances as before; only the severity
   moved. The editor lists them; the publish service ignores them (0065, point 7).

## Earlier decisions and what changes
- **0065**: points 4 and 6 and the *Choices made* on one `h1`, labelled navigations, a focus style wherever a hover
  style exists, a colour the checker can't resolve (and page colours that don't resolve) and nesting checked again on
  the rendered page change as above; the rest of its threat model holds. Its choice that an `a` answering a click
  without an `href` is an error stands, for the WCAG reasons in point 3.
- **0019** (WCAG 2.1 AA): unchanged; it is now exactly what blocks publishing.
- **0060** (the node tree): unchanged. `validateTree` still refuses nesting HTML forbids when a tree is saved; only the
  check again on the rendered page (after a component changed) is a warning.
- **0062** (styles): its threat model's last row, unreadable colours through variables, is still caught: a colour that
  resolves and fails is a `contrast` error; one that doesn't resolve is now a warning.

## Consequences
- More pages publish: a page with two `h1`s, a skipped heading level, unlabelled navigations, a hover style with the
  browser's focus ring, or colours the checker can't compute publishes, with the warnings shown in the editor.
- The editor should show warnings as prominently as before, since they are no longer forced; C8's publish dialog lists
  them (editor plan C8).
- Changing a severity is still one line in `rules.ts`; `check.test.ts` pins which rules are errors.

## Threat model
0065's threat model holds, but for these rows, which change:

| An attacker tries | What stops it now | Proven by |
| --- | --- | --- |
| Turning a contrast error into a warning by making the colours uncomputable (too many see-through gradients, a variable missing in one mode) | Nothing blocks it any more: Dimitri accepted that what the checker can't compute is the client's to check. It is never a silent pass: each text gets a `contrast-unresolved` warning, and a colour that does resolve and fails is still a `contrast` error | `styling.test.ts`: "reads a see-through gradient over what is below it, and warns about what it can't compute"; `check.test.ts`: "warns about page colours it can't resolve in every mode…" |
| Taking the focus outline away behind a hover style (now a warning) | `focus-removed` is still an error wherever the outline is taken away and nothing else shows focus, with or without a hover style | `styling.test.ts`: "doesn't count a focus style that only removes the outline" |
| Hiding a real WCAG failure behind a rule that became a warning (a link in a link that also has no name, an `h1` that is empty) | Each rule runs on its own: the WCAG rules (names, labels, alt, contrast, hidden focus, keyboard) report as errors whatever else is wrong | `check.test.ts`: "blocks only WCAG failures and what it can't read…"; each rule's tests |
| Lowering a WCAG rule to a warning by accident | `check.test.ts` lists every error rule; a severity changed without changing that list fails | `check.test.ts`: "blocks only WCAG failures and what it can't read…" |

## Revisit when
- WCAG 2.2 AA becomes SHADE's commitment (0019): its new criteria (focus not obscured, target size, 2.4.11 and 2.5.8)
  join the errors where the checker can see them.
- A client or Dimitri asks for a stricter house mode: a per-site option could turn warnings back into errors, without
  changing the table.
