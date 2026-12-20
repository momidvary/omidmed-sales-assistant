-- Disposable CI database only. Exercise the service-only action boundary.
begin;
insert into auth.users (id) values
 ('11000000-0000-4000-8000-000000000001'), ('11000000-0000-4000-8000-000000000002');
insert into public.customers(id, owner_id, name) values
 ('11000000-0000-4000-8000-000000000003','11000000-0000-4000-8000-000000000001','Workshop sample');
insert into public.invoices (id,owner_id,customer_id,invoice_date,invoice_number,external_key,source,holo_fac_type)
values ('11000000-0000-4000-8000-000000000004','11000000-0000-4000-8000-000000000001',
 '11000000-0000-4000-8000-000000000003',current_date-2,'123','wk_123','holo_agent','F');
insert into public.workshop_settings(owner_id,first_day) select id,current_date-2 from auth.users
 where id in ('11000000-0000-4000-8000-000000000001','11000000-0000-4000-8000-000000000002');
do $$
begin
 if exists(select from pg_proc where pronamespace='public'::regnamespace and
   proname in ('read_workshop_tapin','save_workshop_tapin','commit_workshop','workshop_set_first_day')
   and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('anon',oid,'execute')))
   or has_table_privilege('authenticated','public.workshop_book','select')
   or has_table_privilege('authenticated','public.workshop_settings','select')
   then raise exception 'Unexpected workshop access'; end if;
end $$;
-- Standalone Postgres does not inherit hosted Supabase service grants.
grant select,update on public.invoices to service_role;
grant execute on function public.current_owner_id() to service_role;
set local role service_role;
do $$
declare
 o uuid := '11000000-0000-4000-8000-000000000001';
 other_team uuid := '11000000-0000-4000-8000-000000000002';
 i uuid := '11000000-0000-4000-8000-000000000004';
 ts timestamptz;
begin
 select updated_at into ts from public.invoices where owner_id=o and id=i;
 if public.commit_workshop(other_team,i,ts,0,'a','{}',false) then raise exception 'Wrong owner'; end if;
 if not public.commit_workshop(o,i,ts,0,'a','{}',true) then raise exception 'Missing first edit'; end if;
 select updated_at into ts from public.invoices where owner_id=o and id=i;
 if public.commit_workshop(o,i,ts,0,'a','{}',false) or public.commit_workshop(o,i,ts,1,'a','{}',true)
 or public.commit_workshop(o,i,ts,1,'changed','{}',false)
 or public.commit_workshop(o,i,ts-interval '1 second',1,'a','{}',false)
 then raise exception 'Repeated or stale edit'; end if;
 if not public.commit_workshop(o,i,ts,1,'a','{}',false) then raise exception 'Missing second edit'; end if;
 if public.workshop_set_first_day(o,current_date) then raise exception 'Hid work'; end if;
 if not public.workshop_set_first_day(o,current_date-5) then raise exception 'Could not extend history'; end if;
end $$;
rollback;
