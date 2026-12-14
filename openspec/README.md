# OpenSpec pilot for Q1 2027

**An archived change records what we agreed to at the start of a project. It does not mean the work is complete.** We keep that record intact so we can see how the plan changed without maintaining a second set of current requirements.

For current scope and progress, follow the Linear link in the proposal. Read the relevant ticket and its decision threads. Check the code and tests for implemented behavior. The task checkboxes in the archive reflect the original plan.

## Review the draft in Roam

Keep the full draft on the project’s Roam page. Mark the current version and use the Linear Comments extension to discuss specific blocks. Update those blocks as decisions are made. Keep earlier drafts in Roam.

## Archive the agreed scope

Prepare the agreed proposal, design, tasks and capability specs in `openspec/changes/<change-name>/`. Include the agreement date and links to the reviewed Roam draft and Linear project in the proposal.

From the repo root, run these commands with the OpenSpec CLI. This example uses the Headless DG retrieval API and MCP v0 change name.

```sh
openspec validate headless-mcp-retrieval --strict
openspec archive headless-mcp-retrieval --skip-specs
```

Resolve any validation errors before archiving. Expect a warning about unfinished tasks. Confirm once the team agrees on the scope. The archive date records when we saved the plan.

Check that the change moved to `openspec/changes/archive/YYYY-MM-DD-headless-mcp-retrieval/` and that `openspec/specs/` stayed empty apart from its placeholder. Commit the dated folder. We skip the usual update to live specs during the pilot.

## Track changes in Linear

Match tasks to existing tickets and create any missing ones. Link each ticket to the relevant section at the merged commit. If scope or expected behavior changes, open one thread per decision on the affected ticket. Once agreed, update the ticket body and link to the decision. Leave the archive unchanged.
