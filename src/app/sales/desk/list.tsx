"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { channels, results, type DeskResult, type Row } from "@/lib/sales/desk";
import { deliveryLabel } from "@/lib/sms/receipt";
import { saveDeskResult } from "./actions";
import styles from "./desk.module.css";

const format = new Intl.DateTimeFormat("fa-IR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Asia/Tehran",
});
const persian = new Intl.NumberFormat("fa-IR");
const day = (date: string) => format.format(new Date(date + "T10:00:00+03:30"));
type Card = Row & { hint?: string; link?: string; action?: string };

export default function DeskList({
  rows,
  newMobile,
  today,
}: {
  rows: Card[];
  newMobile: string | null;
  today: string;
}) {
  const [notice, setNotice] = useState("");
  return (
    <section className={styles.list} aria-label="فهرست کارهای فروش">
      {notice && (
        <div role="status" className={styles.notice}>
          {notice}
        </div>
      )}
      {newMobile && (
        <article className={styles.card}>
          <div className={styles.head}>
            <strong>ثبت اولین گفت‌وگو</strong>
            <bdi dir="ltr">{newMobile}</bdi>
          </div>
          <p>
            پروندهٔ فعالی برای این شماره پیدا نشد. نتیجهٔ گفت‌وگو را انتخاب کنید
            تا مشتری و پیگیری با هم ثبت شوند. پیامک معرفی ارسال نمی‌شود.
          </p>
          <ResultEditor mobile={newMobile} today={today} onSave={setNotice} />
        </article>
      )}
      {!rows.length && !newMobile && (
        <div className={styles.empty}>موردی در این فهرست نیست.</div>
      )}
      {rows.map((row) => (
        <RecordCard
          key={row.id + row.updated_at}
          row={row}
          today={today}
          onSave={setNotice}
        />
      ))}
    </section>
  );
}

function RecordCard({
  row,
  today,
  onSave,
}: {
  row: Card;
  today: string;
  onSave: (value: string) => void;
}) {
  const last = row.last;
  const previous =
    last?.notes === "SMS accepted by provider"
      ? "درخواست پیامک ثبت شد"
      : last?.notes;
  const when = row.date === today ? "امروز" : row.date ? day(row.date) : null;

  return (
    <article className={styles.card}>
      <div className={styles.head}>
        <div>
          <Link
            prefetch={false}
            href={`/customers/${row.id}`}
            className={styles.name}
          >
            {row.name}
          </Link>
          <div className={styles.meta}>
            {row.phone && <bdi dir="ltr">{row.phone}</bdi>}
            {row.city && <span>{row.city}</span>}
            <span>{row.status === "prospect" ? "مشتری بالقوه" : "مشتری"}</span>
          </div>
        </div>
        <div className={styles.tags}>
          {row.promise && <span>قول خرید</span>}
          {row.quote && <span>قیمت باز</span>}
          {when && (
            <span data-late={row.overdue}>
              {row.overdue ? "عقب‌افتاده · " : ""}
              {when}
            </span>
          )}
        </div>
      </div>
      {row.hint && <p className={styles.hint}>{row.hint}</p>}
      {row.quote?.product_interest && (
        <p>کالای موردنظر · {row.quote.product_interest}</p>
      )}
      {last && (
        <p>
          آخرین پیگیری · {format.format(new Date(last.followup_at))}{" "}
          {previous && " · " + previous.slice(0, 240)}
        </p>
      )}
      {row.sent && <p>آخرین پیامک فروش · {deliveryLabel(row.sent)}</p>}
      {row.daily_sms_hidden_through &&
        row.daily_sms_hidden_through >= today && (
          <p>این پرونده از پیشنهادهای پیامک کنار گذاشته شده است.</p>
        )}
      <div className={styles.actions}>
        {row.link && (
          <Link className={styles.primary} prefetch={false} href={row.link}>
            {row.action}
          </Link>
        )}
        <Link prefetch={false} href={`/sales/trust?customer=${row.id}`}>کیفیت و ارسال</Link>
        <Link prefetch={false} href={`/customers/${row.id}`}>
          پرونده
        </Link>
        <details>
          <summary>ثبت نتیجه</summary>
          <ResultEditor row={row} today={today} onSave={onSave} />
        </details>
      </div>
    </article>
  );
}

