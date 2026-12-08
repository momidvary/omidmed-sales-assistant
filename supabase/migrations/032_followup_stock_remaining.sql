-- Keep the existing CRM outcome history, with a specific customer-reported stock response.
alter table public.followups
  drop constraint if exists followups_outcome_check,
  add constraint followups_outcome_check check (outcome in (
    'no_answer', 'requested_price', 'no_need', 'order_placed', 'follow_up_later',
    'payment_pending', 'lost', 'other', 'stock_remaining'
  ));
