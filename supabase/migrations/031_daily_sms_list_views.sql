-- One immutable snapshot per distinct list actually displayed to a team member on a Tehran day.
-- [] records a successfully loaded empty list. A missing row is unknown coverage.
begin;

create table public.daily_sms_list_views (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_owner_id() references auth.users(id) on delete cascade,
  actor_id uuid default auth.uid() references auth.users(id) on delete set null,
  list_day date not null,
  viewed_at timestamptz not null default now(),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  list_hash text generated always as (md5(items::text)) stored,
  unique (owner_id, list_day, actor_id, list_hash)
);

alter table public.daily_sms_list_views enable row level security;
revoke all on public.daily_sms_list_views from public, anon, authenticated;
grant select, insert (list_day, items) on public.daily_sms_list_views to authenticated;

create policy "Team reads its daily SMS list history"
  on public.daily_sms_list_views for select to authenticated
  using (owner_id = (select public.current_owner_id()));

create policy "Team records current daily SMS lists"
  on public.daily_sms_list_views for insert to authenticated
  with check (
    owner_id = (select public.current_owner_id()) and actor_id = (select auth.uid())
    and list_day = (now() at time zone 'Asia/Tehran')::date
    and not exists (
      select 1 from jsonb_array_elements(items) item
      where not exists (
        select 1 from public.customers c
        where c.id = (item->>'customerId')::uuid and c.owner_id = (select public.current_owner_id())
      )
    )
  );

commit;
