CREATE TYPE public.task_status AS ENUM (
    'active',
    'timeout',
    'complete',
    'failed'
);

ALTER TYPE public.task_status OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS public.sync_info (
    id integer NOT NULL,
    sync_target bigint,
    target_type public."EntityType" NOT NULL DEFAULT 'Space'::public."EntityType",
    sync_function character varying(20),
    status public.task_status DEFAULT 'active'::public.task_status,
    worker character varying(100) NOT NULL,
    failure_count smallint DEFAULT 0,
    last_task_start timestamp with time zone NOT NULL,
    last_task_end timestamp with time zone,
    task_times_out_at timestamp with time zone,
    last_success_start timestamp with time zone,
    claim_id uuid
);

ALTER TABLE public.sync_info OWNER TO "postgres";

CREATE SEQUENCE IF NOT EXISTS public.sync_info_id_seq
AS integer
START WITH 1
INCREMENT BY 1
NO MINVALUE
NO MAXVALUE
CACHE 1;

ALTER TABLE public.sync_info_id_seq OWNER TO "postgres";

ALTER SEQUENCE public.sync_info_id_seq OWNED BY public.sync_info.id;

ALTER TABLE ONLY public.sync_info ALTER COLUMN id SET DEFAULT nextval(
    'public.sync_info_id_seq'::regclass
);

ALTER TABLE ONLY public.sync_info
ADD CONSTRAINT sync_info_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX sync_info_u_idx ON public.sync_info USING btree (
    "sync_target", sync_function
);

CREATE OR REPLACE FUNCTION public.end_sync_task(
    s_target bigint,
    s_function character varying,
    s_worker character varying,
    s_status public.task_status,
    s_started_at timestamptz = NULL
) RETURNS jsonb
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE t_id INTEGER;
DECLARE t_worker varchar;
DECLARE t_claim_id uuid;
DECLARE t_status public.task_status;
DECLARE t_failure_count SMALLINT;
DECLARE t_last_task_start TIMESTAMP WITH TIME ZONE;
DECLARE t_last_success_start TIMESTAMP WITH TIME ZONE;
DECLARE t_last_task_end TIMESTAMP WITH TIME ZONE;
DECLARE t_task_times_out_at TIMESTAMP WITH TIME ZONE;
BEGIN
    SELECT id, worker, claim_id, status, failure_count, last_task_start, last_task_end, last_success_start, task_times_out_at
        INTO STRICT t_id, t_worker, t_claim_id, t_status, t_failure_count, t_last_task_start, t_last_task_end, t_last_success_start, t_task_times_out_at
        FROM public.sync_info WHERE sync_target = s_target AND sync_function = s_function
        FOR UPDATE;
    ASSERT s_status > 'active';
    IF t_claim_id IS NOT NULL OR (t_worker != s_worker AND COALESCE(s_started_at, t_last_task_start) < t_last_task_start) THEN
        -- Legacy finishes have no claim ID and cannot settle a versioned run.
        RETURN jsonb_build_object(
            'version', 1,
            'ok', false,
            'stale', true,
            'reason', 'completed_by_newer_task',
            'requestedStatus', s_status,
            'callerWorker', s_worker,
            'currentWorker', t_worker,
            'currentStatus', t_status,
            'callerStartedAt', s_started_at,
            'currentStartedAt', t_last_task_start,
            'lastTaskEnd', t_last_task_end,
            'lastSuccessStart', t_last_success_start,
            'taskTimesOutAt', t_task_times_out_at,
            'failureCount', t_failure_count
        );
    END IF;
    IF t_worker != s_worker THEN
        RAISE EXCEPTION 'Wrong worker'
            USING DETAIL = jsonb_build_object(
                'version', 1,
                'requestedStatus', s_status,
                'callerWorker', s_worker,
                'currentWorker', t_worker,
                'currentStatus', t_status,
                'callerStartedAt', s_started_at,
                'currentStartedAt', t_last_task_start,
                'lastTaskEnd', t_last_task_end,
                'lastSuccessStart', t_last_success_start,
                'taskTimesOutAt', t_task_times_out_at,
                'failureCount', t_failure_count
            )::text;
    END IF;
    ASSERT s_status >= t_status, 'do not go back in status';
    IF s_status = 'complete' THEN
        t_last_task_end := now();
        t_last_success_start := t_last_task_start;
        t_failure_count := 0;
    ELSE
        IF t_status != s_status THEN
            t_failure_count := t_failure_count + 1;
        END IF;
    END IF;

    t_task_times_out_at := NULL;
    UPDATE public.sync_info
        SET status = s_status,
            task_times_out_at=null,
            last_task_end=t_last_task_end,
            last_success_start=t_last_success_start,
            failure_count=t_failure_count
        WHERE id=t_id;

    RETURN jsonb_build_object(
        'version', 1,
        'ok', true,
        'stale', false,
        'requestedStatus', s_status,
        'callerWorker', s_worker,
        'currentWorker', t_worker,
        'currentStatus', t_status,
        'callerStartedAt', s_started_at,
        'currentStartedAt', t_last_task_start,
        'lastTaskEnd', t_last_task_end,
        'lastSuccessStart', t_last_success_start,
        'taskTimesOutAt', t_task_times_out_at,
        'failureCount', t_failure_count
    );
