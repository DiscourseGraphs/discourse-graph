import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "~/api/feedback/route";

const FEEDBACK_TEAM_ID = "3e71abb3-47b8-4432-885e-69edb696574a";
const FEEDBACK_TRIAGE_STATE_ID = "c4e22c05-2e2b-467d-b0a0-f0320ba75a42";

type GraphqlBody = { query: string; variables: Record<string, unknown> };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const stubLinear = (): { graphqlCalls: GraphqlBody[]; uploads: string[] } => {
  const graphqlCalls: GraphqlBody[] = [];
  const uploads: string[] = [];
  const fetchMock = vi.fn((url: string, init: RequestInit) => {
    if (url === "https://upload.example/put") {
      uploads.push(init.method ?? "GET");
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    const body = JSON.parse(init.body as string) as GraphqlBody;
    graphqlCalls.push(body);
    const data = body.query.includes("issueCreate")
      ? {
          issueCreate: {
            success: true,
            issue: { id: "issue-1", identifier: "FEE-1", url: "u" },
          },
        }
      : body.query.includes("fileUpload")
        ? {
            fileUpload: {
              uploadFile: {
                uploadUrl: "https://upload.example/put",
                assetUrl: "https://asset.example/shot.png",
                headers: [],
              },
            },
          }
        : { attachmentCreate: { success: true } };
    return Promise.resolve(Response.json({ data }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return { graphqlCalls, uploads };
};

it("creates the issue in the Feedback team's triage and attaches the screenshot", async () => {
  vi.stubEnv("LINEAR_API_KEY", "test-key");
  const { graphqlCalls, uploads } = stubLinear();

  const res = await POST(
    new NextRequest("http://localhost/api/feedback", {
      method: "POST",
      body: JSON.stringify({
        email: "user@example.com",
        title: "  Canvas crashes  ",
        description: "Steps to reproduce",
        type: "bugReport",
        pluginVersion: "1.2.3",
        screenshot: { data: "aGVsbG8=", mimeType: "image/png", name: "s.png" },
      }),
    }),
  );

  expect(res.status).toBe(201);
  expect(graphqlCalls[0]?.variables.input).toEqual({
    teamId: FEEDBACK_TEAM_ID,
    stateId: FEEDBACK_TRIAGE_STATE_ID,
    title: "Canvas crashes",
    description:
      "**From:** user@example.com\n**Type:** Bug report\n**Plugin version:** 1.2.3\n\nSteps to reproduce\n",
  });
  expect(uploads).toEqual(["PUT"]);
  expect(graphqlCalls[2]?.variables.input).toEqual({
    issueId: "issue-1",
    url: "https://asset.example/shot.png",
    title: "Screenshot",
  });
});
