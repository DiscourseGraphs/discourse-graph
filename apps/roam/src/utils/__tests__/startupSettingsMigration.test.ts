import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnloadArgs, RoamBasicNode } from "roamjs-components/types";

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
  createPage: vi.fn(),
  initObservers: vi.fn(),
  initPostHog: vi.fn(),
  initSchema: vi.fn(),
  internalError: vi.fn(),
  refreshConfigTree: vi.fn(),
  setupPullWatchOnSettingsPage: vi.fn(),
}));

vi.mock("roamjs-components/util", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runExtension: (run: unknown) => run,
}));
vi.mock("roamjs-components/dom", () => ({ addStyle: () => ({}) }));
vi.mock("roamjs-components/components/Toast", () => ({ render: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: mocks.getSetting }));
vi.mock("~/utils/internalError", () => ({ default: mocks.internalError }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: () => [] }));
vi.mock("roamjs-components/writes", () => ({ createPage: mocks.createPage }));
vi.mock("~/utils/refreshConfigTree", () => ({
  default: mocks.refreshConfigTree,
}));
vi.mock("~/utils/posthog", () => ({ initPostHog: mocks.initPostHog }));
vi.mock("~/components/settings/utils/init", () => ({
  initSchema: mocks.initSchema,
}));
vi.mock("~/components/settings/utils/pullWatchers", () => ({
  setupPullWatchOnSettingsPage: mocks.setupPullWatchOnSettingsPage,
}));
vi.mock("~/utils/initializeObserversAndListeners", () => ({
  initObservers: mocks.initObservers,
}));
vi.mock("~/utils/registerCommandPaletteCommands", () => ({
  registerCommandPaletteCommands: vi.fn(),
}));
vi.mock("~/utils/registerSlashCommands", () => ({
  registerSlashCommands: vi.fn(),
}));
vi.mock("~/utils/createSettingsPanel", () => ({
  createSettingsPanel: vi.fn(),
}));
vi.mock("~/utils/registerSmartBlock", () => ({ registerSmartBlock: vi.fn() }));
vi.mock("~/utils/graphViewNodeStyling", () => ({
  addGraphViewNodeStyling: vi.fn(),
}));
vi.mock("~/utils/setQueryPages", () => ({ setInitialQueryPages: vi.fn() }));
vi.mock("~/utils/syncDgNodesToSupabase", () => ({
  initializeSupabaseSync: vi.fn(),
  setSyncActivity: vi.fn(),
}));
vi.mock("~/utils/pluginTimer", () => ({ initPluginTimer: vi.fn() }));
vi.mock("~/components/BirdEatsBugs", () => ({ initFeedbackWidget: vi.fn() }));
vi.mock("~/components/DiscourseFloatingMenu", () => ({
  installDiscourseFloatingMenu: vi.fn(),
  removeDiscourseFloatingMenu: vi.fn(),
}));
vi.mock("~/components/LeftSidebarView", () => ({ mountLeftSidebar: vi.fn() }));
vi.mock(
  "~/components/AdvancedNodeSearchDialog/mountAdvancedSearchInSidebar",
  () => ({ initDockedSearchSidebarPersistence: vi.fn() }),
);

import loadExtension from "~/index";
import discourseConfigRef from "~/utils/discourseConfigRef";
import type { SettingsSnapshot } from "~/components/settings/utils/accessors";
import {
  GRAPH_MIGRATION_MARKER,
  PERSONAL_MIGRATION_MARKER,
} from "~/components/settings/utils/migrationMarkers";

const BLOCK_UIDS = {
  "Feature Flags": "feature-flags-uid",
  Global: "global-uid",
  "user-a": "personal-uid",
};
const INIT_SCHEMA_ERROR = new Error("settings page write failed");

const legacySetting = (text: string, value: string): RoamBasicNode => ({
  text,
  uid: `${text}-uid`,
  children: [{ text: value, uid: `${text}-value-uid`, children: [] }],
});

