begin;

-- Match the public-line sender's Iranian mobile formatting, including Persian digits.
create function public.intro_mobile(raw text) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select '0' || substring(regexp_replace(
    translate(raw, '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'),
    '[^0-9]', '', 'g') from '^(?:0098|98|0)?(9[0-9]{9})$')
$$;
revoke all on function public.intro_mobile(text) from public, anon;
grant execute on function public.intro_mobile(text) to authenticated, service_role;

create index sms_contacted_mobile_idx on public.sms_messages (owner_id, public.intro_mobile(recipient))
  where request_success or delivery_status = 'unknown';
create index customers_buyer_mobile_idx on public.customers (owner_id, public.intro_mobile(phone))
  where status <> 'prospect';

create view public.prospect_intro_eligible with (security_invoker = true) as
select c.owner_id, c.id, public.intro_mobile(c.phone) as mobile, c.created_at
from public.customers c
where c.status = 'prospect' and c.archived_at is null and coalesce(c.lead_stage, 'new') = 'new'
  and public.intro_mobile(c.phone) is not null
  and not exists (select 1 from public.sms_messages s where s.owner_id = c.owner_id
    and (s.request_success or s.delivery_status = 'unknown')
    and (s.customer_id = c.id or public.intro_mobile(s.recipient) = public.intro_mobile(c.phone)))
  and not exists (select 1 from public.customers buyer where buyer.owner_id = c.owner_id
    and buyer.status <> 'prospect' and public.intro_mobile(buyer.phone) = public.intro_mobile(c.phone));
revoke all on public.prospect_intro_eligible from public, anon, authenticated;
grant select on public.prospect_intro_eligible to authenticated;

create table public.prospect_intro_slots (
  owner_id uuid not null default public.current_owner_id() references auth.users(id) on delete cascade,
  list_day date not null default ((now() at time zone 'Asia/Tehran')::date),
  slot smallint not null check (slot between 1 and 20),
  customer_id uuid not null,
  mobile text not null check (mobile ~ '^09[0-9]{9}$'),
  primary key (owner_id, list_day, slot),
  unique (owner_id, list_day, mobile),
  unique (owner_id, list_day, customer_id),
  foreign key (customer_id, owner_id) references public.customers (id, owner_id) on delete cascade
);
alter table public.prospect_intro_slots enable row level security;
revoke all on public.prospect_intro_slots from public, anon, authenticated;
grant select, insert (slot, customer_id, mobile) on public.prospect_intro_slots to authenticated;
create policy "Team reads its introduction queue" on public.prospect_intro_slots for select to authenticated
  using (owner_id = (select public.current_owner_id()));
create policy "Team assigns eligible introductions today" on public.prospect_intro_slots for insert to authenticated
  with check (owner_id = (select public.current_owner_id()) and list_day = (now() at time zone 'Asia/Tehran')::date
    and exists (select 1 from public.prospect_intro_eligible e where e.owner_id = prospect_intro_slots.owner_id
      and e.id = prospect_intro_slots.customer_id and e.mobile = prospect_intro_slots.mobile));

create function public.daily_prospect_intro_queue() returns table (id uuid, phone text)
language plpgsql security invoker set search_path = '' as $$
declare
  team uuid := public.current_owner_id();
  today date := (now() at time zone 'Asia/Tehran')::date;
  last_slot int;
begin
  if team is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('prospect intro queue:' || team::text, 0));
  select coalesce(max(q.slot),0) into last_slot from public.prospect_intro_slots q
    where q.owner_id = team and q.list_day = today;
  if last_slot < 20 then
    with candidates as (
      select distinct on (e.mobile) e.id, e.mobile, e.created_at
      from public.prospect_intro_eligible e where e.owner_id = team
        and not exists (select 1 from public.prospect_intro_slots q where q.owner_id = team
          and q.list_day = today and (q.customer_id = e.id or q.mobile = e.mobile))
      order by e.mobile, e.created_at, e.id
    ), ranked as (
      select c.*, (select max(q.list_day) from public.prospect_intro_slots q
        where q.owner_id = team and q.mobile = c.mobile) as last_shown
      from candidates c
    )
    insert into public.prospect_intro_slots (slot, customer_id, mobile)
      select (last_slot + row_number() over (order by last_shown nulls first, created_at, r.id))::smallint,
        r.id, r.mobile from ranked r order by last_shown nulls first, created_at, r.id limit 20 - last_slot;
  end if;
  return query select e.id, e.mobile from public.prospect_intro_slots q
    join public.prospect_intro_eligible e on e.owner_id = q.owner_id and e.id = q.customer_id and e.mobile = q.mobile
    where q.owner_id = team and q.list_day = today order by q.slot;
end;
$$;
revoke all on function public.daily_prospect_intro_queue() from public, anon;
grant execute on function public.daily_prospect_intro_queue() to authenticated;

-- Check the saved history again when reserving an SMS, including stale tabs,
-- previous phone numbers on this file, and messages from other app screens.
create function public.guard_prospect_intro_contact() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('intro contact:' || new.owner_id::text, 0));
  if exists (select 1 from public.sms_messages s where s.owner_id = new.owner_id
    and (s.request_success or s.delivery_status = 'unknown')
    and (s.customer_id = new.customer_id or public.intro_mobile(s.recipient) = public.intro_mobile(new.recipient))) then
    raise exception 'Contact already messaged or pending' using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_prospect_intro_contact() from public, anon, authenticated;
create trigger guard_prospect_intro_contact before insert on public.sms_messages
  for each row when (new.source = 'prospect_intro') execute function public.guard_prospect_intro_contact();

commit;
