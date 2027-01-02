/* eslint @typescript-eslint/no-explicit-any : 0 */
import assert from "assert";
import { spawnSync } from "node:child_process";
import { Given, When, Then, world, type DataTable } from "@cucumber/cucumber";
import {
  createClient,
  type PostgrestSingleResponse,
  type SupabaseClient,
} from "@supabase/supabase-js";
import {
  Constants,
  type Database,
  type Enums,
  type Json,
} from "@repo/database/dbTypes";
import { getVariant, config } from "@repo/database/dbDotEnv";
import { getConcepts, initNodeSchemaCache } from "@repo/database/lib/queries";
import {
  crossAppNodeSchemaToDbConcept,
  crossAppNodeToDbConcept,
} from "@repo/database/lib/crossAppConverters";
import { roamOriginNodeExample } from "@repo/database/crossAppNodeContract.example";
import {
  getSharedNodeSpace,
  listGroupSharedNodes,
} from "@repo/database/lib/sharedNodes";
import { spaceUriAndLocalIdToRid } from "@repo/database/lib/rid";

import {
  spaceAnonUserEmail,
  fetchOrCreateSpaceDirect,
  fetchOrCreatePlatformAccount,
} from "@repo/database/lib/contextFunctions";

type Platform = Enums<"Platform">;
type ContentVariant = Enums<"ContentVariant">;
type TableName = keyof Database["public"]["Tables"];
type LocalRefsType = Record<string, number | string>;
const PLATFORMS: readonly Platform[] = Constants.public.Enums.Platform;

if (getVariant() === "production") {
  console.error("Tests are destructive, not running against production");
  process.exit(-1);
}
config();

const getAnonymousClient = () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      "Missing required environment variables: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY",
    );
  }
  return createClient<Database, "public">(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_PUBLISHABLE_KEY,
  );
};

const getServiceClient = () => {
  // eslint-disable-next-line turboPlugin/no-undeclared-env-vars
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "Missing required environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
    );
  }
  return createClient<Database, "public">(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY, // eslint-disable-line turboPlugin/no-undeclared-env-vars
  );
};

const SPACE_ANONYMOUS_PASSWORD = "abcdefgh";

// The everyone pseudo-user: a grant to it applies to every caller, logged in or not.
const EVERYONE_UID = "00000000-0000-0000-0000-000000000000";

Given("the database is blank", async () => {
  world.mcpSessions = {};
  const client = getServiceClient();
  let r = await client.from("Content").delete().neq("id", -1);
  assert.equal(r.error, null);
  r = await client.from("Document").delete().neq("id", -1);
  assert.equal(r.error, null);
  r = await client.from("Concept").delete().neq("id", -1);
  assert.equal(r.error, null);
  r = await client.from("AgentIdentifier").delete().neq("account_id", -1);
  assert.equal(r.error, null);
  // Find groups by their flag, not their members: a group can be left without members.
  const r3 = await client.auth.admin.listUsers({ perPage: 1000 });
  assert.equal(r3.error, null);
  const groupIds = r3.data.users
    .filter((user) => user.user_metadata?.group === true)
    .map((user) => user.id);
  for (const id of groupIds) {
    const ur = await client.auth.admin.deleteUser(id);
    assert.equal(ur.error, null);
  }
  const r2 = await client
    .from("PlatformAccount")
    .select("dg_account")
    .not("dg_account", "is", null);
  assert.equal(r2.error, null);

  for (const { dg_account } of r2.data || []) {
    const r = await client.auth.admin.deleteUser(dg_account);
    assert.equal(r.error, null);
  }
  r = await client.from("PlatformAccount").delete().neq("id", -1);
  assert.equal(r.error, null);
  r = await client.from("Space").delete().neq("id", -1);
  assert.equal(r.error, null);
  // Deleting the file references above queued their hashes for garbage collection.
  r = await client.from("file_gc").delete().neq("filehash", "");
  assert.equal(r.error, null);
  // Feature tables can grant to the everyone pseudo-user as `everyone`.
  world.localRefs = { everyone: EVERYONE_UID };
  // clear the cache
  initNodeSchemaCache();
});

const substituteLocalReferences = (
  obj: any,
  localRefs: LocalRefsType,
  prefixValue: boolean = false,
): any => {
  const substituteLocalReferencesRec = (v: any): any => {
    if (v === undefined || v === null) return v;
    if (typeof v === "string") {
      if (prefixValue)
        return v.charAt(0) === "@" ? localRefs[v.substring(1)] : v;
      else return localRefs[v];
    }
    if (typeof v === "number" || typeof v === "boolean") return v;
    if (Array.isArray(v)) return v.map(substituteLocalReferencesRec);
    if (typeof v === "object")
      return Object.fromEntries(
        Object.entries(v as object).map(([k, v]) => [
          k,
          substituteLocalReferencesRec(v),
        ]),
      );
    console.error("could not substitute", typeof v, v);
    return v;
  };
  return substituteLocalReferencesRec(obj);
};

const substituteLocalReferencesRow = (
  row: Record<string, string>,
  localRefs: LocalRefsType,
): Record<string, any> => {
  const processKV = ([k, v]: [string, any]): [string, any] => {
    const isJson = k.charAt(0) === "@";
    if (isJson) {
      k = k.substring(1);
      v = JSON.parse(v as string) as Json;
    }
    if (k.charAt(0) === "_") {
      k = k.substring(1);
      v = substituteLocalReferences(v, localRefs); // eslint-disable-line @typescript-eslint/no-unsafe-assignment
    }
    return [k, v];
  };

  const result = Object.fromEntries(
    Object.entries(row)
      .filter(([k]: [string, string]) => k.charAt(0) !== "$")
      .map(processKV),
  );
  return result;
};

Given(
  "{word} are added to the database:",
  async (tableName: TableName, table: DataTable) => {
    // generic function to add a bunch of objects to an arbitrary table.
    // Columns prefixed by $ are aliases for the primary keys, and are not sent to the database,
    // but the alias name is associated with the database id in world.localRefs.
    // Columns prefixed with _ are translated back from aliases to db ids.
    // Columns prefixed with @ are parsed as json values. (Use @ before _)
    const client = getServiceClient();
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const rows = table.hashes();
    const values: Record<string, any>[] = rows.map((r) =>
      substituteLocalReferencesRow(r, localRefs),
    );
    const defIndex: string[] = table
      .raw()[0]!
      .map((k) => (k.charAt(0) == "$" ? k : null))
      .filter((k) => typeof k == "string");
    const localIndexName: string = defIndex[0]!;
    // do not allow to redefine values
    assert.strictEqual(
      values.filter((v) =>
        typeof v[localIndexName] === "string"
          ? localRefs[v[localIndexName]] !== undefined
          : false,
      ).length,
      0,
    );
    if (defIndex.length) {
      const dbIndexName = localIndexName.substring(1);
      const ids = await client
        .from(tableName)
        .insert(values as any[])
        .select(dbIndexName);
      assert.equal(ids.error, null);
      if (ids.data == null || ids.data == undefined)
        throw Error("missing return data");
      assert.equal(ids.data.length, rows.length);
      for (let idx = 0; idx < ids.data.length; idx++) {
        const record = ids.data[idx] as Record<string, any>;
        const dbId: number = record[dbIndexName] as number;
        localRefs[rows[idx]![localIndexName]!] = dbId;
      }
    } else {
      const r = await client.from(tableName).insert(values as any[]);
      assert.equal(r.error, null);
    }
    world.localRefs = localRefs;
  },
);

// Access does not depend on the vector, so every embedding gets the same one.
Given("these contents have embeddings:", async (table: DataTable) => {
  const client = getServiceClient();
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const vector = JSON.stringify(Array<number>(1536).fill(0.1));
  const rows = table.hashes().map(({ content, obsolete }) => {
    const targetId = localRefs[content!];
    if (typeof targetId !== "number") assert.fail(`unknown content ${content}`);
    return { target_id: targetId, vector, obsolete: obsolete === "true" };
  });
  const response = await client
    .from("ContentEmbedding_openai_text_embedding_3_small_1536")
    .insert(rows);
  assert.equal(response.error, null);
});

const userEmail = (userAccountId: string) => `${userAccountId}@example.com`;

// Invoke the edge function to log an account into a database.
// Use this instead of trying to create spaces directly.
When(
  "the user {word} opens the {word} plugin in space {word}",
  async (userAccountId: string, platform: Platform, spaceName: string) => {
    // assumption: turbo dev is running. TODO: Make into hooks
    if (PLATFORMS.indexOf(platform) < 0)
      throw new Error(`Platform must be one of ${PLATFORMS.join(", ")}`);
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceOfUsername = (world.spaceOfUsername || {}) as LocalRefsType;
    const spaceResponse = await fetchOrCreateSpaceDirect({
      password: SPACE_ANONYMOUS_PASSWORD,
      url: `https://roamresearch.com/#/app/${spaceName}`,
      name: spaceName,
      platform,
    });
    if (!spaceResponse.data)
      throw new Error(
        `Could not create space: ${JSON.stringify(spaceResponse.error)}`,
      );
    const spaceId = spaceResponse.data.id;
    localRefs[spaceName] = spaceId;
    const userId = await fetchOrCreatePlatformAccount({
      platform,
      accountLocalId: userAccountId,
      name: userAccountId,
      email: userEmail(userAccountId),
      spaceId,
      password: SPACE_ANONYMOUS_PASSWORD,
    });
    localRefs[userAccountId] = userId;
    spaceOfUsername[userAccountId] = spaceId;
    world.localRefs = localRefs;
    world.spaceOfUsername = spaceOfUsername;
  },
);

// A test of non-empty object count for the named table
Then("the database should contain a {word}", async (tableName: TableName) => {
  const client = getServiceClient();
  const response = await client.from(tableName).select("*", { count: "exact" });
  assert.notEqual(response.count || 0, 0);
});

// A test of absolute object count for the named table
Then(
  "the database should contain {int} {word}",
  async (expectedCount: number, tableName: TableName) => {
    const client = getServiceClient();
    const response = await client
      .from(tableName)
      .select("*", { count: "exact" });
    assert.equal(response.count, expectedCount);
  },
);

const getLoggedinDatabase = async (spaceId: number) => {
  assert.notStrictEqual(spaceId, undefined);
  const client = getAnonymousClient();
  const loginResponse = await client.auth.signInWithPassword({
    email: spaceAnonUserEmail("Roam", spaceId),
    password: SPACE_ANONYMOUS_PASSWORD,
  });
  assert.equal(loginResponse.error, null);
  return client;
};

const getLoggedinDatabaseForUsername = async (userName: string) => {
  assert.notStrictEqual(userName, undefined);
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  assert(localRefs[userName]);
  const spaceOfUsername = (world.spaceOfUsername || {}) as LocalRefsType;
  const spaceId = spaceOfUsername[userName];
  assert(typeof spaceId === "number");
  return await getLoggedinDatabase(spaceId);
};

// Clients can't select every column of PlatformAccount.
const columnsToCount = (tableName: TableName): string =>
  tableName === "PlatformAccount" ? "id" : "*";

// A test of non-empty object count for the named table, as seen by the user
Then(
  "a user logged in space {word} should see a {word} in the database",
  async (spaceName: string, tableName: TableName) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabase(spaceId);
    const response = await client
      .from(tableName)
      .select(columnsToCount(tableName), { count: "exact" });
    assert.notEqual(response.count || 0, 0);
  },
);

// A test of exact object count for the named table, as seen by the user
Then(
  "a user logged in space {word} should see {int} {word} in the database",
  async (spaceName: string, expectedCount: number, tableName: TableName) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabase(spaceId);
    const response = await client
      .from(tableName)
      .select(columnsToCount(tableName), { count: "exact" });
    assert.equal(response.count, expectedCount);
  },
);

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
Then(
  "a user logged in space {word} should see {int} content rows with variant {string} and content type {string}",
  async (
    spaceName: string,
    expectedCount: number,
    variant: ContentVariant,
    contentType: string,
  ) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabase(spaceId);
    const response = await client
      .from("my_contents")
      .select("*", { count: "exact", head: true })
      .eq("variant", variant)
      .eq("content_type", contentType);
    assert.equal(response.error, null);
    assert.equal(response.count, expectedCount);
  },
);
/* eslint-enable max-params */

const INSUFFICIENT_PRIVILEGE = "42501";

// The column that identifies a row of each view in a visibility table.
const CONTENT_VIEW_KEYS = {
  my_documents: "id",
  my_contents: "id",
  my_file_references: "filepath",
  my_contents_with_embedding_openai_text_embedding_3_small_1536: "id",
} as const;
type ContentView = keyof typeof CONTENT_VIEW_KEYS;

