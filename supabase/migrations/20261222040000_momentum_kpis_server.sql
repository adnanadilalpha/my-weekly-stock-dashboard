-- Server-owned Momentum KPIs so web + iOS + Android display the same numbers
-- without shipping a store release when history start / CAGR formula changes.
--
-- Admin edits: update public.momentum_settings.cagr_base_year (singleton).
-- KPIs are a live view over momentum_track_weeks — always fresh after reseed / Close Week.

create table if not exists public.momentum_settings (
  id smallint primary key default 1 check (id = 1),
  cagr_base_year int not null default 2022,
  updated_at timestamptz not null default now(),
  updated_by text
);

comment on table public.momentum_settings is
  'Singleton Momentum product settings. Change cagr_base_year without an app release.';

insert into public.momentum_settings (id, cagr_base_year)
values (1, 2022)
on conflict (id) do update
set cagr_base_year = excluded.cagr_base_year,
    updated_at = now();

alter table public.momentum_settings enable row level security;

-- Read-only for clients (apps/web). Writes via service_role / SQL only.
drop policy if exists momentum_settings_select_public on public.momentum_settings;
create policy momentum_settings_select_public on public.momentum_settings
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.momentum_settings from anon, authenticated;
grant select on public.momentum_settings to anon, authenticated;
grant all on public.momentum_settings to service_role;

create or replace view public.momentum_kpis
with (security_invoker = true) as
with settings as (
  select cagr_base_year
  from public.momentum_settings
  where id = 1
),
latest as (
  select
    year,
    week,
    cumulative_stop_loss as total_return
  from public.momentum_track_weeks
  order by year desc, week desc
  limit 1
),
stats as (
  select
    count(*)::int as week_count,
    case
      when count(weekly_avg_stop_loss) = 0 then null
      else (
        count(*) filter (where weekly_avg_stop_loss > 0)::numeric
        / count(weekly_avg_stop_loss)::numeric
      )
    end as hit_rate
  from public.momentum_track_weeks
)
select
  l.total_return,
  case
    when l.total_return is null then null
    when l.total_return <= -1 then null
    when (l.year - s.cagr_base_year + l.week::numeric / 52.0) <= 0 then null
    else power(
      1 + l.total_return,
      1.0 / (l.year - s.cagr_base_year + l.week::numeric / 52.0)
    ) - 1
  end as cagr,
  st.hit_rate,
  st.week_count,
  l.year as latest_year,
  l.week as latest_week,
  s.cagr_base_year,
  ('Since ' || s.cagr_base_year::text) as since_label
from latest l
cross join settings s
cross join stats st;

comment on view public.momentum_kpis is
  'Live Momentum headline KPIs (Total Return, CAGR, Hit Rate) for web + mobile clients.';

grant select on public.momentum_kpis to anon, authenticated, service_role;
