import { DUE_SMS_GAP_DAYS } from "@/lib/sales/sms-targets";
import { tehranDateKey } from "@/lib/finance/metrics";
import { readHistory } from "@/lib/supabase/read-history";
import type { createClient } from "@/lib/supabase/server";
import { normalizeIranMobile } from "./melipayamak";

type Supabase = Awaited<ReturnType<typeof createClient>>;
export type DismissalChoice = "today" | "week" | "month" | "indefinite" | "restore";
export type DismissedCustomer = { id: string; name: string; daily_sms_hidden_through: string };

export function hiddenThrough(choice: DismissalChoice, now: Date) {
  if (choice === "restore") return null;
  if (choice === "indefinite") return "infinity";
  const days = { today: 1, week: 7, month: 30 };
  const today = Date.parse(tehranDateKey(now) + "T00:00:00Z");
  return new Date(today + (days[choice] - 1) * 86_400_000).toISOString().slice(0, 10);
}

export async function loadDailySmsDismissals(supabase: Supabase, now: Date) {
  const result = await readHistory<DismissedCustomer & { phone: string | null }>((from, to) =>
    supabase.from("customers").select("id,name,phone,daily_sms_hidden_through")
      .gte("daily_sms_hidden_through", tehranDateKey(now)).order("id").range(from, to),
  );
  const keys = new Set<string>();
  const customers = result.rows.map(({ phone, ...customer }) => {
    keys.add(customer.id);
    const mobile = normalizeIranMobile(phone);
    if (mobile) keys.add(mobile);
    return customer;
  });
  return { customers, keys, error: result.error };
}

export async function dailySmsSendBlock(supabase: Supabase, customerId: string | null, mobile: string) {
  const hidden = await loadDailySmsDismissals(supabase, new Date());
  if (hidden.error) return { status: 503, error: "وضعیت فهرست کنارگذاشته‌ها خوانده نشد. دوباره تلاش کنید." };
  if (hidden.keys.has(customerId ?? "") || hidden.keys.has(mobile)) {
    return { status: 409, error: "این مشتری از پیامک‌های امروز کنار گذاشته شده است. فهرست را به‌روز کنید." };
  }
  return null;
}

// A list can stay open while another seller sends a message or Holoo imports
// a sale. Recheck before reserving either a pattern or a free-text reminder.
export async function staleDailySelection(
  db: Supabase, owner: string, customer: string, mobile: string, requestId: string,
  now = new Date(),
) {
  const cutoff = new Date(now.getTime() - DUE_SMS_GAP_DAYS * 86400000).toISOString();
  const [history, invoices, refused] = await Promise.all([
    db.from("sms_messages").select("id,client_request_id")
      .eq("owner_id", owner).or(`customer_id.eq.${customer},recipient.eq.${mobile}`)
      .or("request_success.eq.true,delivery_status.eq.unknown")
      .or(`sent_at.gte.${cutoff},and(sent_at.is.null,created_at.gte.${cutoff})`)
      .order("created_at", { ascending: false }).limit(2),
    db.from("invoices").select("id").eq("owner_id", owner).eq("customer_id", customer)
      .eq("invoice_date", tehranDateKey(now)).gt("total_amount", 0)
      .or("holo_is_deleted.is.null,holo_is_deleted.eq.false").limit(1),
    // Keep retries in the reviewed history flow, including for stale tabs.
    db.from("sms_messages").select("id").eq("owner_id", owner)
      .or(`customer_id.eq.${customer},recipient.eq.${mobile}`)
      .eq("mode", "simple").eq("delivery_status", "rejected")
      .gte("created_at", tehranDateKey(now) + "T00:00:00+03:30")
      .like("provider_status", "%(کد 11)").limit(1),
  ]);
  if (history.error || invoices.error || refused.error)
    return { status: 503, error: "سابقهٔ خرید و پیامک تأیید نشد. فهرست را تازه کنید." };
  if (history.data?.some(row => row.client_request_id !== requestId))
    return { status: 409, error: "برای این شماره یا پرونده به‌تازگی پیامک ثبت شده است. دوباره نفرستید." };
  if (refused.data?.length)
    return { status: 409, code: "SMS_REJECTED_11", error: "امروز ملی پیامک این ارسال را رد کرد (کد 11). برای بررسی به تاریخچه بروید." };
  if (invoices.data?.length)
    return { status: 409, error: "امروز خرید جدیدی در هلو ثبت شده است. فهرست را تازه کنید." };
  return null;
}
