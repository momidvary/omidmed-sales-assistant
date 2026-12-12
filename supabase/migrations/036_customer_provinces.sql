begin;

-- Holoo sends province names in many spellings (Arabic ي/ك, missing آ, cities
-- typed as provinces, typos) and leaves a third of customers without one.
-- province_resolved holds one of the 31 official province names, found from
-- the city field first (Holoo often has «فارس / یاسوج»), then the province
-- field, then the first place name in the address. The raw Holoo values are never changed.

create function public.fa_fold(raw text) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select btrim(regexp_replace(
    translate(raw, 'يكىةۀأإآؤئ‌ـ', 'یکیههاااوی'),
    '[^ء-يپچژکگی]+', ' ', 'g'))
$$;
revoke all on function public.fa_fold(text) from public, anon;
grant execute on function public.fa_fold(text) to authenticated, service_role;

create table public.iran_place_names (
  place_key text primary key,
  province text not null,
  -- Names that are also common street or office names («خلیج فارس»،
  -- «بلوار گلستان»، «دفتر مرکزی») count in an address or city only as its first word.
  address_ok boolean not null
);
alter table public.iran_place_names enable row level security;
revoke all on public.iran_place_names from public, anon, authenticated;
grant select on public.iran_place_names to authenticated, service_role;
create policy "Everyone reads place names" on public.iran_place_names for select to authenticated using (true);

insert into public.iran_place_names (place_key, province, address_ok)
select distinct on (k) k, p, ok from (
  select replace(public.fa_fold(ltrim(place, '*')), ' ', '') k, p, place not like '*%' ok
  from (values
    ('آذربایجان شرقی', 'آذربایجان شرقی,تبریز,مراغه,مرند,میانه,اهر,بناب,*سراب,عجب شیر,آذرشهر,شبستر,هشترود,ملکان,جلفا,آذربایجان شرفی'),
    ('آذربایجان غربی', 'آذربایجان غربی,ارومیه,خوی,مهاباد,میاندوآب,بوکان,سلماس,نقده,پیرانشهر,سردشت,ماکو,شاهین دژ,تکاب,اشنویه'),
    ('اردبیل', 'اردبیل,پارس آباد,مشگین شهر,مشکین شهر,خلخال,گرمی'),
    ('اصفهان', 'اصفهان,کاشان,خمینی شهر,نجف آباد,شاهین شهر,شهرضا,فولادشهر,مبارکه,زرین شهر,گلپایگان,خوانسار,نطنز,اردستان,نایین,فلاورجان,سمیرم,آران و بیدگل,دهاقان,فریدونشهر'),
    ('البرز', '*البرز,کرج,فردیس,نظرآباد,هشتگرد,اشتهارد,محمدشهر,ماهدشت'),
    ('ایلام', 'ایلام,دهلران,آبدانان,دره شهر'),
    ('بوشهر', 'بوشهر,برازجان,گناوه,کنگان,جم,عسلویه,دیلم,خورموج,اهرم'),
    ('تهران', 'تهران,اسلامشهر,شهریار,ورامین,ملارد,پاکدشت,رباط کریم,دماوند,پردیس,قرچک,بهارستان,شهر ری,فیروزکوه,پیشوا,لواسان,رودهن,بومهن,نیاوران,جماران,تجریش,سعادت آباد,شهرک غرب,ونک,پونک,نارمک,تهرانپارس'),
    ('چهارمحال و بختیاری', 'چهارمحال و بختیاری,چهارمحال بختیاری,چهار محال و بختیاری,چهار محال بختیاری,شهرکرد,بروجن,فارسان,لردگان,هفشجان'),
    ('خراسان جنوبی', 'خراسان جنوبی,بیرجند,قائن,فردوس,طبس,نهبندان'),
    ('خراسان رضوی', 'خراسان رضوی,مشهد,نیشابور,سبزوار,تربت حیدریه,قوچان,کاشمر,تربت جام,چناران,گناباد,فریمان,تایباد,سرخس'),
    ('خراسان شمالی', 'خراسان شمالی,بجنورد,شیروان,اسفراین,جاجرم'),
    ('خوزستان', 'خوزستان,اهواز,آبادان,دزفول,اندیمشک,خرمشهر,بهبهان,ماهشهر,بندر ماهشهر,ایذه,شوشتر,مسجد سلیمان,رامهرمز,امیدیه,باغملک,هندیجان,شادگان,سوسنگرد,رامشیر,هویزه'),
    ('زنجان', 'زنجان,ابهر,خرمدره,قیدار,خدابنده'),
    ('سمنان', 'سمنان,شاهرود,دامغان,گرمسار,مهدیشهر'),
    ('سیستان و بلوچستان', 'سیستان و بلوچستان,سیستان بلوچستان,زاهدان,زابل,چابهار,ایرانشهر,خاش,سراوان,نیکشهر'),
    ('فارس', '*فارس,*فلرس,شیراز,مرودشت,جهرم,فسا,کازرون,داراب,لار,لامرد,آباده,اقلید,نی ریز,نیریز,فیروزآباد,استهبان,سپیدان,صدرا,زرقان,گراش,خرامه,قیر,کوار,ارسنجان,سروستان,بوانات,خنج,زرین دشت,بختگان,طشک,عفیف آباد,معالی آباد,فرهنگ شهر,قصردشت,شهرک گلستان,سعادت شهر,قائمیه,فراشبند,ممسنی,کامفیروز,بیضا'),
    ('قزوین', 'قزوین,تاکستان,آبیک,بوئین زهرا,اقبالیه'),
    ('قم', 'قم'),
    ('کردستان', '*کردستان,سنندج,سقز,مریوان,بانه,قروه,بیجار,کامیاران,دیواندره'),
    ('کرمان', 'کرمان,رفسنجان,سیرجان,جیرفت,بم,زرند,کهنوج,شهربابک,*بافت,بردسیر,راور'),
    ('کرمانشاه', 'کرمانشاه,هرسین,سنقر,کنگاور,جوانرود,پاوه,سرپل ذهاب,قصر شیرین'),
    ('کهگیلویه و بویراحمد', 'یاسوج,دهدشت,دوگنبدان,گچساران,سی سخت,لیکک'),
    ('گلستان', '*گلستان,گرگان,گنبد کاووس,گنبد,علی آباد کتول,آق قلا,کردکوی,بندر ترکمن,آزادشهر,مینودشت,کلاله,بندر گز,رامیان'),
    ('گیلان', 'گیلان,رشت,انزلی,بندر انزلی,لاهیجان,لنگرود,آستارا,تالش,رودسر,آستانه اشرفیه,صومعه سرا,فومن,رودبار,منجیل,هشتپر,ماسال,سیاهکل'),
    ('لرستان', 'لرستان,خرم آباد,بروجرد,دورود,الیگودرز,کوهدشت,ازنا,الشتر,پلدختر'),
    ('مازندران', 'مازندران,ساری,بابل,آمل,قائمشهر,قائم شهر,بابلسر,تنکابن,چالوس,نوشهر,بهشهر,رامسر,نکا,محمودآباد,جویبار,فریدونکنار,کلاردشت'),
    ('مرکزی', '*مرکزی,اراک,ساوه,خمین,محلات,دلیجان,شازند,تفرش,آشتیان,کمیجان'),
    ('هرمزگان', 'هرمزگان,بندرعباس,بندر عباس,قشم,کیش,میناب,بندر لنگه,جاسک,رودان,بستک,پارسیان,سیریک'),
    ('همدان', 'همدان,ملایر,نهاوند,تویسرکان,اسدآباد,کبودرآهنگ,رزن'),
    ('یزد', 'یزد,میبد,بافق,مهریز,تفت,ابرکوه,اشکذر,زارچ,حمیدیا')
  ) as v(p, places), unnest(string_to_array(places, ',')) as place
) t order by k, p;


