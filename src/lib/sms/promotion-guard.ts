import { readHistory } from "../supabase/read-history";
import type { createClient } from "../supabase/server";
import { normalizeIranMobile } from "./melipayamak";
import { isBlocked, isTextRejection11, type DeliveryRow } from "./follow-up";
import { needsFilterReview } from "./receipt";

export const blockedNotice = "دریافت تبلیغات این شماره مسدود است. پیام تبلیغاتی ارسال نشد.";
export const reviewNotice = "ارسال قبلی کد ۱۱ دارد. ابتدا وضعیت ارسال را در تاریخچه بررسی کنید.";
export const guardFailure = "سابقهٔ محدودیت پیامک خوانده نشد. ارسال انجام نشد.";

// Never infer an opt-out from 11, a missing delivery report or a filtered word.
// A confirmed restriction follows the number across CRM records and date ranges.
export function promotionHolds(rows: DeliveryRow[], now: number) {
  const blocked = new Set<string>(), review = new Set<string>(), filtered = new Set<string>();
  for (const row of rows) {
    const mobile = normalizeIranMobile(row.recipient);
    if (!mobile) continue;
    if (isBlocked(row)) blocked.add(mobile);
    if (now - Date.parse(row.created_at) >= 7 * 86400000) continue;
    if (isTextRejection11(row)) review.add(mobile);
    if (needsFilterReview(row)) filtered.add(mobile);
  }
  return { blocked, review, filtered };
}

export async function readPromotionHolds(db: Awaited<ReturnType<typeof createClient>>, now = Date.now()) {
  // The authenticated client's RLS scopes the full history to the active team.
  const history = await readHistory<DeliveryRow>((from,to) => db.from("sms_messages")
    .select("id,customer_id,recipient,source,mode,request_success,delivery_status,provider_status,provider_rec_id,created_at,retry_of")
    .in("delivery_status",["rejected","undelivered","failed","unknown"])
    .order("id").range(from,to));
  return history.error ? null : promotionHolds(history.rows, now);
}

export function promotionHold(holds: Awaited<ReturnType<typeof readPromotionHolds>>, mobile: string, reviewedRetry = false) {
  if (!holds) return guardFailure;
  if (holds.blocked.has(mobile)) return blockedNotice;
  if (holds.filtered.has(mobile)) return "متن قبلی در بررسی ملی پیامک است. دوباره نفرستید.";
  if (!reviewedRetry && holds.review.has(mobile)) return reviewNotice;
  return null;
}