// The same identifying column for the tables behind those views, read directly under RLS.
const RESOURCE_TABLE_KEYS = {
  Concept: "id",
  Document: "id",
  Content: "id",
  FileReference: "filepath",
} as const;
type ResourceTable = keyof typeof RESOURCE_TABLE_KEYS;

// A null viewer is a client without a login.
type VisibilityCheck = {
  viewerSpaceName: string | null;
  filterSpaceName: string;
  inFilterSpace: boolean;
  table: DataTable;
};

// A null viewer gets a client without a login.
const getViewerClient = async (
  viewerSpaceName: string | null,
  filterSpaceName: string,
): Promise<{
  filterSpaceId: number;
  client: Awaited<ReturnType<typeof getLoggedinDatabase>>;
}> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const filterSpaceId = localRefs[filterSpaceName];
  if (typeof filterSpaceId !== "number")
    assert.fail("filter spaceId not a number");
  if (viewerSpaceName === null)
    return { filterSpaceId, client: getAnonymousClient() };
  const viewerSpaceId = localRefs[viewerSpaceName];
  if (typeof viewerSpaceId !== "number")
    assert.fail("viewer spaceId not a number");
  return { filterSpaceId, client: await getLoggedinDatabase(viewerSpaceId) };
};

// Exact list comparison, so duplicated rows fail.
const expectVisibleConcepts = async ({
  viewerSpaceName,
  filterSpaceName,
  inFilterSpace,
  table,
}: VisibilityCheck): Promise<void> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const { filterSpaceId, client } = await getViewerClient(
    viewerSpaceName,
    filterSpaceName,
  );
  const query = client.from("my_concepts").select("id");
  const response = await (inFilterSpace
    ? query.eq("space_id", filterSpaceId)
    : query.neq("space_id", filterSpaceId));
  assert.equal(response.error, null);
  const expectedIds = table.hashes().map(({ concept }) => {
    const id = localRefs[concept!];
    if (typeof id !== "number") assert.fail(`unknown concept ${concept}`);
    return id;
  });
  const visibleIds = (response.data || []).map(({ id }) => id);
  const byId = (a: number, b: number): number => a - b;
  assert.deepEqual(visibleIds.sort(byId), expectedIds.sort(byId));
};

Then(
  "a user logged in space {word} should see these concepts in space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleConcepts({
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

// The generated types give tables and views separate from() overloads keyed by name,
// so a query over a union of names resolves none of them.
const untyped = (
  client: Awaited<ReturnType<typeof getLoggedinDatabase>>,
): SupabaseClient => client;

// Exact list comparison per relation, so duplicated rows fail; a relation absent from the table must show no rows.
// A row is a local reference, or the literal key value when it is not one.
const expectVisibleRows = async <Relation extends ContentView | ResourceTable>({
  keys,
  column,
  viewerSpaceName,
  filterSpaceName,
  inFilterSpace,
  table,
}: VisibilityCheck & {
  keys: Record<Relation, string>;
  column: "view" | "table";
}): Promise<void> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const { filterSpaceId, client } = await getViewerClient(
    viewerSpaceName,
    filterSpaceName,
  );
  const relations = Object.keys(keys) as Relation[];
  const expected = Object.fromEntries(
    relations.map((relation) => [relation, [] as string[]]),
  ) as Record<Relation, string[]>;
  for (const hash of table.hashes()) {
    const relation = hash[column];
    if (!Object.hasOwn(keys, relation!))
      assert.fail(`unknown ${column} ${relation}`);
    const row = hash.row!;
    expected[relation as Relation].push(String(localRefs[row] ?? row));
  }
  const untypedClient = untyped(client);
  for (const relation of relations) {
    const key = keys[relation];
    const query = untypedClient.from(relation).select(key);
    const response = await (inFilterSpace
      ? query.eq("space_id", filterSpaceId)
      : query.neq("space_id", filterSpaceId));
    assert.equal(response.error, null, relation);
    const rows = (response.data || []) as Record<string, unknown>[];
    const visible = rows.map((row) => String(row[key]));
    assert.deepEqual(visible.sort(), expected[relation].sort(), relation);
  }
};

Then(
  "a user logged in space {word} should see these content view rows in space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: CONTENT_VIEW_KEYS,
      column: "view",
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

Then(
  "a user logged in space {word} should see these content view rows outside space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: CONTENT_VIEW_KEYS,
      column: "view",
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: false,
      table,
    }),
);

Then(
  "a user logged in space {word} should see these table rows in space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: RESOURCE_TABLE_KEYS,
      column: "table",
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

Then(
  "a user logged in space {word} should see these table rows outside space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: RESOURCE_TABLE_KEYS,
      column: "table",
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: false,
      table,
    }),
);

