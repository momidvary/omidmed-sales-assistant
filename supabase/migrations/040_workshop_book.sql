-- The book is used only by the authenticated server actions. No client,
-- including the packing station, can give itself approval or enqueue an SMS.
begin;
-- Provision one row for an enabled owner. The packing login is deliberately
-- NOT a CRM team member. No authenticated client has direct table access.
create table if not exists public.workshop_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  first_day date not null,
  packer_id uuid unique references auth.users(id) on delete set null,
  packer_active boolean not null default false,
  tapin_enabled boolean not null default false,
  tapin_options jsonb not null default '{}'::jsonb,
  sms_enabled boolean not null default false,
  sms_patterns jsonb not null default '{}'::jsonb,
  check (packer_id is null or packer_id <> owner_id)
);
alter table public.workshop_settings enable row level security;
revoke all on public.workshop_settings from public, anon, authenticated;
grant select,insert,update on public.workshop_settings to service_role;

-- A token is only used on the server. Bind its Vault name to the owner;
-- never accept a Vault id or a secret name from a caller.
create or replace function public.save_workshop_tapin(p_owner uuid, p_options jsonb, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  key_name text := 'workshop_tapin_' || p_owner::text;
  existing uuid;
begin
  perform 1 from public.workshop_settings where owner_id=p_owner for update;
  if not found or nullif(trim(p_options->>'shop'),'') is null then
    raise exception 'Missing workshop or shop';
  end if;
  select id into existing from vault.secrets where name=key_name;
  if nullif(trim(p_token),'') is not null then
    if existing is null then
      perform vault.create_secret(trim(p_token),key_name);
    else
      perform vault.update_secret(existing,trim(p_token));
    end if;
  elsif existing is null or not exists(
    select 1 from public.workshop_settings where owner_id=p_owner
    and tapin_options->>'shop'=p_options->>'shop'
  ) then
    raise exception 'Token required';
  end if;
  update public.workshop_settings set tapin_enabled=true, tapin_options=p_options where owner_id=p_owner;
end;
$$;
create or replace function public.read_workshop_tapin(p_owner uuid, p_shop text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.workshop_settings where owner_id=p_owner and tapin_enabled
    and tapin_options->>'shop'=p_shop) then
    return (select decrypted_secret from vault.decrypted_secrets where name='workshop_tapin_' || p_owner::text);
  end if;
  return null;
end;
$$;
revoke all on function public.save_workshop_tapin(uuid,jsonb,text), public.read_workshop_tapin(uuid,text)
  from public,anon,authenticated;
grant execute on function public.save_workshop_tapin(uuid,jsonb,text), public.read_workshop_tapin(uuid,text)
  to service_role;

create table if not exists public.workshop_book (
  owner_id uuid not null,
  invoice_id uuid not null,
  revision integer not null check (revision>0),
  signature text not null,
  task jsonb not null check (jsonb_typeof(task)='object'),
  updated_at timestamptz not null default now(),
  primary key(owner_id,invoice_id),
  foreign key(invoice_id,owner_id) references public.invoices(id,owner_id) on delete cascade
);
alter table public.workshop_book enable row level security;
revoke all on public.workshop_book from public, anon, authenticated;
grant select,insert,update on public.workshop_book to service_role;

-- A date change must not hide an invoice for which work has started.
create or replace function public.workshop_set_first_day(p_owner uuid,p_day date)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.workshop_settings where owner_id=p_owner for update;
  if not found or p_day is null or p_day>(now() at time zone 'Asia/Tehran')::date then return false; end if;
  if exists(select from public.workshop_book b join public.invoices i on i.owner_id=b.owner_id and i.id=b.invoice_id
    where b.owner_id=p_owner and i.invoice_date<p_day) then return false; end if;
  update public.workshop_settings set first_day=p_day where owner_id=p_owner;
  return true;
end;
$$;
revoke all on function public.workshop_set_first_day(uuid,date) from public,anon,authenticated;
grant execute on function public.workshop_set_first_day(uuid,date) to service_role;

-- Serialize edits across phones and the invoice sync. The first worker tick
-- and the old order sender contend for the same order_sms_at on the invoice.
create or replace function public.commit_workshop(
  p_owner uuid,p_invoice uuid,p_updated timestamptz,p_revision integer,
  p_signature text,p_task jsonb,p_claim_start boolean
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  invoice public.invoices%rowtype;
begin
  perform 1 from public.workshop_settings where owner_id=p_owner for share;
  if not found then return false; end if;
  select * into invoice from public.invoices
    where owner_id=p_owner and id=p_invoice and source='holo_agent' and holo_fac_type='F'
      and invoice_date >= (select first_day from public.workshop_settings where owner_id=p_owner)
      and holo_is_deleted is not true and updated_at=p_updated
    for update;
  if not found then return false; end if;
  if p_claim_start and (invoice.order_sms_at is not null or invoice.order_sms_status is not null)
    then return false; end if;
  if p_revision=0 then
    insert into public.workshop_book(owner_id,invoice_id,revision,signature,task)
      values(p_owner,p_invoice,1,p_signature,p_task) on conflict do nothing;
  else
    update public.workshop_book set revision=revision+1,task=p_task,updated_at=now()
      where owner_id=p_owner and invoice_id=p_invoice and revision=p_revision and signature=p_signature;
  end if;
  if not found then return false; end if;
  if p_claim_start then
    update public.invoices set order_sms_at=now(),order_sms_status='workshop_claimed'
      where owner_id=p_owner and id=p_invoice;
  end if;
  return true;
end;
$$;
revoke all on function public.commit_workshop(uuid,uuid,timestamptz,integer,text,jsonb,boolean)
  from public,anon,authenticated;
grant execute on function public.commit_workshop(uuid,uuid,timestamptz,integer,text,jsonb,boolean)
  to service_role;
commit;
