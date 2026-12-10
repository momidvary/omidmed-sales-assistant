import Link from "next/link";

import AppShell from "@/components/app-shell";
import SingleSmsComposer from "@/components/sms/single-sms-composer";
import { normalizeSearchText } from "@/lib/search/normalize";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { readHistory } from "@/lib/supabase/read-history";
import { createClient } from "@/lib/supabase/server";

import sales from "../sales.module.css";
import { INTRO_OFFERS, PAD_INTRO_SMS } from "./intro-copy";
import styles from "./intro.module.css";
import RefreshQueue from "./refresh-queue";
import IntroTemplateEditor from "./template-editor";

const path = "/sales/intro";
const noCity = "شهر ثبت نشده";
const historyPageSize = 12;
const number = new Intl.NumberFormat("fa-IR");
const date = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tehran" });

type Prospect = {
  id: string; name: string; phone: string | null; city: string | null; lead_source: string | null; lead_stage: string | null;
};
type SmsStatus = { request_success: boolean; delivery_status: string | null };
type Introduction = SmsStatus & { recipient: string };
type Lead = Prospect & { mobile: string | null; intro: Introduction | undefined; ready: boolean };

const stages: Record<string, string> = {
  contacted: "تماس اولیه",
  interested: "علاقه‌مند",
  quoted: "قیمت ارسال شد",
  decision: "در حال تصمیم",
  converted: "تبدیل‌شده",
  lost: "از دست رفته",
};

function deliveryLabel(row: SmsStatus) {
  switch (row.delivery_status) {
    case "delivered": return "تحویل شد";
    case "undelivered": return "به گوشی نرسید";
    case "failed": return "ارسال ناموفق";
    case "rejected": return "رد شد";
    default: return row.request_success ? "پذیرفته شد، در انتظار تحویل" : "نتیجهٔ ارسال نامشخص";
  }
}

function leadStatus(lead: Lead) {
  if (lead.intro) return deliveryLabel(lead.intro);
  if (lead.lead_stage && stages[lead.lead_stage]) return stages[lead.lead_stage];
  if (!lead.mobile) return "موبایل ثبت نشده";
  return lead.ready ? "در فهرست امروز" : "خارج از فهرست امروز";
}