describe("settings at extension startup", () => {
  let graphMigrated: boolean;
  let personalMigrated: boolean;
  let legacyOptOut: boolean;
  let personalProps: Record<string, unknown>;
  let initSchemaSettled: boolean;
  let settingsReadsBeforeInitSchemaSettled: number;
  let nodeTypePages: [string, string][];

  const noteSettingsRead = (): void => {
    if (!initSchemaSettled) settingsReadsBeforeInitSchemaSettled += 1;
  };

  const migrationCompletes = async (): Promise<unknown> => {
    await Promise.resolve();
    graphMigrated = true;
    personalMigrated = true;
    personalProps = { "Disable product diagnostics": legacyOptOut };
    initSchemaSettled = true;
    return { blockUids: BLOCK_UIDS, nodePageUids: {} };
  };
  const migrationDoesNotComplete = async (): Promise<unknown> => {
    await Promise.resolve();
    initSchemaSettled = true;
    return { blockUids: BLOCK_UIDS, nodePageUids: {} };
  };
  const initSchemaRejects = async (): Promise<unknown> => {
    await Promise.resolve();
    initSchemaSettled = true;
    throw INIT_SCHEMA_ERROR;
  };

  const load = (): Promise<unknown> =>
    (loadExtension as unknown as (args: OnloadArgs) => Promise<unknown>)({
      extensionAPI: {},
    } as OnloadArgs);

  const startupSnapshot = (): SettingsSnapshot =>
    (mocks.initObservers.mock.calls[0]?.[0] as { settings: SettingsSnapshot })
      .settings;

  beforeEach(() => {
    vi.clearAllMocks();
    graphMigrated = false;
    personalMigrated = false;
    legacyOptOut = false;
    personalProps = { "Disable product diagnostics": false };
    initSchemaSettled = false;
    settingsReadsBeforeInitSchemaSettled = 0;
    discourseConfigRef.tree = [legacySetting("trigger", "legacy-trigger")];
    mocks.initSchema.mockImplementation(migrationCompletes);
    mocks.refreshConfigTree.mockImplementation(noteSettingsRead);
    nodeTypePages = [["claim-uid", "discourse-graph/nodes/Claim"]];
    mocks.createPage.mockImplementation(({ uid }: { uid: string }) =>
      Promise.resolve(uid),
    );
    mocks.initObservers.mockReturnValue({
      observers: [],
      listeners: {},
      cleanups: [],
    });
    mocks.getSetting.mockImplementation((key: string, defaultValue) => {
      noteSettingsRead();
      if (key === PERSONAL_MIGRATION_MARKER) return personalMigrated;
      if (key === "disallow-diagnostics") return legacyOptOut;
      return defaultValue as unknown;
    });
    (globalThis as { document: unknown }).document = {
      addEventListener: vi.fn(),
      querySelector: () => null,
    };
    (globalThis as { window: unknown }).window = {
      addEventListener: vi.fn(),
      roamjs: { loaded: new Set(), extension: {} },
      roamAlphaAPI: {
        user: { uid: () => "user-a" },
        data: {
          async: { fast: { q: () => Promise.resolve(nodeTypePages) } },
          fast: {
            q: () => nodeTypePages.map(([uid, title]) => [uid, title, null]),
          },
        },
        pull: () => {
          noteSettingsRead();
          return {
            ":block/children": [
              { ":block/string": "Feature Flags", ":block/props": {} },
              {
                ":block/string": "Global",
                ":block/props": { Trigger: "props-trigger" },
              },
              { ":block/string": "user-a", ":block/props": personalProps },
              ...(graphMigrated
                ? [{ ":block/string": GRAPH_MIGRATION_MARKER }]
                : []),
            ],
          };
        },
      },
    };
  });

  it("migrates before the first settings read, so startup reads block props", async () => {
    await load();

    expect(settingsReadsBeforeInitSchemaSettled).toBe(0);
    expect(mocks.refreshConfigTree).toHaveBeenCalled();
    expect(startupSnapshot().globalSettings.Trigger).toBe("props-trigger");
    expect(mocks.initPostHog).toHaveBeenCalledOnce();
    expect(mocks.setupPullWatchOnSettingsPage).toHaveBeenCalledWith(BLOCK_UIDS);
  });

  it.each([
    {
      outcome: "resolves without migrating",
      initSchema: migrationDoesNotComplete,
      watchedBlockUids: BLOCK_UIDS,
      reports: [],
    },
    {
      outcome: "rejects",
      initSchema: initSchemaRejects,
      watchedBlockUids: {},
      reports: [
        expect.objectContaining({
          error: INIT_SCHEMA_ERROR,
          sendEmail: false,
        }) as unknown,
      ],
    },
  ])(
    "loads block props when initSchema $outcome",
    async ({ initSchema, watchedBlockUids, reports }) => {
      mocks.initSchema.mockImplementation(initSchema);

      expect(await load()).toEqual(
        expect.objectContaining({ unload: expect.any(Function) as unknown }),
      );

      expect(settingsReadsBeforeInitSchemaSettled).toBe(0);
      expect(startupSnapshot().globalSettings.Trigger).toBe("props-trigger");
      expect(mocks.setupPullWatchOnSettingsPage).toHaveBeenCalledWith(
        watchedBlockUids,
      );
      expect(
        mocks.internalError.mock.calls.map(([report]) => report as unknown),
      ).toEqual(reports);
    },
  );

  it.each([
    ["the migration completes", false, migrationCompletes],
    ["the migration does not complete", false, migrationDoesNotComplete],
    ["initSchema rejects", false, initSchemaRejects],
    [
      "another user migrated the graph and this user's migration does not complete",
      true,
      migrationDoesNotComplete,
    ],
  ])(
    "does not start PostHog for a user who opted out in the legacy store when %s",
    async (_scenario, migratedByAnotherUser, initSchema) => {
      legacyOptOut = true;
      graphMigrated = migratedByAnotherUser;
      mocks.initSchema.mockImplementation(initSchema);

      await load();

      expect(mocks.initPostHog).not.toHaveBeenCalled();
    },
  );

  it("creates no default node types on an unmigrated graph with legacy node type pages when initSchema fails", async () => {
    mocks.initSchema.mockImplementation(initSchemaRejects);

    await load();

    expect(mocks.createPage).not.toHaveBeenCalled();
  });

  it.each([
    ["their migration does not complete", false, migrationDoesNotComplete],
    ["initSchema rejects", false, initSchemaRejects],
    [
      "another user migrated the graph and theirs does not complete",
      true,
      migrationDoesNotComplete,
    ],
  ])(
    "starts PostHog for a user who did not opt out even when %s",
    async (_scenario, migratedByAnotherUser, initSchema) => {
      graphMigrated = migratedByAnotherUser;
      mocks.initSchema.mockImplementation(initSchema);

      await load();

      expect(mocks.initPostHog).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [false, 1],
    [true, 0],
  ])(
    "follows a collaborator's own migrated opt-out on their first load of a graph another user migrated (opted out: %s)",
    async (optedOut, postHogStarts) => {
      graphMigrated = true;
      legacyOptOut = optedOut;

      await load();

      expect(
        startupSnapshot().personalSettings["Disable product diagnostics"],
      ).toBe(optedOut);
      expect(mocks.initPostHog).toHaveBeenCalledTimes(postHogStarts);
    },
  );

  it("leaves a graph with Query Builder loaded unmigrated and unread", async () => {
    (
      window as unknown as { roamjs: { loaded: Set<string> } }
    ).roamjs.loaded.add("query-builder");

    await load();

    expect(mocks.initSchema).not.toHaveBeenCalled();
    expect(settingsReadsBeforeInitSchemaSettled).toBe(0);
    expect(mocks.initPostHog).not.toHaveBeenCalled();
  });
});
