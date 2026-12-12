begin;

-- One row per automatic web search for new physiotherapy prospects, so the
-- nationwide collection can resume where it stopped and the weekly refresh
-- revisits the places searched longest ago. A row is written as failed when a
-- search starts (so parallel searches pick different places) and updated when it ends.
create table public.prospect_search_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null default public.current_owner_id() references auth.users(id) on delete cascade,
  province text not null,
  city text not null,
  focus text not null check (focus in ('clinics', 'therapists', 'rehab')),
  searched_at timestamptz not null default now(),
  found integer not null default 0 check (found >= 0),
  verified integer not null default 0 check (verified >= 0),
  added integer not null default 0 check (added >= 0),
  failed boolean not null default false
);
create index prospect_search_log_place_idx on public.prospect_search_log (owner_id, city, focus, searched_at desc);

alter table public.prospect_search_log enable row level security;
revoke all on public.prospect_search_log from public, anon, authenticated;
grant select on public.prospect_search_log to authenticated;
grant select, insert, update (found, verified, added, failed) on public.prospect_search_log to service_role;
create policy "Team reads its prospect searches" on public.prospect_search_log for select to authenticated
  using (owner_id = (select public.current_owner_id()));

commit;
