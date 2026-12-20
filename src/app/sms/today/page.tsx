import Link from "next/link";

import AppShell from "@/components/app-shell";
import AutoReceipts from "@/components/sms/auto-receipts";
import { tehranDateKey } from "@/lib/finance/metrics";
import { DAILY_SMS_TARGETS, DUE_SMS_GAP_DAYS, SMS_COOLDOWN_DAYS, WINBACK_COOLDOWN_DAYS } from "@/lib/sales/sms-targets";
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
              از بین {number.format(candidates)} مشتری که امروز دلیلی برای پیام دارند، {number.format(items.length)} نفر با
              بیشترین امتیاز آمده‌اند. اول کسانی می‌آیند که جنسشان رو به تمام شدن است و احتمال خریدشان بیشتر است. امتیاز از موعد خرید، کم شدن خرید، قیمت گرفتن، ارزش مشتری و پیگیری‌های شما ساخته
              می‌شود. بدهکاری هلو در آن حساب نمی‌شود.
            </p>
          )}
        </div>
        <div>
          <Link href="/sms?view=failed&range=week" className={styles.ready}>پیگیری نرسیده‌ها</Link>
          <Link href="/sms" className={styles.ready}>تاریخچه پیامک‌ها</Link>
        </div>
      </section>

      {!unavailableReason && (
        <p className={todayStyles.hint}>
          احتمال خرید برای کسانی نوشته می‌شود که جنسشان رو به تمام شدن است. زیاد: حداکثر هر ۴۵ روز خرید می‌کند و در ۶
          ماه اخیر دست‌کم ۵ بار خریده، یا موجودی‌اش ثبت شده است. متوسط: حداکثر هر ۷۰ روز، با دست‌کم ۳ خرید در ۶ ماه
          اخیر. کم: بقیه. برای دقیق‌تر شدن، موجودی مشتری را بپرسید و در صفحهٔ مدیریت او ثبت کنید.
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

      <TodaySmsList targets={items} dismissed={dismissed} unavailableReason={unavailableReason}
        recordView={unavailableReason ? null : recordView} />

      {candidates > items.length && limit < MAX_LIMIT ? (
        <Link className={todayStyles.more} href={`/sms/today?limit=${Math.min(MAX_LIMIT, limit + DAILY_SMS_TARGETS)}`}>
          {number.format(Math.min(DAILY_SMS_TARGETS, candidates - items.length))} نفر بیشتر
        </Link>
      ) : null}
    </AppShell>
  );
}
