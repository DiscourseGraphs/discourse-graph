import assert from "assert";
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@repo/database/dbTypes";
import { fetchOrCreateSpaceDirect } from "@repo/database/lib/contextFunctions";
import {
  authenticateBearer,
  type BearerAuth,
} from "../../app/utils/supabase/bearer";
import {
  handOverSession,
  signInPluginSession,
  SPACE_PASSWORD,
} from "./mcpSession";

const serviceClient = () =>
  createClient<Database, "public">(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

const authenticate = (authorization?: string): Promise<BearerAuth> =>
  authenticateBearer(
    new Request("http://localhost/api/v1/test", {
      headers: authorization === undefined ? {} : { authorization },
    }),
  );

const claimsOf = (token: string): Record<string, unknown> =>
  JSON.parse(
    Buffer.from(token.split(".")[1]!, "base64url").toString(),
  ) as Record<string, unknown>;

const signToken = (claims: Record<string, unknown>, secret: string): string => {
  const encode = (part: object): string =>
    Buffer.from(JSON.stringify(part)).toString("base64url");
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  const signature = createHmac("sha256", secret)
    .update(unsigned)
    .digest("base64url");
  return `${unsigned}.${signature}`;
};

describe("bearer authentication", { tags: ["database"] }, () => {
  let spaceId: number;
  let accountUuid: string;
  let nodeId: number;
  let pluginToken: string;

  beforeAll(async () => {
    const space = await fetchOrCreateSpaceDirect({
      name: "vitest-bearer",
      url: "https://roamresearch.com/#/app/vitest-bearer",
      platform: "Roam",
      password: SPACE_PASSWORD,
    });
    if (!space.data)
      throw new Error(`Failed to create space: ${space.error?.message}`);
    spaceId = space.data.id;
    pluginToken = (await signInPluginSession(spaceId)).accessToken;
    accountUuid = claimsOf(pluginToken).sub as string;

    const now = new Date().toISOString();
    const base = {
      space_id: spaceId,
      created: now,
      last_modified: now,
    };
    const schema = await serviceClient()
      .from("Concept")
      .insert({
        ...base,
        name: "Claim",
        source_local_id: "vitest-bearer-schema",
        is_schema: true,
      } as Database["public"]["Tables"]["Concept"]["Insert"])
      .select("id")
      .single();
    assert(!schema.error, schema.error?.message);
    const node = await serviceClient()
      .from("Concept")
      .insert({
        ...base,
        name: "claim 1",
        source_local_id: "vitest-bearer-node",
        schema_id: schema.data.id,
      } as Database["public"]["Tables"]["Concept"]["Insert"])
      .select("id")
      .single();
    assert(!node.error, node.error?.message);
    nodeId = node.data.id;
    // Creating a space on a cold local stack can take most of the default 10s.
  }, 30_000);

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    if (accountUuid) await serviceClient().auth.admin.deleteUser(accountUuid);
    if (spaceId) {
      await serviceClient().from("Concept").delete().eq("space_id", spaceId);
      await serviceClient().from("Space").delete().eq("id", spaceId);
    }
  });

  const assertReadsNode = async (token: string): Promise<void> => {
    const auth = await authenticate(`Bearer ${token}`);
    assert(auth.status === "authenticated");
    assert.equal(auth.userId, accountUuid);
    const { data, error } = await auth.client
      .from("my_concepts")
      .select("id")
      .eq("id", nodeId);
    assert(!error, error?.message);
    assert.deepEqual(data, [{ id: nodeId }]);
  };

  it("refuses a missing token", async () => {
    for (const header of [undefined, "", "Bearer", `Basic ${pluginToken}`]) {
      assert.deepEqual(await authenticate(header), {
        status: "unauthenticated",
      });
    }
  });

  it("refuses an invalid token", async () => {
    const forged = signToken(claimsOf(pluginToken), "not-the-signing-secret");
    for (const token of ["garbage", forged]) {
      assert.deepEqual(await authenticate(`Bearer ${token}`), {
        status: "unauthenticated",
      });
    }
  });

  it("refuses an expired token", async () => {
    const secret = process.env.SUPABASE_JWT_SECRET;
    assert(secret, "SUPABASE_JWT_SECRET is needed to sign an expired token");
    const now = Math.floor(Date.now() / 1000);
    const claims = claimsOf(pluginToken);
    // Without these two, a refused signature would pass for a refused expiry.
    const current = signToken({ ...claims, exp: now + 600 }, secret);
    assert.equal(
      (await authenticate(`Bearer ${current}`)).status,
      "authenticated",
    );
    const expired = signToken({ ...claims, exp: now - 600 }, secret);
    const { error } = await serviceClient().auth.getUser(expired);
    assert.match(error?.message ?? "", /expired/);

    assert.deepEqual(await authenticate(`Bearer ${expired}`), {
      status: "unauthenticated",
    });
  });

  it("refuses a signed-out session", async () => {
    const { accessToken, client } = await signInPluginSession(spaceId);
    const { error } = await client.auth.signOut({ scope: "local" });
    assert(!error, error?.message);
    assert.deepEqual(await authenticate(`Bearer ${accessToken}`), {
      status: "unauthenticated",
    });
  });

  it("throws when Supabase Auth gives no verdict on the token", async () => {
    for (const status of [401, 429, 503]) {
      vi.stubGlobal("fetch", () =>
        Promise.resolve(Response.json({ msg: "unavailable" }, { status })),
      );
      await assert.rejects(authenticate(`Bearer ${pluginToken}`), { status });
    }
  });

  it("reads a node as a handed-over session", async () => {
    const { accessToken } = await handOverSession({
      spaceId,
      label: "vitest MCP",
    });
    assert.equal(claimsOf(accessToken).role, "mcp_reader");
    await assertReadsNode(accessToken);
  });

  it("reads the same node as a plugin session", async () => {
    assert.equal(claimsOf(pluginToken).role, "authenticated");
    await assertReadsNode(pluginToken);
  });
});
