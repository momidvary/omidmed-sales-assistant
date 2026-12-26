"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { withoutLinks, hasLink } from "@/lib/sms/follow-up";
import { ensureSingleSmsOptOut } from "@/lib/sms/melipayamak";
import styles from "./sms.module.css";

export default function Retry({
  id,
  customerId,
  mobile,
  text,
  source,
  checkPanel,
}: {
  id: string;
  customerId: string | null;
  mobile: string;
  text: string;
  source: string;
  checkPanel: boolean;
}) {
  const router = useRouter();
  const request = useRef<string | null>(null);
  const [draft, setDraft] = useState(() =>
    withoutLinks(text)
      .replace(/لغو\s*[1۱١][1۱١]/g, "")
      .trim(),
  );
  const [panelNotSent, setPanelNotSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const preview = ensureSingleSmsOptOut(draft);
  async function retry() {
    if (busy || request.current || (checkPanel && !panelNotSent) || !draft.trim() || hasLink(draft)) return;
    request.current = crypto.randomUUID();
    setBusy(true);
    try {
      const response = await fetch("/api/sms/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source,
          retryOf: id,
          confirmRetry: true,
          panelNotSent,
          customerId,
          mobile,
          text: draft,
          clientRequestId: request.current,
          scheduleFollowup: false,
          marketing: true,
        }),
      });
      const result = await response.json();
      setNotice(
        response.ok && result.success
          ? "درخواست جدید ثبت شد. گزارش تحویل را در تاریخچه ببینید."
          : result.error || "نتیجه نامشخص است. دوباره نفرستید.",
      );
      router.refresh();
    } catch {
      setNotice("پاسخ قطعی نرسید. ابتدا تاریخچه را بررسی کنید.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className={styles.retry}>
      <summary>بازبینی برای ارسال دوباره</summary>
      <p>
        فقط یک تلاش دیگر مجاز است. پیش از تأیید، شماره و رفع مشکل را بررسی کنید.
      </p>
      <label>
        متن بدون لینک
        <textarea
          rows={4}
          maxLength={1490}
          value={draft}
          disabled={busy || !!notice}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      {hasLink(draft) ? (
        <p role="alert">لینک را از پیام حذف کنید.</p>
      ) : (
        <p className={styles.preview}>{preview}</p>
      )}
      {checkPanel && !notice && (
        <label>
          <input type="checkbox" checked={panelNotSent} disabled={busy}
            onChange={event => setPanelNotSent(event.target.checked)} />{" "}
          در جزئیات همین شماره و ساعت، «ارسال نشده» را دیدم و علت را برطرف کردم.
        </label>
      )}
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        <button
          disabled={busy || (checkPanel && !panelNotSent) || hasLink(draft) || !draft.trim()}
          onClick={retry}
          type="button"
        >
          {busy ? (
            "در حال ثبت…"
          ) : (
            <>
              تأیید و ارسال دوباره به <bdi>{mobile}</bdi>
            </>
          )}
        </button>
      )}
    </details>
  );
}
