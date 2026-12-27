import { getTeamContext } from "@/lib/team";
import PanelCheck from "./panel-check";
import Link from "next/link";
import AppShell from "@/components/app-shell";
import AutoReceipts from "@/components/sms/auto-receipts";
import DeliveryStatusRefresh from "@/components/sms/delivery-status-refresh";
import { createClient } from "@/lib/supabase/server";
import { readHistory } from "@/lib/supabase/read-history";
import { deliveryLabel, receiptState, needsFilterReview } from "@/lib/sms/receipt";
import {
  isTextRejection11, failureHint, deliveryReport, isBlocked, receiptAudit, receiptGroup, receiptSince,
  newerContactIds,
  retryAllowed,
  type DeliveryRow,
} from "@/lib/sms/follow-up";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import SmsCenter from "./sms-center";
import Retry from "./retry";
import styles from "./sms.module.css";

const fa = new Intl.NumberFormat("fa-IR");
const time = new Intl.DateTimeFormat("fa-IR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Tehran",
});
const sources: Record<string, string> = {
  customer: "پروندهٔ مشتری",
  manual: "دستی",
  prospect_intro: "معرفی",
  quote: "قیمت",
  accounting: "حسابداری",
  campaign: "کمپین",
};
type Params = { page?: string; range?: string; view?: string; scope?: string; receipt?: string };
const pageSize = 30;
const fields =
  "id,customer_id,source,mode,recipient,provider_rec_id,request_success,provider_status,delivery_status,created_at,retry_of";

