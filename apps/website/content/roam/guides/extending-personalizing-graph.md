---
title: "Extending and personalizing your Discourse Graph"
date: "2025-01-01"
author: ""
published: true
---

This page covers ways to extend and personalize Discourse Graph beyond the default setup.

## Add a custom node type

If you compare models across papers, you can give each model its own page with the same title format and a place to record its assumptions.

1. From Roam’s command palette, run **DG: Open - Discourse settings** and select **Grammar → Nodes**.
2. Enter `Model` and click **Add node**. The default title format for this type is `[[MOD]] - {content}`.
3. Select **Model** in the list. To give new model pages a starting block, open **Template** and enter `Assumptions`. In the layout with a **Creation** section, choose **Edit template** there.
4. Close settings, focus an empty block, and run **DG: Create/Insert discourse node**. Choose **Model** under **Node Type**, enter `Logistic growth` under **Content**, and click **Confirm**.

Follow the link in the block to open `[[MOD]] - Logistic growth`. The new page contains the **Assumptions** block from your template.

Deleting a node type also deletes the relation definitions that use it. Roam lists those definitions before you confirm.

## Stored relations

If you want to use the current relation workflow, start with the
[Stored relations](/docs/roam/fundamentals/grammar/stored-relations) guide.

## Pattern relation legacy

Discourse Graph used to rely much more heavily on query-based pattern relations. The videos below are older examples of that legacy workflow.

Note:

- They use the legacy query-based pattern-relations workflow
- They show an older UI that does not match the current product

Some users extended the grammar quite extensively. For example, here is a video from a user who extended the grammar to cover structured international law research:

[https://www.youtube.com/watch?v=rST7cKMO_Ds](https://www.youtube.com/watch?v=rST7cKMO_Ds)

Others also extended the grammar to integrate results from their own experiments and contextualize each new result against earlier research.

For example, here is a demo of creating a "consistent with" relation pattern that recognizes when two pieces of evidence both support the same thing:

[https://www.loom.com/share/cb9e526a98764e95a459a6db2b66e46a](https://www.loom.com/share/cb9e526a98764e95a459a6db2b66e46a)

If you want to explore or understand that legacy workflow, it will be useful to [learn more about the extension grammar](/docs/roam/fundamentals/grammar).
