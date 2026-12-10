begin;

create table public.prospect_intro_templates (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  message_text text not null check (char_length(btrim(message_text)) between 1 and 1500)
);

alter table public.prospect_intro_templates enable row level security;
revoke all on public.prospect_intro_templates from public, anon, authenticated;
grant select, insert, update on public.prospect_intro_templates to authenticated;

create policy "Team manages its prospect introduction template"
  on public.prospect_intro_templates for all to authenticated
  using (owner_id = (select public.current_owner_id()))
  with check (owner_id = (select public.current_owner_id()));

commit;
