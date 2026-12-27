-- Avoid fetching thousands of buyer IDs on every seller desk visit.
create view public.sales_reference_catalog with (security_invoker=true) as
select owner_id, article_code, min(product_name) as product_name
from public.sales_reference_goods
group by owner_id, article_code
having min(product_name)=max(product_name);
revoke all on public.sales_reference_catalog from public,anon,authenticated;
grant select on public.sales_reference_catalog to authenticated;
