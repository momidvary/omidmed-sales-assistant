export type SmsReceipt = {
  request_success: boolean;
  delivery_status: string | null;
  provider_rec_id: string | null;
  provider_status?: string | null;
  mode?: string;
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

// A send response of 7 may still be released by an operator. Also recognize
// old saved responses without rewriting history or reinterpreting a delivery code.
export function isFilterCode(status?: string | null) {
  return /کد خطا 7\b|\(کد 7\)$/.test(status ?? "");
}

export const filterNotice = "متن فیلتر شده و ممکن است پس از تأیید کارشناس ارسال شود. «فیلترشده‌ها» را در ملی پیامک بررسی کنید و دوباره نفرستید.";

export function needsFilterReview(row: SmsReceipt) {
  return !row.request_success && !row.provider_rec_id &&
    (row.delivery_status === "unknown" || row.delivery_status === "rejected") &&
    isFilterCode(row.provider_status);
}

export function receiptState(row: SmsReceipt) {
  if (needsFilterReview(row)) return "unknown";
  switch (row.delivery_status) {
    case "delivered": return "delivered";
    case "undelivered": return "undelivered";
    case "failed": case "rejected": return "rejected";
    default: return row.request_success && validReceipt(row.provider_rec_id) ? "pending" : "unknown";
  }
}

export function isTextRejection11(row: SmsReceipt) {
  return row.mode === "simple" && row.delivery_status === "rejected" &&
    !row.request_success && !row.provider_rec_id && row.provider_status?.endsWith("(کد 11)") === true;
}

export function deliveryLabel(row: SmsReceipt) {
  if (isTextRejection11(row)) return "ارسال نشده (کد ۱۱)";
  if (needsFilterReview(row)) return "فیلتر شده (کد ۷)، نتیجهٔ نهایی نامشخص است";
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
