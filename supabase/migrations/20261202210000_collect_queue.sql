-- Proper collect job queue: cron/workers enqueue + claim with short leases.
-- Replaces the multi-hour global edge_job_locks session that starved hourly cron.

create table if not exists public.collect_queue (
  id bigserial primary key,
  source_table text not null
    check (source_table in ('market_segments', 'sectors', 'mega_caps', 'other_stocks')),
  source_id uuid not null,
  ticker text not null,
  -- Lower number = higher priority (segments/sectors/megas before other_stocks).
  priority integer not null default 100,
  status text not null default 'pending'
    check (status in ('pending', 'leased', 'done', 'failed')),
  lease_owner text,
  lease_expires_at timestamptz,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  last_error text,
  enqueued_at timestamptz not null default now(),
  completed_at timestamptz
);

create unique index if not exists collect_queue_active_uniq
  on public.collect_queue (source_table, source_id)
  where status in ('pending', 'leased');

create index if not exists collect_queue_claim_idx
  on public.collect_queue (status, priority, id)
  where status = 'pending';

create index if not exists collect_queue_lease_exp_idx
  on public.collect_queue (lease_expires_at)
  where status = 'leased';

alter table public.collect_queue enable row level security;
revoke all on table public.collect_queue from public;
revoke all on table public.collect_queue from anon, authenticated;
grant all on table public.collect_queue to service_role;
grant usage, select on sequence public.collect_queue_id_seq to service_role;

-- Requeue jobs whose lease expired (crashed worker).
create or replace function public.collect_queue_requeue_expired()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.collect_queue
  set status = 'pending',
      lease_owner = null,
      lease_expires_at = null
  where status = 'leased'
    and lease_expires_at is not null
    and lease_expires_at < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Enqueue stale tickers. Hot tables get lower priority numbers.
create or replace function public.collect_queue_enqueue_stale(
  p_stale_before timestamptz default (now() - interval '50 minutes')
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer := 0;
  n integer;
begin
  -- market_segments (priority 10)
  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'market_segments', id, upper(ticker), 10, 'pending'
  from public.market_segments
  where ticker is not null and length(trim(ticker)) > 0
    and coalesce(updated_at, '1970-01-01'::timestamptz) < p_stale_before
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  -- sectors (20)
  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'sectors', id, upper(ticker), 20, 'pending'
  from public.sectors
  where ticker is not null and length(trim(ticker)) > 0
    and coalesce(updated_at, '1970-01-01'::timestamptz) < p_stale_before
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  -- mega_caps (30)
  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'mega_caps', id, upper(ticker), 30, 'pending'
  from public.mega_caps
  where ticker is not null and length(trim(ticker)) > 0
    and coalesce(updated_at, '1970-01-01'::timestamptz) < p_stale_before
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  -- other_stocks (100)
  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'other_stocks', id, upper(ticker), 100, 'pending'
  from public.other_stocks
  where ticker is not null and length(trim(ticker)) > 0
    and coalesce(updated_at, '1970-01-01'::timestamptz) < p_stale_before
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  return inserted;
end;
$$;

-- Enqueue specific tickers (admin targeted refresh) at high priority.
create or replace function public.collect_queue_enqueue_tickers(p_tickers text[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer := 0;
  n integer;
  cleaned text[];
begin
  cleaned := array(
    select distinct upper(trim(t))
    from unnest(p_tickers) as t
    where t is not null and length(trim(t)) > 0
  );
  if cleaned is null or array_length(cleaned, 1) is null then
    return 0;
  end if;

  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'market_segments', id, upper(ticker), 5, 'pending'
  from public.market_segments where upper(ticker) = any (cleaned)
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'sectors', id, upper(ticker), 5, 'pending'
  from public.sectors where upper(ticker) = any (cleaned)
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'mega_caps', id, upper(ticker), 5, 'pending'
  from public.mega_caps where upper(ticker) = any (cleaned)
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  insert into public.collect_queue (source_table, source_id, ticker, priority, status)
  select 'other_stocks', id, upper(ticker), 5, 'pending'
  from public.other_stocks where upper(ticker) = any (cleaned)
  on conflict (source_table, source_id) where status in ('pending', 'leased') do nothing;
  get diagnostics n = row_count; inserted := inserted + n;

  return inserted;
end;
$$;

-- Claim jobs with SKIP LOCKED + short lease.
create or replace function public.collect_queue_claim(
  p_limit integer default 40,
  p_worker_id text default null,
  p_lease_seconds integer default 180
)
returns table (
  id bigint,
  source_table text,
  source_id uuid,
  ticker text,
  priority integer,
  attempts integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  worker text := coalesce(nullif(trim(p_worker_id), ''), gen_random_uuid()::text);
  lim integer := greatest(1, least(coalesce(p_limit, 40), 80));
  lease interval := make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 180), 600)));