function ResultEditor({
  row,
  mobile,
  today,
  onSave,
}: ({ row: Card; mobile?: never } | { mobile: string; row?: never }) & {
  today: string;
  onSave: (value: string) => void;
}) {
  const [result, choose] = useState<DeskResult | null>(null);
  const [days, setDays] = useState(1);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [request, setRequest] = useState("");
  const next =
    result &&
    results[result].days &&
    days >= 1 &&
    days <= 365 &&
    Number.isInteger(days)
      ? format.format(
          new Date(Date.parse(today + "T10:00:00+03:30") + days * 86400000),
        )
      : null;
  function submit(form: FormData) {
    if (!result || pending) return;
    form.set("request", request);
    if (row) {
      form.set("customer", row.id);
      form.set("version", row.updated_at);
    } else {
      form.set("newMobile", mobile);
    }
    form.set("result", result);
    form.set("today", today);
    setError("");
    start(async () => {
      try {
        const saved = await saveDeskResult(form);
        if (saved.error) {
          setError(saved.error);
          return;
        }
        choose(null);
        onSave(
          [
            row?.name ?? String(form.get("name")),
            results[result].label,
            next ? "پیگیری " + next : "ثبت شد",
          ].join(" · "),
        );
      } catch {
        setError(
          "ارتباط قطع شد. پیش از تلاش دوباره سابقهٔ پرونده را بررسی کنید.",
        );
      }
    });
  }

  return (
    <>
      <div className={styles.outcomes}>
        {(Object.keys(results) as DeskResult[])
          .filter((id) => !!row || id !== "unanswered")
          .map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === result}
              disabled={pending}
              onClick={() => {
                choose(id);
                setDays(results[id].days);
                setError("");
                setRequest(crypto.randomUUID());
              }}
            >
              {results[id].label}
            </button>
          ))}
      </div>
      {result && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            submit(new FormData(event.currentTarget));
          }}
        >
          {!row && (
            <>
              <label>
                نام مشتری یا کلینیک
                <input
                  name="name"
                  required
                  maxLength={180}
                  disabled={pending}
                />
              </label>
              <label>
                شهر (اختیاری)
                <input name="city" maxLength={100} disabled={pending} />
              </label>
            </>
          )}
          {row && result !== "unanswered" ? (
            <label>
              نوع ارتباط
              <select name="direction" required defaultValue="" disabled={pending}>
                <option value="" disabled>انتخاب کنید</option>
                <option value="inbound">گفت‌وگوی تازه به درخواست مشتری</option>
                <option value="followup">ادامه یا پیگیری فروشنده</option>
              </select>
            </label>
          ) : !row && <p>شروع گفت‌وگوی ورودی ثبت می‌شود.</p>}
          <label>
            روش ارتباط
            <select name="channel" required defaultValue="" disabled={pending}>
              <option value="" disabled>
                انتخاب کنید
              </option>
              {Object.entries(channels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {results[result].days > 0 && (
            <label>
              چند روز دیگر؟
              <input
                type="number"
                step={1}
                min={1}
                max={365}
                name="days"
                value={days || ""}
                required
                onChange={(event) => setDays(Number(event.target.value))}
                disabled={pending}
              />
            </label>
          )}
          <label className={styles.note}>
            خلاصهٔ سؤال و پاسخ شما
            <input
              name="note"
              maxLength={500}
              placeholder={
                result === "stock"
                  ? "مثلاً ۶۰۰ پک مانده است"
                  : "کالا یا توضیح مشتری"
              }
              disabled={pending}
            />
          </label>
          <div className={styles.note}>
            {result === "decline"
              ? "پیگیری و فرصت باز بسته می‌شود و مشتری تا بازگردانی از پیشنهاد پیامک کنار می‌رود."
              : result === "bought"
                ? "خرید در پیگیری فروش ثبت و فرصت باز بسته می‌شود. فاکتور هلو ایجاد نمی‌شود."
                : next
                  ? `یادآوری در ${next}، ساعت ${persian.format(10)} صبح. پیامکی ارسال نمی‌شود.`
                  : "از ۱ تا ۳۶۵ روز انتخاب کنید."}
          </div>
          {error && (
            <p role="alert" className={styles.note}>
              {error}
            </p>
          )}
          <button className={styles.primary} disabled={pending}>
            {pending ? "در حال ثبت…" : "ثبت «" + results[result].label + "»"}
          </button>
          <button type="button" onClick={() => choose(null)} disabled={pending}>
            انصراف
          </button>
        </form>
      )}
    </>
  );
}
