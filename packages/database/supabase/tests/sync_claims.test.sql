BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SELECT '1..3';

DO $$
DECLARE claim jsonb;
DECLARE deferred jsonb;
DECLARE settled jsonb;
DECLARE checkpoint timestamptz;
BEGIN
    claim := public.propose_sync_task_v2(-2515, 'embedding', 'worker', '1s', '5s');
    ASSERT claim->>'status' = 'claimed' AND claim->'checkpoint' = 'null'::jsonb;
    deferred := public.propose_sync_task_v2(-2515, 'embedding', 'worker', '1s', '5s');
    ASSERT deferred->>'status' = 'deferred' AND (deferred->>'retryAfterMs')::bigint > 0;
    ASSERT public.propose_sync_task(-2515, 'embedding', 'legacy', '1s', '5s') = (deferred->>'retryAt')::timestamptz;
    ASSERT (public.end_sync_task(-2515, 'embedding', 'worker', 'failed', now() + interval '1 hour')->>'stale')::boolean;
    settled := public.end_sync_task_v2(-2515, 'embedding', 'worker', (claim->>'claimId')::uuid, 'complete');
    ASSERT (settled->>'ok')::boolean;
    checkpoint := (settled->>'lastSuccessStart')::timestamptz;
    ASSERT checkpoint IS NOT NULL;
    ASSERT (public.end_sync_task_v2(-2515, 'embedding', 'worker', (claim->>'claimId')::uuid, 'complete')->>'ok')::boolean;
    ASSERT (public.end_sync_task_v2(-2515, 'embedding', 'worker', (claim->>'claimId')::uuid, 'failed')->>'stale')::boolean;
    UPDATE public.sync_info SET last_task_end = now() - interval '1 minute' WHERE sync_target = -2515;
    ASSERT public.propose_sync_task(-2515, 'embedding', 'legacy', '1s', '5s') = checkpoint;
    ASSERT (public.end_sync_task_v2(-2515, 'embedding', 'worker', (claim->>'claimId')::uuid, 'failed')->>'stale')::boolean;
    ASSERT (public.end_sync_task(-2515, 'embedding', 'legacy', 'complete')->>'ok')::boolean;
END;
$$;
SELECT 'ok 1 - new and legacy owners share a checkpoint and settle only their own runs';

DO $$
DECLARE old_claim uuid;
DECLARE new_claim uuid;
BEGIN
    ASSERT public.propose_sync_task(-2536, 'shared-content', 'legacy', '1s', '5s') IS NULL;
    ASSERT public.propose_sync_task_v2(-2536, 'shared-content', 'worker', '1s', '5s')->>'status' = 'deferred';
    ASSERT (public.end_sync_task(-2536, 'shared-content', 'legacy', 'complete')->>'ok')::boolean;
    UPDATE public.sync_info SET last_task_end = now() - interval '1 minute' WHERE sync_target = -2536;
    old_claim := (public.propose_sync_task_v2(-2536, 'shared-content', 'worker', '1s', '5s')->>'claimId')::uuid;
    UPDATE public.sync_info SET last_task_start = now() - interval '1 minute',
        task_times_out_at = now() - interval '59 seconds' WHERE sync_target = -2536;
    new_claim := (public.propose_sync_task_v2(-2536, 'shared-content', 'worker', '1s', '5s')->>'claimId')::uuid;
    ASSERT old_claim IS NOT NULL AND new_claim <> old_claim;
    ASSERT (public.end_sync_task_v2(-2536, 'shared-content', 'worker', old_claim, 'complete')->>'stale')::boolean;
    ASSERT (public.end_sync_task_v2(-2536, 'shared-content', 'worker', old_claim, 'failed')->>'stale')::boolean;
    ASSERT (public.end_sync_task_v2(-2536, 'shared-content', 'worker', new_claim, 'failed')->>'ok')::boolean;
    ASSERT (SELECT status = 'failed' AND last_success_start IS NOT NULL FROM public.sync_info WHERE sync_target = -2536);
END;
$$;
SELECT 'ok 2 - a late finish from the same runtime cannot overwrite the replacement run';

DO $$
BEGIN
    ASSERT public.propose_sync_task_v2(-2537, 'embedding', 'browser', '30s', '65s')->>'status' = 'claimed';
    UPDATE public.sync_info SET last_task_start = now() - interval '10 seconds' WHERE sync_target = -2537;
    ASSERT public.propose_sync_task_v2(-2537, 'embedding', 'desktop', '1s', '5s')->>'status' = 'deferred';
    ASSERT public.propose_sync_task_v2(-2537, 'shared-content', 'desktop', '1s', '5s')->>'status' = 'claimed';
    ASSERT public.propose_sync_task_v2(-2538, 'embedding', 'desktop', '1s', '5s')->>'status' = 'claimed';
    UPDATE public.sync_info SET task_times_out_at = NULL WHERE sync_target = -2537 AND sync_function = 'embedding';
    ASSERT public.propose_sync_task_v2(-2537, 'embedding', 'desktop', '1s', '5s')->>'status' = 'claimed';
END;
$$;
SELECT 'ok 3 - an unexpired claim survives shorter retry intervals and other spaces and tasks run independently';
ROLLBACK;
