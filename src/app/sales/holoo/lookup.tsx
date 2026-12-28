"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { lookupMobile } from "@/lib/sales/holoo";
import styles from "../trust/guide.module.css";

type Purchases = {
  customerId: string;
  name: string;
  city: string | null;
  purchases: { date: string; products: { name: string; quantity: number }[] }[];
};
const date = new Intl.DateTimeFormat("fa-IR", {
  dateStyle: "long",
  timeZone: "Asia/Tehran",
});
type ChromeWindow = Window & {
  chrome?: {
    runtime?: {
      sendMessage: (
        id: string,
        request: { type: string; ticket: string },
      ) => Promise<{ mobile?: string }>;
    };
  };
};
const manual = "شماره از افزونه دریافت نشد. شمارهٔ کامل را همین‌جا وارد کنید.";
export default function Lookup() {
  const [mobile, change] = useState(""),
    [status, note] = useState(""),
    [busy, pending] = useState(false);
  const [data, set] = useState<Purchases | null>(null);
  const request = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const reset = useCallback(() => {
    revision.current++;
    request.current?.abort();
    request.current = null;
    pending(false);
    set(null);
    note("");
  }, []);
  const lookup = useCallback(
    async (raw: string) => {
      reset();
      const number = lookupMobile(raw);
      if (!number) {
        note("یک شمارهٔ کامل موبایل وارد کنید.");
        return;
      }
      const job = new AbortController();
      request.current = job;
      const timer = setTimeout(() => job.abort(), 15000);
      pending(true);
      note("در حال خواندن خریدهای مشتری…");
      try {
        const res = await fetch("/api/sales/holoo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mobile: number }),
          redirect: "manual",
          cache: "no-store",
          signal: job.signal,
        });
        if (request.current !== job) return;
        if (res.type === "opaqueredirect" || [401, 403].includes(res.status)) {
          note("دوباره با حساب فروشنده یا مدیر وارد امیدمد شوید.");
          return;
        }
        const value = await res.json();
        if (request.current !== job) return;
        if (res.ok && Array.isArray(value.purchases)) {
          set(value);
          note("");
          return;
        }
        note(
          value.error === "ambiguous"
            ? "شماره مشترک یا اطلاعات ناسازگار است. پرونده را در میز فروش بررسی کنید."
            : value.error === "missing"
              ? "پروندهٔ فعال هلو با این شماره پیدا نشد."
              : "استعلام انجام نشد. دوباره تلاش کنید.",
        );
      } catch {
        if (request.current === job)
          note("ارتباط برقرار نشد. اتصال را بررسی و دوباره تلاش کنید.");
      } finally {
        clearTimeout(timer);
        if (request.current === job) {
          pending(false);
          request.current = null;
        }
      }
    },
    [reset],
  );
  useEffect(() => {
    // The URL contains a short-lived ticket, never the number. Manual lookup
    // remains available if Chrome suspended the worker or login intervened.
    let mounted = true;
    const ticket = location.hash.match(
      /^#lookup=([a-p]{32})\.([0-9a-f-]{36})$/,
    );
    const rev = revision.current;
    if (ticket) {
      const runtime = (window as ChromeWindow).chrome?.runtime;
      const run = async () => {
        if (!mounted) return;
        history.replaceState(history.state, "", location.pathname);
        let value;
        try {
          value = await runtime?.sendMessage(ticket[1], {
            type: "consumeHoloo",
            ticket: ticket[2],
          });
        } catch {}
        if (!mounted || rev !== revision.current) return;
        const incoming = lookupMobile(value?.mobile);
        if (!incoming) {
          note(manual);
          return;
        }
        change(incoming);
        void lookup(incoming);
      };
      void Promise.resolve().then(run);
    }
    return () => {
      mounted = false;
      request.current?.abort();
    };
  }, [lookup]);
  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <Link href="/sales/desk">میز کار فروشنده</Link>
        <span>فقط مشاهده · بدون تغییر فاکتور یا ارسال پیام</span>
      </div>
      <section>
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void lookup(mobile);
          }}
        >
          <label>
            موبایل مشتری
            <input
              type="tel"
              dir="ltr"
              maxLength={32}
              placeholder="09…"
              value={mobile}
              onChange={(e) => {
                reset();
                change(e.target.value);
              }}
            />
          </label>
          <div className={styles.row}>
            <button disabled={busy}>استعلام از هلو</button>
            <button
              type="button"
              className={styles.cancel}
              onClick={() => {
                reset();
                change("");
              }}
            >
              پاک کردن
            </button>
          </div>
        </form>
        <div role="status">{status}</div>
        {data && (
          <>
            <div className={styles.row}>
              <h2>
                {data.name} {data.city && " · " + data.city}
              </h2>
              <Link href={`/customers/${data.customerId}`}>
                پرونده و همهٔ خریدها
              </Link>
              <Link href={`/sales/trust?customer=${data.customerId}`}>
                کیفیت و ارسال
              </Link>
            </div>
            {!data.purchases.length && <p>فاکتور فروش قابل نمایش ندارد.</p>}
            {data.purchases.map((sale, i) => (
              <div className={styles.draft} key={i}>
                <strong>
                  {date.format(new Date(sale.date + "T12:00:00Z"))}
                </strong>
                {sale.products.length ? (
                  sale.products.map((item, k) => (
                    <div key={k} className={styles.row}>
                      <span>{item.name}</span>
                      <b>تعداد {item.quantity.toLocaleString("fa-IR")}</b>
                    </div>
                  ))
                ) : (
                  <p>قلم قابل نمایش ندارد.</p>
                )}
              </div>
            ))}
            <p>
              تا شش قلم در هر فاکتور نمایش داده می‌شود. پیش از اعلام قیمت و
              موجودی، آن‌ها را جداگانه بررسی کنید.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
