import Link from "next/link";
import type { ReactNode } from "react";

import AppShell from "@/components/app-shell";
import SingleSmsComposer from "@/components/sms/single-sms-composer";
import DeliveryStatusRefresh from "@/components/sms/delivery-status-refresh";
import AutoReceipts from "@/components/sms/auto-receipts";
import { deliveryLabel, receiptCounts, receiptState, type SmsReceipt } from "@/lib/sms/receipt";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { tehranDateKey } from "@/lib/finance/metrics";
import { currentCustomerMatcher, mobilesIn } from "@/lib/prospects/match";
import { readHistory } from "@/lib/supabase/read-history";
import { createClient } from "@/lib/supabase/server";

import sales from "../sales.module.css";
import AddProspectForm from "./add-prospect-form";
import { INTRO_OFFERS, PAD_INTRO_SMS } from "./intro-copy";
import styles from "./intro.module.css";
import ProvincePicker from "./province-picker";
import RefreshQueue from "./refresh-queue";
import IntroTemplateEditor from "./template-editor";

const path = "/sales/intro";
const noProvince = "استان نامشخص";
const historyPageSize = 12;
const waitingPageSize = 50;
const number = new Intl.NumberFormat("fa-IR");
const date = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tehran" });

type Prospect = {
  id: string; name: string; phone: string | null; city: string | null; province_resolved: string | null;
  lead_source: string | null; lead_stage: string | null; customer_code: string | null;
};
type Introduction = SmsReceipt & {
  recipient: string; customer_id: string | null; source: string | null; created_at: string;
};
type Group = { province: string; leads: Lead[]; total?: number };
type Lead = Prospect & { mobile: string | null; intro: Introduction | undefined; ready: boolean };

const stages: Record<string, string> = {
  contacted: "تماس اولیه",
  interested: "علاقه‌مند",
  quoted: "قیمت ارسال شد",
  decision: "در حال تصمیم",
  converted: "تبدیل‌شده",
  lost: "از دست رفته",
};

function groupByProvince(leads: Lead[]) {
  const groups = new Map<string, Group>();
  for (const lead of leads) {
    const province = lead.province_resolved ?? noProvince;
    const group = groups.get(province) ?? { province, leads: [] };
    group.leads.push(lead);
    groups.set(province, group);
  }
  return [...groups.values()];
}

