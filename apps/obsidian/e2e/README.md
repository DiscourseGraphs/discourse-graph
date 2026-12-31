# Obsidian desktop tests

Run these commands from the repository root with Node 22.12 or newer and pnpm. The first run downloads Obsidian, its installer, Datacore and a released Discourse Graph plugin. Each test uses temporary vaults and profiles. No account or Roam graph is needed.

```sh
pnpm --filter @discourse-graphs/obsidian test:e2e
pnpm --filter @discourse-graphs/obsidian test:e2e --evergreen
pnpm --filter @discourse-graphs/obsidian test:e2e --build ./apps/obsidian/dist
pnpm --filter @discourse-graphs/obsidian test:e2e canvas --project=obsidian-latest
```

Use a desktop session or run under Xvfb on Linux. Keep the pointer away from the test windows during drags. The test app limits Chromium host lookups but still permits canvas icons from cdn.tldraw.com.

By default the suite builds the working tree without the database or the development vault mirror. Use `--build` with a folder containing `main.js`, `manifest.json` and the plugin styles to skip compilation. Alternatively set `DG_PLUGIN_DIR` to its absolute path. To test a published plugin, set `DG_PLUGIN_VERSION` alone.

The full run includes UI-specific tests. `--evergreen` skips those tagged `@follows-the-design`. Other arguments pass through to Playwright. Bases is skipped on Obsidian versions without that feature.

## Read the results

Open `apps/obsidian/e2e/results/report/index.html` or inspect `results.json` in the results folder. Each run reuses that folder. Set `DG_E2E_RESULTS` to a fresh absolute path to keep multiple runs. Videos, traces and console errors live under `artifacts/`. A closed app may have no trace or video. Set `E2E_TRACES=failures` to limit traces to failures and omit the HTML report.

Tests annotated `known bug` check the exact current symptom with ordinary assertions. A pass means the symptom reproduced and the surrounding data checks passed. For the quit race, a fully saved stroke also passes without the annotation. If a bug is fixed, replace its check with the correct behavior and remove the annotation.

## Change the run

- `OBSIDIAN_VERSIONS` defaults to `1.7.4 latest`. Separate versions with spaces.
- `OBSIDIAN_CACHE` defaults to `~/.obsidian-cache` and stores app and plugin downloads.
- `DG_LAST_RELEASE` selects the plugin for the upgrade and downgrade test. It defaults to `1.9.0`.
- `E2E_WORKERS` defaults to two. Use one on a busy machine.

## Add a workflow

Start with a similar test in `tests/`. Supply starting notes through `test.use({ vaultFiles })`. Use `step` for video captions and the actions in `support/actions.ts` to interact with the app. Check what the user sees and what was saved on disk. To exercise a restart, quit with `quitObsidian`, then call `reopenVault()`.
