-- Only positive-value goods lines from non-deleted Holoo sales. A renamed or ambiguous
-- SKU must be checked again before an old permission can be used.
create view public.sales_reference_goods with (security_invoker=true) as
select i.owner_id,i.customer_id,t.holo_article_code as article_code,
       min(t.product_name) as product_name
from public.invoices i join public.invoice_items t
  on t.owner_id=i.owner_id and t.invoice_id=i.id
where i.owner_id=(select public.current_owner_id())
  and (select public.current_team_role()) in ('owner','secretary')
  and (select auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true'
  and i.source in ('holo_agent','holo_qrp') and i.holo_is_deleted is not true
  and i.invoice_date <= (now() at time zone 'Asia/Tehran')::date
  and i.total_amount>0 and t.quantity>0 and t.line_total>0
  and i.customer_id is not null and nullif(trim(t.holo_article_code),'') is not null
group by i.owner_id,i.customer_id,t.holo_article_code
having min(t.product_name)=max(t.product_name);
revoke all on public.sales_reference_goods from public,anon,authenticated;
grant select on public.sales_reference_goods to authenticated;

create table public.sales_reference_permissions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_owner_id(),
  customer_id uuid not null,
  article_code text not null,
  product_name text not null,
  city text not null check(length(trim(city)) between 2 and 60),
  public_label text not null check(length(trim(public_label)) between 2 and 70
    and public_label ~ '^[آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیيكىئؤءأإۀة‌ ]+$'),
  consent_via text not null check(consent_via in ('whatsapp','phone','bale','eitaa','rubika','written','in_person','sms','instagram')),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (customer_id,owner_id) references public.customers(id,owner_id) on delete cascade
);
create unique index sales_reference_active on public.sales_reference_permissions
  (owner_id,customer_id,article_code) where revoked_at is null;
create index sales_reference_by_article on public.sales_reference_permissions
  (owner_id,article_code) where revoked_at is null;
alter table public.sales_reference_permissions enable row level security;
revoke all on public.sales_reference_permissions from public,anon,authenticated;
grant select,insert(customer_id,article_code,product_name,city,public_label,consent_via),
  update(revoked_at) on public.sales_reference_permissions to authenticated;
create policy manage_references on public.sales_reference_permissions for update to authenticated
using (owner_id=(select auth.uid()) and (select public.current_team_role())='owner'
  and (select auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true'
  and revoked_at is null)
with check (owner_id=(select auth.uid()) and (select public.current_team_role())='owner'
  and (select auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true');
create policy grant_references on public.sales_reference_permissions for insert to authenticated
with check (owner_id=(select auth.uid()) and (select public.current_team_role())='owner'
  and (select auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true'
  and exists (
    select 1 from public.sales_reference_goods g
    join public.customers c on c.owner_id=g.owner_id and c.id=g.customer_id
    where c.owner_id=sales_reference_permissions.owner_id
      and c.id=sales_reference_permissions.customer_id and c.archived_at is null and c.status='active'
      and c.city=sales_reference_permissions.city
      and g.article_code=sales_reference_permissions.article_code
      and g.product_name=sales_reference_permissions.product_name
  ));
-- Keep revoked audit rows readable for their owner (also needed for update returning).
create policy reference_history on public.sales_reference_permissions for select to authenticated
using (owner_id=(select auth.uid()) and (select public.current_team_role())='owner'
  and (select auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true');

-- Sellers cannot read the permission registry. Resolve one eligible label for
-- a specific recipient, rechecking both profiles and the invoice at use time.
create function public.sales_reference_for(p_recipient uuid,p_article text,p_product text,p_city text)
returns text language sql stable security definer set search_path='' as $$
  select r.public_label
  from public.sales_reference_permissions r
  join public.customers c on c.owner_id=r.owner_id and c.id=r.customer_id
  join public.customers d on d.owner_id=r.owner_id and d.id=p_recipient
  join public.sales_reference_goods g on g.owner_id=r.owner_id and g.customer_id=r.customer_id
    and g.article_code=r.article_code and g.product_name=r.product_name
  where r.owner_id=public.current_owner_id()
    and public.current_team_role() in ('owner','secretary')
    and (auth.jwt()->'app_metadata'->>'workshop_only') is distinct from 'true'
    and r.revoked_at is null and r.article_code=p_article and r.product_name=p_product
    and c.archived_at is null and d.archived_at is null and c.status='active'
    and c.id<>d.id and trim(c.name)<>trim(d.name)
    and coalesce(public.intro_mobile(c.normalized_phone),public.intro_mobile(c.phone))
      <> coalesce(public.intro_mobile(d.normalized_phone),public.intro_mobile(d.phone))
    and d.city=p_city and c.city=r.city and translate(trim(c.city),'يىك','ییک')=translate(trim(d.city),'يىك','ییک')
  order by r.granted_at desc,r.id limit 1
$$;
revoke all on function public.sales_reference_for(uuid,text,text,text) from public,anon;
grant execute on function public.sales_reference_for(uuid,text,text,text) to authenticated;
