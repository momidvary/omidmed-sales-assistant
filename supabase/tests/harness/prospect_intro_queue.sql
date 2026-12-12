begin;
insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
insert into public.customers (name, phone, status)
  select 'Clinic ' || i, '0912' || lpad(i::text,7,'0'), 'prospect' from generate_series(1,110) i;
-- Clinics added last but in the province with the most buyers jump the queue.
insert into public.customers (name, phone, city, status)
  select 'Shiraz clinic ' || i, '0917' || lpad(i::text,7,'0'), 'شيراز', 'prospect' from generate_series(1,3) i;
insert into public.customers (name, phone, address, status)
  select 'Buyer ' || i, '0935' || lpad(i::text,7,'0'), 'فارس، شیراز، خیابان زند', 'active' from generate_series(1,2) i;
insert into public.customers (name, phone, status) values
  ('Shared mobile', '+98 912 000 0001','prospect'), ('Landline','02112345678','prospect'),
  ('Existing buyer','۰۹۱۲۰۰۰۰۰۰۲','active');
insert into public.sms_messages (recipient, source, sender, message_text, request_success)
  values ('+98 912 000 0003','manual','fixture','fixture',true);
do $$
declare first_batch uuid[]; second_batch uuid[]; target record;
begin
  select array_agg(q.id order by q.id) into first_batch from public.daily_prospect_intro_queue() q;
  if cardinality(first_batch) is distinct from 50 or exists (
    select 1 from public.customers c where c.name like 'Shiraz clinic %' and c.id <> all(first_batch)
  ) or exists (
    select 1 from public.prospect_intro_slots where mobile in ('09120000002','09120000003')
  ) then raise exception 'Unexpected first batch'; end if;
  select array_agg(q.id order by q.id) into second_batch from public.daily_prospect_intro_queue() q;
  if first_batch is distinct from second_batch then raise exception 'Unstable batch'; end if;
  select * into strict target from public.daily_prospect_intro_queue() limit 1;
  insert into public.sms_messages (recipient, customer_id, source, sender, message_text)
    values (target.phone, target.id, 'prospect_intro','fixture','fixture');
  if (select count(*) from public.daily_prospect_intro_queue()) <> 49 then raise exception 'Pending reservation was replenished'; end if;
  update public.sms_messages set delivery_status = 'rejected' where customer_id = target.id;
  if (select count(*) from public.daily_prospect_intro_queue()) <> 50 then raise exception 'Rejected send unavailable'; end if;
  insert into public.sms_messages (recipient, customer_id, source, sender, message_text, request_success)
    values (target.phone,target.id,'prospect_intro','fixture','fixture',true);
  begin
    insert into public.sms_messages (recipient, customer_id, source, sender, message_text)
      values ('09129999999',target.id,'prospect_intro','fixture','fixture');
    raise exception 'Second introduction after phone change';
  exception when unique_violation then null; end;
  begin
    insert into public.sms_messages (recipient, source, sender, message_text)
      values ('۰۹۱۲۰۰۰۰۰۰۳','prospect_intro','fixture','fixture');
    raise exception 'Earlier manual SMS was ignored';
  exception when unique_violation then null; end;
end $$;
reset role;
update public.prospect_intro_slots set list_day = list_day - 1;
set local role authenticated;
do $$ begin
  if (select count(*) from public.daily_prospect_intro_queue()) <> 50 or exists (
    select 1 from public.prospect_intro_slots a join public.prospect_intro_slots b
    on a.mobile=b.mobile and a.list_day<>b.list_day
  ) then raise exception 'Next day failed to prioritize unseen phones'; end if;
end $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
do $$ begin
  if exists (select 1 from public.daily_prospect_intro_queue()) or exists (select 1 from public.prospect_intro_slots)
    then raise exception 'Queue visible to another team'; end if;
end $$;
rollback;