Then(
  "an anonymous client should see these concepts in space {word}:",
  (filterSpaceName: string, table: DataTable) =>
    expectVisibleConcepts({
      viewerSpaceName: null,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

Then(
  "an anonymous client should see these content view rows in space {word}:",
  (filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: CONTENT_VIEW_KEYS,
      column: "view",
      viewerSpaceName: null,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

Then(
  "an anonymous client should see these table rows in space {word}:",
  (filterSpaceName: string, table: DataTable) =>
    expectVisibleRows({
      keys: RESOURCE_TABLE_KEYS,
      column: "table",
      viewerSpaceName: null,
      filterSpaceName,
      inFilterSpace: true,
      table,
    }),
);

// The column that names the space of a row in each table, for tables whose rows are counted per space.
const SPACE_TABLE_SPACE_COLUMNS = {
  Space: "id",
  SpaceAccess: "space_id",
  LocalAccess: "space_id",
} as const;
type SpaceTable = keyof typeof SPACE_TABLE_SPACE_COLUMNS;

// Exact row counts per table and space, as seen by the user; a space absent from the table must show no rows.
Then(
  "a user logged in space {word} should see these rows per space:",
  async (viewerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getViewerClient(viewerSpaceName, viewerSpaceName);
    const spaceNames = new Map(
      Object.entries(localRefs).map(([name, id]) => [id, name]),
    );
    const tables = Object.keys(SPACE_TABLE_SPACE_COLUMNS) as SpaceTable[];
    const expected = Object.fromEntries(
      tables.map((name): [SpaceTable, Record<string, number>] => [name, {}]),
    ) as Record<SpaceTable, Record<string, number>>;
    for (const { table: tableName, space, count } of table.hashes()) {
      if (!Object.hasOwn(SPACE_TABLE_SPACE_COLUMNS, tableName!))
        assert.fail(`unknown table ${tableName}`);
      expected[tableName as SpaceTable][space!] = Number(count);
    }
    const untypedClient = untyped(client);
    for (const name of tables) {
      const column = SPACE_TABLE_SPACE_COLUMNS[name];
      const response = await untypedClient.from(name).select(column);
      assert.equal(response.error, null, name);
      const visible: Record<string, number> = {};
      for (const row of (response.data || []) as Record<string, number>[]) {
        const spaceName = spaceNames.get(row[column]!) ?? `id ${row[column]}`;
        visible[spaceName] = (visible[spaceName] ?? 0) + 1;
      }
      assert.deepEqual(visible, expected[name], name);
    }
  },
);

// The column that names the space of a row in each table.
const WRITE_TABLE_SPACE_COLUMNS = {
  FileReference: "space_id",
  Content: "space_id",
  Document: "space_id",
  Concept: "space_id",
  ResourceAccess: "space_id",
  SpaceAccess: "space_id",
  Space: "id",
} as const;
type WriteTable = keyof typeof WRITE_TABLE_SPACE_COLUMNS;

// The uid a space's plugin logs in as.
const spaceUid = async (spaceName: string): Promise<string> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const spaceId = localRefs[spaceName];
  if (typeof spaceId !== "number") assert.fail(`unknown space ${spaceName}`);
  const response = await getServiceClient()
    .from("PlatformAccount")
    .select("dg_account")
    .eq("account_local_id", spaceAnonUserEmail("Roam", spaceId))
    .single();
  assert.equal(response.error, null);
  return response.data!.dg_account!;
};

// A new row in the target space. Rows it depends on are looked up as the service role,
// so the row is valid whatever the writer can see. The author is user1, which every write scenario creates.
const newRowInSpace = async ({
  table,
  spaceId,
  writerUid,
}: {
  table: WriteTable;
  spaceId: number;
  writerUid: string;
}): Promise<Record<string, unknown>> => {
  const service = getServiceClient();
  const now = new Date().toISOString();
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const authorId = localRefs.user1;
  if (typeof authorId !== "number") assert.fail("user1 is not defined");
  switch (table) {
    case "Concept":
      return {
        space_id: spaceId,
        name: "written",
        source_local_id: "written",
        author_id: authorId,
        is_schema: true,
        created: now,
        last_modified: now,
      };
    case "Document":
      return {
        space_id: spaceId,
        source_local_id: "written",
        author_id: authorId,
        created: now,
        last_modified: now,
      };
    case "Content": {
      const document = await service
        .from("Document")
        .select("id")
        .eq("space_id", spaceId)
        .limit(1)
        .single();
      assert.equal(document.error, null);
      return {
        space_id: spaceId,
        document_id: document.data!.id,
        source_local_id: "written",
        author_id: authorId,
        variant: "direct",
        scale: "document",
        text: "written",
        created: now,
        last_modified: now,
      };
    }
    case "FileReference": {
      const content = await service
        .from("Content")
        .select("source_local_id")
        .eq("space_id", spaceId)
        .eq("variant", "full")
        .limit(1)
        .single();
      assert.equal(content.error, null);
      return {
        space_id: spaceId,
        source_local_id: content.data!.source_local_id,
        filepath: "written.png",
        filehash: "written",
        created: now,
        last_modified: now,
      };
    }
    case "ResourceAccess":
      return {
        space_id: spaceId,
        source_local_id: "written",
        account_uid: writerUid,
      };
    // Space s3 holds no grant in the write scenarios, so this never collides with an existing row.
    case "SpaceAccess":
      return {
        space_id: spaceId,
        account_uid: await spaceUid("s3"),
        permissions: "partial",
      };
    // A new space; the target space plays no part.
    case "Space":
      return {
        name: "written",
        url: "https://roamresearch.com/#/app/written",
        platform: "Roam",
      };
  }
};

// A denied insert fails the insert privilege or the row-level security check; a denied update or delete matches no row.
const expectWriteResult = ({
  operation,
  result,
  label,
  response,
}: {
  operation: "insert" | "update" | "delete";
  result: string | undefined;
  label: string;
  response: { error: { code: string } | null; data?: unknown[] | null };
}): void => {
  if (result === "allowed") {
    assert.equal(response.error, null, label);
    if (operation !== "insert")
      assert.notEqual(response.data?.length ?? 0, 0, label);
  } else if (result === "denied") {
    if (operation === "insert")
      assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE, label);
    else {
      assert.equal(response.error, null, label);
      assert.equal(response.data?.length ?? 0, 0, label);
    }
  } else assert.fail(`unknown result ${result} for ${label}`);
};

// Runs insert, then update, then delete on each table in the order given, so list dependent tables first.
// The update sets the space column to its current value, so it changes no data.
// Inserts do not read the row back, so the result reflects the insert privilege and policy alone, not the select policy.
Then(
  "a user logged in space {word} should get these write results in space {word}:",
  async (
    writerSpaceName: string,
    targetSpaceName: string,
    table: DataTable,
  ) => {
    const { filterSpaceId: targetSpaceId, client } = await getViewerClient(
      writerSpaceName,
      targetSpaceName,
    );
    const writer = await client.auth.getUser();
    assert.equal(writer.error, null);
    const untypedClient = untyped(client);
    for (const { table: tableName, ...expected } of table.hashes()) {
      if (!Object.hasOwn(WRITE_TABLE_SPACE_COLUMNS, tableName!))
        assert.fail(`unknown table ${tableName}`);
      const writeTable = tableName as WriteTable;
      const spaceColumn = WRITE_TABLE_SPACE_COLUMNS[writeTable];
      const writes = {
        insert: async () =>
          untypedClient.from(writeTable).insert(
            await newRowInSpace({
              table: writeTable,
              spaceId: targetSpaceId,
              writerUid: writer.data.user!.id,
            }),
          ),
        update: () =>
          untypedClient
            .from(writeTable)
            .update({ [spaceColumn]: targetSpaceId })
            .eq(spaceColumn, targetSpaceId)
            .select(spaceColumn),
        delete: () =>
          untypedClient
            .from(writeTable)
            .delete()
            .eq(spaceColumn, targetSpaceId)
            .select(spaceColumn),
      };
      for (const operation of ["insert", "update", "delete"] as const) {
        expectWriteResult({
          operation,
          result: expected[operation],
          label: `${operation} ${writeTable}`,
          response: await writes[operation](),
        });
      }
    }
  },
);

const EMBEDDING_TABLE = "ContentEmbedding_openai_text_embedding_3_small_1536";

// The relations with no space column, whose access follows a linked row.
const LINKED_TABLES = {
  concept_contributors: { name: "concept_contributors", key: "concept_id" },
  content_contributors: { name: "content_contributors", key: "content_id" },
  embedding: { name: EMBEDDING_TABLE, key: "target_id" },
} as const;
type LinkedTable = keyof typeof LINKED_TABLES;

// Exact list comparison per table, by the local reference of the linked row; a table absent from the step must show no rows.
Then(
  "a user logged in space {word} should see these linked rows:",
  async (viewerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getViewerClient(viewerSpaceName, viewerSpaceName);
    const untypedClient = untyped(client);
    const tables = Object.keys(LINKED_TABLES) as LinkedTable[];
    const hashes = table.hashes();
    for (const hash of hashes)
      if (!Object.hasOwn(LINKED_TABLES, hash.table!))
        assert.fail(`unknown table ${hash.table}`);
    for (const linkedTable of tables) {
      const { name, key } = LINKED_TABLES[linkedTable];
      const expected = hashes
        .filter((hash) => hash.table === linkedTable)
        .map((hash) => Number(localRefs[hash.row!]));
      const response = await untypedClient.from(name).select(key);
      assert.equal(response.error, null, linkedTable);
      const rows = (response.data || []) as Record<string, number>[];
      const visible = rows.map((row) => row[key]!);
      const byId = (a: number, b: number): number => a - b;
      assert.deepEqual(visible.sort(byId), expected.sort(byId), linkedTable);
    }
  },
);

const expectFileAccess = async (
  client: Awaited<ReturnType<typeof getLoggedinDatabase>>,
  table: DataTable,
): Promise<void> => {
  for (const { filehash, access } of table.hashes()) {
    const response = await client.rpc("file_access", {
      hashvalue: filehash!,
    });
    assert.equal(response.error, null, filehash);
    assert.equal(response.data, access === "true", filehash);
  }
};

Then(
  "a user logged in space {word} should get these file access results:",
  async (viewerSpaceName: string, table: DataTable) => {
    const { client } = await getViewerClient(viewerSpaceName, viewerSpaceName);
    await expectFileAccess(client, table);
  },
);

Then(
  "an anonymous client should get these file access results:",
  (table: DataTable) => expectFileAccess(getAnonymousClient(), table),
);

// Stores each file under its hash, as the plugins do, tries to download it, then removes it,
// so the storage bucket holds nothing between scenarios.
Then(
  "an anonymous client should get these file downloads:",
  async (table: DataTable) => {
    const service = getServiceClient().storage.from("assets");
    const assets = getAnonymousClient().storage.from("assets");
    const mismatches: string[] = [];
    for (const { filehash, access } of table.hashes()) {
      const upload = await service.upload(filehash!, new Blob([filehash!]), {
        upsert: true,
      });
      assert.equal(upload.error, null, filehash);
      const download = await assets.download(filehash!);
      const removed = await service.remove([filehash!]);
      assert.equal(removed.error, null, filehash);
      const downloaded = download.error === null;
      if (downloaded !== (access === "true"))
        mismatches.push(`${filehash}: expected access ${access}`);
    }
    assert.deepEqual(mismatches, []);
  },
);

// The insert adds an embedding to the new content; the update and delete act on the existing content's embedding.
Then(
  "a user logged in space {word} should get these embedding write results:",
  async (writerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getViewerClient(writerSpaceName, writerSpaceName);
    const embeddings = untyped(client).from(EMBEDDING_TABLE);
    const vector = JSON.stringify(Array<number>(1536).fill(0.1));
    for (const { new: newContent, existing, ...expected } of table.hashes()) {
      const targets = {
        new: localRefs[newContent!],
        old: localRefs[existing!],
      };
      const writes = {
        insert: () => embeddings.insert({ target_id: targets.new, vector }),
        update: () =>
          embeddings
            .update({ obsolete: false })
            .eq("target_id", targets.old)
            .select("target_id"),
        delete: () =>
          embeddings.delete().eq("target_id", targets.old).select("target_id"),
      };
      for (const operation of ["insert", "update", "delete"] as const) {
        expectWriteResult({
          operation,
          result: expected[operation],
          label: `${operation} embedding`,
          response: await writes[operation](),
        });
      }
    }
  },
);

type ViewWrites = Record<
  "insert" | "update" | "delete",
  () => PromiseLike<PostgrestSingleResponse<null>>
>;

// Each update and delete filter matches visible rows, so a granted write would succeed.
const expectWriteRejected = async (
  operation: string,
  writes: ViewWrites,
): Promise<void> => {
  if (!Object.hasOwn(writes, operation))
    assert.fail(`unknown operation ${operation}`);
  const response = await writes[operation as keyof ViewWrites]();
  assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
};

const getSpaceClient = async (
  spaceName: string,
): Promise<{
  spaceId: number;
  client: Awaited<ReturnType<typeof getLoggedinDatabase>>;
}> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const spaceId = localRefs[spaceName];
  if (typeof spaceId !== "number") assert.fail("spaceId not a number");
  return { spaceId, client: await getLoggedinDatabase(spaceId) };
};

// Names the anonymous account a space's plugin logs in as, so tables can refer to it.
Given(
  "the account of space {word} is called {word}",
  async (spaceName: string, accountName: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const response = await getServiceClient()
      .from("PlatformAccount")
      .select("id")
      .eq("account_local_id", spaceAnonUserEmail("Roam", spaceId))
      .single();
    assert.equal(response.error, null);
    localRefs[accountName] = response.data!.id;
    world.localRefs = localRefs;
  },
);

const UNDEFINED_COLUMN = "42703";

// A "read" row can name several columns, and an allowed one must return rows.
// A "filter" row selects id only, so a refusal comes from the filter column.
Then(
  "a user logged in space {word} should get these column access results:",
  async (spaceName: string, table: DataTable): Promise<void> => {
    const { client } = await getSpaceClient(spaceName);
    const untypedClient = untyped(client);
    const mismatches: string[] = [];
    for (const row of table.hashes()) {
      const { relation, operation, columns, result } = row;
      const query = untypedClient.from(relation!);
      const response =
        operation === "read"
          ? await query.select(columns)
          : await query.select("id").is(columns!, null);
      const actual =
        response.error === null
          ? "allowed"
          : response.error.code === INSUFFICIENT_PRIVILEGE
            ? "denied"
            : response.error.code === UNDEFINED_COLUMN
              ? "absent"
              : `error ${response.error.code}`;
      const emptyRead =
        actual === "allowed" &&
        operation === "read" &&
        (response.data?.length ?? 0) === 0;
      if (actual !== result || emptyRead)
        mismatches.push(
          `${operation} ${columns} of ${relation}: expected ${result}, got ${emptyRead ? "no rows" : actual}`,
        );
    }
    assert.deepEqual(mismatches, []);
  },
);

// How queries.ts reads authors, and how Obsidian's fetchUserNames reads user names.
Then(
  "a user logged in space {word} should read author {word} of concept {word} through my_accounts",
  async (spaceName: string, author: string, concept: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getSpaceClient(spaceName);
    const embed = await client
      .from("my_concepts")
      .select("id, author:my_accounts!author_id!inner(account_local_id)")
      .eq("id", localRefs[concept] as number)
      .single();
    assert.equal(embed.error, null);
    assert.equal(embed.data?.author.account_local_id, author);
    const names = await client
      .from("my_accounts")
      .select("id, name")
      .eq("agent_type", "person");
    assert.equal(names.error, null);
    assert.ok(
      names.data?.some(({ id }) => id === localRefs[author]),
      `${author} not among the person accounts`,
    );
  },
);

// Checks the function's privilege: an anonymous client sees no concepts or contents yet.
Then(
  "an anonymous client can read {word} through {word}",
  async (functionName: string, view: string): Promise<void> => {
    const response = await untyped(getAnonymousClient())
      .from(view)
      .select(`id, ${functionName}(account_local_id)`);
    assert.equal(response.error, null);
  },
);

const OWN_LOGIN = "own login";

// Each write runs without RETURNING, and its result is read back as the service role,
// so a denial counts the same whether a privilege, a policy or a filtered row stopped it.
// Every allowed write is undone afterwards, so the rows of a table do not depend on each other.
// All rows run before the step fails, and the failure lists every row with an unexpected result.
Then(
  "a user logged in space {word} should get these account write results:",
  async (writerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getSpaceClient(writerSpaceName);
    const writer = await client.auth.getUser();
    assert.equal(writer.error, null);
    const writerUid = writer.data.user!.id;
    const untypedClient = untyped(client);
    const service = untyped(getServiceClient());
    const mismatches: string[] = [];
    for (const row of table.hashes()) {
      const { operation, account, column, value, result } = row;
      const label = `${operation} ${column} of ${account}`;
      const newValue = value === OWN_LOGIN ? writerUid : value;
      let written: boolean;
      if (operation === "update") {
        const accountId = localRefs[account!];
        if (typeof accountId !== "number") assert.fail(`unknown ${account}`);
        const before = await service
          .from("PlatformAccount")
          .select("*")
          .eq("id", accountId)
          .single();
        assert.equal(before.error, null, label);
        const oldValue = (before.data as Record<string, unknown>)[column!];
        await untypedClient
          .from("PlatformAccount")
          .update({ [column!]: newValue })
          .eq("id", accountId);
        const after = await service
          .from("PlatformAccount")
          .select("*")
          .eq("id", accountId)
          .single();
        assert.equal(after.error, null, label);
        written = (after.data as Record<string, unknown>)[column!] === newValue;
        if (written) {
          const restored = await service
            .from("PlatformAccount")
            .update({ [column!]: oldValue })
            .eq("id", accountId);
          assert.equal(restored.error, null, label);
        }
      } else if (operation === "insert") {
        // The new account's local id is the account name given in the table.
        await untypedClient.from("PlatformAccount").insert({
          name: account,
          platform: "Roam",
          account_local_id: account,
          [column!]: newValue,
        });
        const deleted = await service
          .from("PlatformAccount")
          .delete()
          .eq("account_local_id", account!)
          .select("id");
        assert.equal(deleted.error, null, label);
        written = (deleted.data?.length ?? 0) > 0;
      } else if (operation === "delete") {
        // Not undone: the delete cascades to the account's other rows. List deletes last.
        const accountId = localRefs[account!];
        if (typeof accountId !== "number") assert.fail(`unknown ${account}`);
        await client.from("PlatformAccount").delete().eq("id", accountId);
        const after = await service
          .from("PlatformAccount")
          .select("id")
          .eq("id", accountId);
        assert.equal(after.error, null, label);
        written = (after.data?.length ?? 0) === 0;
      } else assert.fail(`unknown operation ${operation}`);
      if (result !== "allowed" && result !== "denied")
        assert.fail(`unknown result ${result} for ${label}`);
      if (written !== (result === "allowed"))
        mismatches.push(`${label}: expected ${result}`);
    }
    assert.deepEqual(mismatches, []);
  },
);

const localAccessExists = async (
  accountId: number,
  spaceId: number,
): Promise<boolean> => {
  const response = await getServiceClient()
    .from("LocalAccess")
    .select("account_id")
    .eq("account_id", accountId)
    .eq("space_id", spaceId);
  assert.equal(response.error, null);
  return (response.data?.length ?? 0) > 0;
};

// Same approach as the account write results: no RETURNING, read back and undone as the service role.
// An update moves the row from the space to the new space.
Then(
  "a user logged in space {word} should get these space membership write results:",
  async (writerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getSpaceClient(writerSpaceName);
    const service = getServiceClient();
    const mismatches: string[] = [];
    for (const row of table.hashes()) {
      const { operation, account, space, "new space": newSpace, result } = row;
      const label = `${operation} ${account} in ${space}`;
      const accountId = localRefs[account!];
      const spaceId = localRefs[space!];
      if (typeof accountId !== "number") assert.fail(`unknown ${account}`);
      if (typeof spaceId !== "number") assert.fail(`unknown ${space}`);
      let written: boolean;
      if (operation === "insert") {
        await client
          .from("LocalAccess")
          .insert({ account_id: accountId, space_id: spaceId });
        written = await localAccessExists(accountId, spaceId);
        if (written) {
          const undone = await service
            .from("LocalAccess")
            .delete()
            .eq("account_id", accountId)
            .eq("space_id", spaceId);
          assert.equal(undone.error, null, label);
        }
      } else if (operation === "update") {
        const newSpaceId = localRefs[newSpace!];
        if (typeof newSpaceId !== "number") assert.fail(`unknown ${newSpace}`);
        await client
          .from("LocalAccess")
          .update({ space_id: newSpaceId })
          .eq("account_id", accountId)
          .eq("space_id", spaceId);
        written = await localAccessExists(accountId, newSpaceId);
        if (written) {
          const undone = await service
            .from("LocalAccess")
            .update({ space_id: spaceId })
            .eq("account_id", accountId)
            .eq("space_id", newSpaceId);
          assert.equal(undone.error, null, label);
        }
      } else if (operation === "delete") {
        await client
          .from("LocalAccess")
          .delete()
          .eq("account_id", accountId)
          .eq("space_id", spaceId);
        written = !(await localAccessExists(accountId, spaceId));
        if (written) {
          const undone = await service
            .from("LocalAccess")
            .insert({ account_id: accountId, space_id: spaceId });
          assert.equal(undone.error, null, label);
        }
      } else if (operation === "unfiltered delete") {
        // A filter on a column makes Postgres apply the select policy too, which hides rows of
        // spaces the writer cannot read. Without a filter, safeupdate rejects the call through
        // the API. If safeupdate were removed, only the delete policy would decide.
        const before = await service
          .from("LocalAccess")
          .select("account_id, space_id");
        assert.equal(before.error, null, label);
        await client.from("LocalAccess").delete();
        written = !(await localAccessExists(accountId, spaceId));
        const undone = await service
          .from("LocalAccess")
          .upsert(before.data!, { ignoreDuplicates: true });
        assert.equal(undone.error, null, label);
      } else assert.fail(`unknown operation ${operation}`);
      if (result !== "allowed" && result !== "denied")
        assert.fail(`unknown result ${result} for ${label}`);
      if (written !== (result === "allowed"))
        mismatches.push(`${label}: expected ${result}`);
    }
    assert.deepEqual(mismatches, []);
  },
);

// How the feature tables name the rows of each account table: accounts by local reference,
// space memberships as account@space.
const visibleAccountTableRows = async (
  client: ReturnType<typeof getServiceClient>,
  table: string,
): Promise<string[]> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const names = new Map(
    Object.entries(localRefs).map(([name, id]) => [id, name]),
  );
  const nameOf = (id: number | null): string =>
    id === null ? "none" : (names.get(id) ?? `id ${id}`);
  let rows: string[];
  if (table === "PlatformAccount") {
    const response = await client.from("PlatformAccount").select("id");
    assert.equal(response.error, null, table);
    rows = response.data!.map(({ id }) => nameOf(id));
  } else if (table === "AgentIdentifier") {
    const response = await client.from("AgentIdentifier").select("account_id");
    assert.equal(response.error, null, table);
    rows = response.data!.map(({ account_id }) => nameOf(account_id));
  } else if (table === "LocalAccess") {
    const response = await client
      .from("LocalAccess")
      .select("account_id, space_id");
    assert.equal(response.error, null, table);
    rows = response.data!.map(
      ({ account_id, space_id }) => `${nameOf(account_id)}@${nameOf(space_id)}`,
    );
  } else assert.fail(`unknown table ${table}`);
  return rows.sort();
};

Then(
  "a user logged in space {word} should see these account table rows:",
  async (viewerSpaceName: string, table: DataTable) => {
    const { client } = await getSpaceClient(viewerSpaceName);
    for (const { table: tableName, rows } of table.hashes()) {
      const expected = rows!
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "")
        .sort();
      assert.deepEqual(
        await visibleAccountTableRows(client, tableName!),
        expected,
        tableName,
      );
    }
  },
);

