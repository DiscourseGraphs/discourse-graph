import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
  sendErrorEmail: vi.fn(),
  posthog: {
    capture: vi.fn(),
    captureException: vi.fn(),
    identify: vi.fn(),
    init: vi.fn(),
    register_for_session: vi.fn(),
  },
}));

vi.mock("posthog-js", () => ({ default: mocks.posthog }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: mocks.getSetting }));
vi.mock("~/utils/sendErrorEmail", () => ({ default: mocks.sendErrorEmail }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));

import { PERSONAL_MIGRATION_MARKER } from "~/components/settings/utils/migrationMarkers";

const MIGRATION_ERROR = new Error("personal settings write failed");

const loadReporting = async () => {
  const { default: internalError } = await vi.importActual<
    typeof import("~/utils/internalError")
  >("~/utils/internalError");
  const { initPostHog } =
    await vi.importActual<typeof import("~/utils/posthog")>("~/utils/posthog");
  return { internalError, initPostHog };
};

describe("product diagnostics before and after this user's personal migration", () => {
  let personalMigrated: boolean;
  let legacyOptOut: boolean | undefined;
  let personalOptOut: boolean;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    personalMigrated = false;
    legacyOptOut = false;
    personalOptOut = false;
    mocks.sendErrorEmail.mockResolvedValue(undefined);
    mocks.getSetting.mockImplementation((key: string, defaultValue) => {
      if (key === PERSONAL_MIGRATION_MARKER) return personalMigrated;
      if (key === "disallow-diagnostics") {
        return legacyOptOut ?? (defaultValue as unknown);
      }
      return defaultValue as unknown;
    });
    mocks.posthog.init.mockImplementation(
      (
        _token: string,
        config: { loaded: (client: typeof mocks.posthog) => void },
      ) => config.loaded(mocks.posthog),
    );
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        graph: { isEncrypted: false, type: "hosted", name: "test-graph" },
        user: { uid: () => "user-a" },
        pull: () => ({
          ":block/children": [
            {
              ":block/string": "user-a",
              ":block/props": { "Disable product diagnostics": personalOptOut },
            },
          ],
        }),
      },
    };
  });

  it("never captures, holds or emails a report from a user who opted out in the legacy store while their personal migration has not completed", async () => {
    legacyOptOut = true;
    const { internalError, initPostHog } = await loadReporting();

    internalError({ error: MIGRATION_ERROR, type: "DG Block Props Migration" });
    initPostHog();

    expect(mocks.posthog.captureException).not.toHaveBeenCalled();
    expect(mocks.sendErrorEmail).not.toHaveBeenCalled();
  });

  it("never captures, holds or emails a report from a user whose block opts out, when a re-added dev extension cleared the legacy store and the personal marker", async () => {
    legacyOptOut = undefined;
    personalOptOut = true;
    const { internalError, initPostHog } = await loadReporting();

    internalError({ error: MIGRATION_ERROR, type: "DG Block Props Migration" });
    initPostHog();

    expect(mocks.posthog.captureException).not.toHaveBeenCalled();
    expect(mocks.sendErrorEmail).not.toHaveBeenCalled();
  });

  it("captures a migration failure report once PostHog starts for a user who did not opt out, while their personal migration has not completed", async () => {
    const { internalError, initPostHog } = await loadReporting();

    internalError({
      error: MIGRATION_ERROR,
      type: "DG Block Props Migration",
      sendEmail: false,
    });
    expect(mocks.posthog.captureException).not.toHaveBeenCalled();

    initPostHog();

    expect(mocks.posthog.captureException).toHaveBeenCalledOnce();
  });

  it.each([
    [false, 1],
    [true, 0],
  ])(
    "follows the user's block props once their personal migration completes (opted out: %s)",
    async (optedOut, captures) => {
      personalMigrated = true;
      personalOptOut = optedOut;
      legacyOptOut = !optedOut;
      const { internalError, initPostHog } = await loadReporting();

      internalError({
        error: MIGRATION_ERROR,
        type: "DG Block Props Migration",
        sendEmail: false,
      });
      initPostHog();

      expect(mocks.posthog.captureException).toHaveBeenCalledTimes(captures);
    },
  );
});
