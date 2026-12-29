import { conversionReport, type Purchase } from "@/lib/sales/conversion";
import Link from "next/link";
import { redirect } from "next/navigation";
import AppShell from "@/components/app-shell";
import AutoReceipts from "@/components/sms/auto-receipts";
import { createClient } from "@/lib/supabase/server";
import { readHistory } from "@/lib/supabase/read-history";
import { getTeamContext } from "@/lib/team";
import { tehranDateKey } from "@/lib/finance/metrics";
import { deliveryReport, receiptAudit } from "@/lib/sms/follow-up";
import {
  makeDesk,
  deskMobile,
  matchesPerson,
  type Last,
  type Person,
  type Quote,
  type Row,
} from "@/lib/sales/desk";
import { loadIntroQueue, readyLeads } from "../intro/queue";
import { loadTodayTargets } from "../../sms/today/load";
import DeskList from "./list";
import styles from "./desk.module.css";

const format = new Intl.NumberFormat("fa-IR");
const path = "/sales/desk";
const size = 20;
type Params = { view?: string; q?: string; page?: string };
type Entry = Row & { hint?: string; link?: string; action?: string };

export default async function SellerDesk({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const team = await getTeamContext();
  if (!team) redirect("/login");
  if (team.role === "packer") redirect("/workshop");
  const params = await searchParams;
  const db = await createClient();
  const now = new Date();
  const today = tehranDateKey(now);
  const [customers, history, opportunities, pool, sms, sales] = await Promise.all([
    readHistory<Person>((from, to) =>
      db
        .from("customers")
        .select(
          "id,name,phone,normalized_phone,city,status,next_followup_at,updated_at,daily_sms_hidden_through",
        )
        .eq("owner_id", team.ownerId)
        .is("archived_at", null)
        .neq("status", "lost")
        .order("id")
        .range(from, to),
    ),
    readHistory<Last>((from, to) =>
      db
        .from("followups")
        .select(
          "customer_id,followup_at,next_followup_at,notes,channel,outcome,desk_result",
        )
        .eq("owner_id", team.ownerId)
        .order("followup_at")
        .order("id")
        .range(from, to),
    ),
    readHistory<Quote>((from, to) =>
      db
        .from("sales_opportunities")
        .select("customer_id,next_followup_at,product_interest")
        .eq("owner_id", team.ownerId)
        .in("status", ["open", "on_hold"])
        .order("updated_at")
        .order("id")
        .range(from, to),
    ),
    loadIntroQueue(db),
    loadTodayTargets(db, size, now),
    readHistory<Purchase>((from,to) => db.from("invoices")
      .select("customer_id,invoice_date,holo_creation_at")
      .eq("owner_id",team.ownerId).in("source",["holo_agent","holo_qrp"])
      .or("holo_is_deleted.is.null,holo_is_deleted.eq.false").gt("total_amount",0)
      .gte("holo_creation_at",new Date(now.getTime()-31*86400000).toISOString())
      .order("id").range(from,to)),
  ]);
  if (customers.error || history.error || opportunities.error || pool.failed) {
    return (
      <AppShell active="seller-desk" title="میز کار فروشنده">
        <p className={styles.empty} role="alert">
          اطلاعات پیگیری کامل خوانده نشد. برای جلوگیری از کار تکراری، فهرست را{" "}
          <Link href={path}>دوباره بارگیری کنید</Link>.
        </p>
      </AppShell>
    );
  }
  const conversion = sales.error ? null : conversionReport(history.rows, sales.rows, now);
  const conversations = new Map(conversion?.entries.map(item => [item.id,item]));
  const messages = pool.introductions.rows;
  const week = messages.filter(
    (m) => Date.parse(m.created_at) >= now.getTime() - 7 * 86400000,
  );
  const report = deliveryReport(week);
  const intro = receiptAudit(week.filter((m) => m.source === "prospect_intro"));
  const rows = makeDesk(
    customers.rows,
    history.rows,
    opportunities.rows,
    messages,
    today,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const targets: Entry[] = sms.items.flatMap((t) => {
    const row = byId.get(t.customerId);
    return row && row.status !== "prospect"
      ? [
          {
            ...row,
            hint: [t.kindLabel, t.reasons[0]].filter(Boolean).join(" · "),
            action: "مشاهدهٔ پیشنهاد",
            link: "/sms/today#target-" + row.id,
          },
        ]
      : [];
  });
  const prospects: Entry[] = readyLeads(pool)
    .slice(0, size)
    .flatMap((lead) => {
      const row = byId.get(lead.id);
      return row
        ? [
            {
              ...row,
              hint: lead.province_resolved ?? "معرفی اولیه",
              action: "مرور متن معرفی",
              link: "/sales/intro?clinic=" + row.id + "#intro-messages",
            },
          ]
        : [];
    });
  const lists: {
    key: string;
    label: string;
    items: Entry[];
    detail: string;
  }[] = [
    {
      key: "due",
      label: "تا پایان امروز",
      items: rows.filter((r) => r.due),
      detail:
        "قول خرید و قیمت‌های باز اول می‌آیند. موارد عقب‌افتاده را هم در این فهرست می‌بینید.",
    },
    {
      key: "inbound",
      label: "گفت‌وگوهای ورودی",
      items: rows.filter(r => conversations.has(r.id)).map(r => {
        const c = conversations.get(r.id)!;
        const result = c.bought ? "فاکتور هلو ثبت شد" : c.complete ? "بدون فاکتور طی ۷ روز" : "در انتظار فاکتور";
        return {...r, hint: c.channel + " · " + result};
      }),
      detail: conversion ? "آخرین گفت‌وگوی ورودی هر پروندهٔ فعال در ۳۰ روز اخیر" : "داده‌های هلو کامل خوانده نشد.",
    },
    {
      key: "overdue",
      label: "عقب‌افتاده",
      items: rows.filter((r) => r.overdue),
      detail: "زمان پیگیری این پرونده‌ها گذشته است.",
    },
    {
      key: "quotes",
      label: "قیمت باز",
      items: rows.filter((r) => r.scheduled && r.quote),
      detail: "درخواست‌های قیمت باز یا در انتظار، همراه با تاریخ پیگیری بعدی.",
    },
    {
      key: "promise",
      label: "قول خرید",
      items: rows.filter((r) => r.scheduled && r.promise),
      detail:
        "این مشتریان قول خرید داده‌اند. قبل از پیگیری، فاکتور هلو را در پرونده ببینید.",
    },
    {
      key: "next",
      label: "روزهای بعد",
      items: rows.filter((r) => r.scheduled && !r.due),
      detail:
        "یادآوری‌های آینده فقط برای فروشنده هستند. پیامکی خودکار ارسال نمی‌شود.",
    },
    {
      key: "sms",
      label: "پیشنهاد امروز",
      items: targets,
      detail:
        sms.unavailableReason ??
        "از فهرست پیامک‌های امروز. دلیل پیشنهاد و متن را پیش از ارسال بررسی کنید.",
    },
    {
      key: "intro",
      label: "معرفی تازه",
      items: prospects,
      detail:
        "تا ۲۰ کلینیک بعدی از صف معرفی. با هر ارسال، نفر بعدی جایگزین می‌شود. برای سرنخ جدید با تحویل تأییدشده، در صورت نداشتن پیگیری قبلی، سه روز بعد یادآوری می‌شود.",
    },
  ];
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const current = q
    ? {
        key: "search",
        label: "نتیجهٔ جست‌وجو",
        items: rows.filter((r) => matchesPerson(r, q)),
        detail:
          "برای پیام ورودی، پروندهٔ درست را پیدا کنید و نتیجه را ثبت کنید. پیامک با تحویل نامشخص را تکرار نکنید.",
      }
    : (lists.find((l) => l.key === params.view) ?? lists[0]);
  const pages = Math.max(1, Math.ceil(current.items.length / size));
  const page = Math.min(
    pages,
    Math.max(1, parseInt(params.page ?? "1", 10) || 1),
  );
  const link = (n: number) =>
    path + "?" + new URLSearchParams({ view: current.key, q, page: String(n) });
  return (
    <AppShell
      active="seller-desk"
      title="میز کار فروشنده"
      subtitle="پیگیری‌های تیم فروش و ثبت پاسخ مشتری"
    >
      <AutoReceipts />
      <div className={styles.desk}>
        <Link prefetch={false} href="/sales/holoo">استعلام خریدهای هلو با شمارهٔ موبایل</Link>
        <Link prefetch={false} href="/sales/trust">راهنمای فروش · کیفیت کالا و ارسال رایگان</Link>
        <section className={styles.banner}>
          <div>
            <h2>پیام تازه دارید؟</h2>
            <p>
              با نام یا شماره جست‌وجو کنید. برای ثبت مشتری جدید، شمارهٔ کامل
              موبایل را وارد کنید.
            </p>
          </div>
          <form action={path} className={styles.search}>
            <input
              type="search"
              defaultValue={q}
              key={q}
              name="q"
              maxLength={100}
              placeholder="نام یا شماره موبایل"
              aria-label="نام یا شماره موبایل"
              required
            />
            <button>جست‌وجو</button>
          </form>
        </section>
        <nav className={styles.tabs} aria-label="صف‌های فروش">
          {lists.map((l) => (
            <Link
              key={l.key}
              prefetch={false}
              aria-current={l.key === current.key ? "page" : undefined}
              href={path + "?view=" + l.key}
            >
              {l.label}
              <strong>
                {l.key === "sms" && sms.unavailableReason
                  ? "—"
                  : format.format(l.items.length)}
              </strong>
            </Link>
          ))}
        </nav>
        {team.role === "owner" && (
          <details className={styles.conversions}>
            <summary>مربی فروش روی کروم · نسخهٔ آزمایشی</summary>
            <p>برای واتساپ، بله، ایتا و روبیکا وب. متن فقط در همین نمایهٔ کروم نگهداری می‌شود. با اطلاع طرفین، یک گفت‌وگوی کاری را انتخاب و نمونه‌ها را قبل از استفاده بازبینی کنید. در صورت تشخیص ندادن چت، از ثبت دستی استفاده کنید.</p>
            <a href="/omidmed-local.zip" download>دریافت افزونه و راهنمای نصب</a>
            <p>فایل را استخراج کنید. در <bdi>chrome://extensions</bdi> گزینهٔ Developer mode را روشن کنید و با Load unpacked پوشهٔ حاوی manifest.json را باز کنید. در نسخهٔ ۰٫۵ بعد از شروع ثبت، در «خریدهای هلو» شماره را وارد و «اتصال این چت به هلو» را بزنید. تب امیدمد باید در همین پنجره باز باشد. پیشنهادها را بازبینی و خودتان ارسال کنید. برای سنجش تبدیل، شروع گفت‌وگو را در همین میز هم ثبت کنید.</p>
          </details>
        )}
        <details className={styles.conversions}>
          <summary>تبدیل گفت‌وگو به فاکتور هلو · ۳۰ روز اخیر · {conversion ?
            conversion.evaluated ? (conversion.converted / conversion.evaluated).toLocaleString("fa-IR",{style:"percent",maximumFractionDigits:1}) : "هنوز قابل سنجش نیست"
            : "خطا در خواندن فاکتورها"}</summary>
          {conversion && <>
            <p>{format.format(conversion.total)} گفت‌وگو · {format.format(conversion.converted)} خرید از {format.format(conversion.evaluated)} بازهٔ کامل · {format.format(conversion.pending)} در انتظار تکمیل</p>
            {conversion.byChannel.map(c => <div key={c.channel}>
              <strong>{c.channel}</strong> · {format.format(c.converted)} خرید از {format.format(c.evaluated)} بازهٔ کامل · {format.format(c.pending)} در انتظار
            </div>)}
            <p>«ثبت نتیجه» را باز کنید و برای اولین پیام، «گفت‌وگوی تازه به درخواست مشتری» را انتخاب کنید. پیام‌های همان پرونده تا ۷ روز یک گفت‌وگو محسوب می‌شوند. فقط فاکتور مثبت و حذف‌نشدهٔ همان پرونده پس از ثبت گفت‌وگو تا ۷ روز بعد شمرده می‌شود. بازه با رسیدن داده‌های هلو به انتهای آن کامل می‌شود. انتخاب «خرید کرد» به تنهایی فروش محسوب نمی‌شود.</p>
          </>}
        </details>
        <aside className={styles.report}>
          <strong>پیامک‌های ۷ روز اخیر</strong>
          <Link prefetch={false} href="/sms?view=failed&range=week">
            نیازمند بررسی <b>{format.format(report.failed)}</b>
          </Link>
          <Link prefetch={false} href="/sms?view=blocked&range=week">
            مسدود {format.format(report.blocked)}
          </Link>
          <Link prefetch={false} href="/sms?view=pending&range=week">
            در انتظار {format.format(report.pending)}
          </Link>
          <Link prefetch={false} href="/sms?view=unknown&range=week">
            نامشخص {format.format(report.unknown)}
          </Link>
          <Link prefetch={false} href="/sms?view=delivered&range=week">
            تحویل تأییدشده {format.format(report.delivered)}
          </Link>
          <Link
            prefetch={false}
            href="/sms?range=week&scope=intro&receipt=missing"
          >
            معرفی بدون شناسه {format.format(intro.missing)}
          </Link>
        </aside>
        <div className={styles.title}>
          <div>
            <h2>
              {current.label} · {format.format(current.items.length)} نفر
            </h2>
            <p>{current.detail}</p>
          </div>
          {q ? (
            <Link href={path}>پاک کردن جست‌وجو</Link>
          ) : (
            <Link
              prefetch={false}
              href={
                current.key === "intro"
                  ? "/sales/intro"
                  : current.key === "sms"
                    ? "/sms/today"
                    : "/sales"
              }
            >
              {current.key === "intro"
                ? "همهٔ کلینیک‌ها"
                : current.key === "sms"
                  ? "پیامک‌های امروز"
                  : "قیف فروش"}
            </Link>
          )}
        </div>
        <DeskList
          key={current.key + q + page}
          newMobile={q && !current.items.length ? deskMobile(q) : null}
          today={today}
          rows={current.items.slice((page - 1) * size, page * size)}
        />
        {pages > 1 && (
          <nav className={styles.pager}>
            {page > 1 && (
              <Link prefetch={false} href={link(page - 1)}>
                قبلی
              </Link>
            )}
            <span>
              صفحهٔ {format.format(page)} از {format.format(pages)}
            </span>
            {page < pages && (
              <Link prefetch={false} href={link(page + 1)}>
                بعدی
              </Link>
            )}
          </nav>
        )}
      </div>
    </AppShell>
  );
}
