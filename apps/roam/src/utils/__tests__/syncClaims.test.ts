import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOrUpdateDiscourseEmbedding,
  endSyncTask,
  proposeSyncTask,
  setSyncActivity,
} from "~/utils/syncDgNodesToSupabase";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import type { SupabaseContext } from "~/utils/supabaseContext";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  context: vi.fn(),
  cleanup: vi.fn(),
}));
vi.mock("~/utils/supabaseContext", () => ({
  getLoggedInClient: mocks.client,
  getSupabaseContext: mocks.context,
}));
vi.mock("~/utils/cleanupOrphanedNodes", () => ({
  cleanupOrphanedNodes: mocks.cleanup,
}));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: () => [] }));
vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/components/settings/utils/accessors", () => ({
  isSyncEnabled: () => true,
}));

const context: SupabaseContext = {
  spaceId: 1,
  userId: 2,
  platform: "Roam",
  spacePassword: "",
};
const claimId = "c47c7e8a-3466-433d-934b-f3a233976aea";
const checkpoint = "2026-11-21T14:57:50.299+00:00";
const claimed = { status: "claimed", claimId, checkpoint };
const deferred = {
  status: "deferred",
  retryAfterMs: 10_000,
  retryAt: checkpoint,
};
const accepted = { version: 1, ok: true, stale: false };
const worker = "browser";
const syncFunction = "embedding";
const rpc =
  vi.fn<
    (name: string, args: unknown) => Promise<{ data: unknown; error: null }>
  >();
const from = vi.fn();
const client = { rpc, from } as unknown as DGSupabaseClient;

describe("Roam sync claims", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { roamAlphaAPI: { user: { uid: () => "user" } } });
    mocks.context.mockResolvedValue(context);
  });

  afterEach(() => {
    setSyncActivity(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it.each([-300_000, 300_000])(
    "waits the server delay with a clock offset of %i ms and asks again",
    async (offset) => {
      rpc.mockResolvedValue({ data: deferred, error: null });
      mocks.client.mockResolvedValue(client);
      vi.setSystemTime(new Date(Date.parse(checkpoint) + offset));
      setSyncActivity(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(rpc).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(rpc).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(301);
      expect(rpc.mock.calls.map(([name]) => name)).toEqual([
        "propose_sync_task_v2",
        "propose_sync_task_v2",
      ]);
      expect(mocks.cleanup).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    checkpoint,
    {},
    { status: "claimed", claimId: "bad", checkpoint },
    { status: "claimed", claimId, checkpoint: "invalid" },
    { status: "deferred", retryAfterMs: -1 },
  ])("fails closed on an unrecognized reply", async (data) => {
    rpc.mockResolvedValue({ data, error: null });
    const reply = await proposeSyncTask({
      worker,
      syncFunction,
      supabaseClient: client,
      context,
    });
    expect(reply.status).toBe("failed");
  });

  it.each([null, checkpoint])(
    "accepts the server's explicit claim with checkpoint %s, even on a slow clock",
    async (since) => {
      vi.setSystemTime(new Date("2025-01-01"));
      rpc.mockResolvedValue({
        data: { ...claimed, checkpoint: since },
        error: null,
      });
      await expect(
        proposeSyncTask({
          worker,
          syncFunction,
          supabaseClient: client,
          context,
        }),
      ).resolves.toEqual({ ...claimed, checkpoint: since });
    },
  );

  it("sends the granted ID when work fails", async () => {
    rpc
      .mockResolvedValueOnce({ data: claimed, error: null })
      .mockResolvedValue({ data: accepted, error: null });
    mocks.client.mockResolvedValue(client);
    mocks.cleanup.mockRejectedValueOnce(new Error("fixture write failed"));
    setSyncActivity(true);
    await createOrUpdateDiscourseEmbedding();
    expect(rpc).toHaveBeenCalledWith(
      "end_sync_task_v2",
      expect.objectContaining({ s_claim_id: claimId, s_status: "failed" }),
    );
  });

  it("requires database confirmation of a successful finish", async () => {
    rpc.mockResolvedValue({ data: { version: 9 }, error: null });
    const result = await endSyncTask({
      worker,
      syncFunction,
      claimId,
      status: "complete",
      showToast: false,
      context,
      supabaseClient: client,
    });
    expect(rpc).toHaveBeenCalledWith(
      "end_sync_task_v2",
      expect.objectContaining({ s_claim_id: claimId, s_status: "complete" }),
    );
    expect(result.ok).toBe(false);
  });
});