export default async function ProspectIntroductions({ searchParams }: {
  searchParams: Promise<{ city?: string; view?: string; clinic?: string; history?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const [customers, introductions, template, queue] = await Promise.all([
    readHistory<Prospect>((from, to) => supabase.from("customers")
      .select("id,name,phone,city,lead_source,lead_stage")
      .eq("status", "prospect").is("archived_at", null)
      .order("created_at").order("id").range(from, to)),
    readHistory<Introduction>((from, to) => supabase.from("sms_messages")
      .select("recipient,request_success,delivery_status").eq("source", "prospect_intro")
      .or("request_success.eq.true,delivery_status.eq.unknown").order("id").range(from, to)),
    supabase.from("prospect_intro_templates").select("message_text").maybeSingle(),
    supabase.rpc("daily_prospect_intro_queue"),
  ]);
  const defaultText = template.data?.message_text ?? PAD_INTRO_SMS;
  const presets = INTRO_OFFERS.some(offer => offer.text === defaultText)
    ? INTRO_OFFERS
    : [...INTRO_OFFERS, { label: "متن پیش‌فرض تیم", text: defaultText }];
  const failed = customers.error || introductions.error || queue.error;
  const today = new Map((queue.data as { id: string; phone: string }[] | null ?? [])
    .map(row => [row.id, row.phone]));
  const byMobile = new Map(introductions.rows.map(row => [row.recipient, row]));
  const grouped = new Map<string, { city: string; leads: Lead[] }>();
  for (const customer of customers.rows) {
    const city = customer.city?.trim() || noCity;
    const key = normalizeSearchText(city);
    const group = grouped.get(key) ?? { city, leads: [] };
    const mobile = normalizeIranMobile(customer.phone);
    const intro = mobile ? byMobile.get(mobile) : undefined;
    const ready = Boolean(mobile && today.get(customer.id) === mobile && !intro);
    group.leads.push({ ...customer, mobile, intro, ready });
    grouped.set(key, group);
  }
  const groups = [...grouped].sort((a, b) => a[1].city.localeCompare(b[1].city, "fa"));
  const city = typeof params.city === "string" && grouped.has(params.city) ? params.city : "";
  const showAll = params.view === "all";
  const inCity = groups.filter(([key]) => !city || key === city);
  const visible = inCity.map(([key, group]) => ({
    key,
    city: group.city,
    leads: showAll ? group.leads.toSorted((a, b) => Number(b.ready) - Number(a.ready))
      : group.leads.filter(lead => lead.ready),
  })).filter(group => group.leads.length);
  // Keep the selected clinic in the message pane after it leaves the ready list.
  const selected = failed ? undefined : inCity.flatMap(([, group]) => group.leads).find(lead => lead.id === params.clinic);
  const source = selected?.lead_source && /^https?:\/\//i.test(selected.lead_source) ? selected.lead_source : null;

  const requestedPage = Number(params.history ?? "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 10_000 ? requestedPage : 1;
  const from = (page - 1) * historyPageSize;
  const query = supabase.from("sms_messages").select(
    "id,recipient,message_text,request_success,delivery_status,sent_at,created_at",
    { count: "exact" },
  );
  if (selected?.mobile) {
    query.or(`customer_id.eq.${selected.id},recipient.eq.${selected.mobile}`);
  } else if (selected) {
    query.eq("customer_id", selected.id);
  } else {
    query.eq("source", "prospect_intro");
  }
  const history = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(from, from + historyPageSize - 1);
  const pages = Math.ceil((history.count ?? 0) / historyPageSize);

  function messageLink(clinic?: string, historyPage = 1) {
    const query = new URLSearchParams();
    if (city) query.set("city", city);
    if (showAll) query.set("view", "all");
    if (clinic) query.set("clinic", clinic);
    if (historyPage > 1) query.set("history", String(historyPage));
    return `${path}${query.size ? `?${query}` : ""}#intro-messages`;
  }

  return (
    <AppShell active="sales" title="پیامک معرفی به کلینیک‌ها" subtitle="انتخاب کلینیک، آماده‌سازی پیام معرفی و بررسی وضعیت تحویل">
      <RefreshQueue />
      <div className={styles.workspace}>
        <section className={styles.panel} aria-labelledby="intro-prospects-heading">
          <header className={styles.panelHeader}>
            <h2 id="intro-prospects-heading">مشتریان بالقوه</h2>
            <Link href="/sales">قیف فروش</Link>
          </header>
          <form className={styles.filters} method="get" action={path}>
            <label>شهر
              <select name="city" defaultValue={city}>
                <option value="">همهٔ شهرها</option>
                {groups.map(([key, group]) => <option key={key} value={key}>{group.city}</option>)}
              </select>
            </label>
            <label>فهرست
              <select name="view" defaultValue={showAll ? "all" : "today"}>
                <option value="today">پیشنهادهای امروز</option>
                <option value="all">همهٔ پرونده‌ها و سوابق</option>
              </select>
            </label>
            <button type="submit">نمایش</button>
          </form>
          {!failed && !showAll && <p className={styles.hint}>
            {number.format(visible.reduce((sum, group) => sum + group.leads.length, 0))} کلینیک آماده در این نما · سهمیهٔ روزانهٔ تیم ۲۰ کلینیک است.
          </p>}
          {failed ? (
            <p role="alert" className={sales.error}>فهرست کلینیک‌ها یا وضعیت ارسال خوانده نشد.</p>
          ) : visible.length === 0 ? (
            <p className={styles.hint}>کلینیکی با این فیلتر پیدا نشد.</p>
          ) : visible.map(group => (
            <div key={group.key} className={styles.cityGroup}>
              <h3>{group.city} <span>{number.format(group.leads.length)} پرونده</span></h3>
              <ul className={styles.leadList}>
                {group.leads.map(lead => (
                  <li key={lead.id}>
                    <Link href={messageLink(lead.id)} prefetch={false} aria-current={selected?.id === lead.id ? "true" : undefined}>
                      <div><strong>{lead.name}</strong><small>{leadStatus(lead)}</small></div>
                      {lead.phone && <span dir="ltr">{lead.phone}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className={styles.panel} id="intro-messages" aria-labelledby="intro-messages-heading">
          <header className={styles.panelHeader}>
            <h2 id="intro-messages-heading">پیامک و تاریخچه</h2>
          </header>
          {template.error ? (
            <p role="alert" className={sales.error}>متن ذخیره‌شده خوانده نشد. فعلاً متن پیشنهادی برنامه فعال است.</p>
          ) : <IntroTemplateEditor initialText={defaultText} />}

          {selected ? (
            <div className={styles.selected}>
              <h3>{selected.name}</h3>
              <p className={styles.hint}>{leadStatus(selected)}</p>
              <div className={styles.actions}>
                <Link href={`/customers/${selected.id}#followup-form`}>پرونده و ثبت نتیجه</Link>
                {source && <a href={source} target="_blank" rel="noreferrer">منبع شماره</a>}
              </div>
              {selected.mobile && selected.ready && (
                <SingleSmsComposer key={selected.id} customerId={selected.id} customerName={selected.name}
                  phone={selected.mobile} source="prospect_intro" defaultText={defaultText} presets={presets} />
              )}
            </div>
          ) : <p className={styles.hint}>برای آماده‌کردن پیام یا دیدن سابقهٔ یک کلینیک، آن را از فهرست انتخاب کنید.</p>}

          <section aria-labelledby="intro-history-heading" className={styles.history}>
            <header className={styles.panelHeader}>
              <h3 id="intro-history-heading">{selected ? "تاریخچهٔ این کلینیک" : "تاریخچهٔ پیامک‌های معرفی"}</h3>
              {selected && <Link href={messageLink()}>همهٔ پیامک‌های معرفی</Link>}
            </header>
            {history.error ? (
              <p role="alert" className={sales.error}>تاریخچهٔ پیامک‌ها خوانده نشد.</p>
            ) : history.data?.length ? (
              <ul className={styles.historyList}>
                {history.data.map(row => (
                  <li key={row.id}>
                    <div className={styles.historyMeta}>
                      <time dateTime={row.sent_at ?? row.created_at}>{date.format(new Date(row.sent_at ?? row.created_at))}</time>
                      <strong>{deliveryLabel(row)}</strong>
                      <span dir="ltr">{row.recipient}</span>
                    </div>
                    <p dir="auto">{row.message_text}</p>
                  </li>
                ))}
              </ul>
            ) : <p className={styles.hint}>{page > 1 ? "پیامکی در این صفحه نیست." : "هنوز پیامکی در این تاریخچه ثبت نشده است."}</p>}
            {!history.error && (page > 1 || page < pages) && (
              <nav className={styles.historyMeta} aria-label="صفحه‌بندی تاریخچه">
                {page > 1 && <Link href={messageLink(selected?.id, Math.min(page - 1, Math.max(1, pages)))}>پیامک‌های جدیدتر</Link>}
                {page < pages && <Link href={messageLink(selected?.id, page + 1)}>پیامک‌های قدیمی‌تر</Link>}
              </nav>
            )}
          </section>
        </section>
      </div>
    </AppShell>
  );
}
