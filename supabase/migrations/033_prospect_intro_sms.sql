begin;

alter table public.sms_messages
  drop constraint if exists sms_messages_source_check,
  add constraint sms_messages_source_check check (
    source in ('manual', 'customer', 'quote', 'campaign', 'accounting', 'prospect_intro')
  );

-- Reserve the number while a request is unresolved. A definite provider
-- rejection can be retried, but an accepted SMS is never sent twice.
create unique index if not exists sms_messages_prospect_intro_recipient_unique
  on public.sms_messages (owner_id, recipient)
  where source = 'prospect_intro'
    and (request_success or delivery_status = 'unknown');

commit;
