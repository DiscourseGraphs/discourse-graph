# Images in the public node reader

| Published content     | Image resolution                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roam Markdown         | The image destination, including its query string, matches the note's published `FileReference.filepath`. The reader loads the copied Storage object by its hash. |
| Obsidian Markdown     | A vault-relative Markdown destination matches the recorded link. The reader also tries the percent-decoded Markdown path for spaces and other encoded characters. |
| Obsidian image embeds | A raster `![[path]]` or `![[path\|label]]` uses the recorded link verbatim. A size suffix such as `\|300` keeps the path as the fallback label.                   |

An unrecorded image keeps its alt text or embed label. This includes external images and older Obsidian records that stored a resolved vault path different from the link in the note. Republishing in Obsidian records the link itself. The reader also falls back when anonymous Storage access fails, the object is missing, the type is unsupported, or the page's 1.5 MiB inline image budget is exhausted. PNG, JPEG, GIF, WebP and AVIF are eligible.

The reader uses the same anonymous publication permissions for all visitors. It reads the private `assets` bucket with the publishable key, with no redirects or browser cookies. The reader's image policy permits only inline data. Publisher destinations never become image requests, so this feature does not need a change to the shared session handoff.

## Browser checks

- Open encoded public Roam and Obsidian links in a fresh browser context. Check that the published raster images decode and that an Obsidian vault-relative embed displays the intended object.
- Open notes with missing objects and unmatched embeds. Check that their labels remain visible and no external image requests are sent.
- Repeat with a signed-in reader. Check that the session cookies stay the same and the reader sends no request to `/auth/token`.
- Open an unpublished note's encoded link while signed out and verify that access is denied.
