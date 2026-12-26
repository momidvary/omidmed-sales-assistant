import { observedPrecision, evaluateSalesCoverage, type CoverageInput, type CoverageSnapshot, type CoverageTouch } from "@/lib/sales-coverage";
import { tehranDateKey } from "@/lib/finance/metrics";
import { DAILY_SMS_TARGETS } from "@/lib/sales/sms-targets";
import { readHistory } from "@/lib/supabase/read-history";
import type { createClient } from "@/lib/supabase/server";
import { tehranDateRange } from "@/lib/tehran-time";

function shiftDay(day: string, offset: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export function reportWeek(requested?: string, now = new Date()) {
  const today = tehranDateKey(now);
  let anchor = today;
  if (typeof requested === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested >= "1900-01-01" && requested <= today) {
    const input = new Date(requested + "T12:00:00Z");
    if (Number.isFinite(input.getTime()) && input.toISOString().slice(0, 10) === requested) anchor = requested;
  }
  const daysSinceSaturday = (new Date(anchor + "T12:00:00Z").getUTCDay() + 1) % 7;
  const start = shiftDay(anchor, -daysSinceSaturday);
  const friday = shiftDay(start, 6);
  return { start, end: friday < today ? friday : today, previous: shiftDay(start, -7), next: friday < today ? shiftDay(start, 7) : null };
}

type Client = Awaited<ReturnType<typeof createClient>>;
interface Followup {
  customer_id: string;
  followup_at: string;
  outcome: string;
}
interface Sms {
  customer_id: string;
  created_at: string;
  sent_at: string | null;
  mode: string;
  source: string;
  message_text: string;
}
type View = {
  list_day: string;
  viewed_at: string;
  items: Array<CoverageSnapshot["items"][number] & { position: number }>;
};

function salesSms(row: Sms) {
  if (row.mode === "pattern") return row.message_text.includes("موعد سفارش مجدد لوازم مصرفی شما");
  return row.source === "campaign" || row.source === "quote" || /لغو\s*[1۱١][1۱١]\s*$/u.test(row.message_text);
}

export async function loadCoverage(supabase: Client, start: string, end: string) {
  const sinceDay = shiftDay(start, -7);
  const range = tehranDateRange(sinceDay, end);
  const today = tehranDateKey(new Date());
  // A later Holoo invoice provides a conservative data watermark even on holidays.
  const since = range.start!.toISOString();
  const until = range.endExclusive!.toISOString();
  const [customers, invoices, items, views, followups, sms] = await Promise.all([
    readHistory<{ id: string; name: string; reorder_unit: unknown }>((from, to) =>
      supabase.from("customers").select("id,name,reorder_unit").order("id").range(from, to)),
    readHistory<CoverageInput["invoices"][number]>((from, to) =>
      supabase.from("invoices").select("id,customer_id,invoice_date,total_amount,created_at")
        .in("source", ["holo_agent", "holo_qrp"]).or("holo_is_deleted.is.null,holo_is_deleted.eq.false")
        .gt("total_amount", 0).lte("invoice_date", today).order("id").range(from, to)),
    readHistory<CoverageInput["items"][number]>((from, to) =>
      supabase.from("invoice_items").select("invoice_id,product_name,holo_article_code,quantity,invoices!inner()")
        .lte("invoices.invoice_date", end).in("invoices.source", ["holo_agent", "holo_qrp"]).order("id").range(from, to)),
    readHistory<View>((from, to) => supabase.from("daily_sms_list_views").select("list_day,viewed_at,items")
      .gte("list_day", sinceDay).lte("list_day", end).order("id").range(from, to)),
    readHistory<Followup>((from, to) => supabase.from("followups").select("customer_id,followup_at,outcome")
      .gte("followup_at", since).lt("followup_at", until).neq("outcome", "payment_pending")
      .or('notes.is.null,notes.neq."SMS accepted by provider"').order("id").range(from, to)),
    readHistory<Sms>((from, to) => supabase.from("sms_messages").select("customer_id,sent_at,created_at,source,mode,message_text")
      .not("customer_id", "is", null).eq("request_success", true).neq("source", "accounting")
      .not("delivery_status", "in", "(rejected,undelivered,failed)")
      .or(`and(sent_at.gte.${since},sent_at.lt.${until}),and(sent_at.is.null,created_at.gte.${since},created_at.lt.${until})`)
      .order("id").range(from, to)),
  ]);
  if (customers.error || invoices.error || items.error) throw new Error("Coverage invoice history unavailable");
  const snapshots = views.error ? [] : views.rows.map((v) => ({
    day: v.list_day, at: v.viewed_at, items: v.items.filter(item => item.position >= 1 && item.position <= DAILY_SMS_TARGETS),
  }));
  const touches: CoverageTouch[] | null = sms.error || followups.error ? null : [
    ...followups.rows.map(row => ({ customerId: row.customer_id, channel: "followup" as const, at: row.followup_at, outcome: row.outcome })),
    ...sms.rows.filter(salesSms).map(row => ({ customerId: row.customer_id, channel: "sms" as const, at: row.sent_at ?? row.created_at })),
  ];

  const names = new Map(customers.rows.map(customer => [customer.id, customer.name]));
  const stockResponses = followups.error ? null : followups.rows.filter(row =>
    row.outcome === "stock_remaining" && tehranDateKey(new Date(row.followup_at)) >= start
  ).sort((a, b) => b.followup_at.localeCompare(a.followup_at)).map(row => ({
    id: row.customer_id, name: names.get(row.customer_id) ?? "مشتری", day: tehranDateKey(new Date(row.followup_at)),
  }));
  const dates = invoices.rows.filter(row => row.invoice_date <= end).map(invoice => invoice.invoice_date).sort();

  return {
    precision: views.error ? null : observedPrecision(snapshots, invoices.rows, start, end, today),
    result: evaluateSalesCoverage({ start, end, invoices: invoices.rows.filter(row => row.invoice_date <= end), items: items.rows, customers: customers.rows, snapshots, touches }),
    viewsUnavailable: views.error, touchesUnavailable: touches === null, stockResponses,
    firstInvoice: dates.at(0), lastInvoice: dates.at(-1),
  };
}
