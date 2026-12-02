---
title: "Sharing Your Discourse Graph"
date: "2025-01-01"
author: ""
published: true
---

You can export your discourse graph as a whole, or from queries of your graph, to archive your most important notes, or share them with others.

From Roam’s command palette, run **DG: Export - Current page** or **DG: Export - Discourse graph**, then choose a format.

![](/docs/roam/command-palette-export.png)

Demo:

[https://www.loom.com/share/ca222cb93efb4ed890b4c9e91f05db52](https://www.loom.com/share/ca222cb93efb4ed890b4c9e91f05db52)

## Export Options

To customize Markdown exports, open **Global Settings → Export** in the Discourse Graph settings. If your settings have a **Preferences** section, open **Export options** on the export dialog’s **Export** tab instead.

Here is a brief explanation of each option:

`Max filename length`

- limits the length of exported filenames when your node titles are long.

`Remove special characters`

- removes all "special characters" that may lead to trouble for filenames in different operating systems, such as `?` (not allowed on Windows) or `/` (denotes file/folder boundaries).

`Frontmatter`

- specifies what properties to add to the YAML.

- By default, the properties are:
  - `title: {text}`
  - `url` (the Roam page URL)
  - `author: {author}`
  - `date: {date}`

- You can add properties as key-value pairs in the same format:
  - ![](/docs/roam/settings-export-frontmatter.png)

`Resolve block references` and `Resolve block embeds`

- control whether you want to resolve block references/embeds in your export. You can keep this turned off if you are unsure of the privacy implications of references/embeds.

`Link type`

- lets you choose **wikilinks**, **alias** (a Markdown link to the exported page), or **roam url** (a link back to Roam) for page references.

## Example

Here is an example of a discourse graph exported to Obsidian-compatible markdown: [https://publish.obsidian.md/joelchan-notes](https://publish.obsidian.md/joelchan-notes)
