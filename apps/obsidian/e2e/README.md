# Obsidian desktop tests

Run these commands from the repository root with Node 22.12 or newer and pnpm. The first run downloads Obsidian, its installer, Datacore and a released Discourse Graph plugin. Each test uses temporary vaults and profiles. No account or Roam graph is needed.

```sh
pnpm --filter @discourse-graphs/obsidian exec playwright install ffmpeg
pnpm --filter @discourse-graphs/obsidian test:e2e
pnpm --filter @discourse-graphs/obsidian test:e2e --evergreen
pnpm --filter @discourse-graphs/obsidian test:e2e --build ./apps/obsidian/dist
pnpm --filter @discourse-graphs/obsidian test:e2e canvas --project=obsidian-latest
```

Use a desktop session or run under Xvfb on Linux. Keep the pointer away from the test windows during drags. The test app limits Chromium host lookups but still permits canvas icons from cdn.tldraw.com.

Each Linux app has a private home and runtime directory. On macOS and Windows, quit your own Obsidian first or set `DG_ALLOW_OPEN_OBSIDIAN=1` to override the check. The test app may take over `obsidian://` links on those systems. Start your own Obsidian once to set them back. Neither platform has been tested, including the macOS path that asks Electron to quit the app directly.

By default the suite builds in a temporary directory without the database or the development vault mirror. Use `--build` to skip compilation. Only `main.js`, `manifest.json` and `styles.css` from a `discourse-graphs` build are copied. Alternatively set `DG_PLUGIN_DIR` to its absolute path. To test a published plugin, set `DG_PLUGIN_VERSION` alone.

The full run includes UI-specific tests. `--evergreen` skips those tagged `@follows-the-design`. Playwright output, config and reporter overrides are disabled. Unset `PLAYWRIGHT_HTML_OUTPUT_DIR` and `PLAYWRIGHT_HTML_REPORT`. Bases is skipped on Obsidian versions without that feature.

## Read the results

Each run prints its new folder under `apps/obsidian/e2e/results/`. Set `DG_E2E_RESULTS` to choose a new or empty folder elsewhere. Open `report/index.html` or inspect `results.json` inside that folder. Videos, traces and console errors live under `artifacts/`. A closed app may have no trace or video. Set `E2E_TRACES=failures` to limit traces to failures and omit the HTML report.

Tests annotated `known bug` check the exact current symptom with ordinary assertions. A pass means the symptom reproduced and the surrounding data checks passed. For the quit race, a fully saved stroke also passes without the annotation. If a bug is fixed, replace its check with the correct behavior and remove the annotation.

## Change the run

- `OBSIDIAN_VERSIONS` defaults to `1.7.4 latest`. Separate versions with spaces.
- `OBSIDIAN_CACHE` defaults to `~/.obsidian-cache` and stores app and plugin downloads.
- `DG_LAST_RELEASE` selects the plugin for the upgrade and downgrade test. It defaults to `1.9.0`.
- `E2E_WORKERS` defaults to two. Use one on a busy machine.

## Add a workflow

Start with a similar test in `tests/`. Supply starting notes through `test.use({ vaultFiles })`. Use `step` for video captions and the actions in `support/actions.ts` to interact with the app. Check what the user sees and what was saved on disk. To exercise a restart, quit with `quitObsidian`, then call `reopenVault()`.