// Same approach as the account write results. An update flips the identifier's trusted flag.
Then(
  "a user logged in space {word} should get these identifier write results:",
  async (writerSpaceName: string, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const { client } = await getSpaceClient(writerSpaceName);
    const service = getServiceClient();
    const mismatches: string[] = [];
    for (const { operation, account, result } of table.hashes()) {
      const label = `${operation} identifier of ${account}`;
      const accountId = localRefs[account!];
      if (typeof accountId !== "number") assert.fail(`unknown ${account}`);
      const before = await service
        .from("AgentIdentifier")
        .select("*")
        .eq("account_id", accountId);
      assert.equal(before.error, null, label);
      const existing = before.data!;
      let written: boolean;
      if (operation === "insert") {
        const value = `new-${account}@example.com`;
        await client.from("AgentIdentifier").insert({
          account_id: accountId,
          value,
          identifier_type: "email",
          trusted: false,
        });
        const undone = await service
          .from("AgentIdentifier")
          .delete()
          .eq("account_id", accountId)
          .eq("value", value)
          .select("value");
        assert.equal(undone.error, null, label);
        written = (undone.data?.length ?? 0) > 0;
      } else if (operation === "update") {
        if (existing.length === 0) assert.fail(`${label}: no identifier`);
        const trusted = !existing[0]!.trusted;
        await client
          .from("AgentIdentifier")
          .update({ trusted })
          .eq("account_id", accountId);
        const after = await service
          .from("AgentIdentifier")
          .select("trusted")
          .eq("account_id", accountId);
        assert.equal(after.error, null, label);
        written = after.data!.every((row) => row.trusted === trusted);
        const undone = await service.from("AgentIdentifier").upsert(existing);
        assert.equal(undone.error, null, label);
      } else if (operation === "delete") {
        if (existing.length === 0) assert.fail(`${label}: no identifier`);
        await client
          .from("AgentIdentifier")
          .delete()
          .eq("account_id", accountId);
        const after = await service
          .from("AgentIdentifier")
          .select("value")
          .eq("account_id", accountId);
        assert.equal(after.error, null, label);
        written = after.data!.length === 0;
        const undone = await service
          .from("AgentIdentifier")
          .upsert(existing, { ignoreDuplicates: true });
        assert.equal(undone.error, null, label);
      } else assert.fail(`unknown operation ${operation}`);
      if (result !== "allowed" && result !== "denied")
        assert.fail(`unknown result ${result} for ${label}`);
      if (written !== (result === "allowed"))
        mismatches.push(`${label}: expected ${result}`);
    }
    assert.deepEqual(mismatches, []);
  },
);

Then(
  "a user logged in space {word} cannot {word} concepts through my_concepts",
  async (spaceName: string, operation: string) => {
    const { spaceId, client } = await getSpaceClient(spaceName);
    const view = client.from("my_concepts");
    const now = new Date().toISOString();
    await expectWriteRejected(operation, {
      insert: () =>
        view.insert({
          name: "written through my_concepts",
          space_id: spaceId,
          created: now,
          last_modified: now,
        }),
      update: () =>
        view
          .update({ name: "written through my_concepts" })
          .eq("space_id", spaceId),
      delete: () => view.delete().eq("space_id", spaceId),
    });
  },
);

Then(
  "a user logged in space {word} cannot {word} spaces through my_spaces",
  async (spaceName: string, operation: string) => {
    const { spaceId, client } = await getSpaceClient(spaceName);
    const view = client.from("my_spaces");
    await expectWriteRejected(operation, {
      insert: () =>
        view.insert({
          name: "written through my_spaces",
          url: "https://example.com/written-through-my-spaces",
          platform: "Roam",
        }),
      update: () =>
        view.update({ name: "written through my_spaces" }).eq("id", spaceId),
      delete: () => view.delete().eq("id", spaceId),
    });
  },
);

const myAccountsWrites = (
  client: ReturnType<typeof getAnonymousClient>,
): ViewWrites => {
  const view = client.from("my_accounts");
  return {
    insert: () =>
      view.insert({
        account_local_id: "written-through-my-accounts",
        platform: "Roam",
      }),
    update: () =>
      view
        .update({ account_local_id: "written through my_accounts" })
        .eq("platform", "Roam"),
    delete: () => view.delete().eq("platform", "Roam"),
  };
};

Then(
  "a user logged in space {word} cannot {word} accounts through my_accounts",
  async (spaceName: string, operation: string): Promise<void> => {
    const { client } = await getSpaceClient(spaceName);
    await expectWriteRejected(operation, myAccountsWrites(client));
  },
);

Then(
  "an anonymous client cannot {word} accounts through my_accounts",
  async (operation: string): Promise<void> => {
    await expectWriteRejected(
      operation,
      myAccountsWrites(getAnonymousClient()),
    );
  },
);

Then(
  "a user logged in space {word} cannot {word} documents through my_documents",
  async (spaceName: string, operation: string) => {
    const { spaceId, client } = await getSpaceClient(spaceName);
    const view = client.from("my_documents");
    const now = new Date().toISOString();
    await expectWriteRejected(operation, {
      insert: () =>
        view.insert({
          source_local_id: "written-through-my-documents",
          space_id: spaceId,
          created: now,
          last_modified: now,
        }),
      update: () =>
        view
          .update({ url: "https://example.com/written-through-my-documents" })
          .eq("space_id", spaceId),
      delete: () => view.delete().eq("space_id", spaceId),
    });
  },
);

Then(
  "a user logged in space {word} cannot {word} contents through my_contents",
  async (spaceName: string, operation: string) => {
    const { spaceId, client } = await getSpaceClient(spaceName);
    const view = client.from("my_contents");
    const now = new Date().toISOString();
    await expectWriteRejected(operation, {
      insert: () =>
        view.insert({
          text: "written through my_contents",
          space_id: spaceId,
          created: now,
          last_modified: now,
        }),
      update: () =>
        view
          .update({ text: "written through my_contents" })
          .eq("space_id", spaceId),
      delete: () => view.delete().eq("space_id", spaceId),
    });
  },
);

Then(
  "a user logged in space {word} cannot {word} file references through my_file_references",
  async (spaceName: string, operation: string) => {
    const { spaceId, client } = await getSpaceClient(spaceName);
    const view = client.from("my_file_references");
    const now = new Date().toISOString();
    await expectWriteRejected(operation, {
      insert: () =>
        view.insert({
          filepath: "written-through-my-file-references.png",
          filehash: "written-through-my-file-references",
          space_id: spaceId,
          created: now,
          last_modified: now,
        }),
      update: () =>
        view
          .update({ filehash: "written-through-my-file-references" })
          .eq("space_id", spaceId),
      delete: () => view.delete().eq("space_id", spaceId),
    });
  },
);

Then(
  "a user logged in space {word} should see these concepts outside space {word}:",
  (viewerSpaceName: string, filterSpaceName: string, table: DataTable) =>
    expectVisibleConcepts({
      viewerSpaceName,
      filterSpaceName,
      inFilterSpace: false,
      table,
    }),
);

// invoke the upsert_accounts_in_space function, expects json
Given(
  "user {word} upserts these accounts to space {word}:",
  async (userName: string, spaceName: string, accountsString: string) => {
    const accounts = JSON.parse(accountsString) as Json;
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_accounts_in_space", {
      space_id_: spaceId,
      accounts,
    });
    assert.equal(response.error, null);
  },
);

Given(
  "user {word} fails to upsert these accounts to space {word}:",
  async (userName: string, spaceName: string, accountsString: string) => {
    const accounts = JSON.parse(accountsString) as Json;
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_accounts_in_space", {
      space_id_: spaceId,
      accounts,
    });
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
  },
);

Given(
  "a client that is not logged in fails to upsert these accounts to space {word}:",
  async (spaceName: string, accountsString: string) => {
    const accounts = JSON.parse(accountsString) as Json;
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const response = await getAnonymousClient().rpc(
      "upsert_accounts_in_space",
      { space_id_: spaceId, accounts },
    );
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
  },
);

Given(
  "user {word} adds the account of space {word} to space {word}",
  async (userName: string, accountSpaceName: string, spaceName: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const accountSpaceId = localRefs[accountSpaceName];
    const spaceId = localRefs[spaceName];
    if (typeof accountSpaceId !== "number")
      assert.fail("accountSpaceId not a number");
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_accounts_in_space", {
      space_id_: spaceId,
      accounts: [
        {
          account_local_id: spaceAnonUserEmail("Roam", accountSpaceId),
          name: accountSpaceName,
        },
      ],
    });
    assert.equal(response.error, null);
  },
);

Then(
  "the account {word} should be named {string}",
  async (accountName: string, expectedName: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const accountId = localRefs[accountName];
    if (typeof accountId !== "number") assert.fail("accountId not a number");
    const response = await getServiceClient()
      .from("PlatformAccount")
      .select("name")
      .eq("id", accountId)
      .single();
    assert.equal(response.error, null);
    assert.equal(response.data?.name, expectedName);
  },
);

