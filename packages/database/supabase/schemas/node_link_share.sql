-- Sharing one node by link: anyone who has the link's key can read the node's title and body.
-- It adds no SpaceAccess or ResourceAccess row, so what each caller sees elsewhere stays the same.

-- Not in the API's schemas, and the default privileges give client roles nothing here.
-- Clients reach it only through the functions below. See doc/security_model.md.
CREATE SCHEMA IF NOT EXISTS dg_private;

-- No foreign key to Concept: the row has to outlive a node that sync deletes and recreates, so that its link works again.
CREATE TABLE IF NOT EXISTS dg_private.node_link_share (
    space_id bigint NOT NULL REFERENCES public."Space"(id) ON DELETE CASCADE,
    source_local_id character varying NOT NULL,
    link_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    enabled boolean NOT NULL DEFAULT false,
    PRIMARY KEY (space_id, source_local_id)
);

ALTER TABLE dg_private.node_link_share OWNER TO "postgres";

COMMENT ON TABLE dg_private.node_link_share IS 'The share link of a node, on or off. A node without a row never had a link.';
COMMENT ON COLUMN dg_private.node_link_share.source_local_id IS 'The source_local_id of the shared Concept, which may be missing';
COMMENT ON COLUMN dg_private.node_link_share.link_key IS 'The secret in the link. Turning the link off keeps it, so turning it on again revives earlier copies.';

-- No policy on purpose: no client role reads or writes this table.
ALTER TABLE dg_private.node_link_share ENABLE ROW LEVEL SECURITY;

-- Turning a link on and reading it both use this, so they agree on which bodies count.
-- A node can store one full body per content type. At most one is the original, and it wins.
CREATE OR REPLACE FUNCTION dg_private.node_link_body(space_id BIGINT, source_local_id VARCHAR)
RETURNS TABLE (body TEXT, content_type VARCHAR)
STABLE
SET search_path = ''
LANGUAGE sql AS $$
    SELECT ct.text, ct.content_type
    FROM public."Content" AS ct
    WHERE ct.space_id = node_link_body.space_id
        AND ct.source_local_id = node_link_body.source_local_id
        AND ct.variant = 'full'
        AND ct.content_type IN ('text/roam+markdown', 'text/obsidian+markdown')
    ORDER BY ct.original DESC NULLS LAST, ct.content_type
    LIMIT 1;
$$;

CREATE TYPE public.node_link_state AS (
    enabled boolean,
    -- null while the link is off
    link_key uuid,
    -- whether the node already has a link, on or off
    has_link boolean
);

CREATE OR REPLACE FUNCTION public.get_node_link(space_id BIGINT, source_local_id VARCHAR)
RETURNS SETOF public.node_link_state
STABLE SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

COMMENT ON FUNCTION public.get_node_link IS 'The state of a node''s share link, as one row. For editors of the space.';
-- Only logged-in plugins call it.
REVOKE EXECUTE ON FUNCTION public.get_node_link FROM service_role;

CREATE OR REPLACE FUNCTION public.set_node_link_enabled(space_id BIGINT, source_local_id VARCHAR, enabled BOOLEAN)
RETURNS SETOF public.node_link_state
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

COMMENT ON FUNCTION public.set_node_link_enabled IS 'Turns a node''s share link on or off, and returns the same row as get_node_link. For editors of the space.';
-- Only logged-in plugins call it.
REVOKE EXECUTE ON FUNCTION public.set_node_link_enabled FROM service_role;

-- Returns one array, because the API silently cuts a set of rows at max_rows.
-- Sync needs the nodes that are missing from Concept too, so that it uploads their bodies again.
CREATE OR REPLACE FUNCTION public.list_link_shared_node_ids(space_id BIGINT) RETURNS VARCHAR[]
STABLE SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

COMMENT ON FUNCTION public.list_link_shared_node_ids IS 'The source_local_ids of the nodes whose share link is on, without their keys. For editors of the space.';
-- Only logged-in plugins call it.
REVOKE EXECUTE ON FUNCTION public.list_link_shared_node_ids FROM service_role;

-- The key is the caller's only proof of access, so every key that opens nothing gets the same null.
CREATE OR REPLACE FUNCTION public.read_node_link(link_key TEXT) RETURNS JSONB
STABLE SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

COMMENT ON FUNCTION public.read_node_link IS 'The title, body and content type of the node that a share link opens, or null. The key is a secret: keep it out of logs.';
-- The website's share page calls it without a login, even for a signed-in visitor.
REVOKE EXECUTE ON FUNCTION public.read_node_link FROM authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_node_link TO anon;