-- Returns the province of the first place name in the text. Longer names win
-- at the same position, so «بندر عباس» beats «بندر» and «کرمانشاه» stays
-- distinct from «کرمان». Kohgiluyeh is spelled too many ways to list.
create function public.find_province(raw text, in_address boolean default false) returns text
language plpgsql stable parallel safe set search_path = '' as $$
declare
  words text[] := array_remove(string_to_array(public.fa_fold(raw), ' '), '');
  found text;
  n int;
begin
  if raw is null then return null; end if;
  for i in 1 .. coalesce(array_length(words, 1), 0) loop
    if words[i] ~ '^(کهگیل|کهکیل|کهکل|کهگل)' then return 'کهگیلویه و بویراحمد'; end if;
    for n in reverse 4 .. 1 loop
      continue when i + n - 1 > array_length(words, 1);
      select p.province into found from public.iran_place_names p
        where p.place_key = array_to_string(words[i : i + n - 1], '') and (p.address_ok or not in_address or i = 1);
      if found is not null then return found; end if;
    end loop;
  end loop;
  return null;
end;
$$;
revoke all on function public.find_province(text, boolean) from public, anon;
grant execute on function public.find_province(text, boolean) to authenticated, service_role;

alter table public.customers
  add column province_resolved text,
  add column province_from_address boolean not null default false;

create function public.resolve_customer_province() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  from_fields text := coalesce(public.find_province(new.city, true), public.find_province(new.province));
begin
  new.province_resolved := coalesce(from_fields, public.find_province(new.address, true));
  new.province_from_address := from_fields is null and new.province_resolved is not null;
  return new;
end;
$$;
revoke all on function public.resolve_customer_province() from public, anon, authenticated;

create trigger customers_resolve_province
  before insert or update of province, city, address on public.customers
  for each row execute function public.resolve_customer_province();

-- Backfill without touching updated_at, which tracks real edits.
alter table public.customers disable trigger customers_set_updated_at;
update public.customers set province = province;
alter table public.customers enable trigger customers_set_updated_at;

create index customers_province_resolved_idx on public.customers (owner_id, province_resolved)
  where archived_at is null;

commit;
