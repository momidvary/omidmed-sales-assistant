import Link from "next/link";
import AppShell from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { loadCoverage, reportWeek } from "./data";
import styles from "../reports.module.css";
import table from "./weekly.module.css";

const url = "/reports/sales-coverage";
const number = new Intl.NumberFormat("fa-IR");
const date = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeZone: "Asia/Tehran" });
function formatDay(value: string) {
  return date.format(new Date(value + "T12:00:00Z"));
}

const views = [
  ["all", "همهٔ خریدهای مجدد"],
  ["missed", "خارج از فهرست ثبت‌شده"],
  ["unworked", "بدون پیگیری پس از پیشنهاد"],
  ["replay", "خارج از فهرست بازسازی‌شده"],
] as const;

export default async function SalesCoverage({ searchParams }: {
  searchParams: Promise<{ week?: string; view?: string }>;
}) {
  const params = await searchParams;
  const week = reportWeek(params.week);
  const selected = views.find(([value]) => value === params.view)?.[0] ?? "all";
  const supabase = await createClient();
  const data = await loadCoverage(supabase, week.start, week.end).catch(() => null);
  const weekLink = (start: string) => `${url}?week=${start}&view=${selected}`;
  return (
    <AppShell active="reports" title="چه مشتری‌هایی را به‌موقع ندیدیم؟"
      subtitle="خریدهای مجدد هلو و سابقهٔ پیشنهاد و پیگیری در هفت روز پیش از هر خرید">
      <section className={styles.periodBar}>
        <strong>{formatDay(week.start)} تا {formatDay(week.end)}</strong>
        <nav className={styles.periodForm} aria-label="انتخاب هفته">
          {(!data?.firstInvoice || week.start > data.firstInvoice) && <Link className={styles.downloadSecondary} href={weekLink(week.previous)}>هفتهٔ قبل</Link>}
          {week.next && <Link className={styles.downloadSecondary} href={weekLink(week.next)}>هفتهٔ بعد</Link>}
          {week.next && <Link href={url}>این هفته</Link>}
          <Link href="/reports">گزارش‌های فروش</Link>
        </nav>
      </section>
      {data ? <CoverageResults {...data} selected={selected} start={week.start} end={week.end} /> : (
        <p role="alert" className={styles.alert}>سابقهٔ فاکتورها، اقلام یا مشتریان کامل خوانده نشد. صفحه را دوباره باز کنید.</p>
      )}
    </AppShell>
  );
}

type Loaded = Awaited<ReturnType<typeof loadCoverage>>;
type Event = Loaded["result"]["events"][number];

