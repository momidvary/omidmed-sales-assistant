"use client";

import { useActionState } from "react";

import styles from "../intro.module.css";
import { importProspects, type ImportResult } from "./actions";

const initialState: ImportResult = { status: "idle", text: "" };
const fa = (value: number) => value.toLocaleString("fa-IR");

export default function ImportForm() {
  const [result, action, pending] = useActionState(importProspects, initialState);

  return (
    <form className={styles.templateForm} action={action}>
      <label htmlFor="prospect-rows">ردیف‌ها را از اکسل کپی کنید و اینجا بچسبانید</label>
      <textarea id="prospect-rows" name="rows" rows={14} dir="auto" required
        placeholder={"کلینیک فیزیوتراپی آرام\t09171234567\tشیراز\thttps://instagram.com/...\nدکتر رضایی\t09121234567\tتهران\tنظام پزشکی"} />
      <small>
        ستون‌ها به این ترتیب: نام کلینیک یا فیزیوتراپیست، موبایل، شهر یا استان، منبع (لینک سایت یا اینستاگرام، یا «نظام پزشکی»).
        اگر از اکسل کپی نمی‌کنید، ستون‌ها را با ویرگول جدا کنید. شماره‌هایی که قبلاً در برنامه هستند دوباره اضافه نمی‌شوند.
      </small>
      <div className={styles.templateActions}>
        <button type="submit" disabled={pending}>{pending ? "در حال افزودن…" : "افزودن به مشتریان بالقوه"}</button>
      </div>
      {result.status !== "idle" && (
        <div role={result.status === "error" ? "alert" : "status"} className={styles.templateNotice}>
          <p>{result.text}</p>
          {result.existing ? <p>{fa(result.existing)} شماره از قبل در برنامه بود و دوباره اضافه نشد.</p> : null}
          {result.repeated ? <p>{fa(result.repeated)} ردیف تکراری در همین فهرست یک بار حساب شد.</p> : null}
          {result.invalid?.length ? (
            <p>ردیف‌های بدون نام یا موبایل درست (شمارهٔ ردیف): {result.invalid.slice(0, 30).map(fa).join("، ")}{result.invalid.length > 30 ? "…" : ""}</p>
          ) : null}
        </div>
      )}
    </form>
  );
}
