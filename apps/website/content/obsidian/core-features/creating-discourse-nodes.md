---
title: "Creating discourse nodes"
date: "2025-01-01"
author: ""
published: true
---

Discourse nodes are Obsidian notes with Discourse Graph metadata (node type, relations, etc.). You can create them from selected text, from scratch, by converting an embedded image, by converting an existing note, from node tags, or from a canvas.

## Create a discourse node from selected text

When you start from a selection, the plugin opens the **Create discourse node** modal pre-filled with the selected text.

### Option A: Hotkey (node type picker)

1. Select text in your note
2. Press your configured hotkey (default is `\`)
3. Pick a node type in the popup
4. Review and confirm in the **Create discourse node** modal

![hotkey](/docs/obsidian/hot-key-create-node.png)

### Option B: Right-click menu (“Turn into discourse node”)

1. Select text in your note
2. Right-click the selection
3. Choose a node type under **Turn into discourse node**
4. Review and confirm in the **Create discourse node** modal

![right-click](/docs/obsidian/right-click-create-node.png)

### Option C: Command palette (“Create discourse node”)

1. Select text in your note (optional)
2. Open the command palette
3. Run **Create discourse node**
4. Review and confirm in the **Create discourse node** modal

![command](/docs/obsidian/command-create-node.png)

- **Content field**: Auto-resizes as you type and enforces Obsidian’s filename byte
  limit.
- **Type field**: In create mode, you can change the node type until you confirm.
- **Search existing nodes**: In most create flows, typing shows matching existing
  nodes; selecting one inserts it instead of creating a new file.
  - The file explorer **Convert into** flow disables this search.
- **Relationship with “…”** (optional): If you start from a note that is itself a
  discourse node, you can relate the new node to it. See
  [Relate a new node to the note you created it from](#relate-a-new-node-to-the-note-you-created-it-from).
- **Insert backlink** (optional): In create mode, you can choose whether the plugin
  inserts a backlink in the current note when you confirm.

## Convert an embedded image into a discourse node

For images embedded in a note (for example `![[photo.png]]`):

1. Open the note in **Live Preview** or **Reading** view
2. Click the embedded image (the **Convert to node** button appears on the embed, similar to Obsidian’s edit-block control)
3. Click **Convert to node**
4. In the **Create discourse node** modal, choose a node type, enter a title, and click **Confirm**

The plugin creates the discourse node, adds the image to that node’s note, and replaces the embed in your current note with a link to the new node.

![image-convert](/docs/obsidian/image-embed-create-node.png)

## Convert an existing page into a discourse node

If a page is not already a discourse node, you can convert it.

1. In the file explorer, right-click a note
2. Choose **Convert into**, then pick a node type
3. Review and confirm in the **Modify discourse node** modal

Note: In this flow, the modal is **create-only** (it does not offer “search existing nodes”) because the intent is to convert the current file into a new discourse node.

![file-explorer-convert](/docs/obsidian/file-explorer-convert.png)

You can perform the same function from the file menu
![file-menu](/docs/obsidian/file-menu-convert-2.png)

To convert many notes at once, see [Bulk identify discourse nodes](/docs/obsidian/advanced-features/bulk-identify-discourse-nodes).

## Create nodes from node tags

If you use [node tags](/docs/obsidian/core-features/node-tags), you can hover a tag and click **Create [Node type]** to open the modal.

![On hover](/docs/obsidian/on-hover-node-tag.png)

## Create nodes from a canvas

On a Discourse Graph canvas, creating a node opens the same modal, and then adds the node as a new canvas shape.

See [Add a discourse node to canvas](/docs/obsidian/core-features/canvas#add-a-discourse-node-to-canvas).

## Relate a new node to the note you created it from

When you create a node from a note that is already a discourse node, the **Create discourse node** modal adds a **Relationship with “…”** dropdown. It is pre-filled with a relationship between the two node types, so you can create the node and the relationship in one step — but nothing is saved until you confirm, and you can pick **No relation** if you only want the node.

For example, with the [base grammar](/docs/obsidian/fundamentals/base-grammar), Evidence is _derived from_ Source, so turning a selection inside a `SRC` note into an `EVD` node offers that relationship by default.

![relationship pre-filled on create](/docs/obsidian/relationship-on-create.png)

- The dropdown lists the relationships you have defined between the two node types and pre-selects the first. Change it if more than one applies.
- It also applies when you pick an existing node from the modal's search instead of creating one.
- It does not appear if the current note is not a discourse node, or if no relationship connects the two node types.

## Node templates

When creating a node, if you've configured a [template for that node type](/docs/obsidian/configuration/node-types-templates#working-with-templates), the template content will be automatically applied to the new node.

The new note goes into the folder set for its node type, or the [default discourse nodes folder](/docs/obsidian/configuration/general-settings#discourse-nodes-folder-path) if the type has no folder set.

## Related

After creating nodes:

- [Create relationships between nodes](/docs/obsidian/core-features/creating-discourse-relationships)
- [Explore your graph on the canvas](/docs/obsidian/core-features/canvas)
