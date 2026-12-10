-- mcp_reader: the read-only role of a session that a plugin handed over to an MCP.
-- It has the space account's read access and no writes. See doc/security_model.md.

-- A role is cluster-wide, so only its creation can be declared here. Migration 20261204120000
-- also grants it to authenticator and sets its statement timeout.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'mcp_reader') THEN
        CREATE ROLE mcp_reader NOLOGIN;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO mcp_reader;

-- The default privileges don't cover mcp_reader, so everything it can do is listed here.
-- features/mcpReader.feature fails when these lists and the database disagree.

-- The views that retrieval reads.
GRANT SELECT ON public.my_spaces TO mcp_reader;
GRANT SELECT ON public.my_concepts TO mcp_reader;
GRANT SELECT ON public.my_contents TO mcp_reader;
GRANT SELECT ON public.my_documents TO mcp_reader;
GRANT SELECT ON public.my_accounts TO mcp_reader;
GRANT SELECT ON public.my_file_references TO mcp_reader;

-- The views call my_accessible_resources, which reads ResourceAccess as the caller.
GRANT SELECT ON TABLE public."ResourceAccess" TO mcp_reader;

-- Helpers that the views above and the ResourceAccess select policy call.
GRANT EXECUTE ON FUNCTION public.my_space_ids TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.my_user_accounts TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.my_identity_accounts TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.my_accessible_resources TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.everyone_uid TO mcp_reader;

-- PostgREST runs this before every request, as the request's role.
GRANT EXECUTE ON FUNCTION public.mcp_guard TO mcp_reader;

-- Computed relationships on the views, which retrieval embeds in its selects.
GRANT EXECUTE ON FUNCTION public.author_of_concept(public.my_concepts) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.author_of_content(public.my_contents) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.concept_in_relations(public.my_concepts) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.concepts_of_relation(public.my_concepts) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.content_of_concept(public.my_concepts) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.document_of_content(public.my_contents) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.instances_of_schema(public.my_concepts) TO mcp_reader;
GRANT EXECUTE ON FUNCTION public.schema_of_concept(public.my_concepts) TO mcp_reader;
