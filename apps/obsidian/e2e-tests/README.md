# Obsidian desktop tests

The Obsidian store scanner skips `e2e-tests` so it won’t treat the desktop test runner as plugin code.

Linux only, for now. Each run starts its own hidden Xvfb display to keep windows off your desktop. Mac and Windows runs are refused. Use Node 22.12+ and pnpm. Install Xvfb and a version of util-linux that supports `setpriv --pdeathsig` (on Ubuntu, `sudo apt install xvfb util-linux`).

From the repository root, install dependencies and run the tests. The first run downloads FFmpeg, Obsidian, Datacore and a released plugin. Each app uses a temporary vault, profile, home and runtime directory. No account or Roam graph is needed.

```sh
pnpm install --frozen-lockfile
pnpm --filter @discourse-graphs/obsidian test:e2e
```

Allow **3 GB free** after installing dependencies. On Linux, downloads used 695 MB and one full run with videos, traces and the HTML report used 2.01 GB. With `E2E_TRACES=failures`, a passing run used 37 MB for results. Allow 1 GB including downloads in that mode, plus space for any failure traces.

Run the canvas file, skip design-specific tests or use a finished build with these commands.

```sh
pnpm --filter @discourse-graphs/obsidian test:e2e canvas --project=obsidian-latest
pnpm --filter @discourse-graphs/obsidian test:e2e --evergreen
pnpm --filter @discourse-graphs/obsidian test:e2e --build ./apps/obsidian/dist
```

Only file filters, `--project`, `-g`/`--grep`, `--list`, `--evergreen` and `--build` are accepted. Unset `PW_*` and `PLAYWRIGHT_*` variables except `PLAYWRIGHT_BROWSERS_PATH`. Bases is skipped on versions without that feature.

By default the suite builds in a temporary directory without the database or the development vault mirror. Use `--build` to skip compilation. Use trusted builds only. Obsidian runs them with your privileges and `--no-sandbox`. Setup checks plugin IDs and requested release versions and stages only `main.js`, `manifest.json` and `styles.css`. Downloaded plugins may omit CSS. Alternatively set `DG_PLUGIN_DIR` to its absolute path. To test a published plugin, set `DG_PLUGIN_VERSION` alone.

## Read the results

Each run prints its new folder under `apps/obsidian/e2e-tests/results/`. Set `DG_E2E_RESULTS` to a new or empty folder under `e2e-tests/` or outside the package. A live wrapper and its Xvfb display are required. See `versions.json` for the resolved app, installer and plugin versions. Open `report/index.html` or inspect `results.json` inside that folder. Videos, traces and console errors live under `artifacts/`. A closed app may have no trace or video. Set `E2E_TRACES=failures` to limit traces to failures and omit the HTML report.

Tests annotated `known bug` check the exact current symptom with ordinary assertions. A pass means the symptom reproduced and the surrounding data checks passed. One test pauses the clock before mouse-up and quits 40 ms of simulated page time after release, before the next save. A separate immediate quit runs on real time and prints whether the third stroke finished. Both a complete stroke and an unfinished prefix can occur there. If a bug is fixed, replace its check with the correct behavior and remove the annotation.

Uncaught page errors originating in Discourse Graphs fail the step or teardown. Other diagnostics are attached. The navigation test also checks for its expected host error.

## Clean up an interrupted run

If the runner dies, Linux sends SIGTERM to that run’s Xvfb and active command. Wait a few seconds. The runner prints `Results` and `Temporary files` at startup. The results folder’s `.run` file also lists both paths, the runner PID and the display PID. The temporary folder holds the build, vaults and profiles.

From the repository root, substitute the two exact paths printed for that run. Verify the run and its children have stopped and both paths match that run's printed paths and `.run`. If unsure, stop. Never remove a shared cache, parent folder or wildcard match.

```sh
results='apps/obsidian/e2e-tests/results/run-XXXXXX'
temp='/tmp/dg-XXXXXX'
cat "$results/.run"
ls -la -- "$results" "$temp"
rm -rI -- "$temp"
```

Keep the results for diagnosis. To discard a default run’s recordings and report too, use `rm -rI -- "$results"` after checking the path.

## Change the run

- `OBSIDIAN_VERSIONS` defaults to `1.7.4 latest`. Separate versions with spaces.
- Obsidian and plugin downloads use `~/.obsidian-cache`. Playwright stores FFmpeg in `~/.cache/ms-playwright` or `PLAYWRIGHT_BROWSERS_PATH`.
- `DG_LAST_RELEASE` selects the plugin for the upgrade and downgrade test. It defaults to `1.9.0`. The round trip is skipped when both requested releases resolve to the same version.
- `E2E_WORKERS` defaults to two. Use one on a busy machine.

## Add a workflow

Start with a similar test in `tests/`. Supply starting notes through `test.use({ vaultFiles })`. Use `step` for video captions and the actions in `support/actions.ts` to interact with the app. Check what the user sees and what was saved on disk. To exercise a restart, quit with `quitObsidian`, then call `reopenVault()`.