const upsertDocs = async (
  userName: string,
  spaceName: string,
  docString: string,
): Promise<PostgrestSingleResponse<number[]>> => {
  const data = JSON.parse(docString) as Json;
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const spaceId = localRefs[spaceName];
  if (typeof spaceId !== "number") assert.fail("spaceId not a number");
  const client = await getLoggedinDatabaseForUsername(userName);
  return await client.rpc("upsert_documents", {
    v_space_id: spaceId,
    data,
  });
  //assert.equal(response.error, null);
};

// invoke the upsert_documents function, expects json
Given(
  "user {word} upserts these documents to space {word}:",
  async (userName: string, spaceName: string, docString: string) => {
    const response = await upsertDocs(userName, spaceName, docString);
    assert.equal(response.error, null);
  },
);

Given(
  "user {word} fails to upsert these documents to space {word}:",
  async (userName: string, spaceName: string, docString: string) => {
    const response = await upsertDocs(userName, spaceName, docString);
    assert(response.error);
  },
);

// invoke the upsert_content function, expects json
Given(
  "user {word} upserts this content to space {word}:",
  async (userName: string, spaceName: string, docString: string) => {
    const data = JSON.parse(docString) as Json;
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const userId = localRefs[userName];
    if (typeof userId !== "number") assert.fail("userId not a number");
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_content", {
      v_space_id: spaceId,
      data,
      v_creator_id: userId,
      content_as_document: false,
    });
    assert.equal(response.error, null);
  },
);

// invoke the upsert_concepts function, expects json
Given(
  "user {word} upserts these concepts to space {word}:",
  async (userName: string, spaceName: string, docString: string) => {
    const data = JSON.parse(docString) as Json;
    if (!Array.isArray(data)) throw new Error("Invalid data");
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_concepts", {
      v_space_id: spaceId,
      data,
    });
    assert.equal(response.error, null);
    if (response.data !== null) {
      response.data.forEach((id, index) => {
        if (id === undefined) return;
        const cpt = data[index];
        if (cpt === null || typeof cpt !== "object" || Array.isArray(cpt))
          return;
        const localId = cpt["source_local_id"] as unknown;
        if (typeof localId !== "string") return;
        localRefs[localId] = id;
      });
    }
  },
);

Given(
  "a user logged in space {word} and calling getConcepts with these parameters: {string}",
  async (spaceName: string, paramsJ: string) => {
    // params are assumed to be Json. Values prefixed with '@' are interpreted as aliases.
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const params = substituteLocalReferences(
      JSON.parse(paramsJ),
      localRefs,
      true,
    ) as object;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const supabase = await getLoggedinDatabase(spaceId);
    // note that we supply spaceId and supabase, they do not need to be part of the incoming Json
    const nodes = await getConcepts({ ...params, supabase, spaceId });
    nodes.sort((a, b) => a.id! - b.id!);
    world.queryResults = nodes;
  },
);

type ObjectWithId = object & { id: number };

Then("query results should look like this", (table: DataTable) => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const rows = table.hashes();
  const values = rows.map((r) =>
    substituteLocalReferencesRow(r, localRefs),
  ) as ObjectWithId[];
  // console.debug(values);
  // console.debug(JSON.stringify(world.queryResults, null, 2));
  const queryResults = (world.queryResults || []) as ObjectWithId[];
  values.sort((a, b) => a.id - b.id);
  assert.deepEqual(
    queryResults.map((v) => v.id),
    values.map((v) => v.id),
  );
  if (values.length > 0) {
    const keys = Object.keys(values[0]!);
    const truncatedResults = queryResults.map((v: object) =>
      Object.fromEntries(Object.entries(v).filter(([k]) => keys.includes(k))),
    );
    // console.debug(truncatedResults);
    assert.deepEqual(truncatedResults, values);
  }
});

When(
  "user of space {word} creates group {word}",
  async (spaceName: string, name: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const client = await getLoggedinDatabase(spaceId);
    try {
      const response = await client.functions.invoke<{ group_id: string }>(
        "create-group",
        { body: { name } },
      );
      assert.equal(response.error, null);
      assert.ok(
        response.data?.group_id,
        "create-group response missing group_id",
      );
      localRefs[name] = response.data.group_id;
      world.localRefs = localRefs;
    } catch (error) {
      console.error((error as Record<string, any>).actual);
      throw error;
    }
  },
);

When(
  "user of space {word} creates an invitation for group {word}",
  async (spaceName: string, groupName: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    const groupId = localRefs[groupName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    if (typeof groupId !== "string") assert.fail("groupId not a string");
    const client = await getLoggedinDatabase(spaceId);

    const { data, error } = await client.rpc("create_secret_token", {
      v_payload: { groupId, type: "groupInvitation", admin: false },
      expiry_interval: "60d",
    });

    assert.equal(error, null);
    assert.ok(data, "create_secret_token returned no token");
    world.lastInvitationToken = data;
  },
);

When(
  "user of space {word} accepts the group invitation",
  async (spaceName: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const token = world.lastInvitationToken as string;
    assert.ok(
      token,
      "No invitation token stored — run 'creates an invitation' first",
    );
    const client = await getLoggedinDatabase(spaceId);
    const { data, error } = await client.rpc("accept_group_invitation", {
      token,
    });
    assert.equal(error, null);
    assert.strictEqual(data, true, "accept_group_invitation returned false");
  },
);

Then(
  "user of space {word} should be a member of group {word}",
  async (spaceName: string, groupName: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    const groupId = localRefs[groupName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    if (typeof groupId !== "string") assert.fail("groupId not a string");
    const serviceClient = getServiceClient();
    const r1 = await serviceClient
      .from("PlatformAccount")
      .select("dg_account")
      .eq("account_local_id", spaceAnonUserEmail("Roam", spaceId))
      .maybeSingle();
    assert.equal(r1.error, null);
    const memberId = r1.data?.dg_account;
    assert.ok(memberId, "dg_account not found for space");
    const r2 = await serviceClient
      .from("group_membership")
      .select("member_id")
      .eq("group_id", groupId)
      .eq("member_id", memberId)
      .maybeSingle();
    assert.equal(r2.error, null);
    assert.ok(
      r2.data,
      `user of space ${spaceName} is not a member of group ${groupName}`,
    );
  },
);

When(
  "user of space {word} adds space {word} to group {word}",
  async (
    space1Name: string,
    space2Name: string,
    groupName: string,
  ): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const space1Id = localRefs[space1Name];
    const space2Id = localRefs[space2Name];
    const groupId = localRefs[groupName];
    if (typeof space1Id !== "number") assert.fail("space1Id not a number");
    if (typeof space2Id !== "number") assert.fail("space2Id not a number");
    if (typeof groupId !== "string") assert.fail("groupId not a string");
    const client2 = await getLoggedinDatabase(space2Id);
    const r1 = await client2.auth.getUser();
    assert.equal(r1.error, null);
    const memberId = r1.data.user?.id;
    assert.ok(memberId, "memberId not found for space2");
    const client1 = await getLoggedinDatabase(space1Id);
    const r2 = await client1.from("group_membership").insert({
      group_id: groupId,
      member_id: memberId,
    });
    assert.equal(r2.error, null);
  },
);

type FunctionName = keyof Database["public"]["Functions"];

const callFunction = (
  client: ReturnType<typeof getAnonymousClient>,
  functionName: string,
  args: string,
): PromiseLike<PostgrestSingleResponse<unknown>> =>
  client.rpc(functionName as FunctionName, JSON.parse(args));

Then(
  "an anonymous client gets a permission error calling {word} with {string}",
  async (functionName: string, args: string) => {
    const response = await callFunction(
      getAnonymousClient(),
      functionName,
      args,
    );
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
  },
);

Then(
  "an anonymous client can call {word} with {string}",
  async (functionName: string, args: string) => {
    const response = await callFunction(
      getAnonymousClient(),
      functionName,
      args,
    );
    assert.equal(response.error, null);
  },
);

// A row-level security refusal has the same code as a missing privilege, so the message tells them apart.
const expectInsertPrivilegeRefused = async (
  client: SupabaseClient,
  tableName: string,
  values: string,
): Promise<void> => {
  const response = await client
    .from(tableName)
    .insert(JSON.parse(values) as Record<string, unknown>);
  assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
  assert.equal(
    response.error?.message,
    `permission denied for table ${tableName}`,
  );
};

Then(
  "an anonymous client is refused the insert privilege on {word} with {string}",
  (tableName: string, values: string) =>
    expectInsertPrivilegeRefused(
      untyped(getAnonymousClient()),
      tableName,
      values,
    ),
);

Then(
  "a user logged in space {word} is refused the insert privilege on {word} with {string}",
  async (spaceName: string, tableName: string, values: string) => {
    const { client } = await getSpaceClient(spaceName);
    await expectInsertPrivilegeRefused(untyped(client), tableName, values);
  },
);

Then(
  "a user logged in space {word} gets a permission error calling {word} with {string}",
  async (spaceName: string, functionName: string, args: string) => {
    const { client } = await getSpaceClient(spaceName);
    const response = await callFunction(client, functionName, args);
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
  },
);

Then(
  "a user logged in space {word} can call {word} with {string}",
  async (spaceName: string, functionName: string, args: string) => {
    const { client } = await getSpaceClient(spaceName);
    const response = await callFunction(client, functionName, args);
    assert.equal(response.error, null);
  },
);

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
When(
  "a user logged in space {word} deletes the {word} rows with {word} {string}",
  async (
    spaceName: string,
    tableName: TableName,
    column: string,
    value: string,
  ) => {
    const { client } = await getSpaceClient(spaceName);
    const response = await client
      .from(tableName)
      .delete({ count: "exact" })
      .eq(column, value);
    assert.equal(response.error, null);
    assert.notEqual(response.count || 0, 0);
  },
);
/* eslint-enable max-params */
When(
  "user of space {word} leaves group {word}",
  async (spaceName: string, groupName: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    const groupId = localRefs[groupName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    if (typeof groupId !== "string") assert.fail("groupId not a string");
    const client = await getLoggedinDatabase(spaceId);
    const memberId = (await client.auth.getUser()).data.user?.id;
    assert.ok(memberId, "user of space not logged in");
    const response = await client
      .from("group_membership")
      .delete()
      .eq("group_id", groupId)
      .eq("member_id", memberId)
      .select();
    assert.equal(response.error, null);
    assert.equal(response.data?.length, 1);
  },
);

const failToJoinGroup = async (
  spaceId: number,
  groupId: string,
): Promise<void> => {
  const client = await getLoggedinDatabase(spaceId);
  const memberId = (await client.auth.getUser()).data.user?.id;
  assert.ok(memberId, "user of space not logged in");
  const response = await client
    .from("group_membership")
    .insert({ group_id: groupId, member_id: memberId });
  assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
};

Then(
  "user of space {word} fails to add itself to group {word}",
  async (spaceName: string, groupName: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    const groupId = localRefs[groupName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    if (typeof groupId !== "string") assert.fail("groupId not a string");
    await failToJoinGroup(spaceId, groupId);
  },
);

// The joining user reads the editor's id through its own client,
// as an attacker with reader access would.
Then(
  "user of space {word} fails to join an editor of space {word} as a group",
  async (space1Name: string, space2Name: string): Promise<void> => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const space1Id = localRefs[space1Name];
    const space2Id = localRefs[space2Name];
    if (typeof space1Id !== "number") assert.fail("space1Id not a number");
    if (typeof space2Id !== "number") assert.fail("space2Id not a number");
    const client1 = await getLoggedinDatabase(space1Id);
    const r1 = await client1
      .from("SpaceAccess")
      .select("account_uid")
      .eq("space_id", space2Id)
      .eq("permissions", "editor")
      .limit(1)
      .maybeSingle();
    assert.equal(r1.error, null);
    const editorId = r1.data?.account_uid;
    assert.ok(editorId, `user of space ${space1Name} cannot see an editor`);
    await failToJoinGroup(space1Id, editorId);
  },
);

When(
  "user {word} publishes the example Roam node to space {word}",
  async (userName: string, spaceName: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const spaceId = localRefs[spaceName];
    if (typeof spaceId !== "number") assert.fail("spaceId not a number");
    const node = roamOriginNodeExample;
    const client = await getLoggedinDatabaseForUsername(userName);
    const response = await client.rpc("upsert_concepts", {
      v_space_id: spaceId,
      data: [
        crossAppNodeSchemaToDbConcept({
          localId: node.nodeType,
          label: "Claim",
          authorId: node.authorId,
          createdAt: node.createdAt,
          modifiedAt: node.modifiedAt,
        }),
        crossAppNodeToDbConcept(node),
      ],
    });
    assert.equal(response.error, null);
    assert.deepEqual(
      response.data?.filter((id) => id < 0),
      [],
    );
  },
);

Then(
  "a user logged in space {word} reads the example Roam node of space {word} back through discovery",
  async (readerSpaceName: string, publisherSpaceName: string) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const readerSpaceId = localRefs[readerSpaceName];
    const publisherSpaceId = localRefs[publisherSpaceName];
    if (typeof readerSpaceId !== "number")
      assert.fail("readerSpaceId not a number");
    if (typeof publisherSpaceId !== "number")
      assert.fail("publisherSpaceId not a number");
    const client = await getLoggedinDatabase(readerSpaceId);
    const { nodes, spaces } = await listGroupSharedNodes({
      client,
      currentSpaceId: readerSpaceId,
    });
    assert.equal(nodes.length, 1);
    const [node] = nodes;
    assert.ok(node);
    const space = getSharedNodeSpace({ node, spaces });
    assert.equal(space.id, publisherSpaceId);
    const published = roamOriginNodeExample;
    assert.deepEqual(
      {
        rid: node.rid,
        localId: node.localId,
        authorId: node.authorId,
        nodeType: node.nodeType,
        coreTitle: node.coreTitle,
        direct: node.content.direct.value,
        createdAt: node.createdAt,
        modifiedAt: node.modifiedAt,
      },
      {
        rid: spaceUriAndLocalIdToRid(space.url, published.localId, "note"),
        localId: published.localId,
        authorId: published.authorId,
        nodeType: published.nodeType,
        coreTitle: published.coreTitle,
        direct: published.content.direct.value,
        createdAt: published.createdAt,
        modifiedAt: published.modifiedAt,
      },
    );
    const full = await client
      .from("my_contents")
      .select("text, content_type")
      .eq("space_id", space.id)
      .eq("source_local_id", node.localId)
      .eq("variant", "full")
      .eq("original", true)
      .maybeSingle();
    assert.equal(full.error, null);
    assert.deepEqual(full.data, {
      text: published.content.full?.value,
      content_type: published.content.full?.contentType,
    });
  },
);

// The name column of my_accounts for each account: "real" for its own name, "anonymous" for the
// anonymous placeholder, "hidden" when the account is not visible at all.
const expectAccountNames = async (
  client: Awaited<ReturnType<typeof getLoggedinDatabase>>,
  table: DataTable,
): Promise<void> => {
  const localRefs = (world.localRefs || {}) as LocalRefsType;
  const service = getServiceClient();
  const mismatches: string[] = [];
  for (const { account, name } of table.hashes()) {
    const accountId = localRefs[account!];
    if (typeof accountId !== "number") assert.fail(`unknown ${account}`);
    const stored = await service
      .from("PlatformAccount")
      .select("name")
      .eq("id", accountId)
      .single();
    assert.equal(stored.error, null, account);
    const expected = {
      real: stored.data!.name,
      anonymous: `anonymous #${accountId}`,
      hidden: undefined,
    }[name as "real" | "anonymous" | "hidden"];
    if (name !== "hidden" && expected === undefined)
      assert.fail(`unknown name ${name} for ${account}`);
    const response = await client
      .from("my_accounts")
      .select("name")
      .eq("id", accountId);
    assert.equal(response.error, null, account);
    const actual = response.data?.[0]?.name ?? undefined;
    if (actual !== expected)
      mismatches.push(
        `${account}: expected ${name}, got ${actual ?? "hidden"}`,
      );
  }
  assert.deepEqual(mismatches, []);
};

Then(
  "a user logged in space {word} should see these account names:",
  async (spaceName: string, table: DataTable) => {
    const { client } = await getSpaceClient(spaceName);
    await expectAccountNames(client, table);
  },
);

Then(
  "an anonymous client should see these account names:",
  (table: DataTable) => expectAccountNames(getAnonymousClient(), table),
);

// my_accessible_resources runs as the caller, so it needs the caller's read on ResourceAccess.
Then(
  "an anonymous client should get these accessible resources:",
  async (table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const response = await getAnonymousClient().rpc("my_accessible_resources");
    assert.equal(response.error, null);
    const actual = (response.data || [])
      .map(({ space_id, source_local_id }) => `${space_id}/${source_local_id}`)
      .sort();
    const expected = table
      .hashes()
      .map(
        ({ space, source_local_id }) =>
          `${localRefs[space!]}/${source_local_id}`,
      )
      .sort();
    assert.deepEqual(actual, expected);
  },
);

const CHECK_VIOLATION = "23514";

// Inserted as the service role, so only a constraint can refuse the rows.
Then(
  "{word} rows like these violate a check constraint:",
  async (tableName: TableName, table: DataTable) => {
    const localRefs = (world.localRefs || {}) as LocalRefsType;
    const client = getServiceClient();
    for (const row of table.hashes()) {
      const response = await client
        .from(tableName)
        .insert(substituteLocalReferencesRow(row, localRefs) as any);
      assert.equal(response.error?.code, CHECK_VIOLATION, JSON.stringify(row));
    }
  },
);

const MCP_READER = "mcp_reader";

const tokenClaims = (token: string): { role: string; session_id: string } =>
  JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
    role: string;
    session_id: string;
  };

