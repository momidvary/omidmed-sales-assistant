-- A reminder is not proof of a conversation, a quote or a sale.
-- Only a newly confirmed introduction can create this reminder.
create function public.schedule_delivered_intro() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.customers c
  set lead_stage = 'contacted',
      next_followup_at = coalesce(c.next_followup_at,
        (((now() at time zone 'Asia/Tehran')::date + 3) + time '10:00') at time zone 'Asia/Tehran')
  where c.id = new.customer_id and c.owner_id = new.owner_id
    and c.status = 'prospect' and c.archived_at is null
    and coalesce(c.lead_stage,'new') = 'new'
    and public.intro_mobile(c.phone) = public.intro_mobile(new.recipient)
    and (c.daily_sms_hidden_through is null or c.daily_sms_hidden_through < (now() at time zone 'Asia/Tehran')::date)
    and not exists (select 1 from public.followups f where f.owner_id = new.owner_id
        and f.customer_id = c.id and f.followup_at >= new.created_at)
    and not exists (select 1 from public.sales_opportunities o where o.owner_id = new.owner_id
        and o.customer_id = c.id and o.status in ('open','on_hold'));
  return new;
end;
$$;
revoke all on function public.schedule_delivered_intro() from public, anon, authenticated;
create trigger schedule_delivered_intro after update of delivery_status on public.sms_messages
  for each row when (new.source = 'prospect_intro' and new.request_success
    and new.delivery_status = 'delivered' and old.delivery_status in ('accepted','unknown')
    and new.provider_rec_id ~ '^[1-9][0-9]{3,18}$')
  execute function public.schedule_delivered_intro();

alter table public.followups add column desk_result text
  check (desk_result in ('price','promise','later','stock','decline','bought','unanswered'));

-- Serialize sellers on the customer. A stale card cannot override another seller's decision.
-- Reuse the CRM mutation and its existing opportunity trigger in the same transaction.
create function public.record_desk_result(
  p_request uuid, p_customer uuid, p_version timestamptz, p_result text,
  p_channel text, p_days integer, p_note text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  team uuid := public.current_owner_id();
  person public.customers%rowtype;
  due_at timestamptz;
  outcome_key text;
  saved jsonb;
  entry uuid;
begin
  if team is null or coalesce(public.current_team_role(),'') not in ('owner','secretary')
    or auth.jwt()->'app_metadata'->>'workshop_only' = 'true' then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_request is null or coalesce(p_channel,'') not in ('phone','sms','whatsapp','in_person','other')
    or coalesce(p_result,'') not in ('price','promise','later','stock','decline','bought','unanswered')
    or length(coalesce(p_note,'')) > 700 then
    raise exception 'Invalid desk entry' using errcode = '22023';
  end if;
  if p_result not in ('decline','bought') then
    if coalesce(p_days,0) not between 1 and 365 then
      raise exception 'Invalid followup day' using errcode = '22023';
    end if;
    due_at := (((now() at time zone 'Asia/Tehran')::date + p_days) + time '10:00') at time zone 'Asia/Tehran';
  end if;
  select * into person from public.customers
    where owner_id = team and id = p_customer and archived_at is null for update;
  if not found or person.updated_at is distinct from p_version or person.status = 'lost' then
    raise exception 'Stale desk entry' using errcode = 'P0002';
  end if;
  outcome_key := case p_result
    when 'bought' then 'order_placed'
    when 'price' then 'requested_price'
    when 'stock' then 'stock_remaining'
    when 'decline' then case when person.status='prospect' then 'lost' else 'no_need' end
    when 'unanswered' then 'no_answer'
    else 'follow_up_later' end;
  saved := public.record_customer_followup(p_request,p_customer,p_channel,outcome_key,p_note,due_at,null);
  entry := (saved->>'followup_id')::uuid;
  update public.followups set desk_result=p_result
    where id=entry and customer_id=p_customer and owner_id=team and desk_result is null
      and outcome=outcome_key and created_by=auth.uid() and created_at >= transaction_timestamp();
  if not found then raise exception 'Stale request' using errcode='P0002'; end if;

  update public.customers set
    lead_stage = case
      when p_result='promise' then 'decision'
      when p_result in ('unanswered','later','stock') and person.status='prospect'
        then case when person.lead_stage in ('interested','quoted','decision') then person.lead_stage else 'contacted' end
      else lead_stage end,
    daily_sms_hidden_through = case when p_result='decline' then 'infinity'::date else daily_sms_hidden_through end
  where owner_id=team and id=p_customer;
  if p_result in ('promise','later','stock','unanswered','decline') then
    update public.sales_opportunities set next_followup_at=due_at,last_contact_at=now(),
      status=case when p_result='decline' then 'lost' when p_result='stock' then 'on_hold' else status end,
      lost_reason=case when p_result='decline' then 'other' else lost_reason end
    where owner_id=team and customer_id=p_customer and status in ('open','on_hold');
  end if;
  return entry;
end;
$$;
revoke all on function public.record_desk_result(uuid,uuid,timestamptz,text,text,integer,text) from public,anon;
grant execute on function public.record_desk_result(uuid,uuid,timestamptz,text,text,integer,text) to authenticated;
