begin;
insert into auth.users (id) values ('20000000-0000-4000-8000-000000000001');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
insert into public.customers (name, province, city, address, status, customer_code) values
  ('holoo arabic letters', 'اذربايجان غربي', null, null, 'active', 'P1'),
  ('city beats province', 'فارس', 'ياسوج', null, 'active', 'P2'),
  ('kohgiluyeh typo', 'کهگيلوو بوير احمد', null, null, 'active', 'P3'),
  ('address only', null, null, 'بندر عباس/خيابان شهيد خراساني', 'active', 'P4'),
  ('street name is not a province', null, null, 'بلوار گلستان، خلیج فارس پلاک ۲', 'active', 'P5'),
  ('province word first in address', null, null, 'فارس -فراشبند -خيابان انقلاب', 'active', 'P6'),
  ('Shiraz suburb', null, 'شهرک گلستان', null, 'active', 'P7'),
  ('nothing known', null, null, null, 'active', 'P8'),
  ('pasted prospect', null, 'شیراز', null, 'prospect', 'P9');
do $$
declare got text;
begin
  select string_agg(customer_code || '=' || coalesce(province_resolved, '-') || case when province_from_address then '*' else '' end, ' ' order by customer_code)
    into got from public.customers where customer_code like 'P%';
  if got is distinct from 'P1=آذربایجان غربی P2=کهگیلویه و بویراحمد P3=کهگیلویه و بویراحمد P4=هرمزگان* P5=-'
     ' P6=فارس* P7=فارس P8=- P9=فارس' then
    raise exception 'Unexpected provinces: %', got;
  end if;
  update public.customers set address = 'تهران، ونک' where customer_code = 'P8';
  if (select province_resolved from public.customers where customer_code = 'P8') is distinct from 'تهران' then
    raise exception 'Edited address was not resolved';
  end if;
end $$;
rollback;
