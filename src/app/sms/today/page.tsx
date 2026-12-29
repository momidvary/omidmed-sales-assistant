import Link from "next/link";

import AppShell from "@/components/app-shell";
import AutoReceipts from "@/components/sms/auto-receipts";
import { tehranDateKey } from "@/lib/finance/metrics";
import { DAILY_SMS_TARGETS, DUE_SMS_GAP_DAYS, SMS_COOLDOWN_DAYS, WINBACK_COOLDOWN_DAYS } from "@/lib/sales/sms-targets";
import { configuredPatterns, patternBodyId, requestedReminderText } from "@/lib/sms/patterns";
import { displayedList } from "@/lib/sms/list-view";
import { createClient } from "@/lib/supabase/server";

import styles from "../sms.module.css";
import { loadTodayTargets } from "./load";
import todayStyles from "./today.module.css";
import TodaySmsList from "./today-sms-list";

const number = new Intl.NumberFormat("fa-IR");

const MAX_LIMIT = 100;

export default async function TodaySmsPage({
  searchParams,
}: {
  searchParams: Promise<{ limit?: string }>;
}) {
  const reminder = configuredPatterns().find(p => p.key === "followup");
  const params = await searchParams;
  const requested = Number.parseInt(params.limit ?? "", 10);
  const limit = Number.isFinite(requested)
    ? Math.min(MAX_LIMIT, Math.max(DAILY_SMS_TARGETS, requested))
    : DAILY_SMS_TARGETS;
  const supabase = await createClient();
  const now = new Date();
  const listDay = tehranDateKey(now);
  const { items, candidates, skipped, unavailableReason, dismissed } = await loadTodayTargets(supabase, limit, now);
  const snapshot = items.map(({ customerId, kind, score, product }) => ({ customerId, kind, score, product }));

  // Next encrypts the closed-over server ranking. A prefetch alone creates no evidence.
  async function recordView(visibleIds: string[]): Promise<"saved" | "stale" | "error"> {
    "use server";
    if (unavailableReason) return "error";
    if (tehranDateKey(new Date()) !== listDay) return "stale";
    const displayed = displayedList(snapshot, visibleIds);
    if (!displayed) return "error";
    const db = await createClient();
    const { error } = await db.from("daily_sms_list_views").insert({ list_day: listDay, items: displayed });
    // Reopening, retrying or a second tab can submit the same snapshot concurrently.
    return !error || error.code === "23505" ? "saved" : "error";
  }

  return (
    <AppShell active="sms-today" title="پیامک‌های امروز" subtitle="مشتری‌هایی که امروز ارزش پیام دادن دارند">
      <AutoReceipts />
      <section className={styles.hero}>
        <div>
          <span>فروش و بازاریابی</span>
          <h2>{unavailableReason ? "فهرست پیشنهادهای پیامک" : `${number.format(items.length)} مشتری برای پیامک امروز`}</h2>
          {!unavailableReason && (
            <p>
              از {number.format(candidates)} پروندهٔ قابل پیگیری، {number.format(items.length)} مورد نمایش داده شده است.
              {" "}{number.format(items.filter(t => t.likelihood === "high" && t.kind === "reorder").length)} مورد برای یادآوری خرید مجدد اولویت زیاد دارند.
              نزدیکی به موعد و تکرار خرید از مبلغ خرید مهم‌ترند.
            </p>
          )}
        </div>
        <div>
          <Link href="/sms?view=failed&range=week" className={styles.ready}>پیگیری نرسیده‌ها</Link>
          <Link href="/sms" className={styles.ready}>تاریخچه پیامک‌ها</Link>
        </div>
      </section>
      <details className={todayStyles.card} id="reminder-template">
        <summary>الگوی یادآوری خرید مجدد · {reminder ? "کد " + patternBodyId(reminder) : "غیرفعال"}</summary>
        <p className={todayStyles.hint}>
          الگو در این فهرست برای خریدار قبلی با اولویت زیاد نمایش داده می‌شود. فقط اگر مشتری یادآوری خواسته است، تیک تأیید را بزنید.
          برای معرفی اولیه از بخش <Link href="/sales/intro">مشتریان بالقوه</Link> استفاده کنید.
        </p>
        {reminder && <p style={{whiteSpace:"pre-line"}}>{reminder.text}</p>}
        {reminder?.text !== requestedReminderText && (
          <>
            <h3>متن پیشنهادی برای ثبت در ملی‌پیامک</h3>
            <p className={todayStyles.hint}>این متن هنوز در برنامه فعال نیست. متغیر اول نام مشتری و متغیر دوم شمارهٔ تماس امیدمد است.</p>
            <textarea aria-label="متن الگوی پیشنهادی" readOnly rows={4} style={{width:"100%",font:"inherit"}} value={requestedReminderText} />
            <a href="https://login.melipayamak.com/" target="_blank" rel="noreferrer">ورود به پنل ملی‌پیامک</a>
          </>
        )}
      </details>

      {!unavailableReason && (
        <p className={todayStyles.hint}>
          اولویت زیاد برای مشتری نزدیک حد سفارش طبق موجودی گزارش‌شده یا کالایی با چرخهٔ حداکثر ۴۵ روز و میانهٔ خطای حداکثر ۱۰ روز است.
          در حالت دوم، مشتری باید در ۱۸۰ روز اخیر دست‌کم ۵ روز و در ۹۰ روز اخیر دست‌کم ۲ روز خرید کرده باشد.
          این رتبه تضمین خرید نیست.{" "}
          <Link href="/reports/sales-coverage">نتیجهٔ هفت‌روزهٔ پیشنهادها</Link>
        </p>
      )}

      {!unavailableReason && (
        <p className={todayStyles.hint}>
          کنار گذاشته شده‌ها:{" "}
          {[
            [
              "پیامک اخیر",
              `پیامک در ${number.format(SMS_COOLDOWN_DAYS)} روز اخیر (اگر جنسش رو به تمام شدن باشد ${number.format(DUE_SMS_GAP_DAYS)} روز؛ مشتری دورشده: ${number.format(WINBACK_COOLDOWN_DAYS)} روز)`,
            ],
            ["خرید تازه", "خرید در سه روز اخیر"],
            ["تماس اخیر", "تماس در هفته اخیر"],
            ["تا موعد پیگیری تعیین‌شده", "هنوز موعد تعیین‌شده نرسیده"],
            ["پیش از بازهٔ پیگیری کالا", "هنوز تا پیگیری کالا مانده"],
            ["موبایل ندارد", "بدون موبایل معتبر"],
            ["از دست رفته", "از دست رفته"],
            ["شماره تکراری", "شماره تکراری در چند مشتری"],
          ]
            .map(([key, label]) => `${label}: ${number.format(skipped[key] ?? 0)}`)
            .join(" · ")}
        </p>
      )}

      {!unavailableReason && skipped["تبلیغات مسدود"] > 0 && (
        <p className={todayStyles.hint}>
          دریافت تبلیغات برای {number.format(skipped["تبلیغات مسدود"])} پرونده مسدود است.{" "}
          <Link href="/sms?view=blocked">مشاهدهٔ سابقه</Link>
        </p>
      )}
      {!unavailableReason && skipped["کد ۱۱"] > 0 && (
        <p className={todayStyles.error} role="status">
          شماره‌های دارای کد ۱۱ تا هفت روز از پیشنهادها کنار گذاشته می‌شوند. فقط از تاریخچه و پس از بررسی علت پیگیری کنید.{" "}
          <Link href="/sms?view=code11&range=week">بررسی علت و پیام‌های ردشده</Link>
        </p>
      )}
      <TodaySmsList key={listDay} targets={items} dismissed={dismissed} unavailableReason={unavailableReason}
        recordView={unavailableReason ? null : recordView} />

      {candidates > items.length && limit < MAX_LIMIT ? (
        <Link className={todayStyles.more} href={`/sms/today?limit=${Math.min(MAX_LIMIT, limit + DAILY_SMS_TARGETS)}`}>
          {number.format(Math.min(DAILY_SMS_TARGETS, candidates - items.length))} نفر بیشتر
        </Link>
      ) : null}
    </AppShell>
  );
}