const newSessionClient = (): SupabaseClient =>
  untyped(
    createClient<Database, "public">(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    ),
  );

// A client that sends a fixed access token, as a holder of a stale token would.
const tokenClient = (token: string): SupabaseClient =>
  untyped(
    createClient<Database, "public">(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      },
    ),
  );

type McpSession = {
  client: SupabaseClient;
  sessionId: string;
  spaceId: number;
  // Issued at sign-in, before the session registered, so the hook left it authenticated.
  preRegisterToken: string;
};

const mcpSessionNamed = (label: string): McpSession => {
  const sessions = (world.mcpSessions || {}) as Record<string, McpSession>;
  const session = sessions[label];
  if (!session) assert.fail(`no session registered as ${label}`);
  return session;
};

// The plugin's handoff: a second session registers itself, then refreshes so the hook names mcp_reader.
const handOverSession = async (
  spaceId: number,
  label: string,
): Promise<McpSession> => {
  const client = newSessionClient();
  const login = await client.auth.signInWithPassword({
    email: spaceAnonUserEmail("Roam", spaceId),
    password: SPACE_ANONYMOUS_PASSWORD,
  });
  assert.equal(login.error, null);
  const preRegisterToken = login.data.session!.access_token;
  const response = await client.rpc("register_mcp_session", { label });
  assert.equal(response.error, null);
  const refreshed = await client.auth.refreshSession();
  assert.equal(refreshed.error, null);
  const session: McpSession = {
    client,
    sessionId: tokenClaims(preRegisterToken).session_id,
    spaceId,
    preRegisterToken,
  };
  const sessions = (world.mcpSessions || {}) as Record<string, McpSession>;
  sessions[label] = session;
  world.mcpSessions = sessions;
  return session;
};

const spaceIdOf = (spaceName: string): number => {
  const spaceId = ((world.localRefs || {}) as LocalRefsType)[spaceName];
  if (typeof spaceId !== "number") assert.fail("spaceId not a number");
  return spaceId;
};

// One handed-over session per space and scenario, reused by the steps that need any MCP session.
const getMcpSessionClient = async (
  spaceName: string,
): Promise<{ spaceId: number; client: SupabaseClient }> => {
  const label = `MCP of ${spaceName}`;
  const sessions = (world.mcpSessions || {}) as Record<string, McpSession>;
  if (sessions[label]) return sessions[label];
  return handOverSession(spaceIdOf(spaceName), label);
};

const sortedRows = (rows: unknown[] | null): string[] =>
  (rows || []).map((row) => JSON.stringify(row)).sort();

// The row counts keep the comparison from passing on two empty reads.
Then(
  "an MCP session of space {word} should read the same rows as its plugin session:",
  async (spaceName: string, table: DataTable) => {
    const { client: pluginClient } = await getSpaceClient(spaceName);
    const { client: mcpClient } = await getMcpSessionClient(spaceName);
    for (const { view, rows } of table.hashes()) {
      const expected = await untyped(pluginClient).from(view!).select("*");
      assert.equal(expected.error, null, view);
      const actual = await mcpClient.from(view!).select("*");
      assert.equal(actual.error, null, view);
      assert.equal(actual.data?.length, Number(rows), view);
      assert.deepEqual(
        sortedRows(actual.data),
        sortedRows(expected.data),
        view,
      );
    }
  },
);

Then(
  "an MCP session of space {word} should embed the same rows as its plugin session:",
  async (spaceName: string, table: DataTable) => {
    const { client: pluginClient } = await getSpaceClient(spaceName);
    const { client: mcpClient } = await getMcpSessionClient(spaceName);
    for (const { view, relationship } of table.hashes()) {
      const columns = `id, ${relationship}(id)`;
      const expected = await untyped(pluginClient).from(view!).select(columns);
      assert.equal(expected.error, null, relationship);
      const actual = await mcpClient.from(view!).select(columns);
      assert.equal(actual.error, null, relationship);
      assert.notEqual(actual.data?.length, 0, relationship);
      assert.deepEqual(
        sortedRows(actual.data),
        sortedRows(expected.data),
        relationship,
      );
    }
  },
);

// The update and delete filters match existing rows, so a granted write would change them.
Then(
  "an MCP session of space {word} is refused insert, update and delete on {word}",
  async (spaceName: string, tableName: string) => {
    const { spaceId, client } = await getMcpSessionClient(spaceName);
    const responses = [
      await client.from(tableName).insert({ space_id: spaceId }),
      await client
        .from(tableName)
        .update({ space_id: spaceId })
        .eq("space_id", spaceId),
      await client.from(tableName).delete().eq("space_id", spaceId),
    ];
    // A row-level security refusal has the same code, so the message tells a missing privilege apart.
    for (const response of responses) {
      assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
      assert.match(response.error?.message ?? "", /^permission denied for /);
    }
  },
);

Then(
  "an MCP session of space {word} gets a permission error calling {word} with {string}",
  async (spaceName: string, functionName: string, args: string) => {
    const { client } = await getMcpSessionClient(spaceName);
    const response = await client.rpc(functionName, JSON.parse(args));
    // Some write functions raise this code themselves, so the message proves EXECUTE is what's missing.
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
    assert.match(
      response.error?.message ?? "",
      /^permission denied for function /,
    );
  },
);

