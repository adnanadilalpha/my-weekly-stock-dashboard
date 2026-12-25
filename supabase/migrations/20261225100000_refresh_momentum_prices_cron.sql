-- Dedicated Momentum current-week quote refresh. Reads the live 3 tickers
-- each run so week changes do not require a cron rewrite.

create or replace function public.invoke_refresh_momentum_prices_cron()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  secret text;
  request_id bigint;
begin
  select value into secret
  from public.edge_cron_secrets
  where name = 'edge_fn_secret'
  limit 1;

  if secret is null or length(btrim(secret)) = 0 then
    raise exception 'edge_cron_secrets.edge_fn_secret is not configured';
  end if;

  select net.http_post(
    url := 'https://bvhtinhbvfhmavqeukjl.supabase.co/functions/v1/refresh-momentum-prices',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-edge-secret', secret
    ),
    body := '{"triggered_by":"cron"}'::jsonb
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.invoke_refresh_momentum_prices_cron() from public;
revoke all on function public.invoke_refresh_momentum_prices_cron() from anon, authenticated;
grant execute on function public.invoke_refresh_momentum_prices_cron() to service_role;

do $$
begin
  perform cron.unschedule('refresh-momentum-prices');
exception when others then
  null;
end $$;

select cron.schedule(
  'refresh-momentum-prices',
  '*/10 * * * *',
  $$select public.invoke_refresh_momentum_prices_cron();$$
);

create or replace function public.collect_ops_check()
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
      where j.jobname in (
        'collect-stock-data-hourly',
        'prune-collect-queue-daily',
        'refresh-momentum-prices'
      )
    ),
    'edge_secret_configured', exists (
      select 1 from public.edge_cron_secrets
      where name = 'edge_fn_secret' and length(btrim(value)) > 0
    )
  );
end;
$$;
