-- OmidMed Sales Assistant
-- 033: Bank transactions from SMS.
--
-- An SMS forwarder app on the owner's phone posts every bank SMS to
-- /api/bank/sms. Each SMS is kept in bank_sms_messages (so one that could
-- not be read can be checked later) and, when read, becomes a
-- bank_transactions row with source = 'sms'. When the monthly statement is
-- imported later, the statement row replaces the SMS row's details instead
-- of adding a second copy (same kind, amount, balance and day).
--
-- Several accounts in several banks send SMS; bank_accounts gives each one
-- a name the owner chooses (e.g. the company account).
--
-- A deposit whose amount matches exactly one customer's recent invoice is
-- confirmed automatically (category_source = 'auto') and can be sent back
-- to review like any other.

begin;

-- =========================================================
-- 1) Accounts
-- =========================================================
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid()
    references auth.users(id) on delete cascade,
  bank text not null check (bank ~ '^[a-z_]{2,20}$'),
  account_no text not null check (length(account_no) between 1 and 40),
  label text check (label is null or length(label) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, bank, account_no)
);

-- =========================================================
-- 2) Received SMS
-- =========================================================
create table if not exists public.bank_sms_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid()
    references auth.users(id) on delete cascade,
  sender text check (sender is null or length(sender) <= 60),
  body text not null check (length(body) <= 2000),
  -- sender|body: the forwarder retrying the same SMS is stored once.
  body_hash text not null,
  received_at timestamptz,
  status text not null default 'unread'
    check (status in ('unread', 'parsed', 'duplicate', 'ignored')),
  reason text check (reason is null or length(reason) <= 40),
  transaction_id uuid,
  created_at timestamptz not null default now(),
  unique (owner_id, body_hash)
);

create index if not exists bank_sms_messages_owner_created_idx
  on public.bank_sms_messages (owner_id, created_at desc);

-- =========================================================
-- 3) Transactions: where they came from
-- =========================================================
alter table public.bank_transactions
  add column if not exists source text not null default 'statement',
  add column if not exists sms_message_id uuid;

alter table public.bank_transactions
  drop constraint if exists bank_transactions_source_check;
alter table public.bank_transactions
  add constraint bank_transactions_source_check
  check (source in ('statement', 'sms'));

alter table public.bank_transactions
  drop constraint if exists bank_transactions_category_source_check;
alter table public.bank_transactions
  add constraint bank_transactions_category_source_check
  check (category_source in ('fee', 'rule', 'manual', 'auto'));

-- The statement import looks SMS rows up by these.
create index if not exists bank_transactions_owner_sms_match_idx
  on public.bank_transactions (owner_id, kind, amount_rial, tx_date)
  where source = 'sms';

-- =========================================================
-- 4) Row level security
-- =========================================================
alter table public.bank_accounts enable row level security;
alter table public.bank_sms_messages enable row level security;

drop policy if exists "Owner manages own bank accounts" on public.bank_accounts;
create policy "Owner manages own bank accounts"
on public.bank_accounts for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

drop policy if exists "Owner manages own bank sms" on public.bank_sms_messages;
create policy "Owner manages own bank sms"
on public.bank_sms_messages for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

revoke all on table public.bank_accounts from anon;
revoke all on table public.bank_sms_messages from anon;
grant select, insert, update, delete on table public.bank_accounts to authenticated;
grant select, insert, update, delete on table public.bank_sms_messages to authenticated;

drop trigger if exists bank_accounts_set_updated_at on public.bank_accounts;
create trigger bank_accounts_set_updated_at
before update on public.bank_accounts
for each row execute function public.set_updated_at();

-- The SMS receiver runs on the server with the service role.
grant execute on function public.confirm_bank_deposit(uuid, uuid, uuid[]) to service_role;

commit;
