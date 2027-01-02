SET local check_function_bodies = off;

CREATE SCHEMA "dg_private";

CREATE TABLE "dg_private"."node_link_share" (
  "space_id"        bigint            NOT NULL,
  "source_local_id" character varying NOT NULL,
  "link_key"        uuid              NOT NULL DEFAULT gen_random_uuid(),
  "enabled"         boolean           NOT NULL DEFAULT false,
  CONSTRAINT "node_link_share_link_key_key" UNIQUE (link_key),
  CONSTRAINT "node_link_share_pkey" PRIMARY KEY (space_id, source_local_id)
);

ALTER TABLE "dg_private"."node_link_share"
  ENABLE ROW LEVEL SECURITY;

CREATE TYPE "public"."node_link_state" AS (
  "enabled"  boolean,
  "link_key" uuid,
  "has_link" boolean
);

CREATE OR REPLACE FUNCTION dg_private.node_link_body (
  space_id        bigint,
  source_local_id character varying
)
  RETURNS TABLE (
    body         text,
    content_type character varying
  )
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
    SELECT ct.text, ct.content_type
    FROM public."Content" AS ct
    WHERE ct.space_id = node_link_body.space_id
        AND ct.source_local_id = node_link_body.source_local_id
        AND ct.variant = 'full'
        AND ct.content_type IN ('text/roam+markdown', 'text/obsidian+markdown')
    ORDER BY ct.original DESC NULLS LAST, ct.content_type
    LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_node_link (
  space_id        bigint,
  source_local_id character varying
)
  RETURNS SETOF public.node_link_state
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- This function bypasses RLS, so it must check access itself.
    IF NOT public.in_space(get_node_link.space_id, 'editor') THEN
        RAISE EXCEPTION 'Editor access to space % required', get_node_link.space_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN QUERY
    SELECT
        COALESCE(share.enabled, false),
        CASE WHEN share.enabled THEN share.link_key END,
        share.link_key IS NOT NULL
    FROM (SELECT 1) AS one_row
        LEFT JOIN dg_private.node_link_share AS share ON (
            share.space_id = get_node_link.space_id
            AND share.source_local_id = get_node_link.source_local_id
        );
END;
$function$;

REVOKE ALL ON FUNCTION "public"."get_node_link"(bigint, character varying) FROM PUBLIC, "anon", "service_role";

CREATE OR REPLACE FUNCTION public.list_link_shared_node_ids (
  space_id bigint
)
  RETURNS character varying[]
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- This function bypasses RLS, so it must check access itself.
    IF NOT public.in_space(list_link_shared_node_ids.space_id, 'editor') THEN
        RAISE EXCEPTION 'Editor access to space % required', list_link_shared_node_ids.space_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN COALESCE((
        SELECT array_agg(share.source_local_id ORDER BY share.source_local_id)
        FROM dg_private.node_link_share AS share
        WHERE share.space_id = list_link_shared_node_ids.space_id AND share.enabled
    ), '{}');
END;
$function$;

REVOKE ALL ON FUNCTION "public"."list_link_shared_node_ids"(bigint) FROM PUBLIC, "anon", "service_role";

