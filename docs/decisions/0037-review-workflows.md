# 0037 — Review workflows

**Status: Accepted**

Roadmap step 14.3, chosen by Dimitri in October 2026: "a role that writes but cannot publish, 'submit for review',
approve or send back with a comment, in the same comparison as the AI change review (which becomes one case of it)."

## Decision
- **Who writes, who publishes.** A role that may update a page or a collection's entries but not publish them (a
  custom role, decision 0036) gets **Submit for review** where others have *Publish*, with an optional note.
- **A review request is about one version**: the latest version when it is submitted. At most one pending request
  per page or entry; submitting again replaces it. Editing after submitting is allowed; the reviewer sees that the
  item changed since, and approving still publishes the version that was submitted and reviewed.
- **Reviewers are those who may publish it.** The **Reviews** screen lists what they may publish and is waiting:
  - review requests, with the note, who submitted and when;
  - the AI's changes that nobody reviewed yet (the AI change review becomes one case of reviewing: same list, same
    comparison).
  Each opens in the same comparison, field by field and block by block, with the live version (or, for AI changes,
  the version before).
- **Approve** publishes the submitted version (the AI's version, for AI changes) as the reviewer, with an optional
  comment. **Send back** needs a comment and publishes nothing; for AI changes the counterpart is *Revert*, as
  before.
- **The writer sees the outcome** in the editor: pending, approved, or sent back with the comment. A sidebar badge
  counts what waits for the reviewer.
- Everything is audited: `reviews.submit`, `reviews.approve`, `reviews.send-back`, `reviews.withdraw`, and the
  publish itself as the reviewer's.

## Not now
- Email notifications to reviewers and writers (the badge and the editor show the state).
- Reviewing several items as one (that is a release, 14.4).

## Consequences
- New table `review_requests`; routes under `/api/reviews`.
- The AI changes screen stays for the history of AI changes; reviewing them also happens on the Reviews screen.
