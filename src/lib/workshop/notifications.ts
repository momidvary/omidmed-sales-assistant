import { latin, type Notice, type NoticeKind } from "./flow";

export const patternVariables: Record<NoticeKind, string> = {
  preparing: "MELIPAYAMAK_PATTERN_WORKSHOP_START",
  shipped: "MELIPAYAMAK_PATTERN_WORKSHOP_SENT",
  partial: "MELIPAYAMAK_PATTERN_WORKSHOP_PART",
  remainder: "MELIPAYAMAK_PATTERN_WORKSHOP_REST",
};
export const smsLabels: Record<Notice["status"], string> = {
  preview: "پیش‌نمایش، ارسالی انجام نشد",
  pending: "در صف یا در انتظار بررسی",
  accepted: "سرویس پیامک پذیرفت",
  covered: "پیام ثبت سفارش کافی است",
  unknown: "نتیجه نامشخص، تکرار نشد",
  failed: "ارسال ناموفق",
  credit: "اعتبار پنل کافی نبوده است",
  noMobile: "شمارهٔ همراه معتبر نیست",
  setup: "الگو یا خط تنظیم نشده است",
};
// No positive inference from an unknown response. A manually sent start
// pattern, if present, takes precedence over a rejected automatic order.
export function startStatus(
  orderStatus: string | null,
): Notice["status"] | null {
  if (orderStatus === "sent") return "covered";
  if (
    orderStatus === null ||
    ["failed", "skipped_no_mobile", "skipped_incomplete"].includes(orderStatus)
  )
    return null;
  return "unknown";
}
export function failureStatus(reason: string): Notice["status"] {
  return /کد خطا\s+2(?:\s|$)/.test(reason) ? "credit" : "failed";
}
export function configuredBody(
  kind: NoticeKind,
  env: Record<string, string | undefined>,
) {
  const value = env[patternVariables[kind]]?.trim();
  return value && /^[1-9]\d{0,11}$/.test(value) ? Number(value) : null;
}

// The customer page can send the registration or production pattern by hand.
// Use an exact invoice token so a message for 30220 cannot suppress 3022.
export function priorStartStatus(
  no: string,
  previous: {
    message_text: string | null;
    request_success: boolean;
    delivery_status: string | null;
  }[],
): "covered" | "unknown" | null {
  let ambiguous = false;
  for (const prev of previous) {
    const text = latin(prev.message_text ?? "").replace(/\s+/g, " ");
    if (
      !text.includes("شماره " + latin(no) + " ") ||
      !/در حال پردازش|مرحله تولید|حال آماده/.test(text)
    )
      continue;
    if (prev.request_success) return "covered";
    if (
      prev.delivery_status !== "failed" &&
      prev.delivery_status !== "rejected"
    )
      ambiguous = true;
  }
  return ambiguous ? "unknown" : null;
}
