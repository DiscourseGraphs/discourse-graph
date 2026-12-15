import { randomUUID } from "node:crypto";
import { config } from "@repo/database/dbDotEnv";

// ENG-2527: a session token alone must not replace a user's password.
// Usage: tsx scripts/checkRequireCurrentPassword.ts [--use-db local|branch|production]
config();

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};
const url = requireEnv("SUPABASE_URL");
const publishableKey = requireEnv("SUPABASE_PUBLISHABLE_KEY");
const secretKey = requireEnv("SUPABASE_SECRET_KEY");

type AuthResponse = { status: number; body: Record<string, unknown> };

const authCall = async ({
  method,
  path,
  apiKey,
  bearer,
  body,
}: {
  method: string;
  path: string;
  apiKey: string;
  bearer?: string;
  body?: object;
}): Promise<AuthResponse> => {
  const response = await fetch(`${url}/auth/v1${path}`, {
    method,
    headers: {
      apikey: apiKey,
      "Content-Type": "application/json",
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
};

const signIn = (email: string, password: string): Promise<AuthResponse> =>
  authCall({
    method: "POST",
    path: "/token?grant_type=password",
    apiKey: publishableKey,
    body: { email, password },
  });

const errorCode = ({ body }: AuthResponse): string | undefined =>
  typeof body.error_code === "string" ? body.error_code : undefined;

const describe = (response: AuthResponse): string =>
  `${response.status} ${errorCode(response) ?? "no error"}`;

type Result = {
  check: string;
  expected: string;
  actual: string;
  pass: boolean;
};

const runChecks = async (
  email: string,
  originalPassword: string,
): Promise<Result[]> => {
  const newPassword = `replaced-${randomUUID()}`;
  const results: Result[] = [];
  // expected is an Auth error_code, or "ok" for a 200.
  const record = (check: string, expected: string, response: AuthResponse) => {
    const pass =
      expected === "ok"
        ? response.status === 200
        : errorCode(response) === expected;
    results.push({ check, expected, actual: describe(response), pass });
  };

  // A password sign-in token stands in for a handed-over MCP session: Auth treats both as fresh.
  const session = await signIn(email, originalPassword);
  record("fresh session signs in", "ok", session);
  const token =
    typeof session.body.access_token === "string"
      ? session.body.access_token
      : undefined;
  if (!token) return results;

  const updatePassword = (body: object) =>
    authCall({
      method: "PUT",
      path: "/user",
      apiKey: publishableKey,
      bearer: token,
      body,
    });

  record(
    "token alone changes password",
    "current_password_required",
    await updatePassword({ password: newPassword }),
  );
  record(
    "token + wrong current password",
    "current_password_invalid",
    await updatePassword({
      password: newPassword,
      current_password: "wrong-password",
    }),
  );
  record(
    "original password still signs in",
    "ok",
    await signIn(email, originalPassword),
  );
  record(
    "owner with current password can change it",
    "ok",
    await updatePassword({
      password: newPassword,
      current_password: originalPassword,
    }),
  );
  return results;
};

const main = async (): Promise<void> => {
  const email = `eng2527-${randomUUID().slice(0, 8)}@example.com`;
  const originalPassword = `original-${randomUUID()}`;
  const created = await authCall({
    method: "POST",
    path: "/admin/users",
    apiKey: secretKey,
    bearer: secretKey,
    body: { email, password: originalPassword, email_confirm: true },
  });
  if (created.status !== 200 || typeof created.body.id !== "string") {
    throw new Error(`Creating the test user failed: ${describe(created)}`);
  }
  const userId = created.body.id;

  try {
    const results = await runChecks(email, originalPassword);
    console.table(results);
    if (results.length < 5 || results.some((result) => !result.pass)) {
      process.exitCode = 1;
    }
  } finally {
    // Deleting the user also deletes its sessions.
    const deleted = await authCall({
      method: "DELETE",
      path: `/admin/users/${userId}`,
      apiKey: secretKey,
      bearer: secretKey,
    });
    if (deleted.status !== 200) {
      console.error(
        `Deleting test user ${userId} (${email}) failed: ${describe(deleted)}`,
      );
      process.exitCode = 1;
    }
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
