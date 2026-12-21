"use client";

import { hasLink, withoutLinks, introLinkWarning } from "@/lib/sms/follow-up";
import { useActionState, useState } from "react";

import SmsTextPresets from "@/components/sms/sms-text-presets";
import { saveIntroTemplate } from "./actions";
import styles from "./intro.module.css";
import { INTRO_OFFERS, INTRO_SMS_LIMIT, type TemplateResult } from "./intro-copy";

const initialState: TemplateResult = { status: "idle", text: "" };

export default function IntroTemplateEditor({ initialText }: { initialText: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [result, action, pending] = useActionState(saveIntroTemplate, initialState);

  return (
    <details className={styles.template}>
      <summary>ویرایش متن پیش‌فرض معرفی</summary>
      <form className={styles.templateForm} action={action}>
        <SmsTextPresets presets={INTRO_OFFERS} text={draft ?? initialText} onSelect={setDraft} disabled={pending} />
        <label htmlFor="intro-template">متن مشترک تیم فروش</label>
        <textarea id="intro-template" name="message_text" rows={4} dir="auto" maxLength={INTRO_SMS_LIMIT}
          value={draft ?? initialText} onChange={(event) => setDraft(event.target.value)} required />
        <small>جملهٔ آخر و شمارهٔ واتس‌اپ قابل ویرایش‌اند. برای کاهش احتمال رد شدن، متن را بدون لینک بنویسید. «لغو۱۱» هنگام ارسال اضافه می‌شود.</small>
        {hasLink(draft ?? initialText) && <div role="alert">{introLinkWarning}
          <button type="button" onClick={()=>setDraft(withoutLinks(draft ?? initialText))}>حذف لینک</button>
        </div>}
        <div className={styles.templateActions}>
          <button type="submit" disabled={pending || hasLink(draft ?? initialText)}>{pending ? "در حال ذخیره…" : "ذخیرهٔ متن پیش‌فرض"}</button>
        </div>
        {result.status !== "idle" && (
          <p role={result.status === "error" ? "alert" : "status"} className={styles.templateNotice}>{result.text}</p>
        )}
      </form>
    </details>
  );
}