CREATE OR REPLACE FUNCTION public.read_node_link (
  link_key text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- A separate statement, so that Postgres never plans the cast below with a malformed key.
    IF pg_input_is_valid(read_node_link.link_key, 'uuid') IS NOT TRUE THEN
        RETURN NULL;
    END IF;
    RETURN (
        SELECT jsonb_build_object(
            'title', COALESCE(direct.text, c.name),
            'body', stored.body,
            'content_type', stored.content_type
        )
        FROM dg_private.node_link_share AS share
            JOIN public."Concept" AS c ON (
                c.space_id = share.space_id
                AND c.source_local_id = share.source_local_id
                AND NOT c.is_schema
                AND NOT c.is_relation
            )
            CROSS JOIN LATERAL dg_private.node_link_body(share.space_id, share.source_local_id) AS stored
            LEFT JOIN LATERAL (
                SELECT ct.text FROM public."Content" AS ct
                WHERE ct.space_id = share.space_id
                    AND ct.source_local_id = share.source_local_id
                    AND ct.variant = 'direct'
                ORDER BY ct.original DESC NULLS LAST, ct.content_type
                LIMIT 1
            ) AS direct ON true
        WHERE share.link_key = read_node_link.link_key::uuid AND share.enabled
    );
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_node_link"(text) FROM PUBLIC, "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.set_node_link_enabled (
  space_id        bigint,
  source_local_id character varying,
  enabled         boolean
)
  RETURNS SETOF public.node_link_state
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    is_instance BOOLEAN;
    obstacle TEXT;
BEGIN
    -- This function bypasses RLS, so it must check access itself.
    IF NOT public.in_space(set_node_link_enabled.space_id, 'editor') THEN
        RAISE EXCEPTION 'Editor access to space % required', set_node_link_enabled.space_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF set_node_link_enabled.enabled THEN
        SELECT NOT (c.is_schema OR c.is_relation) INTO is_instance
        FROM public."Concept" AS c
        WHERE c.space_id = set_node_link_enabled.space_id
            AND c.source_local_id = set_node_link_enabled.source_local_id;
        IF is_instance IS NULL THEN
            obstacle := 'it is not stored in this space';
        ELSIF NOT is_instance THEN
            obstacle := 'it is a schema or a relation';
        ELSIF NOT EXISTS (
            SELECT 1 FROM dg_private.node_link_body(set_node_link_enabled.space_id, set_node_link_enabled.source_local_id)
        ) THEN
            obstacle := 'its body is not stored';
        END IF;
        IF obstacle IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot turn on the link of node %: %', set_node_link_enabled.source_local_id, obstacle
                USING ERRCODE = 'invalid_parameter_value';
        END IF;
        INSERT INTO dg_private.node_link_share (space_id, source_local_id, enabled)
        VALUES (set_node_link_enabled.space_id, set_node_link_enabled.source_local_id, true)
        ON CONFLICT ON CONSTRAINT node_link_share_pkey DO UPDATE SET enabled = true;
    ELSE
        -- Not checked against the node, so that a link can be turned off while its node is missing.
        UPDATE dg_private.node_link_share AS share SET enabled = false
        WHERE share.space_id = set_node_link_enabled.space_id
            AND share.source_local_id = set_node_link_enabled.source_local_id;
    END IF;

    RETURN QUERY
    SELECT * FROM public.get_node_link(set_node_link_enabled.space_id, set_node_link_enabled.source_local_id);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."set_node_link_enabled"(bigint, character varying, boolean) FROM PUBLIC, "anon", "service_role";

ALTER TABLE "dg_private"."node_link_share"
  ADD CONSTRAINT "node_link_share_space_id_fkey" FOREIGN KEY (space_id) REFERENCES public."Space"(id) ON DELETE CASCADE;

COMMENT ON COLUMN "dg_private"."node_link_share"."link_key" IS 'The secret in the link. Turning the link off keeps it, so turning it on again revives earlier copies.';

COMMENT ON COLUMN "dg_private"."node_link_share"."source_local_id" IS 'The source_local_id of the shared Concept, which may be missing';

COMMENT ON FUNCTION "public"."get_node_link"(bigint, character varying) IS 'The state of a node''s share link, as one row. For editors of the space.';

COMMENT ON FUNCTION "public"."list_link_shared_node_ids"(bigint) IS 'The source_local_ids of the nodes whose share link is on, without their keys. For editors of the space.';

COMMENT ON FUNCTION "public"."read_node_link"(text) IS 'The title, body and content type of the node that a share link opens, or null. The key is a secret: keep it out of logs.';

COMMENT ON FUNCTION "public"."set_node_link_enabled"(bigint, character varying, boolean) IS 'Turns a node''s share link on or off, and returns the same row as get_node_link. For editors of the space.';

COMMENT ON TABLE "dg_private"."node_link_share" IS 'The share link of a node, on or off. A node without a row never had a link.';

REVOKE ALL ON FUNCTION "dg_private"."node_link_body"(bigint, character varying) FROM PUBLIC;

REVOKE ALL ON FUNCTION "dg_private"."node_link_body"(bigint, character varying) FROM "postgres";

GRANT EXECUTE ON FUNCTION "dg_private"."node_link_body"(bigint, character varying) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."get_node_link"(bigint, character varying) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."get_node_link"(bigint, character varying) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."get_node_link"(bigint, character varying) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."list_link_shared_node_ids"(bigint) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."list_link_shared_node_ids"(bigint) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."list_link_shared_node_ids"(bigint) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_node_link"(text) TO "anon";

REVOKE ALL ON FUNCTION "public"."read_node_link"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_node_link"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."set_node_link_enabled"(bigint, character varying, boolean) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."set_node_link_enabled"(bigint, character varying, boolean) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."set_node_link_enabled"(bigint, character varying, boolean) TO "postgres";
