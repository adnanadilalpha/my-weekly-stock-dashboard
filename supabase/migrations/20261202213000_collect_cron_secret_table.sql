-- Cron cannot ALTER DATABASE settings on hosted Supabase, so store the edge
-- secret in a service-role-only table and invoke collect via a definer function.

create table if not exists public.edge_cron_secrets (
  name text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.edge_cron_secrets enable row level security;
revoke all on table public.edge_cron_secrets from public;
revoke all on table public.edge_cron_secrets from anon, authenticated;
grant all on table public.edge_cron_secrets to service_role;

create or replace function public.invoke_collect_stock_data_cron()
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
    url := 'https://bvhtinhbvfhmavqeukjl.supabase.co/functions/v1/collect-stock-data',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-edge-secret', secret
    ),
    body := '{"triggered_by":"cron"}'::jsonb
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.invoke_collect_stock_data_cron() from public;
revoke all on function public.invoke_collect_stock_data_cron() from anon, authenticated;
grant execute on function public.invoke_collect_stock_data_cron() to service_role;

do $$
begin
  perform cron.unschedule('collect-stock-data-hourly');
exception when others then
  null;
end $$;

select cron.schedule(
  'collect-stock-data-hourly',
  '0 * * * *',
  $$select public.invoke_collect_stock_data_cron();$$
);

-- Keep ops check accurate for secret presence.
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
      where j.jobname in ('collect-stock-data-hourly', 'prune-collect-queue-daily')
    ),
    'edge_secret_configured', exists (
      select 1 from public.edge_cron_secrets
      where name = 'edge_fn_secret' and length(btrim(value)) > 0
    )
  );
end;
$$;
