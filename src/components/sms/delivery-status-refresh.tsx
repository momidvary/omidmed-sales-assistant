"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type RefreshResponse = {
  success?: boolean;
  label?: string;
  checked?: number;
  delivered?: number;
  undelivered?: number;
  pending?: number;
  untracked?: number;
  errors?: number;
  remaining?: number;
  error?: string;
};

export default function DeliveryStatusRefresh({ introductions, messageId }: {
  introductions?: boolean; messageId?: string;
} = {}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refreshStatuses() {
    setLoading(true);
    setMessage(null);
    setError(null);

    try {
      const filter = messageId ? `?message=${encodeURIComponent(messageId)}`
        : introductions ? "?source=prospect_intro" : "";
      const response = await fetch("/api/sms/refresh-status" + filter, {
        method: "POST",
      });
      const data = (await response.json()) as RefreshResponse;

      if (!response.ok || data.error) {
        throw new Error(data.error || "بررسی وضعیت تحویل انجام نشد.");
      }

      const digits = new Intl.NumberFormat("fa-IR");
      const report = data.label || (data.checked
        ? `${digits.format(data.delivered ?? 0)} تحویل، ${digits.format(data.undelivered ?? 0)} نرسیده و ${digits.format(data.pending ?? 0)} در انتظار.`
        : "پیام در انتظار با شناسهٔ معتبر پیدا نشد.");
      setMessage(report +
        (data.errors ? ` پاسخ ${digits.format(data.errors)} استعلام نامعتبر بود. وضعیت قبلی حفظ شد.` : "") +
        (data.remaining ? ` ${digits.format(data.remaining)} مورد دیگر باقی است. برای ادامه دوباره بررسی کنید.` : "") +
        (data.untracked
        ? ` ${digits.format(data.untracked)} مورد بدون شناسه در کل سابقه، فقط در پنل قابل بررسی است.` : ""));
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "بررسی وضعیت تحویل انجام نشد.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        display: "grid",
        gap: 8,
        marginTop: messageId || introductions ? 4 : 14,
        paddingTop: messageId || introductions ? 0 : 14,
        borderTop: messageId || introductions ? "none" : "1px solid #e3ecea",
      }}
    >
      <button
        type="button"
        onClick={refreshStatuses}
        disabled={loading}
        style={{
          border: 0,
          borderRadius: 10,
          padding: messageId ? "6px 9px" : "10px 14px",
          background: "#1b6f8f",
          color: "white",
          font: "inherit",
          fontWeight: 800,
          cursor: loading ? "wait" : "pointer",
          opacity: loading ? 0.65 : 1,
        }}
      >
        {loading ? "در حال بررسی..." : messageId ? "استعلام تحویل" :
          introductions ? "بررسی تحویل معرفی‌ها" : "بررسی تحویل واقعی پیامک‌ها"}
      </button>

      {message ? (
        <small style={{ color: "#176a59", lineHeight: 1.8 }}>{message}</small>
      ) : null}
      {error ? (
        <small style={{ color: "#903f38", lineHeight: 1.8 }}>{error}</small>
      ) : null}
    </div>
  );
}