export default async function SmsPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const team = await getTeamContext();
  const range =
    params.range === "today" || params.range === "week" ? params.range : "all";
  const scope = params.scope === "intro" ? "intro" : "all";
  const now = new Date().getTime();
  const receipt = params.receipt === "tracked" || params.receipt === "missing" ? params.receipt : "all";
  const since = receiptSince(range, now);
  const result = await readHistory<DeliveryRow>((from, to) => {
    const q = supabase.from("sms_messages").select(fields);
    if (since) q.gte("created_at", since);
    return q
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to);
  });
  const scoped =
    scope === "intro"
      ? result.rows.filter((row) => row.source === "prospect_intro")
      : result.rows;
  const audit = receiptAudit(scoped);
  const all = receipt === "all" ? scoped : scoped.filter(r => receiptGroup(r) === receipt);
  const newer = newerContactIds(result.rows);
  const counts = deliveryReport(all);
  const tabs = [
    ["all", "همه", all.length],
    ["failed", "نرسیده و ردشده", counts.failed],
    ["code11", "بررسی علت کد ۱۱", all.filter(r => isTextRejection11(r) && !isBlocked(r)).length],
    ["template", "فیلترشده، کد ۷", all.filter(needsFilterReview).length],
    ["blocked", "تبلیغات مسدود", counts.blocked],
    ["unknown", "نامشخص", counts.unknown],
    ["pending", "در انتظار", counts.pending],
    ["delivered", "تحویل به گوشی", counts.delivered],
  ] as const;
  const view = tabs.find(([v]) => v === params.view)?.[0] ?? "all";
  const filtered = all.filter((row) => {
    const state = receiptState(row);
    if (view === "code11") return isTextRejection11(row) && !isBlocked(row);
    if (view === "template") return needsFilterReview(row);
    if (isBlocked(row)) return view === "all" || view === "blocked";
    return (
      view === "all" ||
      (view === "failed"
        ? state === "undelivered" || state === "rejected"
        : state === view)
    );
  });
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(
    pages,
    Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1),
  );
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const ids = [
    ...new Set(rows.flatMap((r) => (r.customer_id ? [r.customer_id] : []))),
  ];
  const [customers, texts] = await Promise.all([
    ids.length
      ? supabase
          .from("customers")
          .select("id,name,phone,archived_at,status,lead_stage")
          .in("id", ids)
      : { data: [], error: null },
    rows.length
      ? supabase
          .from("sms_messages")
          .select("id,message_text")
          .in(
            "id",
            rows.map((r) => r.id),
          )
      : { data: [], error: null },
  ]);
  const names = new Map((customers.data ?? []).map((c) => [c.id, c]));
  const messages = new Map(
    (texts.data ?? []).map((t) => [t.id, t.message_text]),
  );
  const error = result.error || customers.error || texts.error;
  const href = (changes: Params) =>
    "/sms?" +
    new URLSearchParams({ range, scope, view, receipt, ...changes }).toString();
  return (
    <AppShell
      active="sms"
      title="مرکز پیامک"
      subtitle="گزارش تحویل به گوشی و پیگیری ارسال‌های ناموفق"
    >
      <AutoReceipts />
      <section className={styles.hero}>
        <div>
          <span>ملی پیامک</span>
          <h2>گزارش تحویل</h2>
          <p>
            گزارش پیام‌های شناسه‌دارِ ۷ روز اخیر از ۱۰ دقیقه بعد از ثبت بررسی
            می‌شود. هیچ پیامکی خودکار تکرار نمی‌شود.
          </p>
        </div>
        <Link className={styles.ready} href="/sales/intro">
          مشتریان بالقوه
        </Link>
      </section>
      {team?.role === "owner" && <PanelCheck />}
      <div className={styles.tools}>
        <nav aria-label="بازهٔ ارسال">
          {(
            [
              ["today", "امروز"],
              ["week", "۷ روز اخیر"],
              ["all", "کل سابقه"],
            ] as const
          ).map(([v, label]) => (
            <Link
              key={v}
              aria-current={range === v ? "page" : undefined}
              href={href({ range: v })}
            >
              {label}
            </Link>
          ))}
        </nav>
        <nav aria-label="نوع پیام">
          <Link
            aria-current={scope === "all" ? "page" : undefined}
            href={href({ scope: "all" })}
          >
            همهٔ پیامک‌ها
          </Link>
          <Link
            aria-current={scope === "intro" ? "page" : undefined}
            href={href({ scope: "intro" })}
          >
            فقط معرفی‌ها
          </Link>
        </nav>
      </div>
      {error ? (
        <p role="alert" className={styles.alert}>
          گزارش کامل خوانده نشد. صفحه را دوباره بارگیری کنید.
        </p>
      ) : (
        <>
          <div className={styles.tools}>
            <nav aria-label="شناسهٔ پیگیری">
              {([
                ["all", "کل درخواست‌ها", scoped.length],
                ["tracked", "شناسه‌دار", audit.tracked],
                ["missing", "نامشخص بدون شناسه", audit.missing],
              ] as const).map(([v,label,total]) => (
                <Link key={v} aria-current={receipt === v ? "page" : undefined}
                  href={href({ receipt: v, view: "all" })}>{label} · {fa.format(total)}</Link>
              ))}
            </nav>
          </div>
          <nav className={styles.stats} aria-label="وضعیت تحویل">
            {tabs.map(([v, label, n]) => (
              <Link
                key={v}
                data-state={v}
                aria-current={view === v ? "page" : undefined}
                href={href({ view: v })}
              >
                {label}
                <strong>{fa.format(n)}</strong>
              </Link>
            ))}
          </nav>
          {(counts.awaiting > 0 || (receipt !== "missing" && audit.tracked > 0)) && (
            <p className={styles.help}>
              {receipt !== "missing" && audit.tracked > 0 && <>از {fa.format(audit.tracked)} پیام شناسه‌دار این بازه، تحویل {fa.format(audit.delivered)} مورد تأیید شده است. </>}
              {receipt !== "tracked" && audit.missing > 0 && <>وضعیت {fa.format(audit.missing)} پیام بدون شناسه از داخل برنامه قابل استعلام نیست. </>}
              {counts.awaiting > 0 && <>برای {fa.format(counts.awaiting)} مورد در این فهرست نتیجهٔ قطعی نداریم. دوباره نفرستید.</>}
            </p>
          )}
          {view === "blocked" && <p className={styles.help}>برای این شماره‌ها دریافت تبلیغات مسدود است. پیام تبلیغاتی را تکرار نکنید.</p>}
          {view === "code11" && (
            <p className={styles.help}>
              {team?.role === "owner" && "ابتدا «بررسی اتصال و تطبیق امروز» را بالای صفحه بزنید. "}
              وجود کد پیامک در «ارسالی» فقط ثبت درخواست را نشان می‌دهد. اگر «وضعیت ارسال» برابر «ارسال نشده» باشد، گزارش تحویل گوشی ندارد.
              کد ۱۱ علت دقیق یا مسدود بودن تبلیغات را مشخص نمی‌کند.{" "}
              <a href="https://www.melipayamak.com/blog/posts/list-of-message-webservice-errors/" target="_blank" rel="noreferrer">راهنمای ملی پیامک</a>
            </p>
          )}
          {view === "template" && (
            <p className={styles.help}>متن این پیام‌ها فیلتر شده است. ممکن است بعد از تأیید کارشناس ارسال شوند. بخش «فیلترشده‌ها» و «ارسالی» ملی پیامک را بررسی کنید و پیام را تکرار نکنید.</p>
          )}
          {view === "failed" && (
            <p className={styles.help}>
              فقط پیام‌های واجد شرایط، پس از بررسی متن و تأیید شما امکان یک بار ارسال مجدد دارند.
              برای پیام‌های مربوط به فاکتور، وضعیت فعلی سفارش را در پرونده بررسی
              کنید.
            </p>
          )}
          {(view === "unknown" || receipt === "missing") && (
            <p className={styles.help}>
              نداشتن شناسه به معنی نرسیدن نیست. در پنل ملی پیامک از «پیام‌ها ←
              ارسالی» شماره و ساعت را جست‌وجو کنید. اگر رکورد وجود ندارد،
              «توسعه‌دهندگان ← لاگ فراخوانی وبسرویس» را بررسی کنید.
            </p>
          )}
          <details className={styles.sendCard}>
            <summary>ارسال تکی یا تست اتصال و بررسی دستی گزارش‌ها</summary>
            <SmsCenter key={range + scope + receipt} range={range} introductions={scope === "intro"} showRefresh={receipt !== "missing" && counts.pending > 0} />
          </details>
          <section className={styles.history}>
            <header>
              <h3>
                {tabs.find(([v]) => v === view)?.[1]} ·{" "}
                {fa.format(filtered.length)} درخواست
              </h3>
              <span>
                صفحهٔ {fa.format(page)} از {fa.format(pages)}
              </span>
            </header>
            {rows.length === 0 && <p>در این بازه موردی ثبت نشده است.</p>}
            {rows.map((row) => {
              const state = receiptState(row);
              const customer = row.customer_id
                ? names.get(row.customer_id)
                : undefined;
              const mobile = normalizeIranMobile(row.recipient);
              const message = messages.get(row.id);
              const failed = state === "undelivered" || state === "rejected";
              const recent = newer.has(row.id);
              const match =
                !row.customer_id ||
                (customer &&
                  !customer.archived_at &&
                  normalizeIranMobile(customer.phone) === mobile &&
                  (row.source !== "prospect_intro" ||
                    (customer.status === "prospect" &&
                      (!customer.lead_stage ||
                        customer.lead_stage === "new"))));
              const allow = !isBlocked(row) && match && !recent && retryAllowed(row, now);
              return (
                <article
                  key={row.id}
                  className={styles.record}
                  data-state={state}
                >
                  <div className={styles.person}>
                    <b>{customer?.name ?? sources[row.source] ?? "پیامک"}</b>
                    <bdi>{row.recipient}</bdi>
                    <small>{time.format(new Date(row.created_at))}</small>
                    <small>
                      {row.mode === "pattern"
                        ? "الگوی خدماتی"
                        : sources[row.source]}
                      {row.retry_of ? " · تلاش دوم" : ""}
                    </small>
                    {customer && (
                      <Link href={`/customers/${customer.id}`}>
                        مشاهدهٔ پرونده
                      </Link>
                    )}
                  </div>
                  <div className={styles.summary}>
                    <strong>{isBlocked(row) ? "دریافت تبلیغات مسدود است" : deliveryLabel(row)}</strong>
                    {state !== "unknown" && (!isTextRejection11(row) || isBlocked(row)) && row.provider_status && (
                      <small>{row.provider_status}</small>
                    )}
                    {failed && (
                      <p>
                        {recent
                          ? "پس از این پیام درخواست دیگری برای همین شماره یا مشتری ثبت شده است."
                          : failureHint(row)}
                      </p>
                    )}
                    {state === "unknown" && (
                      <small>{failureHint(row)}</small>
                    )}
                    {state !== "unknown" && row.provider_rec_id && (
                      <small>
                        شناسهٔ پیگیری <bdi>{row.provider_rec_id}</bdi>
                      </small>
                    )}
                    {message && (
                      <details>
                        <summary>مشاهدهٔ متن</summary>
                        <p dir="auto">{message}</p>
                      </details>
                    )}
                  </div>
                  <div>
                    {state === "pending" && (
                      <DeliveryStatusRefresh messageId={row.id} />
                    )}
                    {allow && mobile && message && (
                      <Retry
                        checkPanel={isTextRejection11(row)}
                        id={row.id}
                        customerId={row.customer_id}
                        mobile={mobile}
                        text={message}
                        source={row.source}
                      />
                    )}
                    {failed && !allow && (
                      <small>
                        {row.retry_of
                          ? "تلاش دوم ثبت شده است."
                          : row.mode === "pattern"
                            ? "فقط از مسیر الگوی مربوط بررسی شود."
                            : "ارسال مجدد مستقیم غیرفعال است."}
                      </small>
                    )}
                  </div>
                </article>
              );
            })}
            {pages > 1 && (
              <nav className={styles.tools} aria-label="صفحه‌بندی پیامک‌ها">
                {page > 1 && (
                  <Link href={href({ page: String(page - 1) })}>صفحهٔ قبل</Link>
                )}
                {page < pages && (
                  <Link href={href({ page: String(page + 1) })}>صفحهٔ بعد</Link>
                )}
              </nav>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}
