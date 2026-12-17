CREATE TABLE IF NOT EXISTS public."FileReference" (
    source_local_id character varying NOT NULL,
    space_id bigint NOT NULL,
    filepath character varying NOT NULL,
    filehash character varying NOT NULL, -- or binary?
    "created" timestamp without time zone NOT NULL,
    last_modified timestamp without time zone NOT NULL,
    -- not allowed virtual with user types
    variant public."ContentVariant" GENERATED ALWAYS AS ('full') STORED,
    original BOOLEAN GENERATED ALWAYS AS (true) STORED,
    source_path character varying
);
ALTER TABLE ONLY public."FileReference"
ADD CONSTRAINT "FileReference_pkey" PRIMARY KEY (source_local_id, space_id, filepath);

ALTER TABLE ONLY public."FileReference"
ADD CONSTRAINT "FileReference_content_fkey" FOREIGN KEY (
    space_id, source_local_id, variant, original
) REFERENCES public."Content"(space_id, source_local_id, variant, original) ON DELETE CASCADE;
-- note the absence of on update ; the generated column forbids cascade, so it will error
-- However, update on those columns should never happen.

CREATE INDEX file_reference_filepath_idx ON public."FileReference" USING btree (filepath);
CREATE INDEX file_reference_filehash_idx ON public."FileReference" USING btree (filehash);
ALTER TABLE public."FileReference" OWNER TO "postgres";

-- Public access: the select policy decides which rows anon sees.
GRANT SELECT ON TABLE public."FileReference" TO anon;

COMMENT ON COLUMN public."FileReference".source_path
IS 'Where the publishing platform kept the asset: a path in a vault, or a name in a flat asset namespace. Distinct from filepath, which holds what the content refers to. Null when the publisher did not record one. A destination names an imported asset from this, so it never has to inspect filepath for provenance.';

CREATE OR REPLACE VIEW public.my_file_references AS
SELECT
    source_local_id,
    space_id,
    filepath,
    filehash,
    created,
    last_modified,
    source_path
FROM public."FileReference"
WHERE
    space_id = any((SELECT public.my_space_ids('reader'))::bigint[])
    OR (
        space_id = any((SELECT public.my_space_ids('partial'))::bigint[])
        AND (space_id, source_local_id) IN (SELECT space_id, source_local_id FROM public.my_accessible_resources())
    );

-- Single-table views are writable, and writes run as the view owner, bypassing FileReference's RLS.
REVOKE INSERT, UPDATE, DELETE ON public.my_file_references FROM authenticated;
GRANT SELECT ON public.my_file_references TO anon;

ALTER TABLE public."FileReference" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS file_reference_policy ON public."FileReference";
DROP POLICY IF EXISTS file_reference_select_policy ON public."FileReference";
CREATE POLICY file_reference_select_policy ON public."FileReference" FOR SELECT USING (
    space_id = any((SELECT public.my_space_ids('reader'))::bigint[])
    OR (
        space_id = any((SELECT public.my_space_ids('partial'))::bigint[])
        AND EXISTS (SELECT 1 FROM public.my_resource_grants AS r WHERE r.space_id = "FileReference".space_id AND r.source_local_id = "FileReference".source_local_id)
    )
);
DROP POLICY IF EXISTS file_reference_delete_policy ON public."FileReference";
CREATE POLICY file_reference_delete_policy ON public."FileReference" FOR DELETE USING (space_id = any((SELECT public.my_space_ids('editor'))::bigint[]));
DROP POLICY IF EXISTS file_reference_insert_policy ON public."FileReference";
CREATE POLICY file_reference_insert_policy ON public."FileReference" FOR INSERT WITH CHECK (space_id = any((SELECT public.my_space_ids('editor'))::bigint[]));
DROP POLICY IF EXISTS file_reference_update_policy ON public."FileReference";
CREATE POLICY file_reference_update_policy ON public."FileReference" FOR UPDATE USING (space_id = any((SELECT public.my_space_ids('editor'))::bigint[]));

-- We cannot delete blobs from sql; we'll need to call an edge function with pg_net.
-- We could pass the name to the edge function, but it's safer to accumulate paths in a table
-- so next invocation will find all collected paths.
CREATE TABLE IF NOT EXISTS public.file_gc (
    filehash character varying NOT NULL PRIMARY KEY
);
ALTER TABLE public.file_gc OWNER TO "postgres";

-- Only triggers and the service key use file_gc.
REVOKE ALL ON TABLE public.file_gc FROM authenticated;

