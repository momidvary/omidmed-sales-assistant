import Link from "next/link";

import AppShell from "@/components/app-shell";
import SingleSmsComposer from "@/components/sms/single-sms-composer";
import { normalizeSearchText } from "@/lib/search/normalize";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { readHistory } from "@/lib/supabase/read-history";
import { createClient } from "@/lib/supabase/server";

import sales from "../sales.module.css";
import styles from "./intro.module.css";
import IntroTemplateEditor from "./template-editor";
import { SUGGESTED_INTRO_SMS } from "./intro-copy";

const path = "/sales/intro";
const noCity = "شهر ثبت نشده";
const number = new Intl.NumberFormat("fa-IR");

type Prospect = {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  lead_source: string | null;
};

type Introduction = {
  recipient: string;
  request_success: boolean;
  delivery_status: string;
};

export default async function ProspectIntroductions({ searchParams }: {
  searchParams: Promise<{ city?: string; ready?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const [customers, introductions, template] = await Promise.all([
    readHistory<Prospect>((from, to) => supabase.from("customers")
      .select("id,name,phone,city,lead_source")
      .eq("status", "prospect").is("archived_at", null)
      .or("lead_stage.is.null,lead_stage.eq.new")
      .order("created_at").order("id").range(from, to)),
    readHistory<Introduction>((from, to) => supabase.from("sms_messages")
      .select("recipient,request_success,delivery_status").eq("source", "prospect_intro")
      .or("request_success.eq.true,delivery_status.eq.unknown").order("id").range(from, to)),
    supabase.from("prospect_intro_templates").select("message_text").maybeSingle(),
  ]);
  const defaultText = template.data?.message_text ?? SUGGESTED_INTRO_SMS;
  const failed = customers.error || introductions.error;
  const byMobile = new Map(introductions.rows.map(row => [row.recipient, row]));
  const grouped = new Map<string, { city: string; leads: Prospect[] }>();
  for (const customer of customers.rows) {
    const city = customer.city?.trim() || noCity;
    const key = normalizeSearchText(city);
    const group = grouped.get(key) ?? { city, leads: [] };
    group.leads.push(customer);
    grouped.set(key, group);
  }
  const groups = [...grouped].sort((a, b) => a[1].city.localeCompare(b[1].city, "fa"));
  const city = typeof params.city === "string" && grouped.has(params.city) ? params.city : "";
  const readyOnly = params.ready === "1";
  const visible = groups.filter(([key]) => !city || key === city).map(([key, group]) => {
    const leads = group.leads.filter(lead => {
      const mobile = normalizeIranMobile(lead.phone);
      return !readyOnly || (mobile && !byMobile.has(mobile));
    });
    return { key, city: group.city, leads };
  }).filter(group => group.leads.length);

  return (
    <AppShell active="sales" title="پیامک معرفی به کلینیک‌ها" subtitle="کلینیک‌های تازه برای اولین ارتباط، به تفکیک شهر">
      {template.error ? (
        <p role="alert" className={sales.error}>متن ذخیره‌شده خوانده نشد. فعلاً متن پیشنهادی برنامه در کارت‌ها نمایش داده می‌شود.</p>
      ) : <IntroTemplateEditor initialText={defaultText} />}
      <form className={styles.filters} method="get" action={path}>
        <label>شهر
          <select name="city" defaultValue={city}>
            <option value="">همهٔ شهرها</option>
            {groups.map(([key, group]) => <option key={key} value={key}>{group.city}</option>)}
          </select>
        </label>
        <label className={styles.checkbox}><input type="checkbox" name="ready" value="1" defaultChecked={readyOnly} /> فقط آمادهٔ پیامک معرفی</label>
        <button type="submit">نمایش</button>
        <Link href="/sales">قیف فروش</Link>
      </form>

      {failed ? (
        <p role="alert" className={sales.error}>فهرست کلینیک‌ها یا وضعیت ارسال خوانده نشد. صفحه را دوباره باز کنید.</p>
      ) : visible.length === 0 ? (
        <p className={sales.success}>کلینیکی با این فیلتر پیدا نشد.</p>
      ) : visible.map(group => (
        <section key={group.key} className={styles.group}>
          <h2>{group.city} <span>{number.format(group.leads.length)} پرونده</span></h2>
          <div className={styles.cards}>
            {group.leads.map(lead => {
              const mobile = normalizeIranMobile(lead.phone);
              const intro = mobile ? byMobile.get(mobile) : null;
              const source = lead.lead_source && /^https?:\/\//i.test(lead.lead_source) ? lead.lead_source : null;
              const status = intro?.delivery_status === "delivered" ? "تحویل‌شده"
                : intro?.delivery_status === "undelivered" ? "به گوشی نرسیده"
                : intro?.request_success ? "پذیرفته‌شده توسط سامانهٔ پیامک"
                : intro ? "نتیجهٔ ارسال در انتظار بررسی"
                : mobile ? "آمادهٔ پیامک معرفی" : "موبایل ثبت نشده";
              return (
                <article key={lead.id} className={styles.card}>
                  <h3><Link href={`/customers/${lead.id}`}>{lead.name}</Link></h3>
                  {lead.phone && <b dir="ltr">{lead.phone}</b>}
                  <small>{status}</small>
                  <div className={styles.actions}>
                    {source && <a href={source} target="_blank" rel="noreferrer">منبع شماره</a>}
                    <Link href={`/customers/${lead.id}#followup-form`}>ثبت نتیجه</Link>
                  </div>
                  {mobile && !intro && <SingleSmsComposer customerId={lead.id} customerName={lead.name}
                    phone={mobile} source="prospect_intro" defaultText={defaultText} compact />}
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </AppShell>
  );
}