// Privileges are catalog facts that the API doesn't expose, so these steps ask Postgres through the CLI.
const queryCatalog = (sql: string): Record<string, string>[] => {
  const result = spawnSync(
    "supabase",
    ["db", "query", sql, "--local", "-o", "json", "--agent", "no"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as Record<string, string>[];
};

// Must match [api] schemas in config.toml.
const API_SCHEMAS = `('public', 'graphql_public')`;

// Callable also needs USAGE on the schema, which mcp_reader lacks on graphql_public.
const MCP_READER_FUNCTIONS = `
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ${API_SCHEMAS}
    AND has_schema_privilege('${MCP_READER}', n.oid, 'USAGE')
    AND has_function_privilege('${MCP_READER}', p.oid, 'EXECUTE')`;

Then("mcp_reader can execute only these functions:", (table: DataTable) => {
  const rows = queryCatalog(`
    SELECT p.proname || '(' || coalesce((
      SELECT string_agg(t.typname, ', ' ORDER BY a.position)
      FROM unnest(p.proargtypes) WITH ORDINALITY AS a (type_oid, position)
      JOIN pg_catalog.pg_type t ON t.oid = a.type_oid), '') || ')' AS function
    ${MCP_READER_FUNCTIONS}`);
  assert.deepEqual(
    rows.map((row) => row.function).sort(),
    table
      .hashes()
      .map((row) => row.function)
      .sort(),
  );
});

// Every function that writes is volatile, so this catches a write function added to the allowlist.
Then(
  "none of the functions mcp_reader can execute is declared volatile",
  () => {
    const rows = queryCatalog(
      `SELECT p.proname AS function ${MCP_READER_FUNCTIONS} AND p.provolatile = 'v'`,
    );
    assert.deepEqual(rows, []);
  },
);

Then(
  "mcp_reader has only these privileges on tables and views:",
  (table: DataTable) => {
    const rows = queryCatalog(`
      SELECT c.relname AS relation, string_agg(privilege, ',' ORDER BY privilege) AS privileges
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN unnest(ARRAY['DELETE', 'INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']) AS privilege
      WHERE n.nspname IN ${API_SCHEMAS} AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
        -- These four can also be granted per column, which has_table_privilege doesn't see.
        AND CASE
          WHEN privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
            THEN has_any_column_privilege('${MCP_READER}', c.oid, privilege)
          ELSE has_table_privilege('${MCP_READER}', c.oid, privilege)
        END
      GROUP BY c.relname ORDER BY c.relname`);
    assert.deepEqual(rows, table.hashes());
  },
);

// nextval needs USAGE on a sequence, so a sequence grant would be a write path.
// CASE keeps Postgres from testing the privilege on a relation that isn't a sequence, which raises.
// PL/pgSQL caches a function's plans per connection, so only a new one shows mcp_reader reaching a name it can't use.
Then("mcp_reader passes mcp_guard on a new database connection", () => {
  const claims = JSON.stringify({
    role: MCP_READER,
    session_id: "00000000-0000-0000-0000-000000000000",
  });
  const rows = queryCatalog(
    `SELECT set_config('role', '${MCP_READER}', true), set_config('request.jwt.claims', '${claims}', true), public.mcp_guard()::text AS guard`,
  );
  assert.equal(rows.length, 1);
});

Then("mcp_reader has no privilege on sequences", () => {
  const rows = queryCatalog(`
    SELECT c.relname AS sequence
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND CASE WHEN c.relkind = 'S'
        THEN has_sequence_privilege('${MCP_READER}', c.oid, 'USAGE, SELECT, UPDATE') END`);
  assert.deepEqual(rows, []);
});

When(
  "a new session of space {word} registers itself as {string}",
  async (spaceName: string, label: string) => {
    await handOverSession(spaceIdOf(spaceName), label);
  },
);

Then(
  "the registry should hold the session registered as {string} for space {word}",
  async (label: string, spaceName: string) => {
    const { sessionId, spaceId, client } = mcpSessionNamed(label);
    assert.equal(
      spaceId,
      ((world.localRefs || {}) as LocalRefsType)[spaceName],
    );
    const user = await client.auth.getUser();
    assert.equal(user.error, null);
    const response = await getServiceClient()
      .from("mcp_session")
      .select("session_id, account_id, label")
      .eq("session_id", sessionId);
    assert.equal(response.error, null);
    assert.deepEqual(response.data, [
      { session_id: sessionId, account_id: user.data.user!.id, label },
    ]);
  },
);

const UNIQUE_VIOLATION = "23505";

// Both of the session's tokens are refused before the insert: mcp_reader can't execute it, and mcp_guard stops the older one.
// So the service role inserts the duplicate, to check the primary key itself.
Then(
  "the session registered as {string} fails to register again as {string}",
  async (label: string, newLabel: string) => {
    const { client, preRegisterToken, sessionId } = mcpSessionNamed(label);
    for (const caller of [client, tokenClient(preRegisterToken)]) {
      const response = await caller.rpc("register_mcp_session", {
        label: newLabel,
      });
      assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
    }
    const user = await client.auth.getUser();
    assert.equal(user.error, null);
    const duplicate = await getServiceClient().from("mcp_session").insert({
      session_id: sessionId,
      account_id: user.data.user!.id,
      label: newLabel,
    });
    assert.equal(duplicate.error?.code, UNIQUE_VIOLATION);
  },
);

Then(
  "the session registered as {string} has a token with role {word}",
  async (label: string, role: string) => {
    const session = await mcpSessionNamed(label).client.auth.getSession();
    assert.equal(tokenClaims(session.data.session!.access_token).role, role);
  },
);

Then(
  "the session registered as {string} had a token with role {word} before it registered",
  (label: string, role: string) => {
    assert.equal(
      tokenClaims(mcpSessionNamed(label).preRegisterToken).role,
      role,
    );
  },
);

// The MCP gets only the refresh token, and its first act is to refresh it.
When(
  "an MCP refreshes the session registered as {string} with its refresh token",
  async (label: string) => {
    const handedOver = mcpSessionNamed(label);
    const session = await handedOver.client.auth.getSession();
    const mcpClient = newSessionClient();
    const refreshed = await mcpClient.auth.refreshSession({
      refresh_token: session.data.session!.refresh_token,
    });
    assert.equal(refreshed.error, null);
    handedOver.client = mcpClient;
  },
);

Then(
  "a user logged in space {word} has a token with role {word}, also after a refresh",
  async (spaceName: string, role: string) => {
    const { client } = await getSpaceClient(spaceName);
    const session = await client.auth.getSession();
    assert.equal(tokenClaims(session.data.session!.access_token).role, role);
    const refreshed = await client.auth.refreshSession();
    assert.equal(refreshed.error, null);
    assert.equal(tokenClaims(refreshed.data.session!.access_token).role, role);
  },
);

// This is the token a handed-over session holds when the hook is off: authenticated, with a registered session_id.
Then(
  "the pre-registration token of {string} is refused reading {word}",
  async (label: string, view: string) => {
    const response = await tokenClient(mcpSessionNamed(label).preRegisterToken)
      .from(view)
      .select("*");
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
    assert.match(response.error?.message ?? "", /read-only/);
  },
);

Then(
  "the pre-registration token of {string} is refused calling {word} with {string}",
  async (label: string, functionName: string, args: string) => {
    const response = await tokenClient(
      mcpSessionNamed(label).preRegisterToken,
    ).rpc(functionName, JSON.parse(args));
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
    assert.match(response.error?.message ?? "", /read-only/);
  },
);

const ASSET_PROBE = "mcp-session-probe";
const MCP_READER_UPLOAD_REFUSAL = /row-level security|permission denied/;

// Storage skips mcp_guard, so these check its write policies. No upsert, as the plugins upload:
// an upsert also needs the select policy, which hides unreferenced files.
const expectUploadRefused = async (
  client: SupabaseClient,
  reason: RegExp,
): Promise<void> => {
  const upload = await client.storage
    .from("assets")
    .upload(ASSET_PROBE, new Blob(["probe"]));
  const service = getServiceClient().storage.from("assets");
  const listed = await service.list("", { search: ASSET_PROBE });
  assert.equal(listed.error, null);
  // A probe that landed is removed before asserting, so one regression doesn't fail later scenarios.
  if (listed.data?.length) await service.remove([ASSET_PROBE]);
  assert.match(upload.error?.message ?? "uploaded", reason);
  assert.deepEqual(listed.data, []);
};

Then(
  "the session registered as {string} is refused uploading a file",
  // The write policies name authenticated only, so mcp_reader has no policy to pass.
  (label: string) =>
    expectUploadRefused(
      mcpSessionNamed(label).client,
      MCP_READER_UPLOAD_REFUSAL,
    ),
);

Then(
  "the pre-registration token of {string} is refused uploading a file",
  (label: string) =>
    expectUploadRefused(
      tokenClient(mcpSessionNamed(label).preRegisterToken),
      /row-level security/,
    ),
);

// Removes the file again, so the bucket holds nothing between scenarios.
Then(
  "a user logged in space {word} can upload a file",
  async (spaceName: string) => {
    const { client } = await getSpaceClient(spaceName);
    const upload = await client.storage
      .from("assets")
      .upload(ASSET_PROBE, new Blob(["probe"]));
    assert.equal(upload.error, null);
    const removed = await getServiceClient()
      .storage.from("assets")
      .remove([ASSET_PROBE]);
    assert.equal(removed.error, null);
  },
);

When(
  "the session registered as {string} signs itself out",
  async (label: string) => {
    const { client } = mcpSessionNamed(label);
    const response = await client.auth.signOut({ scope: "local" });
    assert.equal(response.error, null);
  },
);

Then(
  "a user logged in space {word} is refused the update and delete privileges on {word}",
  async (spaceName: string, tableName: string) => {
    const { client } = await getSpaceClient(spaceName);
    const table = untyped(client).from(tableName);
    const update = await table.update({ label: "renamed" }).neq("label", "");
    assert.equal(update.error?.code, INSUFFICIENT_PRIVILEGE);
    const remove = await untyped(client)
      .from(tableName)
      .delete()
      .neq("label", "");
    assert.equal(remove.error?.code, INSUFFICIENT_PRIVILEGE);
  },
);

const INVALID_PARAMETER_VALUE = "22023";
// PostgREST's code for a schema that is not in [api] schemas.
const API_SCHEMA_NOT_EXPOSED = "PGRST106";

type NodeLinkState = {
  enabled: boolean;
  link_key: string | null;
  has_link: boolean;
};

const getNodeLink = async (
  spaceName: string,
  nodeId: string,
): Promise<NodeLinkState> => {
  const { spaceId, client } = await getSpaceClient(spaceName);
  const response = await client.rpc("get_node_link", {
    space_id: spaceId,
    source_local_id: nodeId,
  });
  assert.equal(response.error, null);
  assert.equal(response.data?.length, 1);
  return response.data![0] as NodeLinkState;
};

const setNodeLinkEnabled = async ({
  client,
  spaceName,
  nodeId,
  enabled,
}: {
  client: SupabaseClient;
  spaceName: string;
  nodeId: string;
  enabled: boolean;
}): Promise<PostgrestSingleResponse<NodeLinkState[]>> =>
  client.rpc("set_node_link_enabled", {
    space_id: spaceIdOf(spaceName),
    source_local_id: nodeId,
    enabled,
  });

// The key each link had when it was first turned on. Every later look at the link compares with it.
const firstLinkKeys = (): Record<string, string> =>
  (world.linkKeys ??= {}) as Record<string, string>;

const assertLinkKeyUnchanged = ({
  spaceName,
  nodeId,
  linkKey,
}: {
  spaceName: string;
  nodeId: string;
  linkKey: string | null;
}): void => {
  assert.ok(linkKey, "a link that is on must have a key");
  const keys = firstLinkKeys();
  const link = `${spaceName}/${nodeId}`;
  keys[link] ??= linkKey;
  assert.equal(linkKey, keys[link]);
};

const readLinkKey = async (linkKey: string): Promise<Json> => {
  const response = await getAnonymousClient().rpc("read_node_link", {
    link_key: linkKey,
  });
  assert.equal(response.error, null);
  return response.data;
};

const readFirstLinkKey = (spaceName: string, nodeId: string): Promise<Json> => {
  const linkKey = firstLinkKeys()[`${spaceName}/${nodeId}`];
  assert.ok(linkKey, "the link was never turned on");
  return readLinkKey(linkKey);
};

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
When(
  /^a user logged in space (\w+) turns (on|off) the link of node (\w+) in space (\w+)$/,
  async (
    userSpaceName: string,
    position: string,
    nodeId: string,
    spaceName: string,
  ) => {
    const { client } = await getSpaceClient(userSpaceName);
    const enabled = position === "on";
    const response = await setNodeLinkEnabled({
      client: untyped(client),
      spaceName,
      nodeId,
      enabled,
    });
    assert.equal(response.error, null);
    const rows = response.data ?? [];
    assert.equal(rows.length, 1);
    const state = rows[0]!;
    assert.equal(state.enabled, enabled);
    if (enabled) {
      assert.equal(state.has_link, true);
      assertLinkKeyUnchanged({ spaceName, nodeId, linkKey: state.link_key });
    } else assert.equal(state.link_key, null);
  },
);
/* eslint-enable max-params */

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
Then(
  "a user logged in space {word} fails to turn on the link of node {word} in space {word} because {string}",
  async (
    userSpaceName: string,
    nodeId: string,
    spaceName: string,
    reason: string,
  ) => {
    const { client } = await getSpaceClient(userSpaceName);
    const response = await setNodeLinkEnabled({
      client: untyped(client),
      spaceName,
      nodeId,
      enabled: true,
    });
    assert.equal(response.error?.code, INVALID_PARAMETER_VALUE);
    assert.equal(
      response.error?.message,
      `Cannot turn on the link of node ${nodeId}: ${reason}`,
    );
  },
);
/* eslint-enable max-params */

Then(
  /^the link of node (\w+) in space (\w+) should be (on|off|absent)$/,
  async (nodeId: string, spaceName: string, expected: string) => {
    const state = await getNodeLink(spaceName, nodeId);
    assert.equal(state.enabled, expected === "on");
    assert.equal(state.has_link, expected !== "absent");
    if (expected === "on")
      assertLinkKeyUnchanged({ spaceName, nodeId, linkKey: state.link_key });
    else assert.equal(state.link_key, null);
  },
);

// Compares the whole answer, so a field added to it fails.
Then(
  "the link of node {word} in space {word} should read:",
  async (nodeId: string, spaceName: string, table: DataTable) => {
    assert.deepEqual(
      await readFirstLinkKey(spaceName, nodeId),
      table.hashes()[0],
    );
  },
);

Then(
  "the link of node {word} in space {word} should read nothing",
  async (nodeId: string, spaceName: string) => {
    assert.equal(await readFirstLinkKey(spaceName, nodeId), null);
  },
);

Then("the link key {string} should read nothing", async (linkKey: string) => {
  assert.equal(await readLinkKey(linkKey), null);
});

When(
  "the body of node {word} in space {word} is emptied",
  async (nodeId: string, spaceName: string) => {
    const response = await getServiceClient()
      .from("Content")
      .update({ text: "" }, { count: "exact" })
      .match({
        space_id: spaceIdOf(spaceName),
        source_local_id: nodeId,
        variant: "full",
        original: true,
      });
    assert.equal(response.error, null);
    assert.equal(response.count, 1);
  },
);

When(
  /^node (\w+) in space (\w+) (goes missing|loses its body|becomes a schema|becomes a relation)$/,
  async (nodeId: string, spaceName: string, change: string) => {
    const client = getServiceClient();
    const node = { space_id: spaceIdOf(spaceName), source_local_id: nodeId };
    const concepts = client.from("Concept");
    const contents = client.from("Content");
    const exact = { count: "exact" } as const;
    const responses = {
      "goes missing": () => [
        concepts.delete(exact).match(node),
        contents.delete(exact).match(node),
      ],
      "loses its body": () => [
        contents.delete(exact).match({ ...node, variant: "full" }),
      ],
      "becomes a schema": () => [
        concepts.update({ is_schema: true }, exact).match(node),
      ],
      // is_relation is derived from the roles, so writing it directly would have no effect.
      "becomes a relation": () => [
        concepts
          .update(
            {
              schema_id: null,
              literal_content: { roles: ["source", "destination"] },
            },
            exact,
          )
          .match(node),
      ],
    }[change]!();
    for (const response of await Promise.all(responses)) {
      assert.equal(response.error, null);
      assert.notEqual(response.count || 0, 0);
    }
  },
);

const listLinkSharedNodes = async (
  userSpaceName: string,
  spaceName: string,
): Promise<string[] | null> => {
  const { client } = await getSpaceClient(userSpaceName);
  const response = await client.rpc("list_link_shared_node_ids", {
    space_id: spaceIdOf(spaceName),
  });
  assert.equal(response.error, null);
  return response.data;
};

Then(
  "a user logged in space {word} should list these link-shared nodes of space {word}:",
  async (userSpaceName: string, spaceName: string, table: DataTable) => {
    assert.deepEqual(
      await listLinkSharedNodes(userSpaceName, spaceName),
      table.hashes().map(({ node }) => node),
    );
  },
);

Then(
  "a user logged in space {word} should list {int} link-shared nodes of space {word}",
  async (userSpaceName: string, count: number, spaceName: string) => {
    const nodes = await listLinkSharedNodes(userSpaceName, spaceName);
    assert.equal(new Set(nodes).size, count);
  },
);

// Written as postgres: turning on so many links through the API would need as many nodes and calls.
Given(
  "space {word} has {int} links that are on, to nodes that are missing",
  (spaceName: string, count: number) => {
    queryCatalog(`
      INSERT INTO dg_private.node_link_share (space_id, source_local_id, enabled)
      SELECT ${spaceIdOf(spaceName)}, 'missing' || n, true
      FROM generate_series(1, ${count}) AS n
      RETURNING source_local_id`);
  },
);

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
Then(
  "users logged in spaces {word} and {word} get the same key turning on the link of node {word} in space {word} at once",
  async (
    userSpaceName1: string,
    userSpaceName2: string,
    nodeId: string,
    spaceName: string,
  ) => {
    const { client: client1 } = await getSpaceClient(userSpaceName1);
    const { client: client2 } = await getSpaceClient(userSpaceName2);
    // Several calls each, so that some of them overlap.
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        setNodeLinkEnabled({
          client: untyped(i % 2 ? client1 : client2),
          spaceName,
          nodeId,
          enabled: true,
        }),
      ),
    );
    for (const response of responses) {
      assert.equal(response.error, null);
      assertLinkKeyUnchanged({
        spaceName,
        nodeId,
        linkKey: response.data![0]!.link_key,
      });
    }
  },
);
/* eslint-enable max-params */

