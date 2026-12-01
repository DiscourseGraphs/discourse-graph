import { createClient } from "@supabase/supabase-js";
import { envContents } from "@repo/database/dbDotEnv";
import type { Database } from "@repo/database/dbTypes";
import { ridToSpaceUriAndLocalId } from "@repo/database/lib/rid";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CopyPublicLink } from "./CopyPublicLink";
import { NodeBody } from "./NodeBody";

export const dynamic = "force-dynamic";

type PublicNodePageProps = { params: Promise<{ id: string }> };
type PublicNode = {
  spaceName: string;
  title: string;
  body: { content_type: string; text: string | null }[];
};

const loadPublicNode = cache(async (id: string): Promise<PublicNode> => {
  // Next can preserve encoded route delimiters such as %2F in dynamic params.
  let rid = id;
  if (/^(?:https|orn)%3a/i.test(id)) {
    try {
      rid = decodeURIComponent(id);
    } catch {
      notFound();
    }
  }
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(rid);
  if (!spaceUri || !sourceLocalId) notFound();

  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = envContents();
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)
    throw new Error("Missing public Supabase configuration");

  // A public link must use the same access rules even when its reader is signed in.
  const db = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  const { data: space, error: spaceError } = await db
    .from("Space")
    .select("id, name")
    .eq("url", spaceUri)
    .maybeSingle();
  if (spaceError) throw spaceError;
  if (!space) notFound();

  const { data: node, error: nodeError } = await db
    .from("Concept")
    .select("name")
    .eq("space_id", space.id)
    .eq("source_local_id", sourceLocalId)
    .maybeSingle();
  if (nodeError) throw nodeError;
  if (!node) notFound();

  const { data: contents, error } = await db
    .from("Content")
    .select("variant, content_type, text")
    .eq("space_id", space.id)
    .eq("source_local_id", sourceLocalId)
    .in("variant", ["direct", "full"])
    .order("content_type");
  if (error) throw error;

  return {
    spaceName: space.name,
    title: contents.find((row) => row.variant === "direct")?.text ?? node.name,
    body: contents.filter((row) => row.variant === "full"),
  };
});

export const generateMetadata = async ({
  params,
}: PublicNodePageProps): Promise<Metadata> => {
  const { title } = await loadPublicNode((await params).id);
  return { title, openGraph: { title, type: "article" } };
};

const PublicNodePage = async ({
  params,
}: PublicNodePageProps): Promise<React.ReactElement> => {
  const { spaceName, title, body } = await loadPublicNode((await params).id);
  return (
    <>
      <header className="mb-6 border-b border-stone-300 pb-5">
        <h1 className="font-serif text-4xl font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-5xl">
          {title}
        </h1>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <p className="min-w-0 py-2 text-sm text-stone-600 [overflow-wrap:anywhere]">
            From {spaceName}
          </p>
          <CopyPublicLink />
        </div>
      </header>
      <NodeBody contents={body} />
    </>
  );
};

export default PublicNodePage;