function LeadColumn({ id, title, hint, empty, groups, showProvince = false, selectedId, link, children }: {
  id: string; title: string; hint: string; empty: string; groups: Group[]; showProvince?: boolean;
  selectedId: string | undefined; link: (clinic?: string) => string; children?: ReactNode;
}) {
  return (
    <section className={styles.panel} aria-labelledby={`${id}-heading`}>
      <header className={styles.panelHeader}>
        <h2 id={`${id}-heading`}>{title}</h2>
      </header>
      <p className={styles.hint}>{hint}</p>
      {groups.length === 0 ? <p className={styles.hint}>{empty}</p> : groups.map(group => (
        <div key={group.province} className={styles.cityGroup}>
          {group.province && <h3>{group.province} <span>{number.format(group.total ?? group.leads.length)} کلینیک</span></h3>}
          <ul className={styles.leadList}>
            {group.leads.map(lead => (
              <li key={lead.id}>
                <Link href={link(lead.id)} prefetch={false} aria-current={selectedId === lead.id ? "true" : undefined}>
                  <div><strong>{lead.name}</strong><small>{[showProvince ? lead.province_resolved : null, lead.city !== lead.province_resolved ? lead.city : null, leadStatus(lead)].filter(Boolean).join(" · ")}</small></div>
                  {lead.phone && <span dir="ltr">{lead.phone}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {children}
    </section>
  );
}

function leadStatus(lead: Lead) {
  if (lead.intro) return deliveryLabel(lead.intro);
  if (lead.lead_stage && stages[lead.lead_stage]) return stages[lead.lead_stage];
  if (!lead.mobile) return "موبایل ثبت نشده";
  return "آمادهٔ پیامک معرفی";
}

export default async function ProspectIntroductions({ searchParams }: {
  searchParams: Promise<{ province?: string; clinic?: string; history?: string; page?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const [customers, introductions, template, buyers] = await Promise.all([
    readHistory<Prospect>((from, to) => supabase.from("customers")
      .select("id,name,phone,city,province_resolved,lead_source,lead_stage,customer_code")
      .eq("status", "prospect").is("archived_at", null)
      .order("created_at").order("id").range(from, to)),
    readHistory<Introduction>((from, to) => supabase.from("sms_messages")
      .select("customer_id,source,recipient,request_success,delivery_status,provider_rec_id,created_at")
      .or("source.eq.prospect_intro,request_success.eq.true,delivery_status.eq.unknown")
      .order("created_at").order("id").range(from, to)),
    supabase.from("prospect_intro_templates").select("message_text").maybeSingle(),
    readHistory<{ name: string | null; status: string; phone: string | null; normalized_phone: string | null; province_resolved: string | null }>(
      (from, to) => supabase.from("customers").select("name,status,phone,normalized_phone,province_resolved")
        .neq("status", "prospect").order("id").range(from, to)),
  ]);
  const defaultText = template.data?.message_text ?? PAD_INTRO_SMS;
  const presets = INTRO_OFFERS.some(offer => offer.text === defaultText)
    ? INTRO_OFFERS
    : [...INTRO_OFFERS, { label: "متن پیش‌فرض تیم", text: defaultText }];
  const failed = customers.error || introductions.error || buyers.error;
  const buyersByProvince = new Map<string, number>();
  for (const row of buyers.rows) {
    if (row.province_resolved && row.status === "active") buyersByProvince.set(row.province_resolved, (buyersByProvince.get(row.province_resolved) ?? 0) + 1);
  }
  // Match the database guard across screens, also after a phone number changes.
  const byMobile = new Map<string, Introduction>();
  const byCustomer = new Map<string, Introduction>();
  for (const row of introductions.rows) {
    if (row.source !== "prospect_intro" && !row.request_success && row.delivery_status !== "unknown") continue;
    const mobile = normalizeIranMobile(row.recipient);
    if (mobile) byMobile.set(mobile, row);
    if (row.customer_id) byCustomer.set(row.customer_id, row);
  }
  const contacted = (lead: Pick<Lead, "intro" | "lead_stage">) =>
    Boolean(lead.intro) || Boolean(lead.lead_stage && lead.lead_stage !== "new");
  // A clinic that is already our customer (same mobile, or same name in the same
  // province) never shows up as a potential customer.
  const isCustomer = currentCustomerMatcher(buyers.rows);
  const leads: Lead[] = customers.rows.filter(customer => !isCustomer({
    name: customer.name, mobiles: mobilesIn(customer.phone), province: customer.province_resolved,
  })).map(customer => {
    const mobile = normalizeIranMobile(customer.phone);
    const intro = byCustomer.get(customer.id) ?? (mobile ? byMobile.get(mobile) : undefined);
    return { ...customer, mobile, intro, ready: Boolean(mobile) && !contacted({ intro, lead_stage: customer.lead_stage }) };
  });
  const provinceRank = (name: string) => name === noProvince ? -1 : buyersByProvince.get(name) ?? 0;
  const provinceNames = [...new Set(leads.map(lead => lead.province_resolved ?? noProvince))]
    .sort((a, b) => provinceRank(b) - provinceRank(a) || a.localeCompare(b, "fa"));
  const province = typeof params.province === "string" && provinceNames.includes(params.province) ? params.province : "";
  const inProvince = leads.filter(lead => !province || (lead.province_resolved ?? noProvince) === province);
  const today = tehranDateKey(new Date());
  const todayRows = introductions.rows.filter(row => row.source === "prospect_intro" &&
    tehranDateKey(new Date(row.created_at)) === today);
  const stats = receiptCounts(todayRows);
  const notMessaged = inProvince.filter(lead => !contacted(lead));
  // Clinics the team typed in by hand come first, or they would wait behind the whole imported list.
  const byHand = (lead: Lead) => Number(Boolean(lead.customer_code?.startsWith("MANUAL-")));
  const queue = notMessaged.filter(lead => lead.ready)
    .toSorted((a, b) => byHand(b) - byHand(a) || provinceRank(b.province_resolved ?? noProvince) - provinceRank(a.province_resolved ?? noProvince));
  const waitingPages = Math.max(1, Math.ceil(queue.length / waitingPageSize));
  const requestedWaitingPage = Number(params.page ?? "1");
  const waitingPage = Number.isSafeInteger(requestedWaitingPage) ? Math.min(Math.max(1, requestedWaitingPage), waitingPages) : 1;
  const queueTotals = new Map<string, number>();
  for (const lead of queue) {
    const name = lead.province_resolved ?? noProvince;
    queueTotals.set(name, (queueTotals.get(name) ?? 0) + 1);
  }
  const waitingLeads = groupByProvince(queue.slice((waitingPage - 1) * waitingPageSize, waitingPage * waitingPageSize))
    .map(group => ({ ...group, total: queueTotals.get(group.province) }));
  const noMobileCount = notMessaged.filter(lead => !lead.mobile).length;
  const provinceOptions = provinceNames.map(name => ({
    name, count: leads.filter(lead => (lead.province_resolved ?? noProvince) === name && !contacted(lead)).length,
  }));
  // Left column: messaged, newest first.
  const messagedLeads = inProvince.filter(contacted)
    .toSorted((a, b) => (b.intro?.created_at ?? "").localeCompare(a.intro?.created_at ?? ""));
  // Keep the selected clinic in the message pane after it moves to the messaged list.
  const selected = failed ? undefined : inProvince.find(lead => lead.id === params.clinic);
  const source = selected?.lead_source && /^https?:\/\//i.test(selected.lead_source) ? selected.lead_source : null;

  const requestedPage = Number(params.history ?? "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 10_000 ? requestedPage : 1;
  const from = (page - 1) * historyPageSize;
  const query = supabase.from("sms_messages").select(
    "id,recipient,message_text,request_success,delivery_status,provider_rec_id,provider_status,sent_at,created_at",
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

  function waitingPageLink(target: number) {
    const query = new URLSearchParams();
    if (province) query.set("province", province);
    if (target > 1) query.set("page", String(target));
    return `${path}${query.size ? `?${query}` : ""}#intro-waiting-heading`;
  }

  function messageLink(clinic?: string, historyPage = 1) {
    const query = new URLSearchParams();
    if (province) query.set("province", province);
    if (waitingPage > 1) query.set("page", String(waitingPage));
    if (clinic) query.set("clinic", clinic);
    if (historyPage > 1) query.set("history", String(historyPage));
    return `${path}${query.size ? `?${query}` : ""}#intro-messages`;
  }

  return (
    <AppShell active="sales" title="مشتریان بالقوه" subtitle="ارسال با تأیید شما انجام می‌شود. کلینیک‌های دارای پیام قبلی یا نتیجهٔ نامشخص از صف خارج می‌شوند."
      toolbar={<ProvincePicker action={path} value={province} options={provinceOptions} />}>
      <RefreshQueue />
      <AutoReceipts />
      <nav className={styles.filters} aria-label="کارهای دیگر">
        <Link href="/sms?view=failed&scope=intro&range=week">پیگیری معرفی‌های نرسیده و ردشده</Link>
        <Link href="/sales/intro/collect">جمع‌آوری خودکار از اینترنت</Link>
        <Link href="/sales/intro/import">افزودن یکجای مشتری بالقوه</Link>
        <Link href="/sales">قیف فروش (مرحله‌های پیگیری)</Link>
      </nav>
      <AddProspectForm />
      {!introductions.error && (
        <section className={styles.receipts} aria-label="گزارش تحویل پیامک‌های معرفی امروز">
          <div>
            <h2>معرفی‌های امروز در همهٔ استان‌ها · {number.format(todayRows.length)} درخواست</h2>
            <div className={styles.metrics}>
              <span>تحویل به گوشی <b>{number.format(stats.delivered)}</b></span>
              <span>در انتظار گزارش <b>{number.format(stats.pending)}</b></span>
              <span>نرسیده <b>{number.format(stats.undelivered)}</b></span>
              <span>رد یا ناموفق <b>{number.format(stats.rejected)}</b></span>
              <span>نامشخص <b>{number.format(stats.unknown)}</b></span>
            </div>
            {stats.unknown > 0 && <p className={styles.hint}>برای موارد بدون شناسه، گزارش ارسال را در پنل ملی پیامک بررسی کنید. دوباره پیام ندهید.</p>}
          </div>
          <DeliveryStatusRefresh introductions />
        </section>
      )}
      {failed ? (
        <p role="alert" className={sales.error}>فهرست کلینیک‌ها یا وضعیت ارسال خوانده نشد.</p>
      ) : (
        <div className={styles.columns}>
          <LeadColumn id="intro-waiting" title="مشتریان بالقوه"
            hint={[
              "کلینیک‌هایی که دستی اضافه کرده‌اید اول می‌آیند، بعد استان‌هایی که مشتری بیشتری در آن‌ها داریم.",
              `${number.format(queue.length)} کلینیک هنوز پیامک نگرفته‌اند.`,
              noMobileCount ? `${number.format(noMobileCount)} کلینیک شمارهٔ موبایل ندارند و نشان داده نمی‌شوند.` : "",
            ].filter(Boolean).join(" ")}
            empty={leads.length ? "کلینیک پیامک‌نگرفته‌ای نمانده است. مشتری بالقوهٔ تازه اضافه کنید." : "هنوز مشتری بالقوه‌ای ثبت نشده است."}
            groups={waitingLeads} selectedId={selected?.id} link={messageLink}>
            {waitingPages > 1 && (
              <nav className={styles.pager} aria-label="صفحه‌های مشتریان بالقوه">
                {waitingPage > 1 ? <Link href={waitingPageLink(waitingPage - 1)} prefetch={false}>صفحهٔ قبل</Link> : <span />}
                <span>صفحهٔ {number.format(waitingPage)} از {number.format(waitingPages)}</span>
                {waitingPage < waitingPages ? <Link href={waitingPageLink(waitingPage + 1)} prefetch={false}>صفحهٔ بعد</Link> : <span />}
              </nav>
            )}
          </LeadColumn>
          <LeadColumn id="intro-messaged" title="سابقهٔ تماس و پیامک"
            hint={`${number.format(messagedLeads.length)} کلینیک با سابقهٔ پیگیری یا درخواست پیامک. برای مشاهدهٔ وضعیت تحویل روی هر کدام بزنید.`}
            empty="هنوز سابقه‌ای ثبت نشده است."
            groups={messagedLeads.length ? [{ province: "", leads: messagedLeads }] : []} showProvince
            selectedId={selected?.id} link={messageLink} />
        </div>
      )}

      <div className={styles.messages}>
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
                      <strong data-state={receiptState(row)}>{deliveryLabel(row)}</strong>
                      <span dir="ltr">{row.recipient}</span>
                    </div>
                    {row.provider_rec_id && <small>شناسهٔ پیگیری <bdi>{row.provider_rec_id}</bdi></small>}
                    {row.provider_status && ["rejected", "undelivered", "pending"].includes(receiptState(row)) &&
                      <p className={styles.hint}>{row.provider_status}</p>}
                    {receiptState(row) === "pending" && <DeliveryStatusRefresh messageId={row.id} />}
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
