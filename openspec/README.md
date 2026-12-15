# OpenSpec pilot through Q1 2027

**We review drafts in Roam. GitHub records what we agreed to at the start. Linear tells us what to build now.**

We save one dated snapshot per project in `openspec/snapshots/`. We leave it unchanged so we can compare the original plan with later decisions. Check Linear for current requirements and progress. The task checkboxes in a snapshot reflect the starting plan.

## Review the draft in Roam

Keep the full spec on the project’s Roam page. Mark the current draft clearly. Revise it in place or keep earlier versions in Roam for comparison. You can use the Linear Comments extension to discuss a specific block and update it once the team agrees.

Tailor the review to the audience. For example, show the pilot team a walkthrough and ask engineers to check the underlying requirements and edge cases. Link back to the same Roam blocks. Record what you shared, with whom and what helped.

## Merge the agreed snapshot

Once the team agrees, copy the proposal, design, tasks and capability specs into `openspec/snapshots/<project-name>/`. Keep earlier drafts in Roam. In `proposal.md`, record the agreement date and product version, then link to the agreed Roam draft and the Linear project.

For example, the Headless DG retrieval API and MCP v0 snapshot would look like this.

```text
openspec/snapshots/headless-mcp-retrieval/
  proposal.md
  design.md
  tasks.md
  specs/
    headless-retrieval-api/spec.md
    discourse-retrieval/spec.md
    agent-read-access/spec.md
    discourse-mcp/spec.md
```

## Track decisions in Linear

Match tasks to existing tickets and create any missing ones. Link each ticket to the relevant section of the snapshot at the merged commit.

If scope, expected behavior or acceptance criteria change, start one comment thread per decision on the affected ticket. Pause only the work that depends on the answer. Once the team agrees, update the ticket body and link to the decision. Routine implementation choices don’t need a thread.