const callLinkManagementFunctions = async ({
  client,
  spaceName,
  nodeId,
}: {
  client: SupabaseClient;
  spaceName: string;
  nodeId: string;
}): Promise<PostgrestSingleResponse<unknown>[]> => {
  const space = { space_id: spaceIdOf(spaceName) };
  const node = { ...space, source_local_id: nodeId };
  return [
    await client.rpc("get_node_link", node),
    await client.rpc("set_node_link_enabled", { ...node, enabled: false }),
    await client.rpc("set_node_link_enabled", { ...node, enabled: true }),
    await client.rpc("list_link_shared_node_ids", space),
  ];
};

// The functions and a missing EXECUTE privilege raise the same code, so the message tells them apart.
const expectLinkManagementRefused = async ({
  client,
  spaceName,
  nodeId,
  message,
}: {
  client: SupabaseClient;
  spaceName: string;
  nodeId: string;
  message: RegExp;
}): Promise<void> => {
  const responses = await callLinkManagementFunctions({
    client,
    spaceName,
    nodeId,
  });
  for (const response of responses) {
    assert.equal(response.error?.code, INSUFFICIENT_PRIVILEGE);
    assert.match(response.error?.message ?? "", message);
    assert.equal(response.data, null);
  }
};

Then(
  "a user logged in space {word} is refused managing the link of node {word} in space {word}",
  async (userSpaceName: string, nodeId: string, spaceName: string) => {
    const { client } = await getSpaceClient(userSpaceName);
    await expectLinkManagementRefused({
      client: untyped(client),
      spaceName,
      nodeId,
      message: /^Editor access to space \d+ required$/,
    });
  },
);

Then(
  "an anonymous client cannot call the functions managing the link of node {word} in space {word}",
  (nodeId: string, spaceName: string) =>
    expectLinkManagementRefused({
      client: untyped(getAnonymousClient()),
      spaceName,
      nodeId,
      message: /^permission denied for function /,
    }),
);

Then(
  "an MCP session of space {word} cannot call the functions managing the link of node {word} in space {word}",
  async (userSpaceName: string, nodeId: string, spaceName: string) => {
    const { client } = await getMcpSessionClient(userSpaceName);
    await expectLinkManagementRefused({
      client,
      spaceName,
      nodeId,
      message: /^permission denied for function /,
    });
  },
);

Then("the API should not expose the link share table", async () => {
  const { client: pluginClient } = await getSpaceClient("s1");
  const { client: mcpClient } = await getMcpSessionClient("s1");
  const clients = [
    untyped(getAnonymousClient()),
    untyped(pluginClient),
    mcpClient,
    untyped(getServiceClient()),
  ];
  for (const client of clients) {
    const response = await client
      .schema("dg_private")
      .from("node_link_share")
      .select();
    assert.equal(response.error?.code, API_SCHEMA_NOT_EXPOSED);
  }
});

const CLIENT_ROLES = `(VALUES
  ('anon'), ('authenticated'), ('service_role'), ('${MCP_READER}'))`;

// The owner is in the query too: finding its privileges shows that the query can find any.
Then(
  "no client role has a privilege on schema dg_private or anything in it",
  () => {
    const rows = queryCatalog(`
      WITH role AS (SELECT * FROM ${CLIENT_ROLES} AS r (name) UNION ALL SELECT 'postgres')
      SELECT role.name AS role, 'schema' AS kind
      FROM role WHERE has_schema_privilege(role.name, 'dg_private', 'USAGE, CREATE')
      UNION ALL
      SELECT role.name, 'relation' FROM role CROSS JOIN pg_catalog.pg_class c
      WHERE c.relnamespace = 'dg_private'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
        AND (
          has_table_privilege(role.name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
          OR has_any_column_privilege(role.name, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
      UNION ALL
      SELECT role.name, 'function' FROM role CROSS JOIN pg_catalog.pg_proc p
      WHERE p.pronamespace = 'dg_private'::regnamespace
        AND has_function_privilege(role.name, p.oid, 'EXECUTE')`);
    assert.deepEqual(
      rows.filter(({ role }) => role !== "postgres"),
      [],
    );
    assert.deepEqual([...new Set(rows.map(({ kind }) => kind))].sort(), [
      "function",
      "relation",
      "schema",
    ]);
  },
);

Then(
  "only these client roles can execute the link functions:",
  (table: DataTable) => {
    const rows = queryCatalog(`
      SELECT p.proname AS function, role.name AS role
      FROM ${CLIENT_ROLES} AS role (name) CROSS JOIN pg_catalog.pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND (p.proname LIKE '%node_link%' OR p.proname LIKE '%link_shared%')
        AND has_function_privilege(role.name, p.oid, 'EXECUTE')
      ORDER BY 1, 2`);
    assert.deepEqual(rows, table.hashes());
  },
);

const foundRows = async (
  client: SupabaseClient,
  nodeIds: string[],
): Promise<Record<string, string[]>> => {
  const embedding = JSON.stringify(Array<number>(1536).fill(0.1));
  const queries = {
    my_spaces: client.from("my_spaces").select(),
    my_concepts: client.from("my_concepts").select(),
    my_contents: client.from("my_contents").select(),
    my_documents: client.from("my_documents").select(),
    match_content_embeddings: client.rpc("match_content_embeddings", {
      query_embedding: embedding,
      match_threshold: 0,
    }),
    match_embeddings_for_subset_nodes: client.rpc(
      "match_embeddings_for_subset_nodes",
      { p_query_embedding: embedding, p_subset_roam_uids: nodeIds },
    ),
  };
  const found: Record<string, string[]> = {};
  for (const [name, query] of Object.entries(queries)) {
    const response = await query;
    assert.equal(response.error, null, name);
    found[name] = sortedRows(response.data as unknown[]);
  }
  return found;
};

const accessRows = async (): Promise<string[][]> => {
  const service = getServiceClient();
  const spaceAccess = await service.from("SpaceAccess").select();
  assert.equal(spaceAccess.error, null);
  const resourceAccess = await service.from("ResourceAccess").select();
  assert.equal(resourceAccess.error, null);
  return [sortedRows(spaceAccess.data), sortedRows(resourceAccess.data)];
};

/* eslint-disable max-params -- Cucumber inspects function.length for step arity. */
Then(
  "turning on the link of node {word} in space {word} changes nothing that an anonymous client or space {word} finds in the main views and search, which include node {word}",
  async (
    nodeId: string,
    spaceName: string,
    outsiderSpaceName: string,
    controlNodeId: string,
  ) => {
    const { client: editor } = await getSpaceClient(spaceName);
    const { client: outsider } = await getSpaceClient(outsiderSpaceName);
    const viewers = [untyped(getAnonymousClient()), untyped(outsider)];
    const snapshot = async (): Promise<{
      found: Record<string, string[]>[];
      access: string[][];
    }> => ({
      found: await Promise.all(
        viewers.map((viewer) => foundRows(viewer, [nodeId, controlNodeId])),
      ),
      access: await accessRows(),
    });

    const before = await snapshot();
    for (const found of before.found)
      for (const [name, rows] of Object.entries(found)) {
        const mentions = (id: string): boolean =>
          rows.some((row) => row.includes(`"${id}"`));
        assert.equal(mentions(nodeId), false, `${name} shows ${nodeId}`);
        if (name === "my_spaces") assert.notEqual(rows.length, 0, name);
        else
          assert.ok(mentions(controlNodeId), `${name} lacks ${controlNodeId}`);
      }

    const response = await setNodeLinkEnabled({
      client: untyped(editor),
      spaceName,
      nodeId,
      enabled: true,
    });
    assert.equal(response.error, null);
    assert.notEqual(await readLinkKey(response.data![0]!.link_key!), null);
    assert.deepEqual(await snapshot(), before);
  },
);
/* eslint-enable max-params */

When("space {word} is deleted", async (spaceName: string) => {
  const response = await getServiceClient()
    .from("Space")
    .delete({ count: "exact" })
    .eq("id", spaceIdOf(spaceName));
  assert.equal(response.error, null);
  assert.equal(response.count, 1);
});

Then(
  "the link share table should hold {int} links of space {word}",
  (count: number, spaceName: string) => {
    const rows = queryCatalog(`
      SELECT source_local_id FROM dg_private.node_link_share
      WHERE space_id = ${spaceIdOf(spaceName)}`);
    assert.equal(rows.length, count);
  },
);
