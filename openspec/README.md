# OpenSpec pilot through Q1 2027

**We review drafts in Roam. GitHub records what we agreed to at the start. Linear tells us what to build now.**

For each project, **only the dated snapshot goes into `main`**. OpenSpec calls a proposed set of requirements a “change.” The `changes/` directory is part of its standard layout.

| Path                                                 | Purpose                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `openspec/changes/<change-name>/`                    | Temporary local folder for validation and archiving. Leave it out of commits.           |
| `openspec/changes/archive/YYYY-MM-DD-<change-name>/` | The agreed starting scope. Merge it once and leave it unchanged.                        |
| `openspec/specs/`                                    | OpenSpec’s live specs. We leave this empty apart from the placeholder during the pilot. |

Archiving means we agreed on the scope. Work may still be underway. Check the Linear tickets for progress, even if the archived tasks are unchecked.

## Review the draft in Roam

Keep the full spec on the project’s Roam page. Mark the current draft clearly. Revise it in place or keep earlier versions in Roam for comparison. You can use the Linear Comments extension to discuss a specific block and update it once the team agrees.

Tailor the review to the audience. For example, show the pilot team a walkthrough and ask engineers to check the underlying requirements and edge cases. Link back to the same Roam blocks. Record what you shared, with whom and what helped.

## Merge the agreed snapshot

Once the team agrees, prepare the proposal, design, tasks and capability specs locally. Include the agreement date and links to the reviewed Roam draft and Linear project in the proposal.

For example, for the Headless DG retrieval API and MCP v0, put the agreed files in `openspec/changes/headless-mcp-retrieval/`. From the repo root, validate the change and resolve any errors before archiving.

```sh
openspec validate headless-mcp-retrieval --strict
openspec archive headless-mcp-retrieval --skip-specs
```

Expect a warning if tasks are unfinished. Confirm the archive and check that OpenSpec moved the files into `openspec/changes/archive/YYYY-MM-DD-headless-mcp-retrieval/`. The date is the archive date. Verify that `openspec/specs/` is unchanged, then commit only the dated folder.

## Track decisions in Linear

Match tasks to existing tickets and create any missing ones. Link each ticket to the relevant section of the snapshot at the merged commit.

If scope, expected behavior or acceptance criteria change, start one comment thread per decision on the affected ticket. Pause only the work that depends on the answer. Once the team agrees, update the ticket body and link to the decision. Routine implementation choices don’t need a thread.
