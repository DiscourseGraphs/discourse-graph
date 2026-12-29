import assert from "assert";
import { afterAll, afterEach, beforeAll, describe, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@repo/database/dbTypes";
import {
  getNodeTypesOutputSchema,
  retrievalResponseSchema,
} from "@repo/database/retrievalApi";
import {
  fetchOrCreatePlatformAccount,
  fetchOrCreateSpaceDirect,
} from "@repo/database/lib/contextFunctions";
import {
  crossAppNodeSchemaToDbConcept,
  crossAppNodeToDbConcept,
} from "@repo/database/lib/crossAppConverters";
import { ensurePartialSpaceAccess } from "@repo/database/lib/groups";
import { spaceUriAndLocalIdToRid } from "@repo/database/lib/rid";
import {
  getNodeTypeRid,
  getSharedNodeByRid,
} from "@repo/database/lib/sharedNodes";
import { GET } from "../../app/api/internal/v1/node-types/route";
import { createGroup } from "../../app/utils/supabase/account";
import {
  handOverSession,
  signInPluginSession,
  SPACE_PASSWORD,
  type TestSession,
} from "./mcpSession";

const AUTHOR = "vitest-node-types-author";
const CALLER_URL = "https://roamresearch.com/#/app/vitest-node-types-caller";
const PUBLISHER_URL =
  "https://roamresearch.com/#/app/vitest-node-types-publisher";

const responseSchema = retrievalResponseSchema(getNodeTypesOutputSchema);

const serviceClient = () =>
  createClient<Database, "public">(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

const callRoute = async (accessToken?: string) => {
  const response = await GET(
    new Request("http://localhost/api/internal/v1/node-types", {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    }),
  );
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: responseSchema.parse(JSON.parse(text)),
  };
};

const createSpace = async (name: string, url: string): Promise<number> => {
  const space = await fetchOrCreateSpaceDirect({
    name,
    url,
    platform: "Roam",
    password: SPACE_PASSWORD,
  });
  if (!space.data)
    throw new Error(`Failed to create ${name}: ${space.error?.message}`);
  await fetchOrCreatePlatformAccount({
    platform: "Roam",
    accountLocalId: AUTHOR,
    name: "Vitest Author",
    email: undefined,
    spaceId: space.data.id,
    password: SPACE_PASSWORD,
  });
  return space.data.id;
};

const addTypeWithNode = async ({
  session,
  spaceId,
  typeId,
  label,
  nodeId,
}: {
  session: TestSession;
  spaceId: number;
  typeId: string;
  label: string;
  nodeId: string;
}): Promise<void> => {
  const base = {
    authorId: AUTHOR,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    modifiedAt: new Date("2026-01-01T00:00:00Z"),
  };
  const { data, error } = await session.client.rpc("upsert_concepts", {
    v_space_id: spaceId,
    data: [
      crossAppNodeSchemaToDbConcept({ ...base, localId: typeId, label }),
      crossAppNodeToDbConcept({
        ...base,
        localId: nodeId,
        nodeType: typeId,
        coreTitle: `${label} title`,
        content: { direct: { localId: nodeId, value: `${label} title` } },
      }),
    ],
  });
  assert(!error, error?.message);
  assert(data.length === 2 && data.every((id) => id > 0));
};

describe("GET /api/internal/v1/node-types", { tags: ["database"] }, () => {
  const spaceIds: number[] = [];
  const authUserIds: string[] = [];
  let reader: TestSession;

  beforeAll(async () => {
    const callerId = await createSpace("vitest-node-types-caller", CALLER_URL);
    spaceIds.push(callerId);
    const publisherId = await createSpace(
      "vitest-node-types-publisher",
      PUBLISHER_URL,
    );
    spaceIds.push(publisherId);

    const caller = await signInPluginSession(callerId);
    const publisher = await signInPluginSession(publisherId);
    const callerUser = await caller.client.auth.getUser();
    const publisherUser = await publisher.client.auth.getUser();
    assert(callerUser.data.user && publisherUser.data.user);
    authUserIds.push(callerUser.data.user.id, publisherUser.data.user.id);

    await addTypeWithNode({
      session: caller,
      spaceId: callerId,
      typeId: "caller-claim",
      label: "Claim",
      nodeId: "caller-claim-node",
    });
    await addTypeWithNode({
      session: publisher,
      spaceId: publisherId,
      typeId: "shared-claim",
      label: "Claim",
      nodeId: "shared-claim-node",
    });
    await addTypeWithNode({
      session: publisher,
      spaceId: publisherId,
      typeId: "private-evidence",
      label: "Evidence",
      nodeId: "private-evidence-node",
    });

    const { groupId, error } = await createGroup(
      publisher.client,
      "vitest-node-types-group",
    );
    assert(groupId, error ?? "createGroup should return a group ID");
    authUserIds.push(groupId);
    const membership = await publisher.client.from("group_membership").insert({
      member_id: callerUser.data.user.id,
      group_id: groupId,
      admin: false,
    });
    assert(!membership.error, membership.error?.message);
    await ensurePartialSpaceAccess({
      client: publisher.client,
      groupIds: [groupId],
      spaceId: publisherId,
    });
    const access = await publisher.client.from("ResourceAccess").insert(
      ["shared-claim", "shared-claim-node"].map((localId) => ({
        account_uid: groupId,
        space_id: publisherId,
        source_local_id: localId,
      })),
    );
    assert(!access.error, access.error?.message);

    reader = await handOverSession({ spaceId: callerId, label: "vitest MCP" });
  }, 60_000);

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    const service = serviceClient();
    for (const id of authUserIds) await service.auth.admin.deleteUser(id);
    if (spaceIds.length > 0) {
      await service.from("Concept").delete().in("space_id", spaceIds);
      await service.from("Space").delete().in("id", spaceIds);
    }
    await service
      .from("PlatformAccount")
      .delete()
      .eq("account_local_id", AUTHOR);
  });

  it("lists only readable types, with same-named types kept separate", async () => {
    const { status, body } = await callRoute(reader.accessToken);
    assert.equal(status, 200);
    assert(body.data);
    assert.deepEqual(
      body.data.nodeTypes.sort((a, b) => a.rid.localeCompare(b.rid)),
      [
        { rid: `${CALLER_URL}/caller-claim`, name: "Claim" },
        { rid: `${PUBLISHER_URL}/shared-claim`, name: "Claim" },
      ],
    );
  });

  it("lists the type rid that a node of that type has", async () => {
    const shared = await getSharedNodeByRid({
      client: reader.client,
      rid: spaceUriAndLocalIdToRid(PUBLISHER_URL, "shared-claim-node", "note"),
    });
    assert(shared, "the shared node is not readable");
    const { body } = await callRoute(reader.accessToken);
    assert(
      body.data?.nodeTypes.some(
        ({ rid }) => rid === getNodeTypeRid(shared.node),
      ),
    );
  });

  it("returns 401 and no data without a token", async () => {
    const { status, headers, body } = await callRoute();
    assert.equal(status, 401);
    assert.equal(headers.get("WWW-Authenticate"), "Bearer");
    assert.equal(body.error?.code, "unauthenticated");
    assert(!("data" in body));
  });

  it("returns 503 without the database error when a query fails", async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      return url.includes("/rest/v1/")
        ? Promise.resolve(
            Response.json({ message: "secret detail" }, { status: 400 }),
          )
        : realFetch(...args);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const { status, body, text } = await callRoute(reader.accessToken);
    assert.equal(status, 503);
    assert.equal(body.error?.code, "dependency_error");
    assert(!("data" in body));
    assert(!text.includes("secret detail"));
    assert.equal(log.mock.calls.length, 1);
    assert(!JSON.stringify(log.mock.calls).includes("secret detail"));
  });
});
