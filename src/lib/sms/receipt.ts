export type SmsReceipt = {
  request_success: boolean;
  delivery_status: string | null;
  provider_rec_id: string | null;
};

// Keep the full identifier, including when a provider serializes a 19-digit
// integer without quotes. Number rounding would query another message.
export function parseProviderJson(raw: string): Record<string, unknown> {
  const parsed = JSON.parse(raw, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      return context?.source ?? null;
    }
    return value;
  });
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid SMS response");
  return parsed;
}

export function validReceipt(id: string | null): id is string {
  return !!id && /^[1-9]\d{3,18}$/.test(id) && Number(id) > 1000;
}

export function receiptState(row: SmsReceipt) {
  switch (row.delivery_status) {
    case "delivered": return "delivered";
    case "undelivered": return "undelivered";
    case "failed": case "rejected": return "rejected";
    default: return row.request_success && validReceipt(row.provider_rec_id) ? "pending" : "unknown";
  }
}

export function deliveryLabel(row: SmsReceipt) {
  switch (receiptState(row)) {
    case "delivered": return "تحویل به گوشی تأیید شد";
    case "undelivered": return "به گوشی نرسید";
    case "rejected": return row.delivery_status === "failed" ? "ارسال ناموفق" : "رد شد";
    case "pending": return "پذیرفته شد، در انتظار گزارش تحویل";
    case "unknown": return !validReceipt(row.provider_rec_id)
      ? "بدون شناسهٔ پیگیری، تحویل نامشخص است"
      : "نتیجهٔ ارسال نامشخص است";
  }
}

export function receiptCounts(rows: SmsReceipt[]) {
  const counts = { delivered: 0, undelivered: 0, rejected: 0, pending: 0, unknown: 0 };
  for (const row of rows) counts[receiptState(row)]++;
  return counts;
}