begin
  return query
  with picked as (
    select q.id
    from public.collect_queue q
    where q.status = 'pending'
    order by q.priority asc, q.id asc
    for update skip locked
    limit lim
  ),
  updated as (
    update public.collect_queue q
    set status = 'leased',
        lease_owner = worker,
        lease_expires_at = now() + lease,
        attempts = q.attempts + 1
    from picked p
    where q.id = p.id
    returning q.id, q.source_table, q.source_id, q.ticker, q.priority, q.attempts
  )
  select u.id, u.source_table, u.source_id, u.ticker, u.priority, u.attempts from updated u;
end;
$$;

create or replace function public.collect_queue_complete(
  p_id bigint,
  p_worker_id text,
  p_ok boolean,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  row public.collect_queue%rowtype;
begin
  select * into row from public.collect_queue where id = p_id for update;
  if not found then
    return false;
  end if;
  if row.status <> 'leased' then
    return false;
  end if;
  if p_worker_id is not null and row.lease_owner is distinct from p_worker_id then
    return false;
  end if;

  if p_ok then
    update public.collect_queue
    set status = 'done',
        lease_owner = null,
        lease_expires_at = null,
        last_error = null,
        completed_at = now()
    where id = p_id;
  else
    if row.attempts >= row.max_attempts then
      update public.collect_queue
      set status = 'failed',
          lease_owner = null,
          lease_expires_at = null,
          last_error = left(coalesce(p_error, 'failed'), 500),
          completed_at = now()
      where id = p_id;
    else
      update public.collect_queue
      set status = 'pending',
          lease_owner = null,
          lease_expires_at = null,
          last_error = left(coalesce(p_error, 'failed'), 500)
      where id = p_id;
    end if;
  end if;
  return true;
end;
$$;

-- Return leased jobs to pending without burning attempts (budget stop / abort).
create or replace function public.collect_queue_release(
  p_ids bigint[],
  p_worker_id text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if p_ids is null or array_length(p_ids, 1) is null then
    return 0;
  end if;
  update public.collect_queue
  set status = 'pending',
      lease_owner = null,
      lease_expires_at = null,
      -- Undo the claim attempt bump so a soft release does not burn retries.
      attempts = greatest(0, attempts - 1)
  where id = any (p_ids)
    and status = 'leased'
    and (p_worker_id is null or lease_owner is not distinct from p_worker_id);
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.collect_queue_stats()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'pending', (select count(*)::int from public.collect_queue where status = 'pending'),
    'leased', (select count(*)::int from public.collect_queue where status = 'leased'),
    'done', (select count(*)::int from public.collect_queue where status = 'done'),
    'failed', (select count(*)::int from public.collect_queue where status = 'failed')
  );
$$;

-- Prune finished jobs older than 7 days (keep table small).
create or replace function public.collect_queue_prune(p_keep_days integer default 7)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.collect_queue
  where status in ('done', 'failed')
    and completed_at is not null
    and completed_at < now() - make_interval(days => greatest(1, p_keep_days));
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.collect_queue_requeue_expired() from public;
revoke all on function public.collect_queue_enqueue_stale(timestamptz) from public;
revoke all on function public.collect_queue_enqueue_tickers(text[]) from public;
revoke all on function public.collect_queue_claim(integer, text, integer) from public;
revoke all on function public.collect_queue_complete(bigint, text, boolean, text) from public;
revoke all on function public.collect_queue_release(bigint[], text) from public;
revoke all on function public.collect_queue_stats() from public;
revoke all on function public.collect_queue_prune(integer) from public;

grant execute on function public.collect_queue_requeue_expired() to service_role;
grant execute on function public.collect_queue_enqueue_stale(timestamptz) to service_role;
grant execute on function public.collect_queue_enqueue_tickers(text[]) to service_role;
grant execute on function public.collect_queue_claim(integer, text, integer) to service_role;
grant execute on function public.collect_queue_complete(bigint, text, boolean, text) to service_role;
grant execute on function public.collect_queue_release(bigint[], text) to service_role;
grant execute on function public.collect_queue_stats() to service_role;
grant execute on function public.collect_queue_prune(integer) to service_role;

-- Free the stuck mega-session lock so queue workers can run immediately.
delete from public.edge_job_locks where job = 'collect-stock-data';

-- Hourly cron is configured in 20261202213000_collect_cron_secret_table.sql
-- (invoke_collect_stock_data_cron reads a service-role-only secret table).

-- Occasional prune of completed queue rows
do $$
begin
  perform cron.unschedule('prune-collect-queue-daily');
exception when others then
  null;
end $$;

select cron.schedule(
  'prune-collect-queue-daily',
  '20 3 * * *',
  $$select public.collect_queue_prune(7);$$
);
