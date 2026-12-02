-- Temporary ops check helper (dropped in the next migration).
create or replace function public._tmp_collect_ops_check()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return jsonb_build_object(
    'queue', public.collect_queue_stats(),
    'lock_rows', (select count(*)::int from public.edge_job_locks where job = 'collect-stock-data'),
    'cron', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'jobname', j.jobname,
        'schedule', j.schedule,
        'active', j.active,
        'command', left(j.command, 280)
      ) order by j.jobname), '[]'::jsonb)
      from cron.job j
      where j.jobname in ('collect-stock-data-hourly', 'prune-collect-queue-daily')
    ),
    'edge_secret_configured', (
      current_setting('app.edge_fn_secret', true) is not null
      and length(btrim(current_setting('app.edge_fn_secret', true))) > 0
    )
  );
end;
$$;
grant execute on function public._tmp_collect_ops_check() to service_role;
