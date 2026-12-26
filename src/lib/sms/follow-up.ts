import { tehranDateKey } from "../finance/metrics";
import { receiptCounts, receiptState, validReceipt, type SmsReceipt } from "./receipt";
import { normalizeIranMobile } from "./melipayamak";

export type DeliveryRow = SmsReceipt & {
  id: string;
  customer_id: string | null;
  recipient: string;
  source: string;
  mode: string;
  provider_status: string | null;
  created_at: string;
  retry_of: string | null;
};

export const hasLink = (text: string) =>
  /(?:https?:\/\/|www\.|wa\.me\/|\b[\w-]+\.(?:[a-z]{2,24})\b)/i.test(
    text,
  );

export function withoutLinks(text: string) {
  return text
    .replace(/(?:https?:\/\/)?wa\.me\/(?:98|0)(9\d{9})(?:\?\S*)?/gi, "0$1")
    .replace(
      /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:[a-z]{2,24})\b\S*/gi,
      "",
    )
    .replace(/[ \t]+/g, " ")
    .trim();
}

function codeOf(row: DeliveryRow) {
  return row.provider_status?.match(/\(کد (-?\d+)\)$/)?.[1] ?? null;
}

export function isTextRejection11(row: Pick<DeliveryRow, "mode" | "delivery_status" | "provider_status">) {
  return row.mode === "simple" && row.delivery_status === "rejected" &&
    row.provider_status?.endsWith("(کد 11)") === true;
}

export function failureHint(row: DeliveryRow) {
  const state = receiptState(row);
  if (state === "delivered") return "تحویل این پیام تأیید شده است.";
  if (state === "unknown")
    return "با شماره و زمان در پنل ملی پیامک بررسی کنید. دوباره نفرستید.";
  if (state === "pending") return codeOf(row) === "100"
    ? "اپراتور هنوز نتیجهٔ قطعی نداده است. ممکن است پیام رسیده باشد. دوباره نفرستید."
    : "تا دریافت گزارش نهایی صبر کنید.";
  const detail = row.provider_status ?? "";
  if (isBlocked(row))
    return "دریافت تبلیغات مسدود است. پیام تبلیغاتی را تکرار نکنید.";
  if (row.provider_rec_id && state === "rejected")
    return "شناسه و نتیجهٔ رد هم‌زمان ثبت شده‌اند. ابتدا گزارش پنل را بررسی کنید.";
  if (row.mode === "pattern") {
    if (/کد خطا 2\b/.test(detail))
      return "اعتبار پنل و وضعیت فعلی سفارش را بررسی کنید.";
    if (/کد خطا 7\b/.test(detail))
      return "کد ۷، متن یا متغیرهای الگو را در پنل بررسی کنید. اگر نام کالای حساس در پیام است، برای حفظ حریم خصوصی فقط تعداد ردیف‌ها را بنویسید. پیش از هر اقدام وضعیت سفارش را ببینید.";
    return "وضعیت فعلی فاکتور و الگوی مربوط را در پرونده بررسی کنید.";
  }
  if (isTextRejection11(row))
    return "کد ۱۱ علت دقیق را مشخص نمی‌کند. در ملی پیامک، بخش «توسعه‌دهندگان»، لاگ فراخوانی وب‌سرویس را با ساعت و شمارهٔ گیرنده پیدا کنید. تا رفع مشکل دوباره نفرستید.";
  if (codeOf(row) === "14")
    return "پنل لینک را رد کرده است. متن بدون لینک را بازبینی کنید.";
  if (codeOf(row) === "2" && state === "rejected")
    return "قبل از تلاش دوباره اعتبار پنل را بررسی کنید.";
  if (state === "undelivered" && ["2", "16"].includes(codeOf(row) ?? ""))
    return "به مقصد نرسید. شماره و زمان مناسب برای تلاش بعدی را بررسی کنید.";
  return "علت را در پنل بررسی کنید. پیش از رفع مشکل پیام را تکرار نکنید.";
}

// Only definite failures can be retried. The database rechecks the parent,
// customer and contact history during the reservation.
export function retryAllowed(row: DeliveryRow, now = Date.now()) {
  const age = now - Date.parse(row.created_at);
  if (
    !(age >= 0 && age < 7 * 86400000) ||
    row.retry_of ||
    row.mode === "pattern" ||
    !["manual", "customer", "prospect_intro"].includes(row.source) ||
    !normalizeIranMobile(row.recipient) ||
    /مسدود|لیست سیاه|بلک.?لیست/.test(row.provider_status ?? "")
  )
    return false;
  const code = codeOf(row);
  if (row.delivery_status === "undelivered")
    return (
      row.request_success &&
      validReceipt(row.provider_rec_id) &&
      (code === "2" || code === "16")
    );
  return (
    row.delivery_status === "rejected" &&
    !row.request_success &&
    row.provider_rec_id === null &&
    ["2", "6", "11", "14"].includes(code ?? "")
  );
}

export function newerContactIds(rows: DeliveryRow[]) {
  const seen = new Set<string>();
  const archived = new Set<string>();
  for (const row of [...rows].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  )) {
    const mobile = normalizeIranMobile(row.recipient);
    if (
      (mobile && seen.has(mobile)) ||
      (row.customer_id && seen.has(row.customer_id))
    )
      archived.add(row.id);
    if (mobile) seen.add(mobile);
    if (row.customer_id) seen.add(row.customer_id);
  }
  return archived;
}

// A blocked recipient is a distinct action, never a candidate for another attempt.
export function isBlocked(row: DeliveryRow) {
  return ["undelivered", "rejected"].includes(receiptState(row)) &&
    (codeOf(row) === "35" || /مسدود|لیست سیاه|بلک.?لیست/.test(row.provider_status ?? ""));
}

export function deliveryReport(rows: DeliveryRow[]) {
  const counts = receiptCounts(rows);
  const blocked = rows.filter(isBlocked).length;
  return {
    ...counts,
    blocked,
    failed: counts.rejected + counts.undelivered - blocked,
    confirmedPercent: rows.length ? counts.delivered * 100 / rows.length : null,
    awaiting: counts.unknown + counts.pending,
  };
}

export const introLinkWarning = "برای معرفی، لینک را حذف کنید و شمارهٔ واتس‌اپ را بنویسید. مجوز ارسال لینک روی این خط تأیید نشده است.";

export type ReceiptRange = "today" | "week" | "all";

export function receiptSince(range: ReceiptRange, now = Date.now()) {
  if (range === "today") return tehranDateKey(new Date(now)) + "T00:00:00+03:30";
  if (range === "week") return new Date(now - 7 * 86400000).toISOString();
  return null;
}

// A rejected request without an id has a known result. Only unresolved
// messages without a usable id need a manual check in the provider panel.
export function receiptGroup(row: SmsReceipt) {
  if (validReceipt(row.provider_rec_id)) return "tracked";
  return receiptState(row) === "unknown" ? "missing" : "other";
}

export function receiptAudit(rows: SmsReceipt[]) {
  const tracked = rows.filter(r => receiptGroup(r) === "tracked");
  const missing = rows.filter(r => receiptGroup(r) === "missing").length;
  return { tracked: tracked.length, delivered: receiptCounts(tracked).delivered, missing };
}

export function matchesConfirmedMobile(expected: unknown, current: string | null) {
  return typeof expected === "string" && !!current && normalizeIranMobile(expected) === current;
}
