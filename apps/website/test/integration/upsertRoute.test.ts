import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@repo/database/dbTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import {
  fetchOrCreateSpaceDirect,
  spaceAnonUserEmail,
} from "@repo/database/lib/contextFunctions";
import { POST } from "../../app/api/internal/upsert/route";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const SUPABASE_URL = env("SUPABASE_URL");
const ANON_KEY = env("SUPABASE_PUBLISHABLE_KEY");
const SERVICE_KEY = env("SUPABASE_SECRET_KEY");
const PASSWORD = "abcdefgh";
const CREATED = "2026-12-01T10:00:00Z";
const EDITED = "2026-12-02T10:00:00Z";

type UpsertBody = {
  upserted: Record<string, number>;
  failed: { localId: string; kind: string; reason: string }[];
};

describe(
  "POST /api/internal/upsert when a schema fails to save",
  { tags: ["database"] },
  () => {
    let spaceId: number;
    let userId: string;
    let token: string;
    let client: DGSupabaseClient;

    beforeAll(async () => {
      const space = await fetchOrCreateSpaceDirect({
        name: "vitest-upsert",
        url: "https://roamresearch.com/#/app/vitest-upsert",
        platform: "Roam",
        password: PASSWORD,
      });
      if (!space.data)
        throw new Error(`Failed to create the space: ${space.error?.message}`);
      spaceId = space.data.id;
      client = createClient<Database, "public">(SUPABASE_URL, ANON_KEY);
      const signIn = await client.auth.signInWithPassword({
        email: spaceAnonUserEmail("Roam", spaceId),
        password: PASSWORD,
      });
      if (signIn.error)
        throw new Error(`Sign-in failed: ${signIn.error.message}`);
      userId = signIn.data.user.id;
      token = signIn.data.session.access_token;
    });

    afterAll(async () => {
      const service = createClient<Database, "public">(
        SUPABASE_URL,
        SERVICE_KEY,
      );
      if (userId) await service.auth.admin.deleteUser(userId);
      if (spaceId) await service.from("Space").delete().eq("id", spaceId);
    });

    const item = (localId: string) => ({
      localId,
      createdAt: CREATED,
      modifiedAt: CREATED,
      authorId: spaceAnonUserEmail("Roam", spaceId),
    });

    const nodeType = (localId: string, label: string) => ({
      ...item(localId),
      label,
    });

    const node = (localId: string, type: string, title: string) => ({
      ...item(localId),
      nodeType: type,
      coreTitle: title,
      content: { direct: { value: title } },
    });

    const upsert = async (body: object): Promise<UpsertBody> => {
      const response = await POST(
        new NextRequest(
          `http://localhost:3000/api/internal/upsert?space=${spaceId}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          },
        ),
      );
      expect(response.status).toBe(200);
      return (await response.json()) as UpsertBody;
    };

    const storedRows = async (
      localIds: string[],
    ): Promise<
      Record<string, { name: string | null; type: string | null }>
    > => {
      const { data, error } = await client
        .from("my_concepts")
        .select("id, source_local_id, name, schema_id")
        .eq("space_id", spaceId);
      if (error) throw new Error(error.message);
      const localIdById = new Map(
        data.map((row) => [row.id, row.source_local_id]),
      );
      return Object.fromEntries(
        data
          .filter((row) => localIds.includes(row.source_local_id ?? ""))
          .map(
            (row) =>
              [
                row.source_local_id ?? "",
                {
                  name: row.name,
                  type:
                    row.schema_id === null
                      ? null
                      : (localIdById.get(row.schema_id) ?? null),
                },
              ] as const,
          ),
      );
    };

    it("fails a node whose new schema has a name that is taken, and writes the rest", async () => {
      const { upserted, failed } = await upsert({
        nodeSchemas: [
          nodeType("question-type", "Question"),
          nodeType("question-type-2", "Question"),
        ],
        nodes: [
          node("question-1", "question-type", "QUE - First"),
          node("question-2", "question-type-2", "QUE - Second"),
        ],
      });
      expect(failed).toEqual([
        {
          localId: "question-type-2",
          kind: "nodeSchemas",
          reason: "unique_conflict",
        },
        { localId: "question-2", kind: "nodes", reason: "dependency_failed" },
      ]);
      expect(Object.keys(upserted).sort()).toEqual([
        "question-1",
        "question-type",
      ]);
      expect(
        await storedRows([
          "question-type",
          "question-type-2",
          "question-1",
          "question-2",
        ]),
      ).toEqual({
        "question-type": { name: "Question", type: null },
        "question-1": { name: "QUE - First", type: "question-type" },
      });
    });

    it("fails the nodes of a stored schema renamed to a name that is taken, and leaves their rows as they were", async () => {
      const first = await upsert({
        nodeSchemas: [
          nodeType("claim-type", "Claim"),
          nodeType("evidence-type", "Evidence"),
        ],
        nodes: [node("evidence-1", "evidence-type", "EVD - Stored")],
      });
      expect(first.failed).toEqual([]);

      const { upserted, failed } = await upsert({
        nodeSchemas: [
          { ...nodeType("evidence-type", "Claim"), modifiedAt: EDITED },
        ],
        nodes: [
          {
            ...node("evidence-1", "evidence-type", "EVD - Edited"),
            modifiedAt: EDITED,
          },
          node("evidence-2", "evidence-type", "EVD - New"),
          node("claim-1", "claim-type", "CLM - Independent"),
        ],
      });
      expect(failed).toEqual([
        {
          localId: "evidence-type",
          kind: "nodeSchemas",
          reason: "unique_conflict",
        },
        { localId: "evidence-1", kind: "nodes", reason: "dependency_failed" },
        { localId: "evidence-2", kind: "nodes", reason: "dependency_failed" },
      ]);
      expect(Object.keys(upserted)).toEqual(["claim-1"]);
      expect(
        await storedRows([
          "evidence-type",
          "evidence-1",
          "evidence-2",
          "claim-1",
        ]),
      ).toEqual({
        "evidence-type": { name: "Evidence", type: null },
        "evidence-1": { name: "EVD - Stored", type: "evidence-type" },
        "claim-1": { name: "CLM - Independent", type: "claim-type" },
      });
    });
  },
);