END;
$$;

ALTER FUNCTION public.end_sync_task(
    s_target bigint,
    s_function character varying,
    s_worker character varying,
    s_status public.task_status,
    s_started_at timestamptz
) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION public.propose_sync_task_v2(
    s_target bigint,
    s_function character varying,
    s_worker character varying,
    "timeout" interval,
    "task_interval" interval
) RETURNS jsonb
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE s_id INTEGER;
DECLARE start_time TIMESTAMP WITH TIME ZONE := now();
DECLARE t_status public.task_status;
DECLARE t_failure_count SMALLINT;
DECLARE t_last_task_start TIMESTAMP WITH TIME ZONE;
DECLARE t_last_task_end TIMESTAMP WITH TIME ZONE;
DECLARE t_times_out_at TIMESTAMP WITH TIME ZONE;
DECLARE t_last_success_start TIMESTAMP WITH TIME ZONE;
DECLARE run_id uuid := gen_random_uuid();
DECLARE retry_at TIMESTAMP WITH TIME ZONE;
BEGIN
    ASSERT timeout * 2 < task_interval;
    ASSERT timeout >= '1s'::interval;
    ASSERT task_interval >= '5s'::interval;
    INSERT INTO public.sync_info (sync_target, sync_function, status, worker, claim_id, last_task_start, task_times_out_at)
        VALUES (s_target, s_function, 'active', s_worker, run_id, start_time, start_time+timeout)
        ON CONFLICT (sync_target, sync_function) DO NOTHING
        RETURNING id INTO s_id;
    IF s_id IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'claimed', 'claimId', run_id, 'checkpoint', NULL);
    END IF;
    -- now we know it pre-existed. Maybe already active.
    SELECT id INTO STRICT s_id
        FROM public.sync_info
        WHERE sync_target = s_target AND sync_function = s_function
        FOR UPDATE;
    SELECT status, failure_count, last_task_start, last_task_end, task_times_out_at, last_success_start
        INTO t_status, t_failure_count, t_last_task_start, t_last_task_end, t_times_out_at, t_last_success_start
        FROM public.sync_info
        WHERE id = s_id;

    IF t_status = 'active' AND t_last_task_start >= coalesce(t_last_task_end, t_last_task_start) AND start_time > t_times_out_at THEN
        t_status := 'timeout';
        t_failure_count := t_failure_count + 1;
    END IF;
    -- basic backoff
    task_interval := task_interval * (1+t_failure_count);
    retry_at := coalesce(t_last_task_end, t_last_task_start) + task_interval;
    IF retry_at < start_time AND (
        t_status IS DISTINCT FROM 'active' OR t_times_out_at IS NULL OR t_times_out_at <= start_time
    ) THEN
        UPDATE public.sync_info
        SET worker=s_worker, claim_id=run_id,
            status='active',
            task_times_out_at = now() + timeout,
            last_task_start = start_time,
            failure_count=t_failure_count,
            last_task_end = NULL
        WHERE id=s_id;
        RETURN jsonb_build_object('status', 'claimed', 'claimId', run_id, 'checkpoint', t_last_success_start);
    END IF;
    IF t_status = 'timeout' THEN
        UPDATE public.sync_info SET status=t_status, failure_count=t_failure_count WHERE id=s_id;
    ELSIF t_status = 'active' THEN
        retry_at := greatest(retry_at, t_times_out_at);
    END IF;
    RETURN jsonb_build_object('status', 'deferred', 'retryAt', retry_at,
        'retryAfterMs', greatest(0, ceil(extract(epoch FROM (retry_at - clock_timestamp())) * 1000)));
