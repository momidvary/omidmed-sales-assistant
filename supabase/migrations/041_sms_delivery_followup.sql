begin;

alter table public.sms_messages
  add column delivery_checked_at timestamptz,
  add column retry_of uuid,
  add constraint sms_retry_same_team_fk foreign key (retry_of,owner_id)
    references public.sms_messages(id,owner_id) on delete set null (retry_of);

create unique index sms_single_retry on public.sms_messages(owner_id,retry_of) where retry_of is not null;
create index sms_receipts_due on public.sms_messages(owner_id,delivery_checked_at,created_at)
  where request_success and delivery_status in ('accepted','unknown') and provider_rec_id is not null;

-- The original stays in the queue guard, even when it did not arrive.
-- Only a linked, validated second attempt may share the same recipient.
create unique index sms_intro_original_unique on public.sms_messages(owner_id,recipient)
  where source='prospect_intro' and retry_of is null and (request_success or delivery_status='unknown');
drop index public.sms_messages_prospect_intro_recipient_unique;

create function public.guard_sms_retry() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare original public.sms_messages%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('intro contact:' || new.owner_id::text,0));
  select * into original from public.sms_messages
    where owner_id=new.owner_id and id=new.retry_of for update;
  if not found or original.retry_of is not null
    or original.created_at < now() - interval '7 days'
    or original.mode = 'pattern' or new.mode = 'pattern'
    or new.source not in ('prospect_intro','customer','manual') or new.source <> original.source
    or new.request_success or new.delivery_status <> 'unknown'
    or original.customer_id is distinct from new.customer_id
    or public.intro_mobile(new.recipient) is null
    or public.intro_mobile(original.recipient) is distinct from public.intro_mobile(new.recipient)
    or not (
      (original.delivery_status = 'undelivered' and original.request_success
         and coalesce(original.provider_rec_id,'') ~ '^[1-9][0-9]{3,18}$'
         and coalesce(original.provider_status,'') ~ '[(]کد (2|16)[)]$')
      or (original.delivery_status = 'rejected' and not original.request_success
         and original.provider_rec_id is null and coalesce(original.provider_status,'') ~ '[(]کد (2|6|11|14)[)]$')
    )
    or coalesce(original.provider_status,'') ~ '(مسدود|لیست سیاه|بلک.?لیست)'
    or (new.customer_id is not null and not exists (
      select 1 from public.customers c where c.owner_id=new.owner_id and c.id=new.customer_id
        and c.archived_at is null and public.intro_mobile(c.phone)=public.intro_mobile(new.recipient)
        and (new.source <> 'prospect_intro' or (c.status='prospect' and coalesce(c.lead_stage,'new')='new'))
    ))
    or exists (
      select 1 from public.sms_messages m where m.owner_id=new.owner_id and m.id<>original.id
        and (m.customer_id=new.customer_id or public.intro_mobile(m.recipient)=public.intro_mobile(new.recipient))
        and (m.created_at>=original.created_at or m.delivery_status='unknown'
          or (m.source='prospect_intro' and m.provider_status like '%(کد 35)'))
    )
    then raise exception 'Retry unavailable' using errcode='23505';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_sms_retry() from public,anon,authenticated;
create trigger guard_sms_retry before insert on public.sms_messages
  for each row when (new.retry_of is not null) execute function public.guard_sms_retry();

create or replace function public.guard_prospect_intro_contact() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('intro contact:' || new.owner_id::text, 0));
  if exists (select 1 from public.sms_messages s where s.owner_id = new.owner_id
    and s.id is distinct from new.retry_of
    and (s.request_success or s.delivery_status='unknown' or s.provider_status like '%(کد 35)%'
      or (s.source='prospect_intro' and s.retry_of is not null))
    and (s.customer_id = new.customer_id or public.intro_mobile(s.recipient) = public.intro_mobile(new.recipient))) then
    raise exception 'Contact already messaged or pending' using errcode = '23505';
  end if;
  return new;
end;
$$;

commit;
