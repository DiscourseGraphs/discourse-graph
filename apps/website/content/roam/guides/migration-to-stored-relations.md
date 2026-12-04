---
title: "Migration to stored relations"
date: "2025-01-01"
author: ""
published: true
---

Stored relations make relations load faster and more reliably. Discourse Graph installs as of v0.18.0 use them by default. Older installs need a one-time migration that copies existing pattern-based relations into the new format.

This guide covers the one-time migration for older installs. If you're new to stored relations, start with the [stored relations overview](/docs/roam/fundamentals/grammar/stored-relations).

## Turn on stored relations for an existing install

1. Run **DG: Open - Discourse settings** from Roam’s command palette.
2. Open **Personal Settings → Home**. If your settings have a **Preferences** section, open **Preferences → General** instead.
3. Turn on **Enable stored relations**.

When you turn this on for an older install, you'll be shown a migration step for your graph.

## Migrate your existing relations

Choose **Activate and Migrate**. If your graph already has stored relations, choose **Migrate again and Reactivate** to pick up any newer pattern-based relations. Choose **Reactivate without Migration** to resume using the stored relations already in the graph.

What to expect:

- It may take a few minutes
- Roam may feel frozen while it runs (this is expected)
- You **can** work in **another Roam window** during the migration
- When it finishes, you can continue working normally

## When should I run migration again?

You only need to run migration again if:

- Relations were created while stored relations were turned off
- Your team is transitioning gradually and some people are still using the older relation method

## Multi-user graphs

Migration runs **per graph**, but the stored relations toggle is **per user**. During rollout, it's possible for teammates to be in different modes.

If some users are still using the older relation method, running migration again later helps ensure you see the most up-to-date relations.

### What each user sees

#### If you do NOT opt in

- You can keep using **patterns** to create relations
- The overlay will search **only pattern-based** relations
- You **will not** see stored relations

#### If you DO opt in

- You will see **only stored** relations
- You **will not** see pattern-based relations

### Re-running migration (multi-user / mixed mode)

You can run migration **multiple times**.

This matters if:

- Some users are still creating **pattern-based** relations
- Other users are already using **stored** relations

In that case, stored-relations users must re-run migration to "catch up," otherwise:

- They won't see new pattern-based relations created since the last migration

#### Important edge case

If you:

1. Delete a **stored** relation that originally came from a pattern, and then
2. Re-run migration

... it will be **re-created** from the still-existing pattern.

### For the technically inclined

Stored relations are implemented as:

- `roam/js/discourse-graph/relations`

Each relation is a **block**, with relation data stored in the block's **hidden properties**.