END;
$$;

CREATE OR REPLACE FUNCTION public.propose_sync_task(
    s_target bigint, s_function character varying, s_worker character varying,
    timeout interval, task_interval interval
) RETURNS timestamp with time zone
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE reply jsonb;
BEGIN
    reply := public.propose_sync_task_v2(s_target, s_function, s_worker, timeout, task_interval);
    IF reply->>'status' = 'deferred' THEN
        RETURN (reply->>'retryAt')::timestamptz;
    END IF;
    -- Legacy workers finish by worker ID. The proposal still holds the assignment lock.
    UPDATE public.sync_info SET claim_id = NULL
        WHERE sync_target = s_target AND sync_function = s_function;
    RETURN (reply->>'checkpoint')::timestamptz;
END;
$$;

ALTER FUNCTION public.propose_sync_task(
    s_target bigint,
    s_function character varying,
    s_worker character varying,
    "timeout" interval,
    "task_interval" interval
) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION public.end_sync_task_v2(
    s_target bigint, s_function character varying, s_worker character varying,
    s_claim_id uuid, s_status public.task_status
) RETURNS jsonb
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE task public.sync_info%ROWTYPE;
BEGIN
    IF s_status IS NULL OR s_status NOT IN ('complete', 'failed') THEN
        RAISE EXCEPTION 'Expected complete or failed';
    END IF;
    SELECT * INTO STRICT task FROM public.sync_info
        WHERE sync_target = s_target AND sync_function = s_function FOR UPDATE;
    IF s_claim_id IS NULL OR task.claim_id IS DISTINCT FROM s_claim_id OR task.worker IS DISTINCT FROM s_worker THEN
        RETURN jsonb_build_object('version', 1, 'ok', false, 'stale', true, 'reason', 'superseded_claim');
    END IF;
    IF task.status IN ('complete', 'failed') THEN
        RETURN jsonb_build_object('version', 1, 'ok', task.status = s_status, 'stale', task.status <> s_status,
            'reason', 'already_finished', 'currentStatus', task.status, 'lastSuccessStart', task.last_success_start);
    END IF;
    UPDATE public.sync_info
        SET status = s_status, task_times_out_at = NULL,
            last_task_end = CASE WHEN s_status = 'complete' THEN now() ELSE last_task_end END,
            last_success_start = CASE WHEN s_status = 'complete' THEN last_task_start ELSE last_success_start END,
            failure_count = CASE WHEN s_status = 'complete' THEN 0 ELSE failure_count + 1 END
        WHERE id = task.id RETURNING * INTO task;
    RETURN jsonb_build_object('version', 1, 'ok', true, 'stale', false, 'currentWorker', task.worker,
        'currentStatus', task.status, 'currentStartedAt', task.last_task_start, 'lastTaskEnd', task.last_task_end,
        'lastSuccessStart', task.last_success_start, 'failureCount', task.failure_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.generic_entity_access(target_id BIGINT, target_type public."EntityType") RETURNS boolean
STABLE SECURITY DEFINER
SET search_path = ''
LANGUAGE sql AS $$
    SELECT CASE
        WHEN target_type = 'Space' THEN public.in_space(target_id, 'editor')
        WHEN target_type = 'Content' THEN public.content_in_space(target_id, 'editor')
        WHEN target_type = 'Concept' THEN public.concept_in_space(target_id, 'editor')
        WHEN target_type = 'Document' THEN public.document_in_space(target_id, 'editor')
        WHEN target_type = 'PlatformAccount' THEN EXISTS (SELECT 1 FROM public."LocalAccess" AS la WHERE la.account_id = target_id AND la.space_id = any(public.my_space_ids('editor')))
        ELSE false
    END;
$$;

COMMENT ON FUNCTION public.generic_entity_access IS 'security utility: does current user have access to this generic entity?';


ALTER TABLE public.sync_info ENABLE ROW LEVEL SECURITY;

-- Assuming the sync target is a always a space for now

DROP POLICY IF EXISTS sync_info_policy ON public.sync_info;
CREATE POLICY sync_info_policy ON public.sync_info FOR ALL USING (public.generic_entity_access(sync_target, target_type));

RESET ALL;