function CoverageResults({ precision, result, viewsUnavailable, touchesUnavailable, stockResponses, lastInvoice, selected, start, end }: Loaded & {
  selected: (typeof views)[number][0]; start: string; end: string;
}) {
  const byCustomer = new Map<string, Event[]>();
  for (const event of result.events) {
    const orders = byCustomer.get(event.customerId) ?? [];
    orders.push(event);
    byCustomer.set(event.customerId, orders);
  }
  const buyers = [...byCustomer.values()].map(orders => orders.filter(row => row.evaluable)).filter(orders => orders.length);
  const seen = buyers.filter(orders => orders.some(row => row.observed === "covered")).length;
  const missed = buyers.filter(orders => orders.every(row => row.observed === "missed")).length;
  const unknown = buyers.length - seen - missed;
  const shown = result.events.filter(row => {
    if (selected === "missed") return row.observed === "missed";
    if (selected === "unworked") return row.observed === "covered" && !touchesUnavailable && !row.touchAfterViewDay;
    if (selected === "replay") return row.evaluable && !row.replayDay;
    return true;
  });
  const replayBuyers = buyers.filter(orders => orders.some(row => row.replayDay)).length;
  return (
    <>
      {precision && (
        <section className={`${styles.panel} ${table.block}`}>
          <header className={styles.panelHeader}>
            <div>
              <h2>از پیشنهادهای این هفته چند نفر خرید کردند؟</h2>
              {precision.evaluated > 0 ? (
                <p><strong>{number.format(precision.buyers)} نفر از {number.format(precision.evaluated)} نفر
                  {" · "}{(precision.buyers / precision.evaluated).toLocaleString("fa-IR", {style:"percent",maximumFractionDigits:1})}</strong>
                  {" "}طی هفت روز بعد از اولین پیشنهادشان فاکتور خرید در هلو دارند.</p>
              ) : <p>برای این هفته هنوز نتیجهٔ هفت‌روزهٔ قابل سنجش نداریم.</p>}
              <p>از اولین فهرست ثبت‌شدهٔ هر روز، فقط ۲۰ نفر اول بررسی می‌شوند. هر مشتری در هفته یک‌بار شمرده می‌شود. خرید همان روز و بازه‌های ناقص در محاسبه نمی‌آیند. این نرخ، اثر ارسال پیامک را نشان نمی‌دهد.</p>
              <p>{number.format(precision.days)} روز دارای فهرست · {number.format(precision.pending)} نفر در انتظار تکمیل بازهٔ هفت‌روزه یا به‌روزرسانی هلو</p>
            </div>
          </header>
        </section>
      )}
      {viewsUnavailable && <p role="alert" className={styles.alert}>فهرست‌های ثبت‌شده خوانده نشدند. وضعیت نمایش واقعی مشتریان نامشخص است.</p>}
      {!viewsUnavailable && result.snapshotDays === 0 && <p className={table.caption}>برای روزهای پیش از خریدهای این بازه، فهرست واقعی ثبت نشده است. پوشش واقعی این هفته هنوز قابل سنجش نیست.</p>}
      {touchesUnavailable && <p role="alert" className={styles.alert}>سابقهٔ کامل تماس و پیامک خوانده نشد. وضعیت پیگیری مشتریان نامشخص است.</p>}
      {lastInvoice && lastInvoice < end && <p className={table.caption}>آخرین فاکتور هلو تا پایان این بازه مربوط به {formatDay(lastInvoice)} است.</p>}
      <section aria-label="پوشش واقعی مشتریان" className={styles.metrics}>
        <Metric label="مشتری با خرید مجدد" value={byCustomer.size} detail={`از این تعداد، برای ${number.format(buyers.length)} نفر دست‌کم یک روز فرصت پیشنهاد وجود داشت`} />
        <Metric label="به‌موقع در فهرست" value={seen} detail="پیش از دست‌کم یک خرید، نامشان در فهرست ثبت شده" />
        <Metric label="جاافتاده از فهرست" value={missed} detail="در تمام فرصت‌های قابل سنجش، فهرست ثبت شده و نامشان دیده نشده" />
        <Metric label="وضعیت نامشخص" value={unknown} detail="فرصت پیشنهاد داشتند و سابقهٔ نمایششان ناقص است" />
      </section>
      <section className={`${styles.panel} ${table.block}`}>
        <header className={styles.panelHeader}>
          <div>
            <h2>بازسازی فهرست ۲۰ نفره از فاکتورها</h2>
            <p>با اجرای منطق رتبه‌بندی روی خریدهای قبل از هر روز، {number.format(replayBuyers)} نفر از {number.format(buyers.length)} خریدارِ دارای فرصت پیگیری، پیش از خرید وارد فهرست بازسازی‌شده شدند. پیشنهادِ خودِ کالای خریداری‌شده در {number.format(result.events.filter(row => row.replayProductDay).length)} مورد از {number.format(result.evaluable)} خریدِ قابل سنجش دیده شد.</p>
          </div>
        </header>
        <details className={table.method}>
          <summary>این اعداد چگونه حساب می‌شوند؟</summary>
          <p>برای هر مشتری، کالا و روز خرید یک ردیف داریم. از روز بعدِ خرید قبلی همان کالا تا یک روز پیش از خرید جدید، حداکثر هفت روز را بررسی می‌کنیم. اگر دو روز پیاپی خرید انجام شده باشد، فرصتی برای سنجش بین این دو خرید وجود ندارد. در جمع بالای صفحه هر مشتری یک بار شمرده می‌شود.</p>
          <p>اگر برای مشتری الگوی پک تعریف شده باشد، خریدهای او با ترکیب فعلی پک دسته‌بندی می‌شوند. خرید جداگانهٔ یک جزء، خرید مجدد پک محسوب نمی‌شود. در بازسازی از تنظیم فعلی موجودی، تماس‌های دستی، کنارگذاشتن مشتری و اطلاعات فعلی موبایل استفاده نمی‌شود. رتبه‌بندی هر روز فقط از خریدهای پیش از آن روز استفاده می‌کند که تا صبح همان روز به برنامه رسیده بودند. برای فاکتورهای اصلاح‌شده، اقلامی که امروز در هلو باقی مانده‌اند در دسترس‌اند و تاریخچهٔ تغییر یا حذف اقلام را نداریم.</p>
          <p>در {number.format(result.snapshotDays)} روز از {number.format(result.windowDays)} روزِ بازهٔ سنجش، فهرست بازشدهٔ فروشنده ثبت شده است. فهرست ثبت‌شده شامل ۲۰ ردیف اول و جایگزین‌هایی است که در این ۲۰ ردیف نمایش داده شده‌اند. مشاهده در فهرست، دریافت پیامک را تضمین نمی‌کند.</p>
        </details>
      </section>
      <section className={`${styles.panel} ${table.block}`}>
        <header className={styles.panelHeader}>
          <div><h2>جزئیات خریدهای مجدد</h2><p>در این هفته {number.format(result.events.length)} خرید مجددِ کالا یا پک ثبت شده که برای {number.format(result.evaluable)} مورد فرصت پیگیری وجود داشت. {!viewsUnavailable && result.snapshotDays > 0 && <>برای {number.format(result.events.filter(row => row.observedProductDay).length)} مورد، پیشنهاد همان کالا در فهرست واقعی ثبت شده است. </>} پیامک فروشِ پذیرفته‌شده یا اقدام ثبت‌شدهٔ فروشنده، پیگیری در سطح مشتری محسوب می‌شود.</p></div>
        </header>
        <nav className={table.tabs} aria-label="فیلتر خریدهای مجدد">
          {views.map(([key, label]) => <Link key={key} href={`${url}?week=${start}&view=${key}`}
            aria-current={key === selected ? "page" : undefined} className={key === selected ? styles.downloadPrimary : styles.downloadSecondary}>{label}</Link>)}
        </nav>
        {shown.length ? (
          <div className={table.scroll}>
            <table className={table.details}><thead><tr>
              <th>مشتری و کالا</th><th>خرید مجدد</th><th>فهرست ثبت‌شده</th><th>بازسازی</th><th>پیگیری پیش از خرید</th>
            </tr></thead><tbody>
              {shown.map(row => <tr key={JSON.stringify([row.customerId, row.day, row.key])}>
                <td><Link href={`/customers/${row.customerId}`}>{row.name}</Link><small>{row.product}</small></td>
                <td>{formatDay(row.day)}<small>خرید قبل در {formatDay(row.previousDay)}</small></td>
                <td>{row.observedDay ? formatDay(row.observedDay) : !row.evaluable ? "بدون روزِ فرصت" : row.observed === "missed" ? "خارج از فهرست" : "نامشخص"}
                  {row.observedDay && <small>{row.observedProductDay ? `همین کالا در ${formatDay(row.observedProductDay)}` : "پیشنهاد مشخصی برای این کالا ثبت نشده"}</small>}</td>
                <td>{row.replayDay ? formatDay(row.replayDay) : row.evaluable ? "خارج از فهرست" : "بدون روزِ فرصت"}
                  {row.replayDay && <small>{row.replayProductDay ? `همین کالا در ${formatDay(row.replayProductDay)}` : "پیشنهاد در سطح مشتری"}</small>}</td>
                <td>{row.touchDay ? `${row.touchChannel === "sms" ? "پیامک" : "پیگیری"} در ${formatDay(row.touchDay)}` : !row.evaluable ? "بدون روزِ فرصت" : touchesUnavailable ? "نامشخص" : "اقدامی ثبت نشده"}
                  {row.touchAfterViewDay && <small>پیگیری پس از نمایش در {formatDay(row.touchAfterViewDay)}</small>}
                  {row.earlyFeedbackDay && <small>پاسخ «هنوز موجودی دارد» در {formatDay(row.earlyFeedbackDay)}</small>}</td>
              </tr>)}
            </tbody></table>
          </div>
        ) : <p className={styles.empty}>{result.events.length ? "هیچ خریدی با این فیلتر پیدا نشد." : "در فاکتورهای این هفته، خرید مجددِ قابل تشخیص برای همان کالا یا پک پیدا نشد."}</p>}
      </section>
      {stockResponses && stockResponses.length > 0 && <section className={`${styles.panel} ${table.block}`}>
        <header className={styles.panelHeader}><div><h2>مشتری‌هایی که گفتند «هنوز موجودی دارم»</h2><p>این پاسخ‌ها در هفتهٔ انتخاب‌شده ثبت شده‌اند و برای بازبینی زمان تماس بعدی به کار می‌آیند.</p></div></header>
        <ul className={table.responses}>{stockResponses.map((row, i) => <li key={i}><Link href={`/customers/${row.id}`}>{row.name}</Link> · {formatDay(row.day)}</li>)}</ul>
      </section>}
    </>
  );
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className={styles.metric}><span>{label}</span><strong>{number.format(value)}</strong><small>{detail}</small></article>;
}
