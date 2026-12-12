begin;

-- The daily introduction list grows from 20 to 50 clinics. Clinics never shown
-- before still come first; among them, provinces where the team already has
-- the most active customers come first, then the oldest records.

alter table public.prospect_intro_slots
  drop constraint if exists prospect_intro_slots_slot_check,
  add constraint prospect_intro_slots_slot_check check (slot between 1 and 50);

create or replace function public.daily_prospect_intro_queue() returns table (id uuid, phone text)
language plpgsql security invoker set search_path = '' as $$
declare
  team uuid := public.current_owner_id();
  today date := (now() at time zone 'Asia/Tehran')::date;
  daily_limit constant int := 50;
  last_slot int;
begin
  if team is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('prospect intro queue:' || team::text, 0));
  select coalesce(max(q.slot),0) into last_slot from public.prospect_intro_slots q
    where q.owner_id = team and q.list_day = today;
  if last_slot < daily_limit then
    with buyers as (
      select c.province_resolved, count(*) as customers from public.customers c
      where c.owner_id = team and c.status = 'active' and c.archived_at is null
        and c.province_resolved is not null
      group by c.province_resolved
    ), candidates as (
      select distinct on (e.mobile) e.id, e.mobile, e.created_at
      from public.prospect_intro_eligible e where e.owner_id = team
        and not exists (select 1 from public.prospect_intro_slots q where q.owner_id = team
          and q.list_day = today and (q.customer_id = e.id or q.mobile = e.mobile))
      order by e.mobile, e.created_at, e.id
    ), ranked as (
      select c.*, (select max(q.list_day) from public.prospect_intro_slots q
          where q.owner_id = team and q.mobile = c.mobile) as last_shown,
        coalesce(b.customers, 0) as province_customers
      from candidates c
      join public.customers p on p.owner_id = team and p.id = c.id
      left join buyers b on b.province_resolved = p.province_resolved
    )
    insert into public.prospect_intro_slots (slot, customer_id, mobile)
      select (last_slot + row_number() over (
          order by last_shown nulls first, province_customers desc, created_at, r.id))::smallint,
        r.id, r.mobile from ranked r
      order by last_shown nulls first, province_customers desc, created_at, r.id
      limit daily_limit - last_slot;
  end if;
  return query select e.id, e.mobile from public.prospect_intro_slots q
    join public.prospect_intro_eligible e on e.owner_id = q.owner_id and e.id = q.customer_id and e.mobile = q.mobile
    where q.owner_id = team and q.list_day = today order by q.slot;
end;
$$;
revoke all on function public.daily_prospect_intro_queue() from public, anon;
grant execute on function public.daily_prospect_intro_queue() to authenticated;

commit;
