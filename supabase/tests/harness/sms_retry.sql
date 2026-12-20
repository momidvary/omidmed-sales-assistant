begin;
insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
do $$
declare clinic uuid; original uuid; child uuid;
begin
  insert into public.customers(name,phone,status) values ('test','09120000000','prospect') returning id into clinic;
  insert into public.sms_messages(customer_id,recipient,source,sender,message_text,request_success,delivery_status)
    values (clinic,'09120000000','prospect_intro','test','test',true,'accepted') returning id into original;
  begin
    insert into public.sms_messages(customer_id,recipient,source,sender,message_text,retry_of)
     values(clinic,'09120000000','prospect_intro','test','test',original);
    raise exception 'pending retried';
  exception when unique_violation then null; end;
  update public.sms_messages set delivery_status='undelivered',provider_rec_id='1234567890123456789',provider_status='مسدود (کد 35)' where id=original;
  begin
    insert into public.sms_messages(customer_id,recipient,source,sender,message_text,retry_of)
     values(clinic,'09120000000','prospect_intro','test','test',original);
    raise exception 'blacklist retried';
  exception when unique_violation then null; end;
  update public.sms_messages set provider_status='نرسیده (کد 2)' where id=original;
  begin
    insert into public.sms_messages(customer_id,recipient,source,sender,message_text,retry_of)
      values(clinic,'09120000001','prospect_intro','test','test',original);
    raise exception 'different recipient allowed';
  exception when unique_violation then null; end;
  insert into public.sms_messages(customer_id,recipient,source,sender,message_text,retry_of)
    values(clinic,'09120000000','prospect_intro','test','test',original) returning id into child;
  update public.sms_messages set request_success=true,delivery_status='delivered' where id=child;
  begin
    insert into public.sms_messages(customer_id,recipient,source,sender,message_text,retry_of)
     values(clinic,'09120000000','prospect_intro','test','test',original);
    raise exception 'duplicate retry';
  exception when unique_violation then null; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  begin
    insert into public.sms_messages(recipient,source,sender,message_text,retry_of)
     values('09120000000','manual','test','test',original);
    raise exception 'foreign retry';
  exception when unique_violation then null; end;
end; $$;
rollback;
