-- Save a new inbound conversation and the seller's first decision together.
-- Never create a "new" lead that could enter the introduction queue.
create function public.record_desk_inbound(
  p_request uuid, p_mobile text, p_name text, p_city text, p_via text,
  p_result text, p_channel text, p_days integer, p_note text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  team uuid := public.current_owner_id();
  person uuid;
  version timestamptz;
begin
  if team is null or coalesce(public.current_team_role(),'') not in ('owner','secretary')
    or auth.jwt()->'app_metadata'->>'workshop_only' = 'true' then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_request is null or p_mobile is null or p_mobile !~ '^09[0-9]{9}$'
    or length(trim(coalesce(p_name,''))) not between 1 and 180
    or length(coalesce(p_city,'')) > 100 or length(trim(coalesce(p_via,''))) not between 1 and 32
    or p_result='unanswered' then
    raise exception 'Invalid inbound contact' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('desk inbound:' || team::text || ':' || p_mobile, 0));
  -- Include archived and lost files, imported numbers and multi-number phone fields.
  if exists (
    select 1 from public.customers c where c.owner_id=team and (
      public.intro_mobile(c.normalized_phone)=p_mobile or public.intro_mobile(c.phone)=p_mobile
      or regexp_replace(translate(coalesce(c.phone,''),'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789'),
            '[^0-9]','','g') like '%' || right(p_mobile,10) || '%'
    )
  ) then
    raise exception 'Customer already exists' using errcode = '23505';
  end if;
  insert into public.customers(owner_id, customer_code, name, phone, normalized_phone, city, status, lead_stage, lead_source)
  values(team, 'MANUAL-' || p_request::text, trim(p_name), p_mobile, p_mobile, nullif(trim(p_city),''),
         'prospect', 'contacted', 'ارتباط ورودی · ' || trim(p_via))
  returning id, updated_at into person, version;

  perform public.record_desk_result(p_request,person,version,p_result,p_channel,p_days,p_note);
  return person;
end;
$$;
revoke all on function public.record_desk_inbound(uuid,text,text,text,text,text,text,integer,text) from public, anon;
grant execute on function public.record_desk_inbound(uuid,text,text,text,text,text,text,integer,text) to authenticated;

-- Keep the existing SMS bookkeeping contract from 024 / 028.
create or replace function public.record_sms_crm_outcome(
  p_sms_message_id uuid,
  p_next_followup_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid := public.current_owner_id();
  v_due timestamptz;
  v_message public.sms_messages%rowtype;
begin
  if v_owner_id is null or coalesce(public.current_team_role(),'') not in ('owner','secretary')
    or auth.jwt()->'app_metadata'->>'workshop_only' = 'true' then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  select * into v_message
  from public.sms_messages
  where id = p_sms_message_id and owner_id = v_owner_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'SMS message not found';
  end if;
  if not v_message.request_success then
    raise exception using errcode = '22023', message = 'SMS was not accepted';
  end if;
  if v_message.crm_recorded_at is not null then
    return false;
  end if;

  if v_message.customer_id is not null then
    -- Serialize with record_desk_result. Keep the date only if the most
    -- recent human decision is still the customer's active reminder.
    select next_followup_at into v_due from public.customers
      where owner_id=v_owner_id and id=v_message.customer_id for update;
    if v_due is not null and (
      select f.desk_result is not null and f.next_followup_at=v_due
      from public.followups f
      where f.owner_id=v_owner_id and f.customer_id=v_message.customer_id
        and (f.channel is distinct from 'sms' or f.notes is distinct from 'SMS accepted by provider')
      order by f.followup_at desc, f.id desc limit 1
    ) then
      p_next_followup_at := v_due;
    end if;
    insert into public.followups (
      owner_id, customer_id, channel, outcome, notes, next_followup_at,
      campaign_id, campaign_member_id, opportunity_id
    ) values (
      v_owner_id, v_message.customer_id, 'sms', 'follow_up_later',
      'SMS accepted by provider', p_next_followup_at,
      v_message.campaign_id, v_message.campaign_member_id, v_message.opportunity_id
    );
    update public.customers
    set next_followup_at = p_next_followup_at
    where id = v_message.customer_id and owner_id = v_owner_id;
  end if;
  if v_message.campaign_member_id is not null then
    update public.campaign_members
    set status = 'contacted', contacted_at = now(), next_followup_at = p_next_followup_at
    where id = v_message.campaign_member_id and owner_id = v_owner_id;
  end if;
  if v_message.opportunity_id is not null then
    update public.sales_opportunities
    set last_contact_at = now(), next_followup_at = p_next_followup_at
    where id = v_message.opportunity_id and owner_id = v_owner_id;
  end if;
  update public.sms_messages set crm_recorded_at = now()
  where id = v_message.id and owner_id = v_owner_id;
  return true;
end;
$$;
