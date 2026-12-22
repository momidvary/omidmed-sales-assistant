begin;
insert into auth.users(id) values ('30000000-0000-4000-8000-000000000001'),
 ('30000000-0000-4000-8000-000000000002'),('30000000-0000-4000-8000-000000000003');
insert into public.team_members(owner_id,user_id,display_name) values
 ('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','seller');
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000002';
do $$
declare clinic uuid; msg uuid; version timestamptz; reply uuid; request uuid := gen_random_uuid();
begin
  insert into public.customers(name,phone,status,lead_stage)
    values ('fixture','09120000000','prospect','new') returning id into clinic;
  insert into public.sms_messages(customer_id,recipient,source,sender,message_text,request_success,delivery_status,provider_rec_id)
    values (clinic,'09120000000','prospect_intro','test','test',true,'accepted','1234567890123456789') returning id into msg;
  update public.sms_messages set provider_status='نامشخص (کد 100)',delivery_status='accepted' where id=msg;
  if exists(select from public.customers where id=clinic and next_followup_at is not null) then
    raise exception 'unconfirmed receipt scheduled'; end if;
  update public.sms_messages set delivery_status='delivered' where id=msg;
  select updated_at into version from public.customers where id=clinic and lead_stage='contacted'
    and (next_followup_at at time zone 'Asia/Tehran')::date=(now() at time zone 'Asia/Tehran')::date+3;
  if version is null then raise exception 'missing reminder'; end if;
  if exists(select from public.followups where customer_id=clinic) then raise exception 'fake conversation'; end if;
  reply := public.record_desk_result(request,clinic,version,'price','whatsapp',1,'fixture');
  if not exists(select from public.followups where id=reply and created_by=auth.uid() and desk_result='price')
    or not exists(select from public.sales_opportunities where customer_id=clinic and status='open')
    then raise exception 'price request lost'; end if;
  begin
    perform public.record_desk_result(request,clinic,version,'price','whatsapp',1,'fixture');
    raise exception 'duplicate accepted';
  exception when no_data_found then null; end;
  perform public.record_desk_result(gen_random_uuid(),clinic,version,'promise','other',5,'fixture');
  if not exists(select from public.sales_opportunities where customer_id=clinic and status='open'
    and (next_followup_at at time zone 'Asia/Tehran')::date=(now() at time zone 'Asia/Tehran')::date+5)
    then raise exception 'promise did not update reminder'; end if;
  perform public.record_desk_result(gen_random_uuid(),clinic,version,'stock','other',20,'fixture');
  perform public.record_desk_result(gen_random_uuid(),clinic,version,'bought','other',null,'fixture');
  if not exists(select from public.sales_opportunities where customer_id=clinic and status='won')
    or exists(select from public.invoices where customer_id=clinic) then raise exception 'CRM sale'; end if;
  perform public.record_desk_result(gen_random_uuid(),clinic,version,'decline','other',null,'fixture');
  if not exists(select from public.customers where id=clinic and status='active'
    and daily_sms_hidden_through='infinity' and next_followup_at is null) then raise exception 'decline failed'; end if;
  begin
    perform public.record_desk_result(gen_random_uuid(),clinic,version-interval '1 minute','later','sms',3,null);
    raise exception 'stale write accepted';
  exception when no_data_found then null; end;
  perform set_config('request.jwt.claims','{"app_metadata":{"workshop_only":true}}',true);
  begin
    perform public.record_desk_result(gen_random_uuid(),clinic,version,'price','other',1,null);
    raise exception 'workshop write accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000003',true);
  begin
    perform public.record_desk_result(gen_random_uuid(),clinic,version,'price','other',1,null);
    raise exception 'other team accepted';
  exception when no_data_found then null; end;
end; $$;
set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000002';
do $$
declare
  person uuid;
  message_id uuid;
  reminder timestamptz;
  request uuid := gen_random_uuid();
begin
  person := public.record_desk_inbound(request,'09121234567','New client','تهران','واتس‌اپ','price','whatsapp',1,'پد');
  if not exists (
    select from public.customers c join public.followups f on f.customer_id=c.id
    where c.id=person and c.owner_id='30000000-0000-4000-8000-000000000001'
      and c.lead_stage='quoted' and c.status='prospect' and f.desk_result='price'
      and f.created_by=auth.uid() and (c.next_followup_at at time zone 'Asia/Tehran')::date=
         (now() at time zone 'Asia/Tehran')::date+1
  ) or not exists(select from public.sales_opportunities where customer_id=person and status='open')
    or exists(select from public.prospect_intro_eligible where id=person)
    or exists(select from public.sms_messages where customer_id=person)
    then raise exception 'inbound first response lost'; end if;
  -- A separate sale without a quote: a later provider acknowledgment must
  -- neither replace a promised date with the default nor clear it.
  person := public.record_desk_inbound(gen_random_uuid(),'09121234009','Promised',null,'تلفن','promise','phone',8,'fixture');
  select next_followup_at into reminder from public.customers where id=person;
  if reminder is null then raise exception 'missing promise'; end if;
  insert into public.sms_messages(customer_id,recipient,source,sender,message_text,request_success,delivery_status)
    values (person,'09121234009','customer','test','test',true,'accepted') returning id into message_id;
  perform public.record_sms_crm_outcome(message_id,now()+interval '3 days');
  if (select next_followup_at from public.customers where id=person) is distinct from reminder
    or not exists(select from public.followups where customer_id=person and channel='sms' and next_followup_at=reminder)
    then raise exception 'promise moved by SMS'; end if;
  insert into public.sms_messages(customer_id,recipient,source,sender,message_text,request_success,delivery_status)
    values (person,'09121234009','customer','test','test2',true,'accepted') returning id into message_id;
  perform public.record_sms_crm_outcome(message_id,null);
  if (select next_followup_at from public.customers where id=person) is distinct from reminder
    then raise exception 'promise cleared by SMS'; end if;
  begin
    perform public.record_desk_inbound(gen_random_uuid(),'09121234567','duplicate',null,'sms','later','sms',5,null);
    raise exception 'duplicate mobile accepted';
  exception when unique_violation then null; end;
  insert into public.customers(name,phone,archived_at) values ('old','02112345678 | +۹۸ ۹۱۲ ۳۴۵ ۶۷۸۹',now());
  begin
    perform public.record_desk_inbound(gen_random_uuid(),'09123456789','duplicate',null,'sms','price','sms',1,null);
    raise exception 'archived contact duplicated';
  exception when unique_violation then null; end;
  begin
    perform public.record_desk_inbound(gen_random_uuid(),'09120000008','bad',null,'sms','price','sms',0,null);
    raise exception 'invalid interval accepted';
  exception when invalid_parameter_value then null; end;
  if exists(select from public.customers where phone='09120000008') then raise exception 'partial save'; end if;
  perform set_config('request.jwt.claims','{"app_metadata":{"workshop_only":true}}',true);
  begin
    perform public.record_desk_inbound(gen_random_uuid(),'09120000009','bad',null,'sms','price','sms',1,null);
    raise exception 'workshop inbound write';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000003',true);
  perform public.record_desk_inbound(gen_random_uuid(),'09121234567','other business',null,'sms','later','sms',3,null);
end; $$;
rollback;
