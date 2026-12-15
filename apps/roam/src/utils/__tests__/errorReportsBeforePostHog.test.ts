import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isProductDiagnosticsDisabled: vi.fn(),
  posthog: {
    capture: vi.fn(),
    captureException: vi.fn(),
    identify: vi.fn(),
    init: vi.fn(),
    register_for_session: vi.fn(),
  },
}));

vi.mock("posthog-js", () => ({ default: mocks.posthog }));
vi.mock("~/components/settings/utils/accessors", () => ({
  isProductDiagnosticsDisabled: mocks.isProductDiagnosticsDisabled,
}));

const MIGRATION_ERROR = new Error("Global: write failed");

const loadReporting = async () => {
  const { default: internalError } = await vi.importActual<
    typeof import("~/utils/internalError")
  >("~/utils/internalError");
  const { initPostHog } =
    await vi.importActual<typeof import("~/utils/posthog")>("~/utils/posthog");
  const reportMigrationFailure = (): void =>
    internalError({
      error: MIGRATION_ERROR,
      type: "DG Block Props Migration",
      context: { label: "Global" },
      sendEmail: false,
    });
  return { initPostHog, reportMigrationFailure };
};

describe("error reports raised before PostHog starts", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.isProductDiagnosticsDisabled.mockReturnValue(false);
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
      },
    };
  });

  it("are captured once PostHog starts, with the properties of a report raised after", async () => {
    const { initPostHog, reportMigrationFailure } = await loadReporting();

    reportMigrationFailure();
    expect(mocks.posthog.captureException).not.toHaveBeenCalled();

    initPostHog();
    expect(mocks.posthog.captureException).toHaveBeenCalledOnce();

    reportMigrationFailure();
    const [held, live] = mocks.posthog.captureException.mock.calls;
    expect(held).toEqual([
      MIGRATION_ERROR,
      { type: "dg-block-props-migration", label: "Global" },
    ]);
    expect(held).toEqual(live);
  });

  it("are never held for a user who opted out", async () => {
    mocks.isProductDiagnosticsDisabled.mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    const { initPostHog, reportMigrationFailure } = await loadReporting();

    reportMigrationFailure();
    initPostHog();

    expect(mocks.posthog.init).toHaveBeenCalledOnce();
    expect(mocks.posthog.captureException).not.toHaveBeenCalled();
  });

  it.each([
    ["the graph is encrypted", { isEncrypted: true }],
    ["the graph is offline", { type: "offline" }],
  ])(
    "are never sent when PostHog does not start because %s",
    async (_reason, graph) => {
      Object.assign(window.roamAlphaAPI.graph, graph);
      const { initPostHog, reportMigrationFailure } = await loadReporting();

      reportMigrationFailure();
      initPostHog();

      expect(mocks.posthog.init).not.toHaveBeenCalled();
      expect(mocks.posthog.captureException).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["encrypted", { isEncrypted: true }, { isEncrypted: false }],
    ["offline", { type: "offline" }, { type: "hosted" }],
  ])(
    "are not held while the graph is %s, so nothing is sent if PostHog starts later",
    async (_state, unstartable, startable) => {
      Object.assign(window.roamAlphaAPI.graph, unstartable);
      const { initPostHog, reportMigrationFailure } = await loadReporting();

      reportMigrationFailure();
      Object.assign(window.roamAlphaAPI.graph, startable);
      initPostHog();

      expect(mocks.posthog.init).toHaveBeenCalledOnce();
      expect(mocks.posthog.captureException).not.toHaveBeenCalled();
    },
  );
});
