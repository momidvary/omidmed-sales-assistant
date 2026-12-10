"use client";

import { useActionState, useState } from "react";

import { saveIntroTemplate } from "./actions";
import styles from "./intro.module.css";
import { INTRO_SMS_LIMIT, SUGGESTED_INTRO_SMS, type TemplateResult } from "./intro-copy";

const initialState: TemplateResult = { status: "idle", text: "" };

export default function IntroTemplateEditor({ initialText }: { initialText: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [result, action, pending] = useActionState(saveIntroTemplate, initialState);

  return (
    <details className={styles.template}>
      <summary>ویرایش متن پیش‌فرض معرفی</summary>
      <form className={styles.templateForm} action={action}>
        <label htmlFor="intro-template">متن مشترک تیم فروش</label>
        <textarea id="intro-template" name="message_text" rows={4} dir="auto" maxLength={INTRO_SMS_LIMIT}
          value={draft ?? initialText} onChange={(event) => setDraft(event.target.value)} required />
        <small>این متن برای کلینیک‌های جدید آماده می‌شود. در کارت هر کلینیک می‌توانید متن همان پیام را تغییر دهید. «لغو۱۱» هنگام ارسال اضافه می‌شود.</small>
        <div className={styles.templateActions}>
          <button type="submit" disabled={pending}>{pending ? "در حال ذخیره…" : "ذخیرهٔ متن پیش‌فرض"}</button>
          <button type="button" className={styles.suggested} onClick={() => setDraft(SUGGESTED_INTRO_SMS)} disabled={pending}>
            استفاده از متن پیشنهادی
          </button>
        </div>
        {result.status !== "idle" && (
          <p role={result.status === "error" ? "alert" : "status"} className={styles.templateNotice}>{result.text}</p>
        )}
      </form>
    </details>
  );
}