-- we could also find out if the storage exists, but not sure how that works with ACLs.
-- This is both faster and safer.
CREATE OR REPLACE FUNCTION public.file_exists(hashvalue VARCHAR) RETURNS boolean
SET search_path = ''
SECURITY DEFINER
LANGUAGE sql AS $$
SELECT EXISTS (SELECT true FROM public."FileReference" WHERE filehash = hashvalue LIMIT 1);
$$;

CREATE OR REPLACE FUNCTION public.file_access(hashvalue VARCHAR) RETURNS boolean
SET search_path = ''
SECURITY DEFINER
LANGUAGE sql AS $$
SELECT EXISTS (
    SELECT true FROM public."FileReference"
    WHERE filehash = hashvalue AND (
        public.in_space(space_id)
        OR (
            public.in_space(space_id, 'partial')
            AND EXISTS (SELECT 1 FROM public.my_resource_grants AS r WHERE r.space_id = "FileReference".space_id AND r.source_local_id = "FileReference".source_local_id)
        )
    )
    LIMIT 1);
$$;

-- Public access: storage_select_assets_access policy on the assets bucket.
GRANT EXECUTE ON FUNCTION public.file_access TO anon;

CREATE OR REPLACE FUNCTION public.after_delete_update_fref() RETURNS TRIGGER
SET search_path = ''
SECURITY DEFINER
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(OLD.filehash));
    IF NOT public.file_exists(OLD.filehash) THEN
        INSERT INTO public.file_gc VALUES (OLD.filehash);
        -- TODO: Invocation with pg_net, following the pattern in
        -- https://supabase.com/docs/guides/functions/schedule-functions
    END IF;
    IF NEW.filehash IS NOT NULL THEN
        DELETE FROM public.file_gc WHERE filehash = NEW.filehash;
    END IF;
    RETURN OLD;
END;
$$;

-- Only triggers call it. Postgres checks EXECUTE on a trigger function when the trigger is created, not when it fires.
REVOKE ALL ON FUNCTION public.after_delete_update_fref FROM authenticated;

CREATE OR REPLACE FUNCTION public.after_insert_fref() RETURNS TRIGGER
SET search_path = ''
SECURITY DEFINER
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM public.file_gc WHERE filehash = NEW.filehash;
    RETURN NEW;
END;
$$;

-- Only triggers call it. Postgres checks EXECUTE on a trigger function when the trigger is created, not when it fires.
REVOKE ALL ON FUNCTION public.after_insert_fref FROM authenticated;

CREATE TRIGGER on_delete_file_reference_trigger AFTER DELETE ON public."FileReference" FOR EACH ROW EXECUTE FUNCTION public.after_delete_update_fref();
CREATE TRIGGER on_update_file_reference_trigger AFTER UPDATE ON public."FileReference" FOR EACH ROW EXECUTE FUNCTION public.after_delete_update_fref();
CREATE TRIGGER on_insert_file_reference_trigger AFTER INSERT ON public."FileReference" FOR EACH ROW EXECUTE FUNCTION public.after_insert_fref();

INSERT INTO storage.buckets
(id, name, public)
VALUES
('assets', 'assets', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "storage_insert_assets_authenticated" ON storage.objects;
CREATE POLICY "storage_insert_assets_authenticated"
ON storage.objects FOR INSERT TO authenticated WITH CHECK (
    -- Storage skips PostgREST's mcp_guard, so the write policies refuse handed-over sessions themselves.
    bucket_id = 'assets' AND NOT (SELECT public.is_mcp_session())
);

DROP POLICY IF EXISTS "storage_select_assets_access" ON storage.objects;
CREATE POLICY "storage_select_assets_access"
ON storage.objects FOR SELECT TO anon, authenticated USING (
    bucket_id = 'assets' AND file_access(name)
);

DROP POLICY IF EXISTS "storage_delete_assets_noref" ON storage.objects;
CREATE POLICY "storage_delete_assets_noref"
ON storage.objects FOR DELETE TO authenticated USING (
    bucket_id = 'assets' AND NOT (SELECT public.is_mcp_session()) AND NOT EXISTS (
        SELECT true FROM public."FileReference"
        WHERE filehash = name LIMIT 1
    )
);

DROP POLICY IF EXISTS "storage_update_assets_authenticated" ON storage.objects;
CREATE POLICY "storage_update_assets_authenticated"
ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'assets' AND NOT (SELECT public.is_mcp_session()));
