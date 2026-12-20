"use client";
import { useState } from "react";
import { inspectToday } from "./panel-action";
import styles from "./sms.module.css";

export default function PanelCheck() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  return (
    <section className={styles.panelCheck}>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const data = await inspectToday();
            setStatus(data.error ?? data.report ?? "گزارش در دسترس نیست.");
          } catch {
            setStatus("بررسی کامل نشد. کمی بعد دوباره امتحان کنید.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "در حال بررسی…" : "بررسی اتصال و تطبیق امروز با ملی پیامک"}
      </button>
      <p role="status">
        {status ||
          "بدون ارسال پیامک، دسترسی مستقیم و درخواست‌های امروز را با گزارش ارسالی خط مقایسه کنید. رسید گوشی جداگانه بررسی می‌شود."}
      </p>
    </section>
  );
}
